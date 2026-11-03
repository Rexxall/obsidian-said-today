import { IMAGE_NOTE, assistantContext, cleanUserText } from '../clean';
import { clockTime, dayRange, diaryDay, parseIso } from '../days';
import { ParseContext, SourceReport, Utterance } from '../types';
import { FileCache, NO_CACHE, unchangedAndIrrelevant } from './cache';
import { homeDir, isDirectory, listDir, path, readLines, statOrNull, yieldToUi } from './fsutil';

interface ContentPart { type?: string; text?: string }
interface ClaudeRecord {
	type?: string;
	isMeta?: boolean;
	isSidechain?: boolean;
	isCompactSummary?: boolean;
	timestamp?: string;
	customTitle?: string;
	title?: string;
	message?: { content?: string | ContentPart[] };
	attachment?: { type?: string; prompt?: unknown; commandMode?: string; origin?: { kind?: string } };
}

export interface ClaudeFileInfo {
	sessionId: string;
	projectLabel: string;
}

export interface ParsedFile {
	utterances: Utterance[];
	/** Every diary day with a user message, filtered or not; feeds the file cache. */
	daysInFile: Set<string>;
}

const WANTED = ['"custom-title"', '"type":"user"', '"type": "user"', '"type":"assistant"', '"type": "assistant"', '"queued_command"'];

function textOf(content: string | ContentPart[] | undefined): { text: string; hasImage: boolean; toolResult: boolean } {
	if (typeof content === 'string') return { text: content, hasImage: false, toolResult: false };
	if (!Array.isArray(content)) return { text: '', hasImage: false, toolResult: false };
	const texts: string[] = [];
	let hasImage = false;
	for (const part of content) {
		if (!part || typeof part !== 'object') continue;
		if (part.type === 'tool_result') return { text: '', hasImage: false, toolResult: true };
		if (part.type === 'text' && typeof part.text === 'string') texts.push(part.text);
		else if (part.type === 'image') hasImage = true;
	}
	return { text: texts.join('\n'), hasImage, toolResult: false };
}

/**
 * Reads one Claude Code session log. Keeps what the user typed in the prompt box,
 * including words typed while the assistant was still working (stored as
 * `queued_command` attachments, which never get a `user` record of their own).
 */
export async function parseClaudeLines(lines: AsyncIterable<string> | Iterable<string>, info: ClaudeFileInfo, ctx: ParseContext): Promise<ParsedFile> {
	const out: Utterance[] = [];
	const daysInFile = new Set<string>();
	let title = '';
	let lastAssistant = '';

	const push = (timestamp: unknown, rawText: string, hasImageHint: boolean) => {
		const at = parseIso(timestamp);
		if (at === null) return;
		const day = diaryDay(at, ctx.zone, ctx.dayStartHour);
		daysInFile.add(day);
		if (!ctx.days.has(day)) return;
		const cleaned = cleanUserText(rawText, ctx.skipPrefixes);
		const hasImage = cleaned.hasImage || hasImageHint;
		if (!cleaned.text && !hasImage) return;
		const text = hasImage ? `${cleaned.text} ${IMAGE_NOTE}`.trim() : cleaned.text;
		out.push({ source: 'claude', at, day, time: clockTime(at, ctx.zone), sessionId: info.sessionId, sessionTitle: '', text, context: assistantContext(lastAssistant), hasImage });
	};

	for await (const line of lines) {
		if (!WANTED.some(w => line.includes(w))) continue;
		let rec: ClaudeRecord;
		try {
			rec = JSON.parse(line) as ClaudeRecord;
		} catch {
			continue;
		}
		if (!rec || typeof rec !== 'object') continue;
		if (rec.type === 'custom-title') {
			title = rec.customTitle || rec.title || title;
			continue;
		}
		if (rec.isSidechain) continue;
		if (rec.type === 'assistant') {
			const { text } = textOf(rec.message?.content);
			if (text.trim()) lastAssistant = text;
			continue;
		}
		if (rec.type === 'attachment') {
			const a = rec.attachment;
			if (!a || a.type !== 'queued_command' || rec.isMeta) continue;
			if (a.commandMode && a.commandMode !== 'prompt') continue;
			const kind = a.origin?.kind;
			if (kind && kind !== 'human') continue;
			if (typeof a.prompt === 'string') push(rec.timestamp, a.prompt, false);
			continue;
		}
		if (rec.type !== 'user' || rec.isMeta || rec.isCompactSummary) continue;
		const { text, hasImage, toolResult } = textOf(rec.message?.content);
		if (toolResult) continue;
		push(rec.timestamp, text, hasImage);
	}
	for (const u of out) u.sessionTitle = title || info.projectLabel;
	return { utterances: out, daysInFile };
}

/** `-Users-name-Projects-foo` → `Projects-foo`; the home part is dropped so notes do not carry the account name. */
export function projectLabel(dirName: string, home = homeDir()): string {
	const encodedHome = home.replace(/[\\/]/g, '-');
	let label = dirName;
	if (encodedHome && label.startsWith(encodedHome)) label = label.slice(encodedHome.length);
	label = label.replace(/^-+/, '');
	if (label.includes('scratch-workspaces')) return 'Scratch';
	return label || '~';
}

export interface ClaudeProbe { exists: boolean; files: number }

export function probeClaude(root: string): ClaudeProbe {
	if (!isDirectory(root)) return { exists: false, files: 0 };
	let files = 0;
	for (const project of listDir(root)) {
		const dir = path.join(root, project);
		if (!isDirectory(dir)) continue;
		files += listDir(dir).filter(n => n.endsWith('.jsonl')).length;
	}
	return { exists: true, files };
}

export async function readClaude(root: string, ctx: ParseContext, cache: FileCache = NO_CACHE): Promise<{ utterances: Utterance[]; report: SourceReport }> {
	if (!isDirectory(root)) return { utterances: [], report: { source: 'claude', status: 'missing', files: 0, entries: 0 } };
	const earliest = Math.min(...Array.from(ctx.days, d => dayRange(d, ctx.zone, ctx.dayStartHour)[0]));
	const utterances: Utterance[] = [];
	let files = 0;
	let errors = 0;
	for (const project of listDir(root)) {
		const dir = path.join(root, project);
		if (!isDirectory(dir)) continue;
		for (const name of listDir(dir)) {
			if (!name.endsWith('.jsonl')) continue;
			const file = path.join(dir, name);
			const stat = statOrNull(file);
			if (!stat) continue;
			// A log is appended as the session runs, so a file untouched since before the day began cannot hold that day.
			if (stat.mtime < earliest) continue;
			if (unchangedAndIrrelevant(cache.get(file), stat.mtime, stat.size, ctx.days)) continue;
			files++;
			await yieldToUi();
			try {
				const parsed = await parseClaudeLines(readLines(file), { sessionId: name.replace(/\.jsonl$/, ''), projectLabel: projectLabel(project) }, ctx);
				utterances.push(...parsed.utterances);
				cache.set(file, { mtime: stat.mtime, size: stat.size, days: Array.from(parsed.daysInFile) });
			} catch {
				errors++;
			}
		}
	}
	const status = errors && !utterances.length ? 'error' : utterances.length ? 'ok' : 'empty';
	return { utterances, report: { source: 'claude', status, files, entries: utterances.length, detail: errors ? `${errors} file(s) could not be read` : undefined } };
}

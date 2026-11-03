import { IMAGE_NOTE, assistantContext, cleanUserText } from '../clean';
import { addDays, clockTime, diaryDay, parseIso } from '../days';
import { ParseContext, SourceReport, Utterance } from '../types';
import { FileCache, NO_CACHE, unchangedAndIrrelevant } from './cache';
import { bytesToText, isDirectory, listDir, path, readFileBytes, readFilePrefix, readFileText, statOrNull, yieldToUi } from './fsutil';
import { PEEK_BYTES, zstdDecompressText, zstdPeekText } from './zstd';

/** Sessions are filed by start date; a long one can run on for days. */
export const CODEX_LOOKBACK_DAYS = 14;

interface CodexContent { type?: string; text?: string }
interface CodexLine {
	timestamp?: string;
	type?: string;
	payload?: { type?: string; role?: string; content?: CodexContent[]; thread_source?: string; id?: string; cwd?: string };
}

export interface ParsedCodex {
	/** False when the thread was started by Codex itself (reviews, sub-agents), not by the user. */
	accepted: boolean;
	utterances: Utterance[];
	daysInFile: Set<string>;
}

export interface CodexMeta { accepted: boolean; id: string; title: string }

/** Reads the first line of a rollout log. Only threads the user opened are accepted. */
export function codexMeta(firstLine: string): CodexMeta | null {
	try {
		const meta = JSON.parse(firstLine) as CodexLine;
		if (!meta || typeof meta !== 'object') return null;
		if (meta.type !== 'session_meta') return { accepted: true, id: '', title: '' };
		const p = meta.payload ?? {};
		if (p.thread_source && p.thread_source !== 'user') return { accepted: false, id: '', title: '' };
		return { accepted: true, id: typeof p.id === 'string' ? p.id : '', title: typeof p.cwd === 'string' && p.cwd ? path.basename(p.cwd) : '' };
	} catch {
		return null;
	}
}

/** The first line of a log without reading or decoding the whole file; null when it cannot be told from the start. */
export function peekFirstLine(file: string): string | null {
	// One byte more than the peek size tells a whole small file from the start of a large one.
	const head = file.endsWith('.zst') ? zstdPeekText(readFilePrefix(file, PEEK_BYTES + 1), PEEK_BYTES) : bytesToText(readFilePrefix(file, 65_536));
	if (head === null) return null;
	const newline = head.indexOf('\n');
	return newline === -1 ? null : head.slice(0, newline);
}

const ROLE_MARKERS = ['"role":"user"', '"role": "user"', '"role":"assistant"', '"role": "assistant"'];

function joinText(content: CodexContent[] | undefined, type: string): string {
	if (!Array.isArray(content)) return '';
	return content.filter(c => c && c.type === type && typeof c.text === 'string').map(c => c.text as string).join('\n');
}

/** Parses one rollout log (already decompressed). Only threads the user opened are kept. */
export function parseCodexText(text: string, fileLabel: string, ctx: ParseContext): ParsedCodex {
	const lines = text.split('\n');
	const utterances: Utterance[] = [];
	const daysInFile = new Set<string>();
	let sessionId = fileLabel;
	let title = 'Codex';
	const firstLine = lines.find(l => l.trim());
	const meta = firstLine ? codexMeta(firstLine) : null;
	if (!meta || !meta.accepted) return { accepted: false, utterances, daysInFile };
	if (meta.id) sessionId = meta.id;
	if (meta.title) title = meta.title;
	let lastAssistant = '';
	for (const line of lines) {
		if (!ROLE_MARKERS.some(m => line.includes(m))) continue;
		let rec: CodexLine;
		try {
			rec = JSON.parse(line) as CodexLine;
		} catch {
			continue;
		}
		if (rec.type !== 'response_item' || !rec.payload || rec.payload.type !== 'message') continue;
		const role = rec.payload.role;
		if (role === 'assistant') {
			const t = joinText(rec.payload.content, 'output_text');
			if (t.trim()) lastAssistant = t;
			continue;
		}
		if (role !== 'user') continue;
		const at = parseIso(rec.timestamp);
		if (at === null) continue;
		const day = diaryDay(at, ctx.zone, ctx.dayStartHour);
		daysInFile.add(day);
		if (!ctx.days.has(day)) continue;
		const cleaned = cleanUserText(joinText(rec.payload.content, 'input_text'), ctx.skipPrefixes);
		if (!cleaned.text && !cleaned.hasImage) continue;
		const body = cleaned.hasImage ? `${cleaned.text} ${IMAGE_NOTE}`.trim() : cleaned.text;
		utterances.push({ source: 'codex', at, day, time: clockTime(at, ctx.zone), sessionId, sessionTitle: title, text: body, context: assistantContext(lastAssistant), hasImage: cleaned.hasImage });
	}
	return { accepted: true, utterances, daysInFile };
}

const isRollout = (name: string) => /^rollout-.*\.jsonl(\.zst)?$/.test(name);

/** The log files that could hold the given days: those days' folders plus the look-back window. */
export function codexCandidateFiles(root: string, days: Set<string>): string[] {
	const sorted = Array.from(days).sort();
	if (!sorted.length) return [];
	const out = new Set<string>();
	const sessions = path.join(root, 'sessions');
	const archived = path.join(root, 'archived_sessions');
	const archivedNames = isDirectory(archived) ? listDir(archived).filter(isRollout) : [];
	const last = sorted[sorted.length - 1];
	for (let day = sorted[0]; day <= last; day = addDays(day, 1)) {
		for (let back = 0; back <= CODEX_LOOKBACK_DAYS; back++) {
			const d = addDays(day, -back);
			const dir = path.join(sessions, d.slice(0, 4), d.slice(5, 7), d.slice(8, 10));
			for (const name of listDir(dir)) if (isRollout(name)) out.add(path.join(dir, name));
			for (const name of archivedNames) if (name.startsWith(`rollout-${d}T`)) out.add(path.join(archived, name));
		}
	}
	return Array.from(out);
}

export function readCodexFile(file: string): string {
	if (file.endsWith('.zst')) return zstdDecompressText(readFileBytes(file));
	return readFileText(file);
}

export interface CodexProbe { exists: boolean; files: number; compressed: number }

export function probeCodex(root: string): CodexProbe {
	const sessions = path.join(root, 'sessions');
	if (!isDirectory(sessions)) return { exists: false, files: 0, compressed: 0 };
	let files = 0;
	let compressed = 0;
	for (const year of listDir(sessions)) {
		for (const month of listDir(path.join(sessions, year))) {
			for (const day of listDir(path.join(sessions, year, month))) {
				for (const name of listDir(path.join(sessions, year, month, day))) {
					if (!isRollout(name)) continue;
					files++;
					if (name.endsWith('.zst')) compressed++;
				}
			}
		}
	}
	return { exists: true, files, compressed };
}

export async function readCodex(root: string, ctx: ParseContext, cache: FileCache = NO_CACHE): Promise<{ utterances: Utterance[]; report: SourceReport }> {
	if (!isDirectory(path.join(root, 'sessions')) && !isDirectory(path.join(root, 'archived_sessions'))) {
		return { utterances: [], report: { source: 'codex', status: 'missing', files: 0, entries: 0 } };
	}
	const utterances: Utterance[] = [];
	let files = 0;
	let errors = 0;
	for (const file of codexCandidateFiles(root, ctx.days)) {
		const stat = statOrNull(file);
		if (!stat) continue;
		if (unchangedAndIrrelevant(cache.get(file), stat.mtime, stat.size, ctx.days)) continue;
		files++;
		await yieldToUi();
		try {
			// Most threads are reviews or sub-agents: settle that from the first line before decoding the whole file.
			const first = peekFirstLine(file);
			const meta = first === null ? null : codexMeta(first);
			if (meta && !meta.accepted) {
				cache.set(file, { mtime: stat.mtime, size: stat.size, days: [] });
				continue;
			}
			const parsed = parseCodexText(readCodexFile(file), path.basename(file).replace(/\.jsonl(\.zst)?$/, ''), ctx);
			utterances.push(...parsed.utterances);
			cache.set(file, { mtime: stat.mtime, size: stat.size, days: Array.from(parsed.daysInFile) });
		} catch {
			errors++;
		}
	}
	const status = errors && !utterances.length ? 'error' : utterances.length ? 'ok' : 'empty';
	return { utterances, report: { source: 'codex', status, files, entries: utterances.length, detail: errors ? `${errors} file(s) could not be read` : undefined } };
}

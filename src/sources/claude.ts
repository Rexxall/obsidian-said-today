import { IMAGE_NOTE, assistantContext, cleanUserText } from '../clean';
import { clockTime, dayRange, diaryDay, parseIso } from '../days';
import { ParseContext, SourceReport, Utterance } from '../types';
import { FileCache, NO_CACHE, unchangedAndIrrelevant } from './cache';
import { bytesToText, homeDir, isDirectory, listDir, path, readFileRange, readLines, statOrNull, yieldToUi } from './fsutil';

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
	toolUseResult?: unknown;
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
	/** The session's name as last set in the part read; empty when none. */
	title: string;
}

const LONG_LINE = 32_768;
const HEAD = 2_048;
const ASSISTANT = /"type":\s?"assistant"/;
const USER = /"type":\s?"user"/;
const TIMESTAMP = /"timestamp":\s?"([^"]{10,40})"/;
/** An answered question box (AskUserQuestion); the one tool result that can hold words the user typed. */
const ASKED = '"toolUseResult":{"questions":';
const TOOL_USE_ID = '"tool_use_id"';

/**
 * Whether a line is tool output that is not an answered question box. The result key follows the
 * tool call's id by about 135 characters, so only that window is searched, never the whole output.
 */
function isOtherToolOutput(line: string): boolean {
	const at = line.indexOf(TOOL_USE_ID);
	return at !== -1 && !line.slice(at, at + 512).includes(ASKED);
}

/** The record's time read straight from the line text; null when it has none. */
export function lineTime(line: string): number | null {
	const m = TIMESTAMP.exec(line);
	return m ? parseIso(m[1]) : null;
}

/** Pasted screenshots are base64 inside the line, often megabytes; the words beside them are all that is needed. */
export function withoutImageData(line: string): string {
	if (line.length < 20_000 || !line.includes('"base64"')) return line;
	return line.replace(/"data":\s?"[A-Za-z0-9+/=]{256,}"/g, '"data":""');
}

function parseLine(line: string): ClaudeRecord | null {
	try {
		const rec = JSON.parse(line) as unknown;
		return rec && typeof rec === 'object' ? rec : null;
	} catch {
		return null;
	}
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

interface AskedResult {
	questions?: { question?: unknown; options?: { label?: unknown }[] }[];
	answers?: Record<string, unknown>;
	annotations?: Record<string, { notes?: unknown } | undefined>;
}

/**
 * What the user wrote in a question box: an "Other" answer, the typed part of a multi-select, and notes.
 * Picked options are left out; their words were written by the assistant.
 */
export function askedAnswers(result: unknown): string[] {
	if (!result || typeof result !== 'object') return [];
	const r = result as AskedResult;
	if (!r.answers || typeof r.answers !== 'object') return [];
	const labels = new Map<unknown, Set<string>>();
	for (const q of Array.isArray(r.questions) ? r.questions : []) {
		const set = new Set<string>();
		for (const o of Array.isArray(q?.options) ? q.options : []) if (typeof o?.label === 'string') set.add(o.label);
		labels.set(q?.question, set);
	}
	const out: string[] = [];
	for (const [question, answer] of Object.entries(r.answers)) {
		const options = labels.get(question) ?? new Set<string>();
		let whole: string;
		let parts: string[];
		if (Array.isArray(answer)) {
			parts = answer.map(x => String(x).trim()).filter(Boolean);
			whole = parts.join(', ');
		} else {
			whole = typeof answer === 'string' ? answer.trim() : '';
			parts = whole.split(',').map(x => x.trim());
		}
		if (whole && !options.has(whole) && !parts.every(x => options.has(x))) {
			const own = parts.some(x => options.has(x)) ? parts.filter(x => x && !options.has(x)) : [whole];
			out.push(own.join(', '));
		}
		const notes = r.annotations?.[question]?.notes;
		if (typeof notes === 'string' && notes.trim()) out.push(notes.trim());
	}
	return out;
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
	// The last reply with text, kept as the raw line and parsed only when a kept message needs it.
	let lastAssistantLine = '';
	let lastAssistantText: string | null = '';
	const context = () => {
		if (lastAssistantText === null) {
			const rec = parseLine(lastAssistantLine);
			lastAssistantText = rec ? textOf(rec.message?.content).text : '';
		}
		return { context: assistantContext(lastAssistantText), reply: lastAssistantText };
	};

	const push = (at: number, day: string, rawText: string, hasImageHint: boolean) => {
		const cleaned = cleanUserText(rawText, ctx.skipPrefixes);
		const hasImage = cleaned.hasImage || hasImageHint;
		if (!cleaned.text && !hasImage) return;
		const text = hasImage ? `${cleaned.text} ${IMAGE_NOTE}`.trim() : cleaned.text;
		out.push({ source: 'claude', at, day, time: clockTime(at, ctx.zone), sessionId: info.sessionId, sessionTitle: '', text, ...context(), hasImage, cut: cleaned.cut });
	};

	for await (const line of lines) {
		// Most of a log by size is long records that are not typed words: request snapshots, tool output, file writes.
		// Their kind shows in the first keys, so only the head is searched; a typed message with a screenshot is the one long line kept.
		if (line.length > LONG_LINE) {
			const head = line.slice(0, HEAD);
			if (!USER.test(head) || isOtherToolOutput(head)) continue;
		}
		if (!WANTED.some(w => line.includes(w))) continue;
		if (line.includes('"custom-title"')) {
			const rec = parseLine(line);
			if (rec?.type === 'custom-title') { title = rec.customTitle || rec.title || title; continue; }
		}
		if (line.includes('"isSidechain":true')) continue;
		if (ASSISTANT.test(line)) {
			// Only replies with prose are context; tool calls and thinking alone are not.
			if (line.includes('"type":"text"')) { lastAssistantLine = line; lastAssistantText = null; }
			continue;
		}
		// Tool output is stored as a user record; it is most of the log by size and never typed,
		// except an answered question box, whose typed words are taken below.
		if (isOtherToolOutput(line)) continue;
		// Settle the day from the timestamp text before paying for JSON.parse.
		const at = lineTime(line);
		if (at === null) continue;
		const day = diaryDay(at, ctx.zone, ctx.dayStartHour);
		const isUser = USER.test(line);
		if (isUser || line.includes('"queued_command"')) {
			if (isUser && !line.includes('"isMeta":true')) daysInFile.add(day);
			if (!ctx.days.has(day)) continue;
		}
		const rec = parseLine(withoutImageData(line));
		if (!rec) continue;
		if (rec.isSidechain) continue;
		if (rec.type === 'attachment') {
			const a = rec.attachment;
			if (!a || a.type !== 'queued_command' || rec.isMeta) continue;
			if (a.commandMode && a.commandMode !== 'prompt') continue;
			const kind = a.origin?.kind;
			if (kind && kind !== 'human') continue;
			if (typeof a.prompt === 'string') { daysInFile.add(day); push(at, day, a.prompt, false); }
			continue;
		}
		if (rec.type !== 'user' || rec.isMeta || rec.isCompactSummary) continue;
		const { text, hasImage, toolResult } = textOf(rec.message?.content);
		const recAt = parseIso(rec.timestamp) ?? at;
		if (toolResult) {
			const typed = askedAnswers(rec.toolUseResult);
			if (typed.length) push(recAt, diaryDay(recAt, ctx.zone, ctx.dayStartHour), typed.join('\n'), false);
			continue;
		}
		push(recAt, diaryDay(recAt, ctx.zone, ctx.dayStartHour), text, hasImage);
	}
	for (const u of out) u.sessionTitle = title;
	return { utterances: out, daysInFile, title };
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

/** Logs smaller than this are read whole. */
export const SEEK_MIN_BYTES = 8 << 20;
const PROBE_BYTES = 256 << 10;
/** Read from a little before the found spot, so the reply before the day's first message is still there. */
const SEEK_MARGIN = 1 << 20;

/** The time of the first whole record that has one, from `position` on; null when the window holds none. */
function timeNear(file: string, position: number): number | null {
	const text = bytesToText(readFileRange(file, position, PROBE_BYTES));
	let from = position === 0 ? 0 : text.indexOf('\n') + 1;
	while (from > 0 || position === 0) {
		const end = text.indexOf('\n', from);
		if (end === -1) return null;
		const at = lineTime(text.slice(from, end));
		if (at !== null) return at;
		from = end + 1;
	}
	return null;
}

/**
 * Where to start reading a long log for records from `earliest` on. Sessions append in time order, so a
 * binary search on byte offsets skips the days before without reading them. 0 when unsure.
 */
export function seekOffset(file: string, size: number, earliest: number): number {
	if (size < SEEK_MIN_BYTES) return 0;
	let lo = 0;
	let hi = size;
	while (hi - lo > PROBE_BYTES * 4) {
		const mid = Math.floor((lo + hi) / 2);
		const at = timeNear(file, mid);
		if (at === null) break;
		if (at < earliest) lo = mid; else hi = mid;
	}
	return Math.max(0, lo - SEEK_MARGIN);
}

const TITLE_MARK = '{"type":"custom-title"';

/** Looking further back for a title costs more than an untitled conversation, which is named by its first words. */
const TITLE_LOOKBACK = 16 << 20;

/** The latest title set before byte `end`, read backwards a window at a time; empty when there is none close by. */
export function titleBefore(file: string, end: number): string {
	const overlap = 4_096;
	for (let stop = end; stop > 0 && end - stop < TITLE_LOOKBACK; stop -= PROBE_BYTES) {
		const from = Math.max(0, stop - PROBE_BYTES);
		const text = bytesToText(readFileRange(file, from, Math.min(end, stop + overlap) - from));
		for (let at = text.lastIndexOf(TITLE_MARK); at !== -1; at = at > 0 ? text.lastIndexOf(TITLE_MARK, at - 1) : -1) {
			const close = text.indexOf('\n', at);
			const rec = parseLine(close === -1 ? text.slice(at) : text.slice(at, close));
			const title = rec?.customTitle || rec?.title;
			if (title) return title;
		}
	}
	return '';
}

/** The latest title anywhere before byte `end`, however far back, letting the window paint in between. */
async function anyTitleBefore(file: string, end: number): Promise<string> {
	// Each stretch overlaps the one after it, so a title record cut in two by a boundary is still read whole.
	for (let stop = end; stop > 0; stop -= TITLE_LOOKBACK - PROBE_BYTES) {
		const title = titleBefore(file, stop + PROBE_BYTES);
		if (title) return title;
		await yieldToUi();
	}
	return '';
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
	let errors = 0;
	const unreadable = () => { errors++; };
	if (!isDirectory(root, unreadable)) return { utterances: [], report: { source: 'claude', status: errors ? 'error' : 'missing', files: 0, entries: 0 } };
	const earliest = Math.min(...Array.from(ctx.days, d => dayRange(d, ctx.zone, ctx.dayStartHour)[0]));
	const utterances: Utterance[] = [];
	let files = 0;
	for (const project of listDir(root, unreadable)) {
		const dir = path.join(root, project);
		if (!isDirectory(dir, unreadable)) continue;
		for (const name of listDir(dir, unreadable)) {
			if (!name.endsWith('.jsonl')) continue;
			const file = path.join(dir, name);
			const stat = statOrNull(file, unreadable);
			if (!stat) continue;
			// A log is appended as the session runs, so a file untouched since before the day began cannot hold that day.
			if (stat.mtime < earliest) continue;
			if (unchangedAndIrrelevant(cache.get(file), stat.mtime, stat.size, ctx.days)) continue;
			files++;
			await yieldToUi();
			try {
				const start = seekOffset(file, stat.size, earliest);
				const parsed = await parseClaudeLines(readLines(file, start), { sessionId: name.replace(/\.jsonl$/, ''), projectLabel: projectLabel(project) }, ctx);
				// The title may sit in the part skipped: look back from the start for the latest one.
				const search = ctx.needTitles && parsed.utterances.length ? anyTitleBefore : titleBefore;
				const title = parsed.title || (start > 0 ? await search(file, start) : '');
				for (const u of parsed.utterances) u.sessionTitle = title;
				utterances.push(...parsed.utterances);
				cache.set(file, { mtime: stat.mtime, size: stat.size, days: Array.from(parsed.daysInFile), partial: start > 0 || undefined });
			} catch {
				errors++;
			}
		}
	}
	const status = errors && !utterances.length ? 'error' : utterances.length ? 'ok' : 'empty';
	return { utterances, report: { source: 'claude', status, files, entries: utterances.length, failed: errors || undefined } };
}

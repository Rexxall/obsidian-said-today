import { IMAGE_NOTE, assistantContext, cleanUserText } from '../clean';
import { addDays, clockTime, diaryDay, parseIso } from '../days';
import { ParseContext, SourceReport, Utterance } from '../types';
import { FileCache, NO_CACHE, unchangedAndIrrelevant } from './cache';
import { bytesToText, isDirectory, listDir, path, readFileBytes, readFilePrefix, readFileText, readLines, statOrNull, yieldToUi } from './fsutil';
import { PEEK_BYTES, zstdDecompressText, zstdLines, zstdPeekText } from './zstd';

/** Sessions are filed by start date; a long one can run on for days. */
export const CODEX_LOOKBACK_DAYS = 14;

interface CodexContent { type?: string; text?: string }
interface CodexLine {
	timestamp?: string;
	type?: string;
	payload?: { type?: string; role?: string; content?: CodexContent[]; thread_source?: string; source?: unknown; originator?: string; id?: string; cwd?: string };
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
		// `codex exec` runs are started by scripts and other agents; their prompts are briefs, not typed words.
		if (p.source === 'exec' || p.originator === 'codex_exec') return { accepted: false, id: '', title: '' };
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

const USER_ROLE = /"role":\s?"user"/;
const TIMESTAMP = /"timestamp":\s?"([^"]{10,40})"/;

/** Reads a rollout log one line at a time. Only threads the user opened are kept. */
export class CodexParser {
	readonly utterances: Utterance[] = [];
	readonly daysInFile = new Set<string>();
	/** Null until the first line is seen; false once the thread turns out not to be the user's. */
	accepted: boolean | null = null;
	private sessionId: string;
	private title = '';
	private lastAssistantLine = '';
	private lastAssistantText: string | null = '';

	constructor(fileLabel: string, private ctx: ParseContext) {
		this.sessionId = fileLabel;
	}

	/** Takes one line; false when the rest of the file need not be read. */
	feed(line: string): boolean {
		if (this.accepted === null) {
			if (!line.trim()) return true;
			const meta = codexMeta(line);
			this.accepted = !!meta && meta.accepted;
			if (meta?.id) this.sessionId = meta.id;
			return this.accepted;
		}
		if (!ROLE_MARKERS.some(m => line.includes(m))) return true;
		if (!USER_ROLE.test(line)) {
			if (line.includes('"output_text"')) { this.lastAssistantLine = line; this.lastAssistantText = null; }
			return true;
		}
		// Settle the day from the timestamp text before paying for JSON.parse.
		const stamp = TIMESTAMP.exec(line);
		const at = stamp ? parseIso(stamp[1]) : null;
		if (at === null) return true;
		const day = diaryDay(at, this.ctx.zone, this.ctx.dayStartHour);
		if (!line.includes('"response_item"')) return true;
		this.daysInFile.add(day);
		if (!this.ctx.days.has(day)) return true;
		const rec = parseCodexLine(line);
		if (!rec || rec.type !== 'response_item' || !rec.payload || rec.payload.type !== 'message' || rec.payload.role !== 'user') return true;
		const cleaned = cleanUserText(joinText(rec.payload.content, 'input_text'), this.ctx.skipPrefixes);
		if (!cleaned.text && !cleaned.hasImage) return true;
		const body = cleaned.hasImage ? `${cleaned.text} ${IMAGE_NOTE}`.trim() : cleaned.text;
		this.utterances.push({ source: 'codex', at, day, time: clockTime(at, this.ctx.zone), sessionId: this.sessionId, sessionTitle: this.title, text: body, context: assistantContext(this.assistantText()), reply: this.assistantText(), hasImage: cleaned.hasImage, cut: cleaned.cut });
		return true;
	}

	result(): ParsedCodex {
		if (!this.accepted) return { accepted: false, utterances: [], daysInFile: new Set() };
		return { accepted: true, utterances: this.utterances, daysInFile: this.daysInFile };
	}

	private assistantText(): string {
		if (this.lastAssistantText === null) {
			const rec = parseCodexLine(this.lastAssistantLine);
			const p = rec?.payload;
			this.lastAssistantText = rec?.type === 'response_item' && p?.type === 'message' && p.role === 'assistant' ? joinText(p.content, 'output_text') : '';
		}
		return this.lastAssistantText;
	}
}

function parseCodexLine(line: string): CodexLine | null {
	try {
		const rec = JSON.parse(line) as unknown;
		return rec && typeof rec === 'object' ? rec : null;
	} catch {
		return null;
	}
}

/** Parses one rollout log already in memory. */
export function parseCodexText(text: string, fileLabel: string, ctx: ParseContext): ParsedCodex {
	const parser = new CodexParser(fileLabel, ctx);
	for (const line of text.split('\n')) if (!parser.feed(line)) break;
	return parser.result();
}

/** Parses one rollout log from a stream of lines, stopping early for threads that are not the user's. */
export async function parseCodexLines(lines: AsyncIterable<string>, fileLabel: string, ctx: ParseContext): Promise<ParsedCodex> {
	const parser = new CodexParser(fileLabel, ctx);
	for await (const line of lines) if (!parser.feed(line)) break;
	return parser.result();
}

const isRollout = (name: string) => /^rollout-.*\.jsonl(\.zst)?$/.test(name);

/** The log files that could hold the given days: those days' folders plus the look-back window. */
export function codexCandidateFiles(root: string, days: Set<string>, onUnreadable?: () => void): string[] {
	const sorted = Array.from(days).sort();
	if (!sorted.length) return [];
	const out = new Set<string>();
	const sessions = path.join(root, 'sessions');
	const archived = path.join(root, 'archived_sessions');
	const archivedNames = isDirectory(archived, onUnreadable) ? listDir(archived, onUnreadable).filter(isRollout) : [];
	const last = sorted[sorted.length - 1];
	// Reported once for the whole tree: a folder that cannot be opened fails for every day below it.
	let blocked = false;
	const unreadable = () => { if (!blocked) onUnreadable?.(); blocked = true; };
	for (let day = sorted[0]; day <= last; day = addDays(day, 1)) {
		for (let back = 0; back <= CODEX_LOOKBACK_DAYS; back++) {
			const d = addDays(day, -back);
			const dir = path.join(sessions, d.slice(0, 4), d.slice(5, 7), d.slice(8, 10));
			for (const name of listDir(dir, unreadable)) if (isRollout(name)) out.add(path.join(dir, name));
			for (const name of archivedNames) if (name.startsWith(`rollout-${d}T`)) out.add(path.join(archived, name));
		}
	}
	return Array.from(out);
}

export function readCodexFile(file: string): string {
	if (file.endsWith('.zst')) return zstdDecompressText(readFileBytes(file));
	return readFileText(file);
}

/** A log's lines, decompressed on the fly when it is a .zst, never held whole in memory. */
export function codexLines(file: string): AsyncGenerator<string> {
	return file.endsWith('.zst') ? zstdLines(file) : readLines(file);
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
	let errors = 0;
	const unreadable = () => { errors++; };
	const hasSessions = isDirectory(path.join(root, 'sessions'), unreadable);
	if (!hasSessions && !isDirectory(path.join(root, 'archived_sessions'))) {
		return { utterances: [], report: { source: 'codex', status: errors ? 'error' : 'missing', files: 0, entries: 0 } };
	}
	const utterances: Utterance[] = [];
	let files = 0;
	for (const file of codexCandidateFiles(root, ctx.days, unreadable)) {
		const stat = statOrNull(file, unreadable);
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
			const parsed = await parseCodexLines(codexLines(file), path.basename(file).replace(/\.jsonl(\.zst)?$/, ''), ctx);
			utterances.push(...parsed.utterances);
			cache.set(file, { mtime: stat.mtime, size: stat.size, days: Array.from(parsed.daysInFile) });
		} catch {
			errors++;
		}
	}
	const status = errors && !utterances.length ? 'error' : utterances.length ? 'ok' : 'empty';
	return { utterances, report: { source: 'codex', status, files, entries: utterances.length, failed: errors || undefined } };
}

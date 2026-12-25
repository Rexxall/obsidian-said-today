import { IMAGE_NOTE, assistantContext, cleanUserText } from '../clean';
import { clockTime, diaryDay } from '../days';
import { ParseContext, SourceReport, Utterance } from '../types';
import { bytesToText, isDirectory, isFile, listDir, path, readFileText } from './fsutil';
import { listZip, readZipEntry } from './zip';

interface GptMessage {
	id?: string;
	author?: { role?: string };
	create_time?: number | null;
	content?: { content_type?: string; parts?: unknown[] };
	metadata?: { is_visually_hidden_from_conversation?: boolean };
}
interface GptNode { id?: string; message?: GptMessage | null; parent?: string | null }
interface GptConversation { id?: string; conversation_id?: string; title?: string; mapping?: Record<string, GptNode> }

function partsText(m: GptMessage | null | undefined): { text: string; hasImage: boolean } {
	const parts = m?.content?.parts;
	if (!Array.isArray(parts)) return { text: '', hasImage: false };
	const texts: string[] = [];
	let hasImage = false;
	for (const p of parts) {
		if (typeof p === 'string') texts.push(p);
		else if (p && typeof p === 'object') {
			const obj = p as { content_type?: unknown; asset_pointer?: unknown };
			const ct = typeof obj.content_type === 'string' ? obj.content_type : '';
			if (ct.includes('image') || typeof obj.asset_pointer === 'string') hasImage = true;
		}
	}
	return { text: texts.join('\n'), hasImage };
}

/** Walks up the tree to what the assistant said right before this message. */
function previousAssistant(mapping: Record<string, GptNode>, node: GptNode): string {
	let parent = node.parent;
	for (let hops = 0; parent && mapping[parent] && hops < 50; hops++) {
		const pm = mapping[parent].message;
		const role = pm?.author?.role;
		if (role === 'assistant') {
			const { text } = partsText(pm);
			if (text.trim()) return text;
		} else if (role === 'user') {
			return '';
		}
		parent = mapping[parent].parent;
	}
	return '';
}

/**
 * Parses the `conversations*.json` of an official ChatGPT export. Only messages the
 * user wrote are kept; `seen` carries message ids across several exports.
 */
export function parseChatgptConversations(data: unknown, ctx: ParseContext, seen: Set<string>): { utterances: Utterance[]; daysInFile: Set<string> } {
	const utterances: Utterance[] = [];
	const daysInFile = new Set<string>();
	if (!Array.isArray(data)) return { utterances, daysInFile };
	for (const conv of data as GptConversation[]) {
		const mapping = conv?.mapping;
		if (!mapping || typeof mapping !== 'object') continue;
		const sessionId = conv.conversation_id || conv.id || '';
		const title = (conv.title || '').trim() || 'ChatGPT';
		for (const node of Object.values(mapping)) {
			const m = node?.message;
			if (!m || m.author?.role !== 'user' || typeof m.create_time !== 'number') continue;
			if (m.metadata?.is_visually_hidden_from_conversation) continue;
			const at = Math.round(m.create_time * 1000);
			const day = diaryDay(at, ctx.zone, ctx.dayStartHour);
			daysInFile.add(day);
			if (!ctx.days.has(day)) continue;
			const id = m.id || `${sessionId}:${at}`;
			if (seen.has(id)) continue;
			seen.add(id);
			const { text, hasImage } = partsText(m);
			const cleaned = cleanUserText(text, ctx.skipPrefixes);
			const anyImage = cleaned.hasImage || hasImage;
			if (!cleaned.text && !anyImage) continue;
			const body = anyImage ? `${cleaned.text} ${IMAGE_NOTE}`.trim() : cleaned.text;
			utterances.push({ source: 'chatgpt', at, day, time: clockTime(at, ctx.zone), sessionId, sessionTitle: title, text: body, context: assistantContext(previousAssistant(mapping, node)), hasImage: anyImage, cut: cleaned.cut });
		}
	}
	return { utterances, daysInFile };
}

/** One export: a ZIP, or a folder it was extracted to. */
export interface ChatgptExport {
	label: string;
	email: string;
	conversationFiles: string[];
	read: (name: string) => string;
}

const isConversationsFile = (name: string) => /^conversations(-\d+)?\.json$/.test(path.basename(name));

function exportFromFolder(dir: string): ChatgptExport | null {
	const names = listDir(dir);
	const conversationFiles = names.filter(isConversationsFile).sort();
	if (!conversationFiles.length) return null;
	const read = (name: string) => readFileText(path.join(dir, name));
	return { label: path.basename(dir), email: emailOf(() => read('user.json'), names.includes('user.json')), conversationFiles, read };
}

function exportFromZip(file: string): ChatgptExport | null {
	let entries;
	try {
		entries = listZip(file);
	} catch {
		return null;
	}
	const byName = new Map(entries.map(e => [e.name, e]));
	const conversationFiles = entries.map(e => e.name).filter(n => !n.includes('/') && isConversationsFile(n)).sort();
	if (!conversationFiles.length) return null;
	const read = (name: string) => {
		const entry = byName.get(name);
		if (!entry) throw new Error(`${name} is not in ${file}`);
		return bytesToText(readZipEntry(file, entry));
	};
	return { label: path.basename(file), email: emailOf(() => read('user.json'), byName.has('user.json')), conversationFiles, read };
}

function emailOf(read: () => string, present: boolean): string {
	if (!present) return '';
	try {
		const user = JSON.parse(read()) as { email?: unknown };
		return typeof user.email === 'string' ? user.email.trim().toLowerCase() : '';
	} catch {
		return '';
	}
}

/** Exports found in a folder: ZIP files and extracted folders directly inside it, plus the folder itself. */
export function findChatgptExports(folder: string): ChatgptExport[] {
	if (!isDirectory(folder)) return [];
	const out: ChatgptExport[] = [];
	const self = exportFromFolder(folder);
	if (self) out.push(self);
	for (const name of listDir(folder)) {
		if (name.startsWith('.')) continue;
		const full = path.join(folder, name);
		if (isDirectory(full)) {
			const e = exportFromFolder(full);
			if (e) out.push(e);
		} else if (name.toLowerCase().endsWith('.zip') && isFile(full)) {
			const e = exportFromZip(full);
			if (e) out.push(e);
		}
	}
	return out;
}

export interface ChatgptProbe { exists: boolean; exports: number; accounts: string[] }

export function probeChatgpt(folder: string): ChatgptProbe {
	if (!isDirectory(folder)) return { exists: false, exports: 0, accounts: [] };
	const exports = findChatgptExports(folder);
	return { exists: true, exports: exports.length, accounts: Array.from(new Set(exports.map(e => e.email).filter(Boolean))).sort() };
}

/** `account` empty: all exports when they belong to one account, none when several accounts are mixed. */
export function readChatgpt(folder: string, account: string, ctx: ParseContext): { utterances: Utterance[]; report: SourceReport; accounts: string[] } {
	if (!isDirectory(folder)) return { utterances: [], report: { source: 'chatgpt', status: 'missing', files: 0, entries: 0 }, accounts: [] };
	const exports = findChatgptExports(folder);
	const accounts = Array.from(new Set(exports.map(e => e.email).filter(Boolean))).sort();
	const wanted = account.trim().toLowerCase();
	let chosen = exports;
	if (wanted) chosen = exports.filter(e => e.email === wanted);
	else if (accounts.length > 1) return { utterances: [], report: { source: 'chatgpt', status: 'no-account', files: 0, entries: 0, detail: 'several accounts found; choose one in settings' }, accounts };
	if (!exports.length) return { utterances: [], report: { source: 'chatgpt', status: 'empty', files: 0, entries: 0, detail: 'no export found in the folder' }, accounts };
	const seen = new Set<string>();
	const utterances: Utterance[] = [];
	let errors = 0;
	for (const exp of chosen) {
		for (const name of exp.conversationFiles) {
			try {
				utterances.push(...parseChatgptConversations(JSON.parse(exp.read(name)), ctx, seen).utterances);
			} catch {
				errors++;
			}
		}
	}
	const status = errors && !utterances.length ? 'error' : utterances.length ? 'ok' : 'empty';
	return { utterances, report: { source: 'chatgpt', status, files: chosen.length, entries: utterances.length, detail: errors ? `${errors} file(s) could not be read` : undefined }, accounts };
}

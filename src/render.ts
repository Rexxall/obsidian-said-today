import { DayDraft, Entry, SOURCE_LABEL, SourceReport } from './types';

export const START_MARK = '<!-- said-today:start -->';
export const END_MARK = '<!-- said-today:end -->';

export type Layout = 'grouped' | 'timeline';
export type QuoteStyle = 'auto' | 'none' | 'corner' | 'curly';

export interface RenderOptions {
	/** A heading line placed inside the block, e.g. `## Said today`; empty when the block sits under the user's own heading. */
	ownHeading: string;
	includeContext: boolean;
	maxPerDay: number;
	/** One foldable callout per conversation, or one flat list in time order. */
	layout: Layout;
	/** Grouped layout: conversations start folded. */
	folded: boolean;
	/** A quiet line counting apps, conversations and messages. */
	overview: boolean;
	/** Opening and closing marks around your words; both empty for none. */
	quotes: [string, string];
}

const tidy = (s: string) => s.replace(/[\r\n|]+/g, ' ').replace(/\s+/g, ' ').trim();

const QUOTE_MARKS: Record<Exclude<QuoteStyle, 'auto'>, [string, string]> = {
	none: ['', ''],
	corner: ['「', '」'],
	curly: ['“', '”'],
};

/** Corner brackets for Chinese, Japanese and Korean interfaces, nothing otherwise. */
export function resolveQuotes(style: QuoteStyle, language: string): [string, string] {
	if (style !== 'auto') return QUOTE_MARKS[style];
	return /^(zh|ja|ko)\b/i.test(language) ? QUOTE_MARKS.corner : QUOTE_MARKS.none;
}

export function reportReason(r: SourceReport): string {
	switch (r.status) {
		case 'missing': return 'folder not found';
		case 'empty': return r.detail ?? 'nothing for this day';
		case 'error': return r.detail ?? 'could not be read';
		case 'no-account': return r.detail ?? 'choose an account';
		default: return '';
	}
}

/**
 * Whether the assistant's line before entry `index` is worth showing: not when the entry just above
 * carries the same one, and not when an earlier entry of the same session already showed it
 * (the assistant said nothing new in between).
 */
export function showContext(entries: Entry[], index: number): boolean {
	const e = entries[index];
	if (!e.contextShown) return false;
	if (index > 0 && entries[index - 1].contextShown === e.contextShown) return false;
	return !entries.slice(0, index).some(p => p.sessionId === e.sessionId && p.source === e.source && p.contextShown === e.contextShown);
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const when = (e: Entry) => e.nextDay ? `**${e.time}** (next day)` : `**${e.time}**`;
const said = (e: Entry, q: [string, string]) => `${q[0]}${e.shown}${q[1]}`;

/** `3 apps · 5 conversations · 11 messages`, in italics. */
export function overviewLine(entries: Entry[]): string {
	const apps = new Set(entries.map(e => e.source)).size;
	const conversations = new Set(entries.map(e => `${e.source}\n${e.sessionId}`)).size;
	return `*${plural(apps, 'app')} · ${plural(conversations, 'conversation')} · ${plural(entries.length, 'message')}*`;
}

export interface Conversation {
	source: Entry['source'];
	sessionId: string;
	title: string;
	entries: Entry[];
}

/** Entries of one day by conversation, in the order the conversations were first spoken to. */
export function groupByConversation(entries: Entry[]): Conversation[] {
	const groups = new Map<string, Conversation>();
	for (const e of entries) {
		const key = `${e.source}\n${e.sessionId}`;
		const group = groups.get(key);
		if (group) group.entries.push(e);
		else groups.set(key, { source: e.source, sessionId: e.sessionId, title: tidy(e.sessionTitle) || 'Untitled', entries: [e] });
	}
	return Array.from(groups.values());
}

/** `Garden plan · Claude Code · 10:00 – 10:05`; the span ends with "(next day)" when it crosses midnight. */
export function conversationTitle(c: Conversation): string {
	const first = c.entries[0];
	const last = c.entries[c.entries.length - 1];
	let span = first.time;
	if (c.entries.length > 1 && last.time !== first.time) span += ` – ${last.time}`;
	if (last.nextDay) span += ' (next day)';
	return `${c.title} · ${SOURCE_LABEL[c.source]} · ${span}`;
}

/** One foldable quote callout; the assistant's line, when shown, sits above the words that answered it, in the same item. */
export function conversationLines(c: Conversation, opts: RenderOptions): string[] {
	const lines = [`> [!quote]${opts.folded ? '-' : '+'} ${conversationTitle(c)}`];
	c.entries.forEach((e, i) => {
		if (opts.includeContext && showContext(c.entries, i)) {
			lines.push(`> - *${SOURCE_LABEL[e.source]}: ${tidy(e.contextShown)}*`, `>   ${when(e)} ${said(e, opts.quotes)}`);
		} else {
			lines.push(`> - ${when(e)} ${said(e, opts.quotes)}`);
		}
	});
	return lines;
}

/** Timeline layout: the assistant's line as its own item above the words that answered it. */
export function contextLine(e: Entry): string {
	return `- *${SOURCE_LABEL[e.source]} said: ${tidy(e.contextShown)}*`;
}

export function entryLine(e: Entry, quotes: [string, string] = ['', '']): string {
	return `- ${when(e)} · ${SOURCE_LABEL[e.source]} · ${tidy(e.sessionTitle) || '—'} — ${said(e, quotes)}`;
}

/** The whole block between the markers, markers included. */
export function renderBlock(draft: DayDraft, opts: RenderOptions): string {
	const lines: string[] = [START_MARK];
	if (opts.ownHeading) lines.push(opts.ownHeading, '');
	if (!draft.entries.length) lines.push('*Nothing you said was found for this day.*');
	else if (opts.overview) lines.push(overviewLine(draft.entries), '');
	if (opts.layout === 'grouped') {
		groupByConversation(draft.entries).forEach((c, i) => {
			if (i > 0) lines.push('');
			lines.push(...conversationLines(c, opts));
		});
	} else {
		draft.entries.forEach((e, i) => {
			if (opts.includeContext && showContext(draft.entries, i)) lines.push(contextLine(e));
			lines.push(entryLine(e, opts.quotes));
		});
	}
	if (draft.omitted > 0) lines.push('', `*…and ${draft.omitted} more not shown (limit ${opts.maxPerDay} a day).*`);
	const missing = draft.reports.filter(r => r.status !== 'ok' && r.status !== 'off').map(r => `${SOURCE_LABEL[r.source]} (${reportReason(r)})`);
	if (missing.length) lines.push('', `*Not read: ${missing.join('; ')}.*`);
	lines.push(END_MARK);
	return lines.join('\n');
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Heading text without leading hashes, and the level to use when it has to be created. */
export function parseHeading(setting: string): { text: string; level: number } {
	const m = /^\s*(#{1,6})\s+(.*\S)\s*$/.exec(setting);
	if (m) return { text: m[2], level: m[1].length };
	return { text: setting.trim(), level: 2 };
}

/**
 * Puts the block into a note. Between existing markers it replaces only that span;
 * otherwise under the chosen heading (created at the end when missing), or at the end.
 */
export function applyBlock(note: string, block: string, headingSetting: string): string {
	const start = note.indexOf(START_MARK);
	const end = note.indexOf(END_MARK, start === -1 ? 0 : start);
	if (start !== -1 && end !== -1 && end > start) {
		return note.slice(0, start) + block + note.slice(end + END_MARK.length);
	}
	const heading = parseHeading(headingSetting);
	const base = note.replace(/\s+$/, '');
	if (!heading.text) return `${base ? `${base}\n\n` : ''}${block}\n`;
	const lines = note.split('\n');
	const headingRe = new RegExp(`^(#{1,6})\\s+${escapeRe(heading.text)}\\s*$`);
	const index = lines.findIndex(l => headingRe.test(l));
	if (index === -1) return `${base ? `${base}\n\n` : ''}${'#'.repeat(heading.level)} ${heading.text}\n\n${block}\n`;
	const level = (headingRe.exec(lines[index]) as RegExpExecArray)[1].length;
	let sectionEnd = lines.length;
	for (let i = index + 1; i < lines.length; i++) {
		const m = /^(#{1,6})\s/.exec(lines[i]);
		if (m && m[1].length <= level) { sectionEnd = i; break; }
	}
	const after = lines.slice(sectionEnd);
	while (sectionEnd > index + 1 && !lines[sectionEnd - 1].trim()) sectionEnd--;
	const before = lines.slice(0, sectionEnd);
	const blockLines = ['', ...block.split('\n')];
	if (after.length && after[0].trim()) blockLines.push('');
	return [...before, ...blockLines, ...after].join('\n');
}

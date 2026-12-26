import { ConversationSummary, DayDraft, Entry, SOURCE_LABEL, SourceReport } from './types';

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
	/** The index at the top: every conversation of the day, numbered, with its span and message count. */
	overview: boolean;
	/** When the index is off: one italic line counting apps, conversations and messages. */
	countLine?: boolean;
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

/** Sources that could not be read, or not whole; one that was read and had nothing for the day is not listed. */
export const unread = (r: SourceReport): boolean => !!r.failed || r.status === 'missing' || r.status === 'error' || r.status === 'no-account';

export function reportReason(r: SourceReport): string {
	if (r.failed) return `${r.failed} file(s) could not be read`;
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
const when = (e: Entry, markNextDay = true) => e.nextDay && markNextDay ? `**${e.time}** (next day)` : `**${e.time}**`;
const said = (e: Entry, q: [string, string]) => `${q[0]}${escapeBody(e.shown)}${q[1]}`;

const TRAILING_PUNCTUATION = /[\s.,;:，、。；：]+$/;

/**
 * Keeps your words as typed but stops them from acting on the vault: `[[…]]` would create a link,
 * `#word` a tag, `<tag>` raw HTML. Emphasis and code you typed yourself still render.
 */
export function escapeBody(text: string): string {
	return text
		.replace(/\[\[/g, '\\[\\[')
		.replace(/(^|\s)#(?=[^\s\d#])/g, '$1\\#')
		// Backslashes you typed right before it are doubled, so they cannot cancel the one that stops the HTML.
		.replace(/(\\*)<(?=[A-Za-z/!])/g, (_m, slashes: string) => `${slashes}${slashes}\\<`);
}

/**
 * For the preview only: an image link to a remote address becomes plain text, so opening a preview never makes a
 * request (Obsidian would load the image as soon as it renders). The note itself is written unchanged.
 */
export function withoutRemoteImages(markdown: string): string {
	// Every "![" becomes "&#33;[", inline code included: no form of image embed survives (inline, by reference, after
	// backslashes or stray backticks). In code it then reads "&#33;[" in the preview only.
	return markdown.replace(/!\[/g, '&#33;[');
}

/** The markers with nothing but blank lines between them. */
export function isEmptyBlock(block: string): boolean {
	return block.replace(START_MARK, '').replace(END_MARK, '').trim() === '';
}

/** A conversation title sits inside Markdown the plugin wrote, so every marker in it is escaped. */
export function escapeTitle(text: string): string {
	return text.replace(/[\\*_`[\]#<~]/g, '\\$&');
}

/** At most 60 characters, cut at a word boundary when there is one; Claude Code's own titles can run much longer. */
export function clipTitle(text: string): string {
	const chars = Array.from(text);
	if (chars.length <= 60) return text;
	const head = chars.slice(0, 60).join('');
	const space = head.lastIndexOf(' ');
	return `${(space > 30 ? head.slice(0, space) : head).replace(TRAILING_PUNCTUATION, '')}…`;
}

/** The name a conversation shows: its own title, clipped, or its first words. Plain text, for the preview. */
export function plainTitle(e: Pick<Entry, 'sessionTitle' | 'shown'>): string {
	const own = tidy(e.sessionTitle);
	return own ? clipTitle(own) : fallbackTitle(e.shown);
}

/** The same name escaped, for Markdown the plugin writes. */
export function displayTitle(e: Pick<Entry, 'sessionTitle' | 'shown'>): string {
	return escapeTitle(plainTitle(e));
}

export interface Conversation {
	source: Entry['source'];
	sessionId: string;
	title: string;
	entries: Entry[];
}

export const conversationKey = (e: Pick<Entry, 'source' | 'sessionId'>) => `${e.source}\n${e.sessionId}`;

/** The first few words of what you said, for a conversation that was never named. */
export function fallbackTitle(text: string): string {
	const clean = tidy(text.replace(/\[image\]/g, '')).replace(TRAILING_PUNCTUATION, '');
	if (!clean) return 'Untitled conversation';
	const words = clean.split(' ');
	if (words.length > 6) return `${words.slice(0, 6).join(' ').replace(TRAILING_PUNCTUATION, '')}…`;
	const chars = Array.from(clean);
	const limit = words.length === 1 ? 24 : 48;
	return chars.length > limit ? `${chars.slice(0, limit).join('').replace(TRAILING_PUNCTUATION, '')}…` : clean;
}

/** Entries of one day by conversation, in the order the conversations were first spoken to. */
export function groupByConversation(entries: Entry[]): Conversation[] {
	const groups = new Map<string, Conversation>();
	for (const e of entries) {
		const key = conversationKey(e);
		const group = groups.get(key);
		if (group) group.entries.push(e);
		else groups.set(key, { source: e.source, sessionId: e.sessionId, title: displayTitle(e), entries: [e] });
	}
	return Array.from(groups.values());
}

/** `10:00 – 10:05`; ends with "(next day)" when the conversation crosses midnight. */
export function timeSpan(entries: Entry[]): string {
	const first = entries[0];
	const last = entries[entries.length - 1];
	return span(first.time, last.time, last.nextDay);
}

function span(first: string, last: string, lastNextDay: boolean): string {
	let text = first;
	if (last !== first) text += ` – ${last}`;
	if (lastNextDay) text += ' (next day)';
	return text;
}

/** `3 apps · 5 conversations · 11 messages`, in italics; with highlights, `10 of 163 messages`. */
export function overviewLine(entries: Entry[], total = entries.length): string {
	const apps = new Set(entries.map(e => e.source)).size;
	const conversations = new Set(entries.map(conversationKey)).size;
	const messages = total > entries.length ? `${entries.length} of ${plural(total, 'message')}` : plural(entries.length, 'message');
	return `*${plural(apps, 'app')} · ${plural(conversations, 'conversation')} · ${messages}*`;
}

export const summarySpan = (s: ConversationSummary): string => span(s.firstTime, s.lastTime, s.lastNextDay);

/**
 * The day's conversations: from the draft when it has them, otherwise from the listed entries
 * (drafts made before conversations were counted).
 */
export function daySummaries(draft: DayDraft): ConversationSummary[] {
	if (draft.conversations) return draft.conversations;
	return groupByConversation(draft.entries).map(c => {
		const first = c.entries[0];
		const last = c.entries[c.entries.length - 1];
		return { source: c.source, sessionId: c.sessionId, sessionTitle: first.sessionTitle, firstShown: first.shown, firstTime: first.time, lastTime: last.time, firstNextDay: first.nextDay, lastNextDay: last.nextDay, messages: c.entries.length };
	});
}

/**
 * The index at the top: one numbered line per conversation of the day, every one of them even when
 * only highlights are listed below, with its time span, app and how many messages you sent.
 */
export function indexLines(conversations: ConversationSummary[]): string[] {
	const messages = conversations.reduce((n, c) => n + c.messages, 0);
	const lines = [`> [!abstract|said-today index]+ ${plural(conversations.length, 'conversation')} · ${plural(messages, 'message')}`];
	conversations.forEach((c, i) => {
		lines.push(`> ${i + 1}. **${summarySpan(c)}** ${summaryTitle(c)} · *${SOURCE_LABEL[c.source]} · ${plural(c.messages, 'message')}*`);
	});
	return lines;
}

/** `Garden plan · *Claude Code · 10:00 – 10:05*`: the name first, the app and the span in italics after it. */
export function conversationTitle(c: Conversation, whole?: ConversationSummary): string {
	if (!whole) return `${c.title} · *${SOURCE_LABEL[c.source]} · ${timeSpan(c.entries)}*`;
	// Named and timed like its line in the index, from all its messages, not only the ones listed.
	return `${summaryTitle(whole)} · *${SOURCE_LABEL[c.source]} · ${summarySpan(whole)}*`;
}

const summaryTitle = (s: ConversationSummary) => displayTitle({ sessionTitle: s.sessionTitle, shown: s.firstShown });

/**
 * One foldable callout per conversation. Every item is something you said; the assistant's line, when kept,
 * is nested under the message it answered, so it reads as the reply in between. The callout carries
 * `said-today` and the source as callout metadata, which Obsidian ignores without the plugin's stylesheet.
 */
export function conversationLines(c: Conversation, opts: RenderOptions, whole?: ConversationSummary): string[] {
	const app = SOURCE_LABEL[c.source];
	const lines = [`> [!abstract|said-today ${c.source}]${opts.folded ? '-' : '+'} ${conversationTitle(c, whole)}`];
	const context = (i: number) => opts.includeContext && showContext(c.entries, i);
	const reply = (e: Entry) => `*${app}: ${escapeBody(tidy(e.contextShown))}*`;
	// A conversation held entirely after midnight says so once, in the title.
	const markEach = !c.entries.every(e => e.nextDay);
	if (context(0)) lines.push(`> - ${reply(c.entries[0])}`);
	c.entries.forEach((e, i) => {
		lines.push(`> - ${when(e, markEach)} ${said(e, opts.quotes)}`);
		if (i + 1 < c.entries.length && context(i + 1)) lines.push(`>     - ${reply(c.entries[i + 1])}`);
	});
	return lines;
}

/** Timeline layout: the assistant's line as its own item above the words that answered it. */
export function contextLine(e: Entry): string {
	return `- *${SOURCE_LABEL[e.source]} said: ${escapeBody(tidy(e.contextShown))}*`;
}

export function entryLine(e: Entry, quotes: [string, string] = ['', ''], title = displayTitle(e)): string {
	return `- ${when(e)} · ${SOURCE_LABEL[e.source]} · ${title} — ${said(e, quotes)}`;
}

/** The whole block between the markers, markers included. */
export function renderBlock(draft: DayDraft, opts: RenderOptions): string {
	const lines: string[] = [START_MARK];
	if (opts.ownHeading) lines.push(opts.ownHeading, '');
	const conversations = daySummaries(draft);
	// With the index off the block is written exactly as before the index existed: only listed entries count.
	if (!draft.entries.length && (!opts.overview || !conversations.length)) lines.push('*Nothing you said was found for this day.*');
	else if (opts.overview) lines.push(...indexLines(conversations), '');
	else if (opts.countLine) lines.push(overviewLine(draft.entries, draft.entries.length + (draft.picked ? draft.omitted : 0)), '');
	if (opts.layout === 'grouped') {
		const whole = new Map(conversations.map(c => [conversationKey(c), c]));
		groupByConversation(draft.entries).forEach((c, i) => {
			if (i > 0) lines.push('');
			lines.push(...conversationLines(c, opts, opts.overview ? whole.get(conversationKey(c)) : undefined));
		});
	} else {
		// With the index on, each line names its conversation as the index does; off, as before the index existed.
		const named = new Map(conversations.map(c => [conversationKey(c), summaryTitle(c)]));
		const titles = new Map(groupByConversation(draft.entries).map(c => [conversationKey(c), (opts.overview && named.get(conversationKey(c))) || c.title]));
		draft.entries.forEach((e, i) => {
			if (opts.includeContext && showContext(draft.entries, i)) lines.push(contextLine(e));
			lines.push(entryLine(e, opts.quotes, titles.get(conversationKey(e))));
		});
	}
	if (draft.omitted > 0) lines.push('', draft.picked ? `*Highlights only; ${draft.omitted} more not listed.*` : `*…and ${draft.omitted} more not shown (limit ${opts.maxPerDay} a day).*`);
	const missing = draft.reports.filter(unread).map(r => `${SOURCE_LABEL[r.source]} (${reportReason(r)})`);
	if (missing.length) lines.push('', `*Not read: ${missing.join('; ')}.*`);
	lines.push(END_MARK);
	return lines.join('\n');
}

interface SourceLines { messages: Map<string, number>; index: Map<string, number>; unclear: boolean }

/** What a section written by the plugin holds from one source: its message lines, and the message count of each conversation in the index. */
function sourceLines(block: string, source: SourceReport['source']): SourceLines {
	const label = SOURCE_LABEL[source];
	const found: SourceLines = { messages: new Map(), index: new Map(), unclear: false };
	let current = '';
	for (const line of block.split('\n')) {
		const callout = /^> \[!abstract\|said-today (\w+)\]/.exec(line);
		const index = /^> \d+\. (\*\*\d\d:\d\d).*?\*\* (.*) · \*(.+?) · (\d+) messages?\*$/.exec(line);
		if (callout) current = callout[1];
		else if (index) {
			// Known by the time it began and its name: the end of its span moves on as you say more.
			const key = `${index[1]} ${index[2]}`;
			if (index[3] === label) found.index.set(key, (found.index.get(key) ?? 0) + Number(index[4]));
		} else if (/^(?:> )?- \*\*\d\d:\d\d\*\* /.test(line)) {
			const own = line.startsWith('>') ? current === source : line.replace(/^- \S+ (?:\(next day\) )?· /, '').startsWith(`${label} · `);
			if (own) found.messages.set(line, (found.messages.get(line) ?? 0) + 1);
		// The assistant's own lines go with the message under them; anything else naming the source is a layout not known here.
		} else if (line.includes(label) && !/^(?:- |> - |> {5}- )\*/.test(line) && !line.startsWith('*Not read: ')) found.unclear = true;
	}
	return found;
}

/**
 * Whether writing `next` over the section `old` would lose something from these sources, which could not be read (whole)
 * this time. When it would not, the other sources can be brought up to date.
 */
export function losesMessages(old: string, next: string, sources: SourceReport['source'][]): boolean {
	return sources.some(source => {
		const was = sourceLines(old, source);
		const now = sourceLines(next, source);
		const fewer = (a: Map<string, number>, b: Map<string, number>) => Array.from(a).some(([key, n]) => (b.get(key) ?? 0) < n);
		return was.unclear || fewer(was.index, now.index) || fewer(was.messages, now.messages);
	});
}

/** What may stand before a marker or a code fence on its line: list marks and task boxes. */
const LIST_MARKS = String.raw`(?:(?:[-+*]|\d+[.)])\s+(?:\[.\]\s+)?)*`;
const FENCE = new RegExp(String.raw`^(\s*${LIST_MARKS})(${'`'}{3,}|~{3,})(.*)$`);
const MARKER_LEAD = new RegExp(String.raw`^[\s>]*${LIST_MARKS}`);
const markerLead = (line: string): number => (MARKER_LEAD.exec(line) as RegExpExecArray)[0].length;

/**
 * Where the section is: from a start marker to the first end marker after it, both at the start of a line, as the
 * plugin writes them (the end may also follow the start on the same line, as in a template). Markers quoted in a
 * sentence or shown in a code block are the user's text. A start marker with no end is not a section: with another
 * start further down, everything in between is the user's too.
 */
function blockRange(note: string): [number, number] | null {
	let start = -1;
	let fence = '';
	let indent = 0;
	let fences = 0;
	let at = 0;
	const fenced: Array<[number, number]> = [];
	for (const line of note.split('\n')) {
		const mark = FENCE.exec(line);
		if (mark) fences++;
		if (fence) {
			fenced.push([at, at + line.length]);
			if (mark && closesFence(mark, fence, indent)) fence = '';
		} else if (mark && !(mark[2][0] === '`' && mark[3].includes('`'))) {
			fence = mark[2];
			indent = mark[1].length;
		} else {
			const lead = markerLead(line);
			let rest = lead;
			if (line.startsWith(START_MARK, lead)) {
				start = at + lead;
				rest = lead + START_MARK.length;
				rest += line.slice(rest).length - line.slice(rest).trimStart().length;
			}
			if (start !== -1 && line.startsWith(END_MARK, rest)) return [start, at + rest + END_MARK.length];
		}
		at += line.length + 1;
	}
	return onlyPair(note, fenced, fences % 2 === 1);
}

/** The line right above `start` opens a code block and the line right below `end` closes it. */
function fillsCodeBlock(note: string, start: number, end: number): boolean {
	const before = note.slice(0, start).split('\n');
	const above = FENCE.exec(before[before.length - 2] ?? '');
	const below = FENCE.exec(note.slice(end).split('\n')[1] ?? '');
	return !!above && !!below && closesFence(below, above[2], above[1].length);
}

/** Inside a list item the closing fence is indented with the item's text. */
const closesFence = (mark: RegExpExecArray, fence: string, indent: number): boolean =>
	!mark[1].trim() && mark[1].length <= indent + 3 && mark[2][0] === fence[0] && mark[2].length >= fence.length && !mark[3].trim();

/**
 * The note's only pair of markers, when the rules above did not find it: it follows a code fence that was never
 * closed, or words of yours on the same line. Without it a second section would be written next to the first.
 * A pair named in a sentence, one that fills a code block, or an empty one in a code block is still the user's text.
 */
function onlyPair(note: string, fenced: Array<[number, number]>, unbalanced: boolean): [number, number] | null {
	const start = note.indexOf(START_MARK);
	const end = note.indexOf(END_MARK);
	if (start === -1 || end < start || note.includes(START_MARK, start + 1) || note.includes(END_MARK, end + 1)) return null;
	const empty = !note.slice(start + START_MARK.length, end).trim();
	const lineStart = note.lastIndexOf('\n', end) + 1;
	const endLeads = lineStart + markerLead(note.slice(lineStart, end + END_MARK.length)) === end;
	if (note[start - 1] === '`' || !(empty || (endLeads && lineStart > start))) return null;
	if (fillsCodeBlock(note, start, end + END_MARK.length)) return null;
	if (empty && !unbalanced && fenced.some(([from, to]) => start >= from && start < to)) return null;
	return [start, end + END_MARK.length];
}

/** The block between the markers, markers included, or null when the note has none. */
export function extractBlock(note: string): string | null {
	const range = blockRange(note);
	return range && note.slice(range[0], range[1]);
}

/** A short fingerprint of a block (FNV-1a), kept to notice later edits; the text itself is never stored. */
export function fingerprint(text: string): string {
	let h = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) {
		h ^= text.charCodeAt(i);
		h = Math.imul(h, 0x01000193) >>> 0;
	}
	return `${text.length.toString(36)}-${h.toString(36)}`;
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
	const range = blockRange(note);
	if (range) return note.slice(0, range[0]) + block + note.slice(range[1]);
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

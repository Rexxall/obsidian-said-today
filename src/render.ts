import { DayDraft, Entry, SOURCE_LABEL, SourceReport } from './types';

export const START_MARK = '<!-- said-today:start -->';
export const END_MARK = '<!-- said-today:end -->';

export interface RenderOptions {
	/** A heading line placed inside the block, e.g. `## Said today`; empty when the block sits under the user's own heading. */
	ownHeading: string;
	includeContext: boolean;
	maxPerDay: number;
}

const tidy = (s: string) => s.replace(/[\r\n|]+/g, ' ').replace(/\s+/g, ' ').trim();

export function reportReason(r: SourceReport): string {
	switch (r.status) {
		case 'missing': return 'folder not found';
		case 'empty': return r.detail ?? 'nothing for this day';
		case 'error': return r.detail ?? 'could not be read';
		case 'no-account': return r.detail ?? 'choose an account';
		default: return '';
	}
}

export function entryLine(e: Entry, includeContext: boolean): string[] {
	const lines = [`- **${e.time}** · ${SOURCE_LABEL[e.source]} · ${tidy(e.sessionTitle) || '—'} — 「${e.shown}」`];
	if (includeContext && e.contextShown) lines.push(`    - ↳ ${e.contextShown}`);
	return lines;
}

/** The whole block between the markers, markers included. */
export function renderBlock(draft: DayDraft, opts: RenderOptions): string {
	const lines: string[] = [START_MARK];
	if (opts.ownHeading) lines.push(opts.ownHeading, '');
	if (!draft.entries.length) lines.push('*Nothing you said was found for this day.*');
	for (const e of draft.entries) lines.push(...entryLine(e, opts.includeContext));
	if (draft.omitted > 0) lines.push(`- *…and ${draft.omitted} more not shown (limit ${opts.maxPerDay} a day).*`);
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

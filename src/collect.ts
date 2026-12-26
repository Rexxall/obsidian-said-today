import { flatContext, limitLength, oneLine, oneLineMapped, shortContext } from './clean';
import { diaryDay, resolveZone } from './days';
import { dedupe } from './dedupe';
import { pickHighlights } from './highlights';
import { BUILTIN_RULES, RedactionRule, parseCustomRules, redact } from './redact';
import { FileCache, NO_CACHE } from './sources/cache';
import { readChatgpt } from './sources/chatgpt';
import { readClaude } from './sources/claude';
import { readCodex } from './sources/codex';
import { expandHome } from './sources/fsutil';
import { ConversationSummary, DayDraft, Entry, ParseContext, SOURCE_IDS, SourceId, SourceReport, Utterance } from './types';

/** The part of the settings that collecting depends on. */
export interface CollectSettings {
	claude: { enabled: boolean; path: string };
	codex: { enabled: boolean; path: string };
	chatgpt: { enabled: boolean; path: string; account: string };
	timeZone: string;
	dayStartHour: number;
	skipPrefixes: string[];
	excludeTitles: string[];
	/** Highlights only, or everything said. */
	pick: 'highlights' | 'all';
	highlightsPerDay: number;
	/** Extra replies that only mean "go on", skipped from highlights. */
	skipReplies: string[];
	/** The index of the day; when off, conversations are not summarized (as before the index existed). */
	dayIndex?: boolean;
	maxPerDay: number;
	maxChars: number;
	redact: boolean;
	customRedactions: string[];
}

export function activeRules(settings: Pick<CollectSettings, 'redact' | 'customRedactions'>): RedactionRule[] {
	if (!settings.redact) return [];
	return [...BUILTIN_RULES, ...parseCustomRules(settings.customRedactions).rules];
}

/** Your words on one line, redacted. A long message is redacted before it is shortened, so the cut never leaves half a secret. */
function redactWords(u: Utterance, rules: RedactionRule[]): { text: string; marks: Array<[number, number]>; count: number } {
	const original = u.cut ? u.cut.full : u.text;
	const line = oneLineMapped(original);
	const full = redact(line.text, rules, false, { original, lo: line.lo, hi: line.hi });
	if (!u.cut) return full;
	const end = full.after(oneLine(u.cut.kept).length);
	const marks = full.marks.filter(([start]) => start < end);
	return { text: full.text.slice(0, end) + u.text.slice(u.cut.kept.length), marks, count: marks.length };
}

/** Redacts first, so a secret cut in half by the length limit cannot slip through, then clips the marks to the kept part. */
export function toEntry(u: Utterance, rules: RedactionRule[], maxChars: number, zone = 'UTC'): Entry {
	const full = redactWords(u, rules);
	let kept = full.text.length;
	if (maxChars > 0 && Array.from(full.text).length > maxChars) {
		kept = limitLength(full.text, maxChars).length - 1;
		for (const [start, end] of full.marks) if (start < kept && kept < end) kept = end;
	}
	const shown = kept < full.text.length ? `${full.text.slice(0, kept)}…` : full.text;
	const marks = full.marks.filter(([start]) => start < kept).map(([start, end]): [number, number] => [start, Math.min(end, kept)]);
	const reply = u.reply ? flatContext(u.reply) : null;
	const context = redact(u.context, rules, true, reply?.text === u.context ? { original: u.reply ?? '', lo: reply.lo, hi: reply.hi } : undefined);
	const short = shortContext(context.text, context.marks);
	return { ...u, reply: undefined, shown, marks, contextShown: short.text, redactions: full.count + short.count, nextDay: diaryDay(u.at, zone, 0) !== u.day };
}

function excluded(u: Utterance, prefixes: string[]): boolean {
	const title = u.sessionTitle.toLowerCase();
	return prefixes.some(p => p && title.startsWith(p.toLowerCase()));
}

/** Every conversation of the day, from all its messages; titles taken from your words are redacted like the entries. */
export function summarize(ofDay: Utterance[], rules: RedactionRule[], maxChars: number, zone: string): ConversationSummary[] {
	const groups = new Map<string, Utterance[]>();
	for (const u of [...ofDay].sort((a, b) => a.at - b.at)) {
		const key = `${u.source}\n${u.sessionId}`;
		const list = groups.get(key);
		if (list) list.push(u); else groups.set(key, [u]);
	}
	return Array.from(groups.values()).map(list => {
		const first = toEntry({ ...list[0], context: '', reply: undefined }, rules, maxChars, zone);
		const last = list[list.length - 1];
		return {
			source: first.source,
			sessionId: first.sessionId,
			sessionTitle: first.sessionTitle,
			firstShown: first.shown,
			firstTime: first.time,
			lastTime: last.time,
			firstNextDay: first.nextDay,
			lastNextDay: diaryDay(last.at, zone, 0) !== last.day,
			messages: list.length,
		};
	});
}

/** Turns utterances and per-source reports into one draft per requested day. */
export function buildDrafts(days: string[], utterances: Utterance[], reports: SourceReport[], settings: CollectSettings): DayDraft[] {
	const rules = activeRules(settings);
	const zone = resolveZone(settings.timeZone);
	// Titles are matched against the exclusions as typed, then redacted like your words: the index names every conversation of the day.
	const kept = dedupe(utterances.filter(u => !excluded(u, settings.excludeTitles))).map(u => (u.sessionTitle ? { ...u, sessionTitle: redact(u.sessionTitle, rules).text } : u));
	return days.map(day => {
		const ofDay = kept.filter(u => u.day === day);
		const picked = settings.pick === 'highlights';
		const shown = picked
			? pickHighlights(ofDay, settings.highlightsPerDay, settings.skipReplies)
			: ofDay.slice(0, settings.maxPerDay > 0 ? settings.maxPerDay : ofDay.length);
		const dayReports = reports.map(r => {
			const entries = ofDay.filter(u => u.source === r.source).length;
			const status = r.status === 'ok' && !entries ? 'empty' : r.status;
			return { ...r, entries, status, detail: status === 'empty' && r.status === 'ok' ? 'nothing for this day' : r.detail };
		});
		return { day, entries: shown.map(u => toEntry(u, rules, settings.maxChars, zone)), conversations: settings.dayIndex === false ? undefined : summarize(ofDay, rules, settings.maxChars, zone), reports: dayReports, omitted: ofDay.length - shown.length, picked, lastAt: ofDay[ofDay.length - 1]?.at };
	});
}

export async function collectDays(days: string[], settings: CollectSettings, cache: FileCache = NO_CACHE): Promise<DayDraft[]> {
	const ctx: ParseContext = { days: new Set(days), zone: resolveZone(settings.timeZone), dayStartHour: settings.dayStartHour, skipPrefixes: settings.skipPrefixes, needTitles: settings.excludeTitles.some(Boolean) };
	const utterances: Utterance[] = [];
	const reports: SourceReport[] = [];
	for (const source of SOURCE_IDS) {
		if (!settings[source].enabled) continue;
		const result = await readSource(source, settings, ctx, cache);
		utterances.push(...result.utterances);
		reports.push(result.report);
	}
	return buildDrafts(days, utterances, reports, settings);
}

async function readSource(source: SourceId, settings: CollectSettings, ctx: ParseContext, cache: FileCache): Promise<{ utterances: Utterance[]; report: SourceReport }> {
	try {
		if (source === 'claude') return await readClaude(expandHome(settings.claude.path), ctx, cache);
		if (source === 'codex') return await readCodex(expandHome(settings.codex.path), ctx, cache);
		return readChatgpt(expandHome(settings.chatgpt.path), settings.chatgpt.account, ctx);
	} catch (error) {
		return { utterances: [], report: { source, status: 'error', files: 0, entries: 0, detail: error instanceof Error ? error.message : String(error) } };
	}
}

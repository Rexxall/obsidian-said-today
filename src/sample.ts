import { CollectSettings, buildDrafts } from './collect';
import { SAMPLE_LOGS } from './sampleLogs';
import { parseChatgptConversations } from './sources/chatgpt';
import { parseClaudeLines } from './sources/claude';
import { parseCodexText } from './sources/codex';
import { DayDraft, ParseContext, SOURCE_IDS, SourceId, SourceReport, Utterance } from './types';

/** The made-up logs are one day in Tokyo; fixing the zone and day start keeps the sample the same for everyone. */
export const SAMPLE_DAY = '2026-03-10';
export const SAMPLE_ZONE = 'Asia/Tokyo';
export const SAMPLE_DAY_START = 4;

/** The bundled made-up logs through the same parsers and drafting as a real run. Reads no files. */
export async function sampleDrafts(settings: CollectSettings): Promise<DayDraft[]> {
	const ctx: ParseContext = { days: new Set([SAMPLE_DAY]), zone: SAMPLE_ZONE, dayStartHour: SAMPLE_DAY_START, skipPrefixes: settings.skipPrefixes };
	const bySource: Record<SourceId, Utterance[]> = { claude: [], codex: [], chatgpt: [] };
	for (const log of SAMPLE_LOGS.claude) {
		bySource.claude.push(...(await parseClaudeLines(log.text.split('\n'), { sessionId: log.id, projectLabel: '' }, ctx)).utterances);
	}
	for (const log of SAMPLE_LOGS.codex) bySource.codex.push(...parseCodexText(log.text, log.id, ctx).utterances);
	const seen = new Set<string>();
	for (const log of SAMPLE_LOGS.chatgpt) bySource.chatgpt.push(...parseChatgptConversations(JSON.parse(log.text), ctx, seen).utterances);
	const reports: SourceReport[] = SOURCE_IDS.map(source => ({ source, status: 'ok', files: SAMPLE_LOGS[source].length, entries: bySource[source].length }));
	return buildDrafts([SAMPLE_DAY], SOURCE_IDS.flatMap(s => bySource[s]), reports, { ...settings, timeZone: SAMPLE_ZONE, dayStartHour: SAMPLE_DAY_START });
}

export type SourceId = 'claude' | 'codex' | 'chatgpt';

export const SOURCE_IDS: SourceId[] = ['claude', 'codex', 'chatgpt'];

export const SOURCE_LABEL: Record<SourceId, string> = {
	claude: 'Claude Code',
	codex: 'Codex',
	chatgpt: 'ChatGPT',
};

/** One thing the user typed, before redaction. */
export interface Utterance {
	source: SourceId;
	/** Epoch milliseconds. */
	at: number;
	/** Diary day (YYYY-MM-DD) after the time zone and day-start settings. */
	day: string;
	/** Wall-clock time (HH:mm) in the user's zone. */
	time: string;
	sessionId: string;
	sessionTitle: string;
	text: string;
	/** What the assistant had just said before this, already shortened. */
	context: string;
	hasImage: boolean;
}

export type SourceStatus = 'ok' | 'off' | 'missing' | 'empty' | 'error' | 'no-account';

export interface SourceReport {
	source: SourceId;
	status: SourceStatus;
	files: number;
	entries: number;
	detail?: string;
}

/** An utterance after redaction and length limits, ready for preview and writing. */
export interface Entry extends Utterance {
	shown: string;
	marks: Array<[number, number]>;
	contextShown: string;
	redactions: number;
	/** True when the calendar date differs from the diary day: typed after midnight, before the day-start hour. */
	nextDay: boolean;
}

export interface DayDraft {
	day: string;
	entries: Entry[];
	reports: SourceReport[];
	/** Messages of the day not shown: beyond the limit, or not picked as highlights. */
	omitted: number;
	/** True when only highlights were kept. */
	picked: boolean;
}

export interface ParseContext {
	days: Set<string>;
	zone: string;
	dayStartHour: number;
	skipPrefixes: string[];
}

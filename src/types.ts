import { Cut } from './clean';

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
	/** `context` before its marks were dropped and its lines joined; redaction reads it, then it is let go. */
	reply?: string;
	hasImage: boolean;
	/** Set when `text` is only the start of a longer message. */
	cut?: Cut;
}

export type SourceStatus = 'ok' | 'off' | 'missing' | 'empty' | 'error' | 'no-account';

export interface SourceReport {
	source: SourceId;
	status: SourceStatus;
	files: number;
	entries: number;
	/** Files that could not be read, when the rest could: the day may be missing messages. */
	failed?: number;
	/** ChatGPT exports that do not say whose they are, left out because another one does. Nothing went wrong reading them. */
	leftOut?: number;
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

/** One conversation of the day, counted over everything you said in it, not only what is listed. */
export interface ConversationSummary {
	source: SourceId;
	sessionId: string;
	sessionTitle: string;
	/** Your first words in it, redacted: the name of a conversation that was never named. */
	firstShown: string;
	firstTime: string;
	lastTime: string;
	/** Whether the first and last message came after midnight. */
	firstNextDay: boolean;
	lastNextDay: boolean;
	messages: number;
}

export interface DayDraft {
	day: string;
	entries: Entry[];
	/** Every conversation of the day in the order first spoken to; missing in drafts made by older code. */
	conversations?: ConversationSummary[];
	reports: SourceReport[];
	/** Messages of the day not shown: beyond the limit, or not picked as highlights. */
	omitted: number;
	/** True when only highlights were kept. */
	picked: boolean;
	/** When you last said something that day, listed or not. */
	lastAt?: number;
}

export interface ParseContext {
	days: Set<string>;
	zone: string;
	dayStartHour: number;
	skipPrefixes: string[];
	/** Conversations are left out by title: a long log is then searched to its start for one before it counts as untitled. */
	needTitles?: boolean;
}

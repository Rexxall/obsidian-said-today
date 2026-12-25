import { Utterance } from './types';

const sessionKey = (u: Utterance) => `${u.source}\u0000${u.sessionId}`;

/** An edited message is sent again within minutes; hours later, the same opening words are a new request. */
const RESEND_WINDOW_MS = 10 * 60_000;
/** Below this, the opening words are too common to tell an edit from a new message ("don't", "不要"). */
const RESEND_MIN_CHARS = 8;
/** With a reply in between, only this many identical characters count as the same message. */
const RESEND_MIN_AFTER_REPLY = 20;

/** Whether `next` is `u`, edited and sent again. */
function resent(u: Utterance, next: Utterance): boolean {
	if (next.text === u.text || next.day !== u.day || next.at - u.at > RESEND_WINDOW_MS) return false;
	// No reply in between: its last few characters may have been changed as well.
	if (next.context === u.context) return u.text.length >= RESEND_MIN_CHARS && next.text.startsWith(u.text.slice(0, Math.max(20, u.text.length - 5)));
	return u.text.length >= RESEND_MIN_AFTER_REPLY && next.text.startsWith(u.text);
}

/**
 * Within a session: drops a message that was edited and sent again (see `resent`)
 * and consecutive repeats on the same day. Across sessions: a fork or side chain
 * copies the original's messages, so the same words at the same minute stay once,
 * preferring the session with a title and more messages.
 */
export function dedupe(all: Utterance[]): Utterance[] {
	const sessions = new Map<string, Utterance[]>();
	for (const u of all) {
		const key = sessionKey(u);
		const list = sessions.get(key);
		if (list) list.push(u); else sessions.set(key, [u]);
	}
	const cleaned: Utterance[][] = [];
	for (const list of sessions.values()) {
		list.sort((a, b) => a.at - b.at);
		const keep: Utterance[] = [];
		list.forEach((u, i) => {
			const next = list[i + 1];
			if (next && resent(u, next)) return;
			const last = keep[keep.length - 1];
			if (last && last.text === u.text && last.day === u.day) return;
			keep.push(u);
		});
		cleaned.push(keep);
	}
	cleaned.sort((a, b) => Number(!a[0]?.sessionTitle) - Number(!b[0]?.sessionTitle) || b.length - a.length);
	const seen = new Set<string>();
	const out: Utterance[] = [];
	for (const list of cleaned) {
		for (const u of list) {
			const key = `${u.day}\u0000${u.time}\u0000${u.text}`;
			if (seen.has(key)) continue;
			seen.add(key);
			out.push(u);
		}
	}
	return out.sort((a, b) => a.at - b.at);
}

import { Utterance } from './types';

const sessionKey = (u: Utterance) => `${u.source}\u0000${u.sessionId}`;

/**
 * Within a session: drops a message that was edited and sent again (the next one
 * starts with it) and consecutive repeats. Across sessions: a fork or side chain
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
			if (next && next.text !== u.text && next.text.startsWith(u.text.slice(0, Math.max(20, u.text.length - 5)))) return;
			if (keep.length && keep[keep.length - 1].text === u.text) return;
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

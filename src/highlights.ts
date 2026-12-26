import { IMAGE_NOTE, PASTED_NOTE } from './clean';
import { Utterance } from './types';

/** Replies that only say "go on": dropped from highlights. Compared after trimming punctuation, case-insensitively. */
export const BUILTIN_ACKS = [
	'好', '好的', '好了', '好吧', '行', '可以', '可以了', '继续', '继续吧', '嗯', '嗯嗯', '对', '对的', '是的', '没问题', '谢谢', '辛苦了',
	'加吧', '查吧', '看看', '补吧', '改吧', '做吧', '发吧', '开始', '开始吧', '来吧', '都要', '要', '不用', '都行', '随便', '现在呢', '然后呢', '还有吗',
	'ok', 'okay', 'k', 'yes', 'yep', 'yeah', 'sure', 'go', 'go on', 'go ahead', 'continue', 'next', 'thanks', 'thank you', 'thx', 'hi', 'hello', 'done', 'lgtm',
	'はい', 'うん', 'お願い', 'お願いします', '続けて', 'どうぞ', 'ありがとう', 'いいよ', 'オッケー',
	'1', '2', '3', '4', '5', 'a', 'b', 'c',
];

/** Asks to keep something: "note this down". */
const NOTE = /记一下|记下来|记下|记住|记成经验|存一下|收藏|remember (this|that|to)|note (this|that|it) down|note (this|that)|write (this|that|it) down|don'?t forget|keep in mind|メモして|覚えて|記録して/i;
/** Settles something: a choice, a rule, a "don't". */
const DECIDE = /就这样|就这么|就用|改成|换成|决定|定了|按这个|照这个|以后|从现在|今后|一律|不要|别再|别用|别加|别改|别让|不用再|必须|一定要|只要|let'?s go with|go with|from now on|don'?t|do not|never|always|instead|にしよう|にする|やめて|しないで|これで行/i;
/** Says how it feels: likes, dislikes, wishes, opinions. */
const FEEL = /喜欢|不错|好看|难看|丑|烦|讨厌|满意|失望|舒服|别扭|难用|好用|太.{1,4}了|感觉|我觉得|我想要|我希望|希望|我要的是|我需要|其实|关键是|\blove\b|\bhate\b|like (it|this|that)|ugly|annoying|i want|i wish|i think|i feel|i prefer|好き|嫌い|いい感じ|微妙|と思う|ほしい/i;
const QUESTION = /[?？]|吗|呢|为啥|为什么|怎么|什么|咋|哪|是不是|能不能|会不会|有没有|^(why|how|what|which|should|could|can|is|are|does|do)\b|なぜ|どう|ですか|かな/i;

/** Nothing but links and slashes. Checked word by word: one pattern over many links tries every way of splitting them. */
const urlsOnly = (s: string) => s.split(/\s+/).filter(Boolean).every(word => /^\/*(?:https?:\/\/\S+)?$/.test(word));
const COMMAND = /^(\$ |> |--?[A-Za-z][\w-]*(\s|=|$)|(npm|npx|pnpm|yarn|git|cd|ls|python3?|node|brew|curl|open|cat)\s|[~/][^\s]*$|\/[\w:.-]+(\s|$))/;

/** At most this many highlights from one conversation, so one long session does not fill the day. */
export const PER_CONVERSATION = 3;

const CJK = /[぀-ヿ㐀-鿿가-힯]/;
/** Length that reads alike across scripts: a CJK character counts as two letters' worth of words. */
function weight(s: string): number {
	let n = 0;
	for (const ch of s) n += CJK.test(ch) ? 2 : 1;
	return n;
}

const bare = (s: string) => s.toLowerCase().replace(/[\s.,!?;:~。，、！？；：…・「」"'“”（）()]+/g, '');
/** What counts as the same message said twice: punctuation and spacing aside, but a point or colon between digits stays (1.5 px is not 15 px). */
const SEPARATOR_NAMES: Record<string, string> = { '.': 'dot', '．': 'dot', '。': 'dot', ',': 'comma', '，': 'comma', ':': 'colon', '：': 'colon', '/': 'slash', ' ': 'space' };
// A point or colon between digits (1.5, 1：5), a space between digits (80 80) or a point right before one (.5) is
// part of the number; one that only ends a sentence (step 1.), a label (port: 80), a thousands comma or a slash is not.
const sameWords = (s: string) => bare(s.replace(/(?<=\d)[.:．。：](?=\d)|(?<!\d)[.．](?=\d)|(?<=\d) (?=\d)/g, (sep: string) => `_${SEPARATOR_NAMES[sep]}_`));

/**
 * How much a message is worth keeping as a highlight, or null when it is not one at all:
 * a bare acknowledgement, a link, a pasted document, a command. Higher keeps first.
 */
export function highlightScore(text: string, extraAcks: string[] = []): number | null {
	// Lines of one message: raw newlines, or ／ once joined for display.
	const parts = text.split(IMAGE_NOTE).join(' ').split(/[\r\n／]+/).map(p => p.trim()).filter(Boolean);
	const plain = parts.join(' ');
	if (!plain) return null;
	const acks = new Set([...BUILTIN_ACKS, ...extraAcks].map(bare).filter(Boolean));
	if (parts.every(part => acks.has(bare(part)))) return null;
	if (urlsOnly(plain)) return null;
	if (plain.startsWith('#') || plain.includes('[long pasted material cut]')) return null;
	const typed = plain.split(PASTED_NOTE).join(' ').trim();
	if (!typed || COMMAND.test(typed)) return null;
	const size = weight(typed);
	if (size < 5) return null;
	let score = 0;
	if (NOTE.test(typed)) score += 5;
	if (DECIDE.test(typed)) score += 3;
	if (FEEL.test(typed)) score += 3;
	if (QUESTION.test(typed) && size >= 20) score += 2;
	if (size >= 30) score += 1;
	if (size >= 80) score += 1;
	return score;
}

/**
 * The day's highlights, back in time order: the highest-scoring messages, at most
 * `PER_CONVERSATION` from one conversation while others still have candidates.
 */
export function pickHighlights<T extends Pick<Utterance, 'source' | 'sessionId' | 'text' | 'at'>>(all: T[], limit: number, extraAcks: string[] = []): T[] {
	const ranked = all
		.map((u, index) => ({ u, index, score: highlightScore(u.text, extraAcks) }))
		.filter((c): c is { u: T; index: number; score: number } => c.score !== null)
		.sort((a, b) => b.score - a.score || a.index - b.index);
	const max = limit > 0 ? limit : ranked.length;
	const perConversation = new Map<string, number>();
	const chosen: typeof ranked = [];
	const held: typeof ranked = [];
	const said = new Set<string>();
	for (const c of ranked) {
		if (chosen.length >= max) break;
		// The same words said again (a stock follow-up in several sessions) count once.
		const words = sameWords(c.u.text);
		if (said.has(words)) continue;
		const key = `${c.u.source}\n${c.u.sessionId}`;
		const n = perConversation.get(key) ?? 0;
		if (n >= PER_CONVERSATION) { held.push(c); continue; }
		perConversation.set(key, n + 1);
		said.add(words);
		chosen.push(c);
	}
	// A quiet day with one long conversation still fills up.
	for (const c of held) {
		if (chosen.length >= max) break;
		if (said.has(sameWords(c.u.text))) continue;
		said.add(sameWords(c.u.text));
		chosen.push(c);
	}
	return chosen.sort((a, b) => a.u.at - b.u.at || a.index - b.index).map(c => c.u);
}

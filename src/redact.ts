/// <reference lib="es2022.regexp" />
import { BUILTIN_RULES as RULES_030 } from './legacy/redact-0.3.0';
import { BUILTIN_RULES as RULES_040 } from './legacy/redact-0.4.0';

export interface RedactionRule {
	id: string;
	label: string;
	pattern: RegExp;
	/** May use $1-style groups. */
	replacement: string;
	/** A further check on the match, e.g. a card checksum; a match it rejects is left as typed. */
	accept?: (match: string) => boolean;
}

/**
 * A card number as people type it: 15 or 16 digits in a row, 4-4-4-4 groups, or Amex's 4-6-5, with one kind of
 * separator throughout, and a valid checksum. Dates side by side, millisecond timestamps and long ids are left alone.
 */
export function cardNumber(match: string): boolean {
	const seps = new Set(match.replace(/\d/g, ''));
	if (seps.size > 1) return false;
	const groups = match.split(/[ -]/).map(g => g.length).join('-');
	const shaped = seps.size === 0 ? (match.length === 15 || match.length === 16) : groups === '4-4-4-4' || groups === '4-6-5';
	return shaped && luhn(match);
}

/** The Luhn checksum card numbers carry; it keeps order numbers and timestamps of the same length out. */
export function luhn(digits: string): boolean {
	const d = digits.replace(/\D/g, '');
	if (d.length < 13 || d.length > 19 || /^(\d)\1+$/.test(d)) return false;
	let sum = 0;
	for (let i = 0; i < d.length; i++) {
		let n = Number(d[d.length - 1 - i]);
		if (i % 2 === 1) { n *= 2; if (n > 9) n -= 9; }
		sum += n;
	}
	return sum % 10 === 0;
}

/** Words that name a password outright; the short ones below only count before ":" or "=" or a value with a digit. */
const PASSWORD_WORDS = 'password|passwd|passcode|passphrase|pwd|密码|口令|激活码|验证码|パスワード|暗証番号';
const SHORT_PASSWORD_WORDS = 'pass|pw|pin';
/**
 * The value runs up to a space or a closing quote or bracket, as in 0.3.0. A comma or semicolon followed by a space
 * ends the sentence's clause, not the password ("password is Sunny-Trail-42, add it"); one with no space after it,
 * as in "a,b,c,d1" or at the very end of the text, stays part of the value. Count the whole value as before,
 * even when its fourth character is the punctuation we leave in the sentence.
 */
const SECRET_VALUE = `(?=[^\\s'"，。、；：！？）]{4})(?:[^\\s'"，。、；：！？）,;]|[,;](?!\\s))+`;
/** Rules whose value is SECRET_VALUE, here and in 0.3.0 and 0.4.0. */
const PASSWORD_RULES = new Set(['password', 'password-short', 'password-bare']);

/** What names a password in front of its value in quotes: `password="`, `{"password":"`, `pw: '`. */
const PASSWORD_LABEL = `(?:(?:${PASSWORD_WORDS})(?:\\\\?["'])?\\s*(?:is|是|为|は|[:：=])|(?<![A-Za-z])(?:${SHORT_PASSWORD_WORDS})(?:\\\\?["'])?\\s*[:：=])\\s*`;

/** A line of a private key: base64, or one of the few header lines a block may start with. */
const KEY_LINE = '(?:(?:Proc-Type|DEK-Info|Version|Comment|Hash):[^\\n／\\\\]*|[A-Za-z0-9+/=]{20,}|(?=[A-Za-z0-9+/=]*(?:[\\d+/=]|[a-z][A-Z]))[A-Za-z0-9+/=]{4,})';
/** A private key block. When its last line is missing (cut off, or only the top was pasted): the first line and the lines of key after it. */
const PRIVATE_KEY = `-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----(?:[\\s\\S]*?-----END [A-Z ]*PRIVATE KEY(?: BLOCK)?-----|(?:(?:[\\s／>|*]|\\\\[nr])+${KEY_LINE})*)`;

/** What names a key or token in front of its value. Bare "secret" and "token" are everyday words: their value must be longer. */
const SECRET_NAMES = '(?:api|access|secret|auth|private|signing|encryption)[ _-]?key|(?:client|app|webhook)[ _-]?secret|(?:access|auth|refresh|bot)[ _-]?token|密钥|秘钥|令牌|API ?キー|アクセスキー|シークレット|トークン';
const NAME_TO_VALUE = `(?:\\\\?["'])?\\s*(?:is|是|为|は|[:：=])\\s*(?:\\\\?["'])?`;
/** A value with both letters and digits that is not a path, an environment lookup or a function call. */
const tokenValue = (min: number) => `(?!~/|\\.{1,2}/|/(?:Users|home|etc|var|opt|usr|tmp|root)/|\\d+-(?:bit|byte|char|digit|letter)|process\\.env|import\\.meta|os\\.environ)(?=[A-Za-z0-9+/=_~.-]*\\d)(?=[A-Za-z0-9+/=_~.-]*[A-Za-z])[A-Za-z0-9+/=_~.-]{${min},}(?![A-Za-z0-9+/=_~.(-])`;

const KEY = '[key removed]';

/** Built-in rules, applied in this order. Each runs only on text no earlier rule has already replaced. */
export const BUILTIN_RULES: RedactionRule[] = [
	{ id: 'private-key', label: 'Private key block', pattern: new RegExp(PRIVATE_KEY, 'g'), replacement: '[private key removed]' },
	{ id: 'jwt', label: 'JSON web token', pattern: /(?<![A-Za-z0-9])eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, replacement: '[token removed]' },
	{ id: 'anthropic', label: 'Anthropic key', pattern: /(?<![A-Za-z0-9])sk-ant-[A-Za-z0-9_-]{20,}/g, replacement: KEY },
	{ id: 'openai', label: 'OpenAI key', pattern: /(?<![A-Za-z0-9])sk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{16,}/g, replacement: KEY },
	{ id: 'google', label: 'Google API key', pattern: /(?<![A-Za-z0-9])AIza[0-9A-Za-z_-]{35}(?![A-Za-z0-9])/g, replacement: KEY },
	{ id: 'aws', label: 'AWS access key', pattern: /(?<![A-Za-z0-9])(?:AKIA|ASIA)[0-9A-Z]{16}(?![A-Za-z0-9])/g, replacement: KEY },
	{ id: 'github', label: 'GitHub token', pattern: /(?<![A-Za-z0-9])(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g, replacement: KEY },
	{ id: 'slack', label: 'Slack token', pattern: /(?<![A-Za-z0-9])xox[abpres]-[A-Za-z0-9-]{10,}/g, replacement: KEY },
	{ id: 'slack-app', label: 'Slack app token or webhook', pattern: /(?<![A-Za-z0-9])(?:xapp-[A-Za-z0-9-]{10,}|https:\/\/hooks\.slack\.com\/(?:services|workflows|triggers)\/[A-Za-z0-9/_-]{10,})/g, replacement: KEY },
	{ id: 'services', label: 'Stripe, Hugging Face, npm, GitLab, Groq, xAI, Google OAuth, SendGrid and Telegram bot keys', pattern: /(?<![A-Za-z0-9])(?:[sr]k_(?:live|test)_[A-Za-z0-9]{16,}|whsec_[A-Za-z0-9+/=]{20,}|hf_[A-Za-z0-9]{30,}|npm_[A-Za-z0-9]{36}|gl(?:pat|dt|rt|ptt|cbt|soat)-[A-Za-z0-9_-]{20,}|gsk_[A-Za-z0-9]{30,}|xai-[A-Za-z0-9]{30,}|GOCSPX-[A-Za-z0-9_-]{20,}|SG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{30,}|\d{8,10}:AA[A-Za-z0-9_-]{32,})/g, replacement: KEY },
	{ id: 'db-url', label: 'Database connection string', pattern: /(?<![A-Za-z0-9])(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis|rediss|amqp|mssql):\/\/(?:[^\s'"`<>()[\]]|\([^\s'"`<>()]*\)|\[[^\s'"`<>[\]]*\])+/g, replacement: '[connection string removed]' },
	// A value may hold brackets in pairs (?token=ab(cd)ef); a closing bracket with no partner is left out here, and the
	// 0.3.0 floor below takes it too unless it ends a Markdown link.
	{ id: 'url-password', label: 'Password in a link', pattern: /([?&#](?:password|passwd|pwd|pass)=)(?=[^&#\s'"<>]{4})(?:[^&#\s'"<>()[\]]|\([^&#\s'"<>()]*\)|\[[^&#\s'"<>[\]]*\])+/gi, replacement: '$1[removed]' },
	{ id: 'url-secret', label: 'Secret in a link', pattern: /([?&#](?:access_token|refresh_token|id_token|token|api_?key|key|secret|client_secret|sig|signature|auth|code)=)(?=[^&#\s'"<>]{6})(?:[^&#\s'"<>()[\]]|\([^&#\s'"<>()]*\)|\[[^&#\s'"<>[\]]*\])+/gi, replacement: '$1[removed]' },
	{ id: 'auth-header', label: 'Authorization header', pattern: /((?<![A-Za-z])(?:[Aa]uthorization\\?["']?\s*[:=]\s*\\?["']?(?:[Bb]earer|[Bb]asic|[Tt]oken)\s+(?=[^\s"']*[\dA-Z=])(?=[A-Za-z0-9+/=_~.-]{6})|[Bb]earer\s+(?=[A-Za-z0-9+/=_~.-]*\d)(?=[A-Za-z0-9+/=_~.-]{16})))[A-Za-z0-9+/=_~.-]+/g, replacement: '$1[removed]' },
	{ id: 'named-secret', label: 'Named key or token', pattern: new RegExp(`((?:${SECRET_NAMES})${NAME_TO_VALUE})${tokenValue(8)}`, 'gi'), replacement: '$1[removed]' },
	{ id: 'named-token', label: 'Named key or token', pattern: new RegExp(`((?:secret|token)${NAME_TO_VALUE})${tokenValue(12)}`, 'gi'), replacement: '$1[removed]' },
	// In quotes the value may hold spaces and runs to the same quote; with that quote missing, to the next space.
	{ id: 'password-quoted', label: 'Password', pattern: new RegExp(`(${PASSWORD_LABEL}(\\\\?["']))(?:(?:(?!\\2)(?:\\\\.|[^\\\\\\n／])){4,200}(?=\\2)|[^\\s"'\\\\]{4,})`, 'gi'), replacement: '$1[removed]' },
	{ id: 'password-quoted-bare', label: 'Password', pattern: new RegExp(`((?:${PASSWORD_WORDS})\\s+["'])(?=[^\\s"']*[\\d!@#$%^&*])[^\\s"']{4,}`, 'gi'), replacement: '$1[removed]' },
	{ id: 'password-json', label: 'Password', pattern: new RegExp(`((?:${PASSWORD_WORDS}|(?<![A-Za-z])(?:${SHORT_PASSWORD_WORDS}))\\\\?["']\\s*[:=]\\s*)(?=[^\\s'",}\\]]*\\d)[^\\s'",}\\]]{4,}`, 'gi'), replacement: '$1[removed]' },
	{ id: 'password', label: 'Password', pattern: new RegExp(`((?:${PASSWORD_WORDS})\\s*(?:is|是|为|は|[:：=])\\s*)${SECRET_VALUE}`, 'gi'), replacement: '$1[removed]' },
	{ id: 'password-short', label: 'Password', pattern: new RegExp(`((?<![A-Za-z])(?:${SHORT_PASSWORD_WORDS})\\s*[:：=]\\s*)${SECRET_VALUE}`, 'gi'), replacement: '$1[removed]' },
	// "pass tomato2026", "pw is hunter2": a bare space only counts when what follows looks like a secret (has a digit or a symbol).
	{ id: 'password-bare', label: 'Password', pattern: new RegExp(`((?<![A-Za-z])(?:${PASSWORD_WORDS}|${SHORT_PASSWORD_WORDS})\\s+(?:is\\s+)?)(?=\\S*[\\d!@#$%^&*])${SECRET_VALUE}`, 'gi'), replacement: '$1[removed]' },
	{ id: 'email', label: 'Email address', pattern: /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.(?!(?:png|jpe?g|gif|webp|heic|mov|mp4|pdf|md)\b)[A-Za-z]{2,}/g, replacement: '[email]' },
	{ id: 'cn-id', label: 'Chinese ID number', pattern: /(?<!\d)\d{17}[\dXx](?!\d)/g, replacement: '[ID number removed]' },
	{ id: 'cn-phone', label: 'Chinese mobile number', pattern: /(?<![\d+])1[3-9]\d{9}(?!\d)/g, replacement: '[phone removed]' },
	{ id: 'card', label: 'Card number', pattern: /(?<![\d-])(?:\d{4}([ -])\d{4}\1\d{4}\1\d{4}|\d{4}([ -])\d{6}\2\d{5}|\d{15,16})(?![\d-])/g, replacement: '[card number removed]', accept: cardNumber },
	{ id: 'intl-phone', label: 'Phone number with a country code', pattern: /(?<![\w+])\+\d{1,3}[ -]?(?:\(\d{1,4}\)[ -]?)?(?:\d{1,4}[ -]\d{2,4}[ -]?\d{3,4}|\d{3,4}[ -]\d{4})(?!\d)/g, replacement: '[phone removed]' },
	{ id: 'us-phone', label: 'US phone number', pattern: /(?<![\w+-])(?:1-)?(?:\([2-9]\d{2}\) ?|[2-9]\d{2}-)[2-9]\d{2}-\d{4}(?![\w-])/g, replacement: '[phone removed]' },
	{ id: 'jp-phone', label: 'Japanese phone number', pattern: /(?<![\d-])(?:0\d{1,4}-\d{1,4}-\d{4}|\(0\d{1,4}\) ?\d{1,4}-\d{4}|0[789]0\d{8})(?!\d)/g, replacement: '[phone removed]' },
];

/**
 * Custom rules, one per line: `pattern` or `pattern => replacement`.
 * Lines that are not valid regular expressions are reported, not applied.
 */
export function parseCustomRules(lines: string[]): { rules: RedactionRule[]; invalid: string[] } {
	const rules: RedactionRule[] = [];
	const invalid: string[] = [];
	lines.forEach((line, index) => {
		const trimmed = line.trim();
		if (!trimmed || trimmed.startsWith('#')) return;
		const arrow = trimmed.indexOf('=>');
		const source = arrow === -1 ? trimmed : trimmed.slice(0, arrow).trim();
		const replacement = arrow === -1 ? '[removed]' : trimmed.slice(arrow + 2).trim() || '[removed]';
		try {
			rules.push({ id: `custom-${index}`, label: 'Custom rule', pattern: new RegExp(source, 'gu'), replacement });
		} catch {
			try {
				rules.push({ id: `custom-${index}`, label: 'Custom rule', pattern: new RegExp(source, 'g'), replacement });
			} catch {
				invalid.push(trimmed);
			}
		}
	});
	return { rules, invalid };
}

export interface Redacted {
	text: string;
	/** [start, end) ranges in `text` that were replaced. */
	marks: Array<[number, number]>;
	count: number;
	/** Where a position of the original text ends up in `text`; one inside a replaced part moves past its placeholder. */
	after: (index: number) => number;
}


function expand(replacement: string, match: RegExpMatchArray, from: number, captures: Array<[number, number]>): string {
	return replacement.replace(/\$(\d)/g, (_, n: string) => {
		// Lookaround can copy text outside the match. Keep the source of each group actually used.
		const range = match.indices?.[Number(n)];
		if (range && range[0] < range[1]) captures.push([from + range[0], from + range[1]]);
		return match[Number(n)] ?? '';
	});
}

/** Applies the rules left to right; replaced text is never scanned again, so markers cannot be re-redacted. */
/** One match, in positions of the original text: `start`..`secret` is kept as it was (a label such as "password="),
 *  `secret`..`end` is taken out and `mask` put in its place. */
interface Span { start: number; secret: number; end: number; mask: string; custom?: boolean; captures?: Array<[number, number]>; rule?: string; order?: number }

/**
 * The matches of an email rule, the same ones `matchAll` finds. Every address ends its first part at an "@", so only the
 * run of characters before each "@" is tried, from its start: trying every offset of a long hex or base64 word takes
 * seconds and finds nothing else.
 */
function* emailMatches(part: string, pattern: RegExp): Generator<RegExpExecArray> {
	const re = new RegExp(pattern.source, `${pattern.flags.replace(/[gy]/g, '')}y`);
	let last = 0;
	for (let at = part.indexOf('@'); at !== -1;) {
		let start = at;
		while (start > last && /[A-Za-z0-9._%+-]/.test(part[start - 1])) start--;
		re.lastIndex = start;
		const m = start < at ? re.exec(part) : null;
		if (m) {
			yield m;
			last = start + m[0].length;
		}
		at = part.indexOf('@', m ? last : at + 1);
	}
}

/** Every match of the rules, applied one after another as before: a rule never looks inside an earlier match. */
function matchSpans(text: string, rules: RedactionRule[]): Span[] {
	let free: Array<[number, number]> = [[0, text.length]];
	const spans: Span[] = [];
	for (let order = 0; order < rules.length; order++) {
		const rule = rules[order];
		const custom = rules !== RULES_030 && rules !== RULES_040 && !BUILTIN_RULES.includes(rule);
		let flags = rule.pattern.flags;
		if (!flags.includes('g')) flags += 'g';
		if (custom && /\$\d/.test(rule.replacement) && !flags.includes('d')) flags += 'd';
		// Avoid retrying long uninterrupted words from every possible offset.
		// All three built-in versions require a literal @. Custom rules are untouched.
		const email = !custom && rule.id === 'email' && rule.pattern.source.startsWith('[A-Za-z0-9._%+-]+@');
		const re = new RegExp(rule.pattern.source, flags);
		const next: Array<[number, number]> = [];
		for (const [from, to] of free) {
			const part = text.slice(from, to);
			let last = 0;
			for (const m of email ? emailMatches(part, re) : part.matchAll(re)) {
				const at = m.index ?? 0;
				if (!m[0] || (rule.accept && !rule.accept(m[0]))) continue;
				if (at > last) next.push([from + last, from + at]);
				// "$1[removed]" keeps a label such as "password=" only when the first group really opens the match and
				// something follows it; otherwise the whole match is replaced by the expansion, as before.
				const captures: Array<[number, number]> = [];
				const label = rule.replacement.startsWith('$1') && m[1] && m[1].length < m[0].length
					&& (m.indices ? m.indices[1][0] === at : m[0].startsWith(m[1])) ? m[1] : '';
				const mask = expand(label ? rule.replacement.slice(2) : rule.replacement, m, from, captures);
				spans.push({ start: from + at, secret: from + at + label.length, end: from + at + m[0].length, mask, custom, captures, rule: rule.id, order });
				last = at + m[0].length;
			}
			if (last < part.length) next.push([from + last, to]);
		}
		free = next;
	}
	return spans;
}

/**
 * `text` with each run of Markdown marks and underscores as one space; `from`/`to` give each character's place in `text`.
 * With `edges`, only runs next to a space or an end of the text: the marks around a value go, the ones inside it stay.
 */
function flatten(text: string, edges = false): { text: string; from: number[]; to: number[] } {
	let out = '';
	const from: number[] = [], to: number[] = [];
	for (let k = 0; k < text.length;) {
		if (/[#*`>|_]/.test(text[k])) {
			let e = k;
			while (e < text.length && /[#*`>|_]/.test(text[e])) e++;
			if (edges && k > 0 && e < text.length && !/\s/.test(text[k - 1]) && !/\s/.test(text[e])) {
				for (; k < e; k++) { out += text[k]; from.push(k); to.push(k + 1); }
				continue;
			}
			out += ' '; from.push(k); to.push(e); k = e;
		} else { out += text[k]; from.push(k); to.push(k + 1); k++; }
	}
	return { text: out, from, to };
}

/** A closing bracket that ends a Markdown link `[text](…)` opened earlier on the same line. */
function closesLink(text: string, i: number): boolean {
	if (text[i] !== ')') return false;
	const line = text.slice(text.lastIndexOf('\n', i) + 1, i + 1);
	const offset = i + 1 - line.length;
	// A link opens at the start of the line, after a space, or after an opening bracket, quote or emphasis mark;
	// never inside a word, a value, inline code or after a backslash.
	for (const m of line.matchAll(/(?<=^|[\s(*"'“‘「])\[(?:[^[\]\n]|\[[^[\]\n]*\])*\]\(/g)) {
		// Follow the link's own brackets: it closes where its depth comes back to zero.
		let depth = 1;
		for (let k = (m.index ?? 0) + m[0].length; k < line.length; k++) {
			if (/\s/.test(line[k])) break;
			if (line[k] === '(') depth++;
			else if (line[k] === ')' && --depth === 0) { if (offset + k === i) return true; break; }
		}
	}
	return false;
}

/**
 * The comma or semicolon that ends a password value of 0.3.0 at `k` (an index of `text`) and is followed by a space.
 * 0.3.0 took it with the password; 0.4.0 and today read it as the sentence's own punctuation and leave it.
 */
function clausePunctuation(text: string, s: Span, last: number, k: number): boolean {
	return !!s.rule && PASSWORD_RULES.has(s.rule) && k === last && /[,;]/.test(text[k]) && /\s/.test(text[k + 1] ?? '');
}

/**
 * What to take out of `text`. With the built-in rules on, nothing is taken out less than 0.3.0 or 0.4.0 took out:
 * the characters their rules would have removed are removed too; only a closing bracket that ends a Markdown link
 * is left to the link. Each stretch of removed characters gets one placeholder. What the rules find in the message as
 * typed, before its lines were joined and its marks dropped, is taken out of `text` too.
 */
function plan(text: string, rules: RedactionRule[], assistant: boolean, typed?: Typed): Span[] {
	const spans = matchSpans(text, rules);
	if (!rules.includes(BUILTIN_RULES[0])) return spans.sort((a, b) => a.start - b.start);
	// Your own rules also see the text whole: a built-in match must not cut "password=.*" short.
	const own = rules.filter(rule => !BUILTIN_RULES.includes(rule));
	for (const s of own.length ? matchSpans(text, own) : []) {
		const order = rules.indexOf(own[s.order ?? 0]);
		if (!spans.some(o => o.order === order && o.secret === s.secret && o.end === s.end)) spans.push({ ...s, order });
	}
	const removed = new Uint8Array(text.length);
	// `removed` is every character to hide; `guarded`, those a built-in or earlier rule hides (not a custom one).
	const guarded = new Uint8Array(text.length);
	for (const s of spans) { removed.fill(1, s.secret, s.end); if (!s.custom) guarded.fill(1, s.secret, s.end); }
	for (const floor of [matchSpans(text, RULES_030), matchSpans(text, RULES_040)]) {
		for (const s of floor) for (let k = s.secret; k < s.end; k++) if (!closesLink(text, k) && !clausePunctuation(text, s, s.end - 1, k)) removed[k] = guarded[k] = 1;
	}
	// The text flattened as 0.3.0 and 0.4.0 flattened the assistant's line (Markdown marks and underscores, each run
	// one space) is checked with the built-in and earlier rules too, so snake_case or doubled marks hide nothing.
	const flat = flatten(text);
	if (flat.text !== text) {
		for (const floor of [matchSpans(flat.text, assistant ? rules : BUILTIN_RULES), matchSpans(flat.text, RULES_030), matchSpans(flat.text, RULES_040)]) {
			for (const s of floor) {
				if (s.custom) {
					// Assistant lines used to reach custom rules with underscores already replaced by spaces.
					const secret = flat.from[s.secret], end = flat.to[s.end - 1];
					const captures = s.captures?.map(([a, b]): [number, number] => [flat.from[a], flat.to[b - 1]]);
					spans.push({ ...s, start: flat.from[s.start], secret, end, captures });
					removed.fill(1, secret, end);
					continue;
				}
				for (let k = s.secret; k < s.end; k++) for (let o = flat.from[k]; o < flat.to[k]; o++) if (!closesLink(text, o) && !clausePunctuation(text, s, flat.from[s.end - 1], o)) removed[o] = guarded[o] = 1;
			}
		}
		// A rule written with spaces can come before one that matched the original spelling.
		if (assistant) spans.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
		// A value in bold or code after its label, with such marks inside it as well.
		const edges = flatten(text, true);
		if (edges.text !== text && edges.text !== flat.text) for (const s of matchSpans(edges.text, BUILTIN_RULES)) {
			for (let k = s.secret; k < s.end; k++) for (let o = edges.from[k]; o < edges.to[k]; o++) if (!closesLink(text, o)) removed[o] = guarded[o] = 1;
		}
	}
	// Kept apart from `spans`: a placeholder found in `text` itself is preferred.
	const asTyped: Span[] = [];
	if (typed && typed.original !== text) {
		for (const s of plan(typed.original, rules, assistant)) {
			const secret = typed.lo[s.secret], end = typed.hi[s.end];
			// Found in a part that was dropped, such as a code block: nothing of it is left to hide.
			if (!text.slice(secret, end).trim()) continue;
			asTyped.push({ ...s, start: secret, secret, end });
			removed.fill(1, secret, end);
			if (!s.custom) guarded.fill(1, secret, end);
		}
	}
	const out: Span[] = [];
	for (let k = 0; k < text.length; k++) {
		if (!removed[k]) continue;
		let e = k;
		while (e < text.length && removed[e]) e++;
		// The placeholder of today's rule that removed part of this stretch, so it still says what was there.
		const within = (s: Span) => s.secret >= k && s.end <= e && s.secret < s.end;
		const own = spans.find(within) ?? asTyped.find(within);
		// A custom placeholder may repeat what it matched ("$1"). Over a secret a built-in or earlier rule hides, it
		// gives way to [removed]; elsewhere it still goes through the built-in rules.
		const covers = own?.custom && (guarded.subarray(own.secret, own.end).includes(1) || own.captures?.some(([a, b]) => {
			if (guarded.subarray(a, b).includes(1)) return true;
			// Another match can hide a group even inside this one. The same rule at the same positions counts once.
			if (!assistant || flat.text === text) return false;
			return spans.some(s => s.custom && s.secret < b && a < s.end
				&& (s.order !== own.order || s.secret !== own.secret || s.end !== own.end));
		}));
		const mask = !own || covers ? '[removed]' : own.custom ? redact(own.mask, BUILTIN_RULES).text : own.mask;
		out.push({ start: k, secret: k, end: e, mask, custom: !!own?.custom && !covers });
		k = e;
	}
	return out;
}

/** The message as typed, and where each of its positions is in the text to redact. */
export interface Typed { original: string; lo: ArrayLike<number>; hi: ArrayLike<number> }

export function redact(text: string, rules: RedactionRule[], assistant = false, typed?: Typed): Redacted {
	const marks: Array<[number, number]> = [];
	let out = '';
	let at = 0;
	const spans = plan(text, rules, assistant, typed);
	for (const s of spans) {
		out += text.slice(at, s.secret);
		marks.push([out.length, out.length + s.mask.length]);
		out += s.mask;
		at = s.end;
	}
	out += text.slice(at);
	const after = (index: number) => {
		let shift = 0;
		for (let i = 0; i < spans.length && spans[i].secret < index; i++) {
			if (index < spans[i].end) return marks[i][1];
			shift = marks[i][1] - spans[i].end;
		}
		return index + shift;
	};
	return { text: out, marks, count: spans.length, after };
}

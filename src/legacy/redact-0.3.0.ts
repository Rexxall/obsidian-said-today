// Kept verbatim from that release: its built-in rules are the floor no later version may redact less than.
export interface RedactionRule {
	id: string;
	label: string;
	pattern: RegExp;
	/** May use $1-style groups. */
	replacement: string;
}

const KEY = '[key removed]';

/** Built-in rules, applied in this order. Each runs only on text no earlier rule has already replaced. */
export const BUILTIN_RULES: RedactionRule[] = [
	{ id: 'private-key', label: 'Private key block', pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, replacement: '[private key removed]' },
	{ id: 'jwt', label: 'JSON web token', pattern: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, replacement: '[token removed]' },
	{ id: 'anthropic', label: 'Anthropic key', pattern: /\bsk-ant-[A-Za-z0-9_-]{20,}/g, replacement: KEY },
	{ id: 'openai', label: 'OpenAI key', pattern: /\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{16,}/g, replacement: KEY },
	{ id: 'google', label: 'Google API key', pattern: /\bAIza[0-9A-Za-z_-]{35}\b/g, replacement: KEY },
	{ id: 'aws', label: 'AWS access key', pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, replacement: KEY },
	{ id: 'github', label: 'GitHub token', pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g, replacement: KEY },
	{ id: 'slack', label: 'Slack token', pattern: /\bxox[abpres]-[A-Za-z0-9-]{10,}/g, replacement: KEY },
	{ id: 'db-url', label: 'Database connection string', pattern: /\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis|rediss|amqp|mssql):\/\/[^\s'"`<>]+/g, replacement: '[connection string removed]' },
	{ id: 'password', label: 'Password', pattern: /((?:password|passwd|passcode|pwd|密码|口令|激活码|验证码|パスワード)\s*(?:is|是|为|[:：=])\s*)[^\s'"，。、；：！？）]{4,}/gi, replacement: '$1[removed]' },
	{ id: 'email', label: 'Email address', pattern: /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.(?!(?:png|jpe?g|gif|webp|heic|mov|mp4|pdf|md)\b)[A-Za-z]{2,}/g, replacement: '[email]' },
	{ id: 'cn-id', label: 'Chinese ID number', pattern: /(?<!\d)\d{17}[\dXx](?!\d)/g, replacement: '[ID number removed]' },
	{ id: 'cn-phone', label: 'Chinese mobile number', pattern: /(?<![\d+])1[3-9]\d{9}(?!\d)/g, replacement: '[phone removed]' },
	{ id: 'jp-phone', label: 'Japanese phone number', pattern: /(?<![\d-])0\d{1,4}-\d{1,4}-\d{4}(?!\d)/g, replacement: '[phone removed]' },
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
}

interface Segment { text: string; marked: boolean }

function expand(replacement: string, match: RegExpMatchArray): string {
	return replacement.replace(/\$(\d)/g, (_, n: string) => match[Number(n)] ?? '');
}

/** Applies the rules left to right; replaced text is never scanned again, so markers cannot be re-redacted. */
export function redact(text: string, rules: RedactionRule[]): Redacted {
	let segments: Segment[] = [{ text, marked: false }];
	let count = 0;
	for (const rule of rules) {
		const re = new RegExp(rule.pattern.source, rule.pattern.flags.includes('g') ? rule.pattern.flags : `${rule.pattern.flags}g`);
		const next: Segment[] = [];
		for (const seg of segments) {
			if (seg.marked || !seg.text) { next.push(seg); continue; }
			let last = 0;
			for (const m of seg.text.matchAll(re)) {
				const start = m.index ?? 0;
				if (!m[0]) continue;
				if (start > last) next.push({ text: seg.text.slice(last, start), marked: false });
				next.push({ text: expand(rule.replacement, m), marked: true });
				count++;
				last = start + m[0].length;
			}
			if (last < seg.text.length) next.push({ text: seg.text.slice(last), marked: false });
		}
		segments = next;
	}
	const marks: Array<[number, number]> = [];
	let out = '';
	for (const seg of segments) {
		if (seg.marked) marks.push([out.length, out.length + seg.text.length]);
		out += seg.text;
	}
	return { text: out, marks, count };
}

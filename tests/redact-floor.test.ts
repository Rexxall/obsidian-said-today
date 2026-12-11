import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BUILTIN_RULES, redact } from '../src/redact';
import { BUILTIN_RULES as RULES_030, redact as redact030 } from './fixtures/redact-0.3.0';

// Things people type to an assistant; each line is one message. Everything here is made up.
const SAMPLES = [
	'password: tomato1234', 'Password is hunter2x', 'wifiPassword: tomato1234', 'db_password=tomato1234 ok', 'my passwd=abc12345',
	'passcode: 778899', 'pwd: secret99', '密码是 abc12345', '密码：tomato2026，记得改', '口令为 zz9911', '验证码：883421', '激活码: AB12-CD34',
	'パスワードは abc-999 です', 'パスワード：tomato2026', 'the password: (none)', 'PASSWORD = Tomato!2026',
	'key sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123', 'sk-proj-abcdefghijklmnop1234', 'AIzaSyA1234567890abcdefghijklmnopqrstuv',
	'AKIAABCDEFGHIJKLMNOP', 'ghp_abcdefghijklmnopqrstuvwxyz0123', 'xoxb-1234567890-abcdef', 'eyJhbGciOiJIUzI1.eyJzdWIiOiIxMjM0.SflKxwRJSMeKKF2QT4',
	'postgres://user:pw@db.example.org:5432/app', 'mongodb+srv://u:p@cluster.example.net/db',
	'mail alice@example.org or bob.smith+tag@example.co.jp', 'photo at img@2x.png stays',
	'身份证 11010519491231002X', '手机 13812345678', '电话 090-1234-5678', '(03) 1234-5678', 'mobile 09012345678',
	'card 4111 1111 1111 1111 exp 12/29', 'card 4111 1111 1111 1111 12/29', '5555-5555-5555-4444', 'amex 3782 822463 10005',
	'call +81 90-1234-5678', 'call +1 (415) 555-0123', 'password: Kiwi123!', 'https://example.org/?password=tomato123(secretTail)', '[手册](https://example.org/?password=abcd)', '[手册](https://example.org/?password=[abcd])', 'x?password=Kiwi2026) y', '?password=Kiwi)blue99', '[help](local)\n?password=Kiwi2026))', '[手册](https://example.org/a(b)/?password=abcd)', 'https://example.org/cb?code=abcdef123&state=1', '[doc](https://example.org/x?token=sampletoken)',
	'-----BEGIN PRIVATE KEY-----\nMIIEv\n-----END PRIVATE KEY-----',
];

/** The positions of `text` that a redaction replaced, recovered from the kept parts of its output. */
function removedAt(text: string, out: { text: string; marks: Array<[number, number]> }): Set<number> {
	const kept: string[] = [];
	let at = 0;
	for (const [start, end] of out.marks) { kept.push(out.text.slice(at, start)); at = end; }
	kept.push(out.text.slice(at));
	const removed = new Set<number>();
	let cursor = 0;
	kept.forEach((part, i) => {
		// The last kept part ends the message; the others are found in order.
		const found = i === kept.length - 1 ? text.length - part.length : text.indexOf(part, cursor);
		for (let k = cursor; k < found; k++) removed.add(k);
		cursor = found + part.length;
	});
	return removed;
}

test('every sample redacts at least every character 0.3.0 redacted', () => {
	for (const text of SAMPLES) {
		const before = removedAt(text, redact030(text, RULES_030));
		const now = removedAt(text, redact(text, BUILTIN_RULES));
		// A closing bracket 0.3.0 swallowed with a value belongs to the link around it, not to the secret (0.4.0 review, item 10).
		// A closing bracket that ends a Markdown link opened earlier on the same line belongs to the link (0.4.0 review, item 10).
		const closesLink = (i: number) => {
			if (text[i] !== ')') return false;
			const open = text.lastIndexOf('](', i);
			if (open < text.lastIndexOf('\n', i) + 1) return false;
			const inside = text.slice(open + 2, i);
			return !/\s/.test(inside) && (inside.match(/\(/g)?.length ?? 0) === (inside.match(/\)/g)?.length ?? 0);
		};
		const kept = [...before].filter(i => !now.has(i) && !closesLink(i));
		assert.deepEqual(kept.map(i => text[i]).join(''), '', `0.3.0 removed more of "${text}": now ${redact(text, BUILTIN_RULES).text}`);
	}
});

// 0.4.0 already redacted these; a later version must not redact less.
const SAMPLES_040 = ['?token=ab(cd)ef', 'https://example.org/cb?password=tomato123(secretTail)', 'call +44 (0)20 7946 0958 later', 'x?password=Kiwi[blue]99 y', 'x?token=[May]Blue42 y', '?token=]Blue4299 x', '?password=Kiwi)blue99'];
test('samples 0.4.0 redacted stay redacted', () => {
	for (const text of SAMPLES_040) assert.ok(redact(text, BUILTIN_RULES).count > 0 && !/secretTail|cd\)ef|7946 0958|blue\]99|Blue42|blue99/.test(redact(text, BUILTIN_RULES).text), redact(text, BUILTIN_RULES).text);
});

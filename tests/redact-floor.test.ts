import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BUILTIN_RULES, redact } from '../src/redact';
import { BUILTIN_RULES as RULES_030, redact as redact030 } from './fixtures/redact-0.3.0';
import { BUILTIN_RULES as RULES_040, redact as redact040 } from '../src/legacy/redact-0.4.0';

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
	'password: ?pass=1234', 'https://a.com/?token=12345?password=6789', '?password=ab](cd)ef', 'Use prod_AKIAIOSFODNN7EXAMPLE', 'AKIAIOSFODNN7EXAMPLE_backup', 'key_sk-proj-abcdefghijklmnop1234', 'AIzaSyA12345678901234567890123456789012_old', 'old_xoxb-123456789012', 'password: #key=123456', '密码：a&secret=123456', '[a](b)?c=(1&token=abcdef)', 'foo](bar?token=abcdef)', '[手册](https://example.org/a(b(c))/?password=abcd)', '[db](postgres://user:secret@host/db)', 'password_is_tomato2026', 'pw_hunter22', 'card_4111_1111_1111_1111', 'call +1_415_555_0123', 'https://example.org/?password=a)b[c](d)ef', 'postgres://u:p)a[b](c)@host/db', '[chart [Q4]](https://example.org/?token=123456)', 'see (postgres://u:p@host/db) ok', '`[doc](https://example.org/?token=secret123)`', 'https://example.org/?password=a)-[c](d)ef', 'postgres://u:p)_[b](c)@host/db', 'postgres://u:p):[b](c)@host/db', '\\[doc](https://example.org/?token=secret123)',
];

/** The positions of `text` that do not survive into `out`, by a longest common subsequence of the two. */
function removedAt(text: string, out: { text: string }): Set<number> {
	const a = Array.from(text), b = Array.from(out.text);
	const L = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
	for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
	const removed = new Set<number>();
	let i = 0, j = 0;
	while (i < a.length) {
		if (j < b.length && a[i] === b[j] && L[i][j] === L[i + 1][j + 1] + 1) { i++; j++; }
		else if (j < b.length && L[i][j + 1] >= L[i + 1][j]) j++;
		else removed.add(i++);
	}
	return removed;
}

test('every sample redacts at least every character 0.3.0 and 0.4.0 redacted', () => {
	for (const text of SAMPLES) for (const before of [removedAt(text, redact030(text, RULES_030)), removedAt(text, redact040(text, RULES_040))]) {
		const now = removedAt(text, redact(text, BUILTIN_RULES));
		// A closing bracket that ends a Markdown link [text](…) opened earlier on the same line belongs to the link (0.4.0 review, item 10).
		const closesLink = (i: number) => {
			if (text[i] !== ')') return false;
			const start = text.lastIndexOf('\n', i) + 1;
			for (const m of text.slice(start, i + 1).matchAll(/(?<=^|[\s(*"'“‘「])\[(?:[^[\]\n]|\[[^[\]\n]*\])*\]\(/g)) {
				let depth = 1;
				for (let k = start + (m.index ?? 0) + m[0].length; k <= i; k++) {
					if (/\s/.test(text[k])) break;
					if (text[k] === '(') depth++;
					else if (text[k] === ')' && --depth === 0) { if (k === i) return true; break; }
				}
			}
			return false;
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

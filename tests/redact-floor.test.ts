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
	'call +81 90-1234-5678', 'call +1 (415) 555-0123', 'https://example.org/cb?code=abcdef123&state=1', '[doc](https://example.org/x?token=sampletoken)',
	'-----BEGIN PRIVATE KEY-----\nMIIEv\n-----END PRIVATE KEY-----',
];

/** Words of the message that `out` no longer contains: what a redaction took out. */
const removed = (text: string, out: string) => text.split(/\s+/).filter(w => w.length > 3 && !out.includes(w));

test('every sample redacts at least what 0.3.0 redacted', () => {
	for (const text of SAMPLES) {
		const before = redact030(text, RULES_030).text;
		const now = redact(text, BUILTIN_RULES).text;
		for (const word of removed(text, before)) assert.ok(!now.includes(word), `0.3.0 removed "${word}" from "${text}", this version keeps it: ${now}`);
	}
});

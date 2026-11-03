import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BUILTIN_RULES, parseCustomRules, redact } from '../src/redact';

const run = (text: string) => redact(text, BUILTIN_RULES);

test('keys and tokens of each provider are replaced', () => {
	const samples: Array<[string, string]> = [
		['sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', '[key removed]'],
		['sk-proj-ABCDEFGHIJKLMNOPQRSTUVWX', '[key removed]'],
		['AIzaSyA1234567890abcdefghijklmnopqrstuv', '[key removed]'],
		['AKIAIOSFODNN7EXAMPLE', '[key removed]'],
		['ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123', '[key removed]'],
		['github_pat_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123', '[key removed]'],
		['xoxb-123456789012-ABCDEFGHIJ', '[key removed]'],
		['eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c', '[token removed]'],
		['postgres://user:pw@db.example.com:5432/app', '[connection string removed]'],
	];
	for (const [secret, replacement] of samples) {
		const r = run(`token ${secret} end`);
		assert.equal(r.text, `token ${replacement} end`, secret);
		assert.equal(r.count, 1);
		assert.deepEqual(r.marks, [[6, 6 + replacement.length]]);
	}
});

test('private key blocks, passwords, emails, ID and phone numbers', () => {
	assert.equal(run('-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----').text, '[private key removed]');
	assert.equal(run('password: hunter22').text, 'password: [removed]');
	assert.equal(run('密码是 abcd1234，记住').text, '密码是 [removed]，记住');
	assert.equal(run('mail me at someone@example.com now').text, 'mail me at [email] now');
	assert.equal(run('see photo@2x.png').text, 'see photo@2x.png');
	assert.equal(run('身份证 11010519491231002X').text, '身份证 [ID number removed]');
	assert.equal(run('电话 13812345678').text, '电话 [phone removed]');
	assert.equal(run('call 03-1234-5678 or 090-1234-5678').text, 'call [phone removed] or [phone removed]');
	assert.equal(run('order 1234567890123').text, 'order 1234567890123');
});

test('replaced text is never scanned again and marks line up', () => {
	const r = run('a sk-ABCDEFGHIJKLMNOPQRSTUV and bob@example.com');
	assert.equal(r.text, 'a [key removed] and [email]');
	assert.deepEqual(r.marks.map(([s, e]) => r.text.slice(s, e)), ['[key removed]', '[email]']);
	assert.equal(redact('nothing here', BUILTIN_RULES).count, 0);
});

test('custom rules parse, including replacements and invalid lines', () => {
	const { rules, invalid } = parseCustomRules(['ACME-\\d{6} => [ticket]', 'Project Nimbus', '# a comment', '', '(unclosed']);
	assert.equal(rules.length, 2);
	assert.deepEqual(invalid, ['(unclosed']);
	const r = redact('ACME-123456 for Project Nimbus', rules);
	assert.equal(r.text, '[ticket] for [removed]');
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assistantContext } from '../src/clean';
import { toEntry } from '../src/collect';
import { BUILTIN_RULES, luhn, parseCustomRules, redact } from '../src/redact';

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

test('card numbers pass a checksum; phones with a country code; passwords in more forms; secrets in links', () => {
	assert.equal(run('card 4111 1111 1111 1111 exp 12/29').text, 'card [card number removed] exp 12/29');
	assert.equal(run('5555-5555-5555-4444').text, '[card number removed]');
	assert.equal(run('order 2026120712345678 shipped').text, 'order 2026120712345678 shipped');
	assert.ok(luhn('4111111111111111') && !luhn('4111111111111112') && !luhn('0000000000000000'));
	assert.equal(run('call +81 90-1234-5678 or (03) 1234-5678').text, 'call [phone removed] or [phone removed]');
	assert.equal(run('mobile 09012345678').text, 'mobile [phone removed]');
	// A comma and a space after the value belong to the sentence (as in 0.4.0); the value itself is hidden whole.
	assert.equal(run('password: tomato-2026, check it').text, 'password: [removed], check it');
	assert.equal(run('pw is hunter2 ok').text, 'pw is [removed] ok');
	assert.equal(run('login admin / pass tomato2026').text, 'login admin / pass [removed]');
	assert.equal(run('パスワードは abc-999 です').text, 'パスワードは [removed] です');
	assert.equal(run('暗証番号は 4821 です').text, '暗証番号は [removed] です');
	assert.equal(run('pin: 4821').text, 'pin: [removed]');
	assert.equal(run('https://example.com/reset?token=abcdef1234567890&lang=en').text, 'https://example.com/reset?token=[removed]&lang=en');
	// Ordinary words stay.
	for (const plain of ['the bus pass is valid', 'pass the salt', 'pin it to the top', 'my password is ok', 'see https://x.com/?code=1']) assert.equal(run(plain).text, plain);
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

test('card numbers need a card shape: dates, millisecond timestamps and long ids that pass the checksum stay as typed', () => {
	assert.equal(run('from 2026-12-01 2026-12-03 ok').text, 'from 2026-12-01 2026-12-03 ok');
	assert.equal(run('at 1765340000006 ms').text, 'at 1765340000006 ms');
	assert.equal(run('id 1234567890123456785').text, 'id 1234567890123456785');
	assert.equal(run('card 4111111111111111').text, 'card [card number removed]');
	assert.equal(run('amex 3782 822463 10005').text, 'amex [card number removed]');
	assert.equal(run('mixed 4111 1111-1111 1111').text, 'mixed 4111 1111-1111 1111');
});

// Codex review of 0.4.0 (2026-12-11): each of these was left as typed.
test('0.4.0 gaps: camelCase password keys, links keep their closing bracket, a card followed by its expiry, US phone format', () => {
	assert.equal(run('wifiPassword: tomato1234').text, 'wifiPassword: [removed]');
	assert.equal(run('db_password=tomato1234 ok').text, 'db_password=[removed] ok');
	assert.equal(run('see [the manual](https://example.org/docs?token=sampletoken) now').text, 'see [the manual](https://example.org/docs?token=[removed]) now');
	assert.equal(run('card 4111 1111 1111 1111 12/29').text, 'card [card number removed] 12/29');
	assert.equal(run('call +1 (415) 555-0123 today').text, 'call [phone removed] today');
});

test('a link keeps its closing bracket when the secret in it is bracketed', () => {
	assert.equal(run('[手册](https://example.org/?password=[abcd])').text, '[手册](https://example.org/?password=[removed])');
	assert.equal(run('see ?code=2026 here').text, 'see ?code=2026 here', 'short values of other keys stay as in 0.4.0');
});

test('a link whose path has brackets keeps its own closing bracket; one-letter passwords stay as before', () => {
	assert.equal(run('[手册](https://example.org/a(b)/?password=abcd)').text, '[手册](https://example.org/a(b)/?password=[removed])');
	assert.equal(run('see ?password=a here').text, 'see ?password=a here');
});

test('links keep their own closing bracket, nested or not; a custom rule never lets less through than the built-in ones', () => {
	assert.equal(run('[手册](https://example.org/a(b(c))/?password=abcd)').text, '[手册](https://example.org/a(b(c))/?password=[removed])');
	assert.equal(run('[db](postgres://user:secret@host/db)').text, '[db]([connection string removed])');
	const custom = parseCustomRules(['(\\]Blue)4299 => $1[x]']).rules;
	assert.equal(redact('?token=]Blue4299', [...BUILTIN_RULES, ...custom]).text, '?token=[removed]', 'all of it hidden');
});

// Review round 5 (Gemini).
test('custom rules whose first group is not at the start, or that remove nothing, replace the whole match as before', () => {
	const rules = (line: string) => [...BUILTIN_RULES, ...parseCustomRules([line]).rules];
	assert.equal(redact('use acme_live_1234567890abcdef (prod billing)', rules('acme_live_\\w+ \\(([^)]+)\\) => $1 [key]')).text, 'use prod billing [key]');
	assert.equal(redact('ticket INTERNAL-998877 (project alpha)', rules('INTERNAL-\\d+ \\(([^)]+)\\) => $1 [redacted]')).text, 'ticket project alpha [redacted]');
	assert.equal(redact('say foo now', rules('(foo) => $1[tag]')).text, 'say foo[tag] now');
	assert.equal(run('see (postgres://u:p@host/db) ok').text, 'see ([connection string removed] ok', 'the placeholder still says what was there');
	assert.equal(run('[chart [Q4]](https://example.org/?token=123456)').text, '[chart [Q4]](https://example.org/?token=[removed])');
});

test('a custom placeholder that repeats its match goes through the built-in rules', () => {
	const rules = [...BUILTIN_RULES, ...parseCustomRules(['sk_live_\\w+ \\(([^)]+)\\) => $1 [key]']).rules];
	assert.ok(!redact('use sk_live_1234567890abcdef (password_is_hunter22)', rules).text.includes('hunter22'));
});

test('a custom rule that keeps a secret a built-in rule hides gives way to [removed]', () => {
	const rules = [...BUILTIN_RULES, ...parseCustomRules(['ref: \\?token=(\\S+) => $1']).rules];
	assert.ok(!redact('ref: ?token=]Blue4299', rules).text.includes('Blue4299'));
	const named = [...BUILTIN_RULES, ...parseCustomRules(['Project Nimbus => [proj]']).rules];
	assert.equal(redact('see Project Nimbus today', named).text, 'see [proj] today');
});

test('custom lookaround captures cannot copy protected text outside the match', () => {
	const mask = (text: string, line: string) => redact(text, [...BUILTIN_RULES, ...parseCustomRules([line]).rules]).text;
	const ref = 'ref: ?token=]Blue4299';
	assert.equal(mask(ref, 'ref: \\?token=(?=(\\S+)) => $1'), '[removed]');
	assert.equal(mask('a@example.org ' + ref, '(ref): (?=\\?token=(\\S+)) => [$2]'), '[email] [removed]?token=[removed]');
	assert.equal(mask(ref + ' end', '(?<=(Blue4299) )end => [$1]'), 'ref: ?token=[removed] [removed]');
	assert.equal(mask(ref, '(ref): (?=\\?token=(\\S+)) => [$1]'), '[ref]?token=[removed]', 'an unused capture does not block a safe replacement');
	assert.equal(mask('ref: garden', 'ref: (?=(\\w+)) => [$1]'), '[garden]garden');
	assert.equal(mask('Blue4299 ' + ref, 'Blue4299 ref: (?=\\?token=\\](\\w+)) => $1'), '[removed]?token=[removed]', 'same text, different capture position');
});

test('a protected label leaves a safe custom marker intact', () => {
	const mask = (replacement: string) => redact('?token=]Blue4299 visible', [
		...BUILTIN_RULES, ...parseCustomRules(['(\\]Blue4299) visible => ' + replacement]).rules,
	]).text;
	assert.equal(mask('$1[tag]'), '?token=[tag]');
	assert.equal(mask('$1[tag]$1'), '?token=[removed]');
});

test('a clause mark still counts towards the minimum password length', () => {
	assert.equal(run('ATM暗証番号=7x9; verify').text, 'ATM暗証番号=[removed]; verify');
	assert.equal(run('ATM暗証番号=7x9, verify').text, 'ATM暗証番号=[removed], verify');
	assert.equal(run('ATM暗証番号=7x9 verify').text, 'ATM暗証番号=7x9 verify');
});

test('a comma or semicolon followed by a space ends a password; inside the value, or at the very end, it stays hidden', () => {
	assert.equal(run('The cabin wifi password is Sunny-Trail-42, add it to the list').text, 'The cabin wifi password is [removed], add it to the list');
	assert.equal(run('password: abcd1234; then the door code').text, 'password: [removed]; then the door code');
	assert.equal(run('pw: tomato99, please').text, 'pw: [removed], please');
	assert.equal(run('pass tomato2026, then').text, 'pass [removed], then');
	// Not followed by a space: part of the password, hidden whole.
	assert.equal(run('password: a,b,c,d1 next').text, 'password: [removed] next');
	assert.equal(run('password=Kiwi,2026;x ok').text, 'password=[removed] ok');
	assert.equal(run('password: abcd1234,').text, 'password: [removed]');
	assert.equal(run('password: abcd,;  x').text, 'password: [removed];  x');
	// Only the last mark before the space is left: 0.3.0 and 0.4.0 hid everything before it too.
	assert.equal(run('password: Kiwi2026,, next').text, 'password: [removed], next');
});

test('a built-in password match never cuts a custom rule short', () => {
	const rules = [...BUILTIN_RULES, ...parseCustomRules(['password=.*']).rules];
	for (const value of ['7x9', 'Sunny42']) {
		assert.ok(!redact(`password=${value}; recovery=Blue42981`, rules).text.includes('Blue42981'));
	}
});

test('a private key block without its last line is taken out too, and the words after it stay', () => {
	const line = 'MADEUPKEYLINE0Ab9'.padEnd(64, 'Ab9');
	const half = `-----BEGIN RSA PRIVATE KEY-----\n${line}\n${line}\n${line.slice(0, 23)}`;
	assert.equal(run(`use this\n${half}`).text, 'use this\n[private key removed]');
	assert.equal(run(`${half}\nplease store it`).text, '[private key removed]\nplease store it');
	assert.equal(run(`${half.replace(/\n/g, ' ／ ')} ／ please store it`).text, '[private key removed] ／ please store it');
	assert.equal(run(`"key": "${half.replace(/\n/g, '\\n')}"`).text, '"key": "[private key removed]"');
	assert.equal(run(`-----BEGIN RSA PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,0A1B2C3D\n\n${line}`).text, '[private key removed]');
	assert.equal(run(`-----BEGIN PGP PRIVATE KEY BLOCK-----\n\n${line}\n=Ab9x\n-----END PGP PRIVATE KEY BLOCK-----\nok`).text, '[private key removed]\nok');
	assert.equal(run('What does -----BEGIN PRIVATE KEY----- mean in this file?').text, 'What does [private key removed] mean in this file?');
});

test('passwords in quotes are taken out whole, the quotes and what follows stay', () => {
	for (const [typed, want] of [
		['password="Fake42"', 'password="[removed]"'],
		["password = 'Fake42' # local", "password = '[removed]' # local"],
		['{"password":"Fake42","user":"demo"}', '{"password":"[removed]","user":"demo"}'],
		["{'db_password': 'Fake42'}", "{'db_password': '[removed]'}"],
		['{"password": 123456, "a": 1}', '{"password": [removed], "a": 1}'],
		['{\\"password\\":\\"Fake42\\"}', '{\\"password\\":\\"[removed]\\"}'],
		['password is "correct horse 42" for now', 'password is "[removed]" for now'],
		['pw="Fake42" and pin: \'4821\'', 'pw="[removed]" and pin: \'[removed]\''],
		['password "Fake42" works', 'password "[removed]" works'],
		['密码是"假的 1234"，记住', '密码是"[removed]"，记住'],
		['password="Fake\\"42" x', 'password="[removed]" x'],
		['password="Fake42', 'password="[removed]'],
	]) assert.equal(run(typed).text, want);
	for (const same of ['password: ""', '<input type="password" name="login" value="">', '{"password": null}', '{"password": {"type": "string"}}', 'the "password" field is empty']) assert.equal(run(same).text, same);
});

const FAKE = 'Ab3dE5fG7hJ9kL2mN4pQ6rS8tU1vW3xY5zA7bC9dE1fG3h';
test('keys of more services, bearer headers and named secrets are taken out', () => {
	const f = (n: number) => FAKE.slice(0, n);
	const secrets: Array<[string, string]> = [
		[`sk_live_${f(24)}`, '[key removed]'], [`rk_test_${f(24)}`, '[key removed]'], [`whsec_${f(32)}`, '[key removed]'],
		[`hf_${f(34)}`, '[key removed]'], [`npm_${f(36)}`, '[key removed]'], [`glpat-${f(20)}`, '[key removed]'],
		[`gsk_${f(40)}`, '[key removed]'], [`xai-${f(40)}`, '[key removed]'], [`GOCSPX-${f(28)}`, '[key removed]'],
		[`123456789:AA${f(33)}`, '[key removed]'], [`SG.${f(22)}.${f(43)}`, '[key removed]'],
		[`xapp-1-A012345-6789-${f(20)}`, '[key removed]'],
		[`https://hooks.slack.com/services/T00000000/B00000000/${f(24)}`, '[key removed]'],
	];
	for (const [secret, mask] of secrets) assert.equal(run(`use ${secret} now`).text, `use ${mask} now`, secret);
	for (const [typed, want] of [
		[`Authorization: Bearer ${f(30)}`, 'Authorization: Bearer [removed]'],
		[`curl -H "authorization: Basic ZGVtbzpmYWtl"`, 'curl -H "authorization: Basic [removed]"'],
		[`AWS_SECRET_ACCESS_KEY=${f(20)}/${f(19)} next`, 'AWS_SECRET_ACCESS_KEY=[removed] next'],
		[`API_KEY=${f(16)}`, 'API_KEY=[removed]'], [`"apiKey": "${f(16)}"`, '"apiKey": "[removed]"'],
		[`CLIENT_SECRET='${f(16)}'`, "CLIENT_SECRET='[removed]'"], [`my token is ${f(20)}, thanks`, 'my token is [removed], thanks'],
		['passphrase: tomato-soup-7', 'passphrase: [removed]'], [`密钥是${f(16)}，记住`, '密钥是[removed]，记住'], [`APIキーは${f(16)}です`, 'APIキーは[removed]です'],
		['call 415-555-0123 or (415) 555-0199', 'call [phone removed] or [phone removed]'],
	]) assert.equal(run(typed).text, want);
});

test('sentences that only look like keys stay as typed', () => {
	for (const same of [
		'max_tokens=128000', 'the token is expired again', 'token: 2048 is too small', 'secret: github.secrets.DEPLOY', 'apiKey: process.env.API_KEY',
		'const token = getToken2()', 'the api key is missing', '密钥是什么？', '密钥是从设置里读的', 'Bearer authentication is off', 'the bearer of this letter',
		'the hf_transfer package', 'npm_config_registry is set', 'range 200-300 and 1200-1300', '2026-03-10 23:30', 'server 10.0.0.1 runs 1.2.3.4', 'sk_live_ is the prefix', 'the passphrase prompt',
	]) assert.equal(run(same).text, same);
});

test('a private key with no end line in short lines; a length after "key is" or "token is" stays', () => {
	assert.equal(run('-----BEGIN PRIVATE KEY----- ／ YWJjZGVm ／ MTIzNDU2 ／ thanks').text, '[private key removed] ／ thanks');
	for (const said of ['The API key is 32-character-long.', 'The token is 32-characters long.', 'the secret key is 256-bit-encrypted now']) assert.equal(run(said).text, said);
});

test('a long word without @ passes through every rule quickly, and an address inside long text is still hidden', () => {
	const word = 'q'.repeat(20_000);
	const t0 = performance.now();
	assert.equal(redact(word, BUILTIN_RULES, true).text, word);
	assert.ok(performance.now() - t0 < 1_000, `${(performance.now() - t0).toFixed(0)} ms`);
	assert.equal(redact(`${'q'.repeat(300)} bob@example.org ${'q'.repeat(300)}`, BUILTIN_RULES).text, `${'q'.repeat(300)} [email] ${'q'.repeat(300)}`);
});

test('a long word next to an @ in a code block is checked in well under a second, and addresses are still found', () => {
	const long = 'deadbeef01'.repeat(1_500);
	for (const body of [`${long} x@y`, `${long}@y`, `x@${long}`, `${long} mail bob@example.org`]) {
		const text = `look\n\`\`\`\n${body}\n\`\`\`\nok`;
		const u = { source: 'claude' as const, at: 1, day: '2026-03-10', time: '10:00', sessionId: 's', sessionTitle: '', text, context: assistantContext(text), reply: text, hasImage: false };
		const t0 = performance.now();
		const e = toEntry(u, BUILTIN_RULES, 0);
		assert.ok(performance.now() - t0 < 1_000, `${(performance.now() - t0).toFixed(0)} ms`);
		assert.ok(!e.shown.includes('bob@example.org'));
	}
	for (const [text, want] of [
		['a@b@c.org', 'a@[email]'], ['a@b.com-d@e.org', '[email]'], ['a@b.com@c.org', '[email]@c.org'],
		['@x.org a@i.png b@i.png.org', '@x.org a@i.png [email]'], ['x+y%z@q-r.co.uk.', '[email].'],
	]) assert.equal(redact(text, BUILTIN_RULES).text, want);
});

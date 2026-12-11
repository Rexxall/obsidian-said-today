import assert from 'node:assert/strict';
import { test } from 'node:test';
import { IMAGE_NOTE, PASTED_NOTE, assistantContext, cleanUserText, limitLength, oneLine, shortContext } from '../src/clean';

test('keeps the typed part and drops injected reminders', () => {
	const r = cleanUserText('<system-reminder>injected</system-reminder>\nFix the tests please');
	assert.equal(r.text, 'Fix the tests please');
});

test('skips messages the tools produced', () => {
	for (const raw of ['<scheduled-task id="1">run</scheduled-task>', 'Caveat: the messages below were generated', 'This session is being continued from a previous conversation', '[Request interrupted by user]', '<cross-session-message>hi</cross-session-message>', '<environment_context><cwd>/x</cwd></environment_context>', '']) {
		assert.equal(cleanUserText(raw).text, '', raw);
	}
});

test('custom skip prefixes apply after cleaning', () => {
	assert.equal(cleanUserText('You are a helpful reviewer. Check this.', ['You are a']).text, '');
	assert.equal(cleanUserText('You are a helpful reviewer. Check this.').text, 'You are a helpful reviewer. Check this.');
});

test('pasted material is replaced, long documents are cut to their opening', () => {
	const r = cleanUserText('Look at this:\n<pasted_content id="1">secret dump</pasted_content>\nwhat do you think?');
	assert.equal(r.text, `Look at this:\n${PASTED_NOTE}\nwhat do you think?`);
	const doc = `Summarise:\n${'\n# Heading\ntext '.repeat(200)}`;
	const cut = cleanUserText(doc);
	assert.ok(cut.text.length < 500 && cut.text.endsWith('[long pasted material cut]'));
	const plain = cleanUserText('a'.repeat(3000));
	assert.ok(plain.text.length < 1600 && plain.text.endsWith('[cut]'));
});

test('Codex wrappers: request after the attachment list, image flag', () => {
	const r = cleanUserText('# Files mentioned by the user:\n- a.md\n\n## My request:\nMake it shorter');
	assert.equal(r.text, 'Make it shorter');
	assert.equal(cleanUserText('# Files mentioned by the user:\n- a.png').text, '');
	const img = cleanUserText('<image name="shot.png">base64</image>\nWhat is in this picture?');
	assert.equal(img.text, 'What is in this picture?');
	assert.equal(img.hasImage, true);
	assert.equal(IMAGE_NOTE, '[image]');
});

test('assistant context is one flat line from the end', () => {
	assert.equal(assistantContext('Sure. **Two beds** should do.\n```\ncode\n```\nWhich varieties?'), 'Sure. Two beds should do. Which varieties?');
	const long = assistantContext('x'.repeat(300), 120);
	assert.equal(long.length, 121);
	assert.ok(long.startsWith('…'));
});

test('one line and length limit count characters, not bytes', () => {
	assert.equal(oneLine('a\nb\r\n\nc'), 'a ／ b ／ c');
	assert.equal(limitLength('日本語のテキスト', 4), '日本語の…');
	assert.equal(limitLength('short', 0), 'short');
	assert.equal(limitLength('😀😀😀', 2), '😀😀…');
});

// Codex re-review: flattening the assistant's line turned ghp_… into "ghp …", which no rule recognised.
test("the assistant's line keeps underscores and is never cut inside a word", () => {
	assert.ok(assistantContext('Your token is ghp_abcdefghijklmnopqrstuvwxyz0123 keep it safe').includes('ghp_abcdefghijklmnopqrstuvwxyz0123'));
	const long = `${'word '.repeat(40)}ghp_abcdefghijklmnopqrstuvwxyz0123 end`;
	const t = assistantContext(long, 30);
	assert.ok(!/^…[^\s]*bcdef/.test(t), t);
});

test('the shortened assistant line never cuts a placeholder and counts only what it keeps', () => {
	const text = `联系[email]${'中'.repeat(118)}`;
	const at = text.indexOf('[email]');
	const r = shortContext(text, [[at, at + 7]], 120);
	assert.ok(!/^…l\]/.test(r.text) && !r.text.includes('mail]'), r.text);
	assert.equal(r.count, 0);
	const pem = `-----BEGIN RSA PRIVATE KEY-----\n${'A'.repeat(64).concat('\n').repeat(50)}-----END RSA PRIVATE KEY-----`;
	assert.ok(assistantContext(pem).includes('-----BEGIN RSA PRIVATE KEY-----'), 'a long private key keeps its header for redaction');
});

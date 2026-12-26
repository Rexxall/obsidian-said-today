import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { TestContext, test } from 'node:test';
import path from 'node:path';
import { assistantContext, cleanUserText, oneLine } from '../src/clean';
import { CollectSettings, activeRules, buildDrafts, collectDays, toEntry } from '../src/collect';
import { unread } from '../src/render';
import { Utterance } from '../src/types';

const fixtures = process.env.FIXTURES as string;
const settings = (over: Partial<CollectSettings> = {}): CollectSettings => ({
	claude: { enabled: true, path: path.join(fixtures) },
	codex: { enabled: false, path: path.join(fixtures, 'no-codex') },
	chatgpt: { enabled: true, path: path.join(fixtures, 'chatgpt'), account: 'alice@example.com' },
	timeZone: 'Asia/Tokyo', dayStartHour: 4, skipPrefixes: [], excludeTitles: [], pick: 'all', highlightsPerDay: 10, skipReplies: [], maxPerDay: 0, maxChars: 0, redact: true, customRedactions: [], ...over,
});
const u = (over: Partial<Utterance>): Utterance => ({ source: 'claude', at: 1, day: '2026-03-10', time: '10:00', sessionId: 's', sessionTitle: 'T', text: 't', context: '', hasImage: false, ...over });

test('two days from the fixtures, with redaction, cross-day entries and per-day reports', async () => {
	const drafts = await collectDays(['2026-03-10', '2026-03-11'], settings());
	assert.equal(drafts.length, 2);
	const [d10, d11] = drafts;
	// Chronological: the 01:30 message was typed after midnight, at the end of that diary day.
	assert.deepEqual(d10.entries.map(e => `${e.time} ${e.shown}`), [
		'10:00 Help me plan the tomato beds',
		'10:00 How do I keep a sourdough starter alive?',
		'10:01 Can I keep it in the fridge?',
		'10:02 Cherry and Roma, my key is [key removed]',
		'10:05 also add basil',
		'12:00 Remind me which bulbs go in before the first frost',
		'01:30 what is this plant? [image]',
	]);
	assert.deepEqual(d10.entries.map(e => e.nextDay), [false, false, false, false, false, false, true]);
	assert.ok(d11.entries.every(e => !e.nextDay));
	const redacted = d10.entries.find(e => e.redactions)!;
	assert.deepEqual(redacted.marks.map(([s, e]) => redacted.shown.slice(s, e)), ['[key removed]']);
	assert.deepEqual(d11.entries.map(e => e.shown), ['Where was this taken? [image]', 'Where was this taken? It was in spring.', 'Next day: order seeds']);
	assert.deepEqual(d10.reports.map(r => [r.source, r.status, r.entries]), [['claude', 'ok', 5], ['chatgpt', 'ok', 2]]);
});

test('the first entry of a day at 01:30 is the night before, not the morning after', async () => {
	const [d10] = await collectDays(['2026-03-10'], settings({ dayStartHour: 0 }));
	assert.ok(!d10.entries.some(e => e.shown.startsWith('what is this plant')));
});

test('limits, title exclusion, redaction off and the sources not read', () => {
	const all = [u({ at: 1, text: 'a sk-ABCDEFGHIJKLMNOPQRSTUV' }), u({ at: 2, time: '10:01', text: 'b'.repeat(50) }), u({ at: 3, time: '10:02', text: 'c' }), u({ at: 4, time: '10:03', sessionTitle: 'Shared desk', text: 'not mine' })];
	const reports = [{ source: 'claude' as const, status: 'ok' as const, files: 1, entries: 4 }, { source: 'codex' as const, status: 'ok' as const, files: 2, entries: 0 }];
	const [d] = buildDrafts(['2026-03-10'], all, reports, settings({ maxPerDay: 2, maxChars: 10, excludeTitles: ['shared'] }));
	assert.deepEqual(d.entries.map(e => e.shown), ['a [key removed]', 'bbbbbbbbbb…']);
	assert.equal(d.omitted, 1);
	assert.deepEqual(d.reports.map(r => [r.source, r.status]), [['claude', 'ok'], ['codex', 'empty']]);
	const [raw] = buildDrafts(['2026-03-10'], all, reports, settings({ redact: false }));
	assert.equal(raw.entries[0].shown, 'a sk-ABCDEFGHIJKLMNOPQRSTUV');
	assert.equal(raw.entries[0].redactions, 0);
});

test('highlights: picked messages in time order, the rest counted, bare replies never shown', () => {
	const all = [u({ at: 1, text: '好的' }), u({ at: 2, time: '10:01', text: '以后都不要用漫画风' }), u({ at: 3, time: '10:02', text: 'make the header blue please' }), u({ at: 4, time: '10:03', text: 'https://example.com' })];
	const [d] = buildDrafts(['2026-03-10'], all, [], settings({ pick: 'highlights', highlightsPerDay: 1 }));
	assert.equal(d.picked, true);
	assert.deepEqual(d.entries.map(e => e.shown), ['以后都不要用漫画风']);
	assert.equal(d.omitted, 3);
	const [both] = buildDrafts(['2026-03-10'], all, [], settings({ pick: 'highlights', highlightsPerDay: 10 }));
	assert.deepEqual(both.entries.map(e => e.at), [2, 3]);
});

test('every conversation of the day is counted, with redacted first words, even when only highlights are kept', () => {
	const day = '2026-03-10';
	const at = (h: number, m = 0) => Date.UTC(2026, 2, 10, h - 9, m);
	const all = [
		u({ sessionId: 'a', sessionTitle: '', at: at(9), time: '09:00', text: 'my key is sk-proj-ABCDEFGHIJKLMNOPQRSTUVWX, keep it out' }),
		u({ sessionId: 'a', sessionTitle: '', at: at(9, 30), time: '09:30', text: 'ok' }),
		u({ sessionId: 'b', sessionTitle: 'Garden', at: at(11), time: '11:00', text: 'continue' }),
	];
	const [draft] = buildDrafts([day], all, [], settings({ pick: 'highlights' }));
	assert.deepEqual(draft.conversations?.map(c => [c.sessionId, c.firstTime, c.lastTime, c.messages]), [['a', '09:00', '09:30', 2], ['b', '11:00', '11:00', 1]]);
	assert.ok(!JSON.stringify(draft.conversations).includes('sk-proj'));
	assert.ok(draft.conversations?.[0].firstShown.includes('[key removed]'));
	// "continue" is never a highlight, but its conversation still counts.
	assert.ok(!draft.entries.some(e => e.sessionId === 'b'));
});

// Codex review of 0.4.0: the index named a conversation that was not listed by its raw title, so an address in it went out unredacted.
test('conversation titles are redacted like your words, in the index and on listed entries', () => {
	const [draft] = buildDrafts(['2026-03-10'], [
		u({ source: 'codex', sessionId: 'x', sessionTitle: '联系 alice@example.org', text: 'ok', at: 1 }),
		u({ sessionId: 'y', sessionTitle: 'mail bob@example.org', text: 'remember to send the report', at: 2 }),
	], [], settings({ pick: 'highlights', highlightsPerDay: 1 }));
	assert.ok(!JSON.stringify(draft).includes('@example.org'), JSON.stringify(draft.conversations));
	assert.equal(draft.conversations?.find(c => c.sessionId === 'x')?.sessionTitle, '联系 [email]');
});

// Codex review of 0.4.0: with the index off, every conversation of the day was still summarized and redacted.
test('with the index off, conversations are not summarized', () => {
	const [off] = buildDrafts(['2026-03-10'], [u({ text: 'remember to water the beds' })], [], settings({ dayIndex: false }));
	assert.equal(off.conversations, undefined);
	const [on] = buildDrafts(['2026-03-10'], [u({ text: 'remember to water the beds' })], [], settings({ dayIndex: true }));
	assert.equal(on.conversations?.length, 1);
});

// Codex re-review, round 3: a key in italics in the assistant's line, and a cut that separated a password from its label.
test("the assistant's line is redacted before it is shortened, italics included", () => {
	const [d] = buildDrafts(['2026-03-10'], [
		u({ text: 'thanks', context: assistantContext('Here it is: _sk-proj-abcdefghijklmnop1234_ done'), at: 1 }),
		u({ sessionId: 'b', text: 'ok then', context: assistantContext(`${'filler words here '.repeat(12)}password: Hunter2Kiwi9 and more`), at: 2 }),
	], [], settings({ pick: 'all' }));
	const contexts = d.entries.map(e => e.contextShown).join(' | ');
	assert.ok(!contexts.includes('abcdefghijklmnop1234') && !contexts.includes('Hunter2Kiwi9'), contexts);
});

// Review round 6 (Gemini): doubled underscores in the assistant's line, and a custom rule that repeats what it matched.
test('doubled marks in the assistant line hide no card or phone, and a custom placeholder cannot carry a secret back', () => {
	const [d] = buildDrafts(['2026-03-10'], [
		u({ text: 'thanks', context: assistantContext('call +81__90-1234-5678__ or Your card: 4111__1111__1111__1111'), at: 1 }),
		u({ sessionId: 'b', text: 'ref: ?token=]Blue4299', at: 2 }),
	], [], settings({ pick: 'all', customRedactions: ['ref: (\\S+) => [$1]'] }));
	const all = JSON.stringify(d.entries.map(e => [e.shown, e.contextShown]));
	assert.ok(!/1234-5678|4111__1111|Blue4299/.test(all), all);
});

test('assistant underscores also match custom rules written with spaces', () => {
	const [d] = buildDrafts(['2026-03-10'], [u({
		text: 'Project_Nimbus', sessionTitle: 'Project_Nimbus',
		context: assistantContext('Project_Nimbus and Project__Nimbus, other_words ghp_abcdefghijklmnopqrstuvwxyz0123'),
	})], [], settings({ customRedactions: ['Project Nimbus => [proj]'] }));
	const [entry] = d.entries;
	assert.equal(entry.contextShown, '[proj] and [proj], other_words [key removed]');
	assert.equal(entry.redactions, 3);
	assert.equal(entry.shown, 'Project_Nimbus');
	assert.equal(entry.sessionTitle, 'Project_Nimbus');
});

test('a capture inside an assistant match cannot restore digits hidden by another rule', () => {
	const context = assistantContext('Customer_42981');
	const spaced = 'Customer \\d+ => [customer]';
	const original = '(\\w+)_(\\d+) => [id $2]';
	const show = (...customRedactions: string[]) => buildDrafts(['2026-03-10'], [u({ context })], [], settings({ customRedactions }))[0].entries[0].contextShown;
	assert.equal(show(spaced, original), '[customer]');
	assert.equal(show(original, spaced), '[removed]');
	assert.equal(show(original), '[id 42981]');
	assert.equal(show('Customer_\\d+ => [customer]', '(\\w+) (\\d+) => [id $2]'), '[customer]');
});

test('flattened custom captures respect the original key positions', () => {
	const context = assistantContext('work______________________item: key ghp_abcdefghijklmnopqrstuvwxyz0123');
	const [draft] = buildDrafts(['2026-03-10'], [u({ context })], [], settings({
		customRedactions: ['work item: (?=key ghp (\\w+)) => [$1]'],
	}));
	assert.equal(draft.entries[0].contextShown, '[removed]key [key removed]');
});

test('assistant captures cannot restore a custom secret from the other spelling', () => {
	const context = assistantContext('ref_tag: code ACME_Nimbus');
	for (const customRedactions of [
		['ACME_\\w+ => [ticket]', 'ref tag: (?=code ACME (\\w+)) => [$1]'],
		['ACME \\w+ => [ticket]', 'ref_tag: (?=code ACME_(\\w+)) => [$1]'],
	]) {
		const [draft] = buildDrafts(['2026-03-10'], [u({ context })], [], settings({ customRedactions }));
		assert.equal(draft.entries[0].contextShown, '[removed]code [ticket]');
	}
});

test('a long message is redacted before it is cut, so half a private key or password never reaches the note', () => {
	const line = 'MADEUPKEYLINE0Ab9'.padEnd(64, 'Ab9');
	const key = `-----BEGIN RSA PRIVATE KEY-----\n${`${line}\n`.repeat(50)}-----END RSA PRIVATE KEY-----`;
	const shown = (raw: string, maxChars = 0) => {
		const cleaned = cleanUserText(raw);
		return toEntry({ source: 'claude', at: 0, day: '2026-03-10', time: '10:00', sessionId: 's', sessionTitle: '', context: '', ...cleaned }, activeRules({ redact: true, customRedactions: [] }), maxChars);
	};
	const typed = shown(`use this\n${key}\nthanks`);
	assert.equal(typed.shown, 'use this ／ [private key removed]… [cut]');
	assert.equal(typed.redactions, 1);
	assert.deepEqual(typed.marks.map(([a, b]) => typed.shown.slice(a, b)), ['[private key removed]']);
	assert.ok(!/MADEUP/.test(shown(`# a\n# b\n# c\n# d\n${key}`).shown), 'pasted document');
	// The cut falls inside the value of a password: its first letters alone are too short for the rule.
	const split = shown(`${'x '.repeat(744)}password: correct-horse-battery-staple${' y'.repeat(700)}`);
	assert.ok(split.shown.endsWith('password: [removed]… [cut]'), split.shown.slice(-60));
	// Without a secret the cut is where it was.
	const plain = 'word\n'.repeat(700);
	assert.equal(shown(plain).shown, `${oneLine(plain.slice(0, 1500).trimEnd())}… [cut]`);
	assert.equal(shown(plain, 40).shown, `${oneLine(plain).slice(0, 40).trimEnd()}…`);
});

/** A folder of made-up logs whose permissions a test can take away; given back before it is deleted. */
function lockable(t: TestContext): { dir: string; lock: (p: string) => void } {
	const dir = mkdtempSync(path.join(tmpdir(), 'said-today-locked-'));
	const locked: string[] = [];
	t.after(() => { for (const p of locked.reverse()) chmodSync(p, 0o700); rmSync(dir, { recursive: true, force: true }); });
	return { dir, lock: p => { locked.push(p); chmodSync(p, 0o000); } };
}

test('a folder that exists but cannot be listed is reported as not read, never as a day without messages', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async t => {
	const day = '2026-03-10';
	const off = { enabled: false, path: '' };
	const only = async (over: Partial<CollectSettings>) => (await collectDays([day], settings({ claude: off, codex: off, chatgpt: { ...off, account: '' }, ...over })))[0].reports[0];
	const { dir, lock } = lockable(t);
	const make = (...parts: string[]) => { const p = path.join(dir, ...parts); mkdirSync(p, { recursive: true }); return p; };

	const project = make('claude', 'garden');
	assert.equal(unread(await only({ claude: { enabled: true, path: path.join(dir, 'claude') } })), false, 'an empty folder is simply empty');
	lock(project);
	assert.equal(unread(await only({ claude: { enabled: true, path: path.join(dir, 'claude') } })), true, 'a project folder');
	lock(make('claude-root'));
	assert.equal(unread(await only({ claude: { enabled: true, path: path.join(dir, 'claude-root') } })), true, 'the root');

	make('codex', 'sessions');
	assert.equal(unread(await only({ codex: { enabled: true, path: path.join(dir, 'codex') } })), false, 'days without a folder are normal');
	lock(make('codex', 'sessions', '2026', '03'));
	const codex = await only({ codex: { enabled: true, path: path.join(dir, 'codex') } });
	assert.deepEqual([codex.status, codex.failed], ['error', 1]);

	lock(make('gpt'));
	assert.equal(unread(await only({ chatgpt: { enabled: true, path: path.join(dir, 'gpt'), account: '' } })), true);
	writeFileSync(path.join(make('claude-file', 'garden'), 's.jsonl'), '{}\n');
	utimesSync(path.join(dir, 'claude-file', 'garden', 's.jsonl'), Date.parse('2026-03-10T12:00:00Z') / 1000, Date.parse('2026-03-10T12:00:00Z') / 1000);
	lock(path.join(dir, 'claude-file', 'garden', 's.jsonl'));
	assert.equal(unread(await only({ claude: { enabled: true, path: path.join(dir, 'claude-file') } })), true, 'a log');
});

test('a conversation left out by title stays out when its log is so long that the title is far back', async t => {
	const { dir } = lockable(t);
	const pad = 'z'.repeat(20_000);
	const at = (d: number, h: number) => `2026-03-${String(d).padStart(2, '0')}T${String(h).padStart(2, '0')}:00:00.000Z`;
	const log = (title: string) => {
		const lines = [JSON.stringify({ type: 'custom-title', customTitle: title })];
		for (let d = 1; d <= 9; d++) for (let i = 0; i < 150; i++) lines.push(`{"type":"progress","timestamp":"${at(d, 3)}","data":"${pad}"}`);
		lines.push(JSON.stringify({ type: 'user', timestamp: at(10, 3), message: { content: `words in ${title}` } }));
		for (let i = 0; i < 100; i++) lines.push(`{"type":"progress","timestamp":"${at(10, 4)}","data":"${pad}"}`);
		return `${lines.join('\n')}\n`;
	};
	mkdirSync(path.join(dir, 'p'));
	writeFileSync(path.join(dir, 'p', 'a.jsonl'), log('Private diary'));
	writeFileSync(path.join(dir, 'p', 'b.jsonl'), log('Garden'));
	const [draft] = await collectDays(['2026-03-10'], settings({ claude: { enabled: true, path: dir }, chatgpt: { enabled: false, path: '', account: '' }, excludeTitles: ['private'] }));
	assert.deepEqual(draft.entries.map(e => e.shown), ['words in Garden']);
	assert.deepEqual(draft.conversations?.map(c => c.sessionTitle), ['Garden']);
});

test('a password on the next line, or with Markdown marks inside, is hidden whole although the line is flattened for display', () => {
	const show = (text: string, reply = '') => {
		const e = toEntry(u({ text, context: assistantContext(reply), reply }), activeRules({ redact: true, customRedactions: ['ACME#\\d+ => [ticket]'] }), 0);
		return reply ? e.contextShown : e.shown;
	};
	assert.equal(show('password:\ntomato2026\nkeep it'), 'password: ／ [removed] ／ keep it');
	assert.equal(show('密码：\r\nTomato2026'), '密码： ／ [removed]');
	assert.equal(show('API key:\n\nabcd1234efgh5678'), 'API key: ／ [removed]');
	assert.equal(show('**Password:** `Ab#9x!k2` ok'), '**Password:** `[removed]` ok');
	const said = (reply: string) => show('ok', reply);
	assert.equal(said('Your password is Kiwi#7*blue|moon now'), 'Your password is [removed] now');
	assert.equal(said('**Password:** `Ab#9x!k2` works'), 'Password: [removed] works');
	assert.equal(said('**Password:**\n\n    Tom`ato#2026\n\nDone.'), 'Password: [removed] Done.');
	assert.equal(said('See ACME#42 for it'), 'See [ticket] for it', 'your own rules see the marks too');
	const numbered = 'All *good*: Customer_42981 is in.';
	assert.equal(toEntry(u({ context: assistantContext(numbered), reply: numbered }), activeRules({ redact: true, customRedactions: ['Customer_(\\d+) => [id $1]'] }), 0).contextShown, 'All good : [id 42981] is in.');
	// What is dropped from the line leaves no placeholder behind.
	assert.equal(said('Run this:\n```\nmail bob@example.org\n```\nand **wait**.'), 'Run this: and wait .');
	assert.equal(toEntry(u({ text: 'x', context: 'a', reply: 'a' }), activeRules({ redact: true, customRedactions: [] }), 0).reply, undefined);
});

test('a long message with the password on the next line is hidden across the cut too', () => {
	const cleaned = cleanUserText(`${'x '.repeat(744)}password:\ncorrect-horse-battery-staple${' y'.repeat(700)}`);
	const e = toEntry(u({ ...cleaned }), activeRules({ redact: true, customRedactions: [] }), 0);
	assert.ok(!/correct|horse/.test(e.shown), e.shown.slice(-80));
});

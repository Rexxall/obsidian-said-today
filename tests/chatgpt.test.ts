import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { collectDays } from '../src/collect';
import SaidTodayPlugin from '../src/main';
import { reportReason, unread } from '../src/render';
import { DEFAULT_SETTINGS } from '../src/settings';
import { findChatgptExports, parseChatgptConversations, probeChatgpt, readChatgpt } from '../src/sources/chatgpt';
import { readFileText } from '../src/sources/fsutil';
import { listZip, readZipEntry } from '../src/sources/zip';
import { ParseContext } from '../src/types';

const fixtures = process.env.FIXTURES as string;
const folder = path.join(fixtures, 'chatgpt');
const ctx = (days: string[]): ParseContext => ({ days: new Set(days), zone: 'Asia/Tokyo', dayStartHour: 4, skipPrefixes: [] });

test('the conversation tree: user messages only, hidden ones skipped, image flagged, context from the parent reply', () => {
	const seen = new Set<string>();
	const a = parseChatgptConversations(JSON.parse(readFileText(path.join(folder, 'export-a/conversations-000.json'))), ctx(['2026-03-10']), seen);
	assert.deepEqual(a.utterances.map(x => [x.time, x.text, x.context, x.sessionTitle]), [
		['10:00', 'How do I keep a sourdough starter alive?', '', 'Bread starter'],
		['10:01', 'Can I keep it in the fridge?', 'Feed it daily with equal flour and water.', 'Bread starter'],
	]);
	const b = parseChatgptConversations(JSON.parse(readFileText(path.join(folder, 'export-a/conversations-001.json'))), ctx(['2026-03-11']), seen);
	assert.deepEqual(b.utterances.map(x => [x.time, x.text, x.hasImage]), [
		['09:00', 'Where was this taken? [image]', true],
		['09:00', 'Where was this taken? It was in spring.', false],
	]);
	// The same export read twice adds nothing.
	assert.equal(parseChatgptConversations(JSON.parse(readFileText(path.join(folder, 'export-a/conversations-000.json'))), ctx(['2026-03-10']), seen).utterances.length, 0);
});

test('ZIP entries list and inflate', () => {
	const entries = listZip(path.join(folder, 'export-a.zip'));
	assert.deepEqual(entries.map(e => [e.name, e.method]), [['user.json', 0], ['conversations-000.json', 8], ['conversations-001.json', 0]]);
	const text = new TextDecoder().decode(readZipEntry(path.join(folder, 'export-a.zip'), entries[1]));
	assert.equal(text, readFileText(path.join(folder, 'export-a/conversations-000.json')));
});

test('exports are found as folders and ZIPs, and accounts are told apart', () => {
	const exports = findChatgptExports(folder);
	assert.deepEqual(exports.map(e => [e.label, e.email, e.conversationFiles.length]).sort(), [
		['export-a', 'alice@example.com', 2],
		['export-a.zip', 'alice@example.com', 2],
		['export-b', 'bob@example.com', 1],
	]);
	assert.deepEqual(probeChatgpt(folder).accounts, ['alice@example.com', 'bob@example.com']);
	const mixed = readChatgpt(folder, '', ctx(['2026-03-10']));
	assert.equal(mixed.report.status, 'no-account');
	const alice = readChatgpt(folder, 'Alice@Example.com', ctx(['2026-03-10', '2026-03-11']));
	assert.equal(alice.report.status, 'ok');
	assert.equal(alice.report.files, 2);
	assert.deepEqual(alice.utterances.map(x => x.text), ['How do I keep a sourdough starter alive?', 'Can I keep it in the fridge?', 'Where was this taken? [image]', 'Where was this taken? It was in spring.']);
	const bob = readChatgpt(folder, 'bob@example.com', ctx(['2026-03-10']));
	assert.deepEqual(bob.utterances.map(x => x.text), ['Bob wrote this']);
	assert.equal(readChatgpt(path.join(folder, 'nope'), '', ctx(['2026-03-10'])).report.status, 'missing');
	assert.equal(readChatgpt(fixtures, '', ctx(['2026-03-10'])).report.status, 'empty');
});

test('an export with an unreadable part is reported, and a section already in the note is not replaced by less', async t => {
	const folder = mkdtempSync(path.join(tmpdir(), 'said-today-gpt-'));
	t.after(() => rmSync(folder, { recursive: true, force: true }));
	const conv = (id: string, text: string) => JSON.stringify([{ id, title: id, mapping: { a: { message: { id: `${id}-m`, author: { role: 'user' }, create_time: Date.parse('2026-03-10T10:00:00Z') / 1000, content: { parts: [text] } } } } }]);
	const put = (name: string, text: string) => writeFileSync(path.join(folder, name), text);
	const settings = { ...DEFAULT_SETTINGS, timeZone: 'UTC', pick: 'all' as const, chatgpt: { enabled: true, path: folder, account: '' } };
	const collect = async (day = '2026-03-10') => (await collectDays([day], settings))[0];
	put('conversations-000.json', conv('x', 'remember the apples'));
	put('conversations-001.json', conv('y', 'remember the pears'));
	assert.equal((await collect()).reports.some(unread), false);
	for (const [name, broken] of [['conversations-001.json', '['], ['conversations-001.json', '{"error":"not a list"}'], ['later.zip', 'half a download']]) {
		put('conversations-001.json', conv('y', 'remember the pears'));
		put(name, broken);
		const draft = await collect();
		assert.ok(draft.entries.length >= 1, 'what can be read is still shown');
		assert.equal(draft.reports.some(unread), true, name);
		assert.equal(reportReason(draft.reports[0]), '1 file(s) could not be read');
		assert.equal((await collect('2026-03-12')).reports.some(unread), true, 'also on a day with nothing else');
	}
	const plugin = new SaidTodayPlugin({ workspace: {} }, { id: 'said-today', version: '0.0.0' });
	plugin.stored = { settings: { ...settings, consentVersion: 1, previewBeforeWrite: false } };
	await plugin.loadStore();
	let writes = 0;
	plugin.writeDrafts = d => { writes++; return Promise.resolve(d.map(x => x.day)); };
	plugin.editedDays = () => Promise.resolve([]);
	plugin.sectionsNow = days => Promise.resolve(Object.fromEntries(days.map(d => [d, 'a section written before'])));
	plugin.sectionText = () => Promise.resolve('- **10:00** · ChatGPT · z — remember the plums');
	await plugin.writeDays(['2026-03-10']);
	assert.equal(writes, 0);
	plugin.sectionsNow = days => Promise.resolve(Object.fromEntries(days.map(d => [d, null])));
	await plugin.writeDays(['2026-03-10']);
	assert.equal(writes, 1, 'a day with no section yet is still written, with the line that says what was not read');
});

test('an export that does not say whose it is never mixes with a known account', t => {
	const folder = mkdtempSync(path.join(tmpdir(), 'said-today-gpt-mix-'));
	t.after(() => rmSync(folder, { recursive: true, force: true }));
	const put = (dir: string, text: string, user?: string) => {
		mkdirSync(path.join(folder, dir), { recursive: true });
		writeFileSync(path.join(folder, dir, 'conversations.json'), JSON.stringify([{ id: dir, title: dir, mapping: { a: { message: { id: dir, author: { role: 'user' }, create_time: Date.parse('2026-03-10T10:00:00Z') / 1000, content: { parts: [text] } } } } }]));
		if (user) writeFileSync(path.join(folder, dir, 'user.json'), user);
	};
	const read = () => readChatgpt(folder, '', ctx(['2026-03-10']));
	put('one', 'from an unnamed export');
	put('two', 'from another unnamed export');
	assert.equal(read().utterances.length, 2, 'nothing tells them apart: read as before');
	assert.equal(read().report.failed, undefined);
	put('named', 'mine', '{"email":"alice@example.com"}');
	assert.deepEqual(read().utterances.map(u => u.text), ['mine']);
	assert.equal(read().report.failed, undefined, 'left out, not unreadable: the day is whole');
	assert.equal(unread(read().report), false);
	assert.equal(read().report.leftOut, 2);
	assert.equal(probeChatgpt(folder).leftOut, 2);
	put('two', 'damaged', '{');
	assert.deepEqual(read().utterances.map(u => u.text), ['mine']);
	assert.equal(read().report.failed, 1, 'a damaged user.json could not be read');
	assert.equal(read().report.leftOut, 2);
});

test('words of an export that is left out now stay in the note; without any there, the other sources are brought up to date', async t => {
	const folder = mkdtempSync(path.join(tmpdir(), 'said-today-gpt-left-'));
	t.after(() => rmSync(folder, { recursive: true, force: true }));
	const put = (dir: string, text: string, user?: string) => {
		mkdirSync(path.join(folder, dir), { recursive: true });
		writeFileSync(path.join(folder, dir, 'conversations.json'), JSON.stringify([{ id: dir, title: dir, mapping: { a: { message: { id: dir, author: { role: 'user' }, create_time: Date.parse('2026-03-10T10:00:00Z') / 1000, content: { parts: [text] } } } } }]));
		if (user) writeFileSync(path.join(folder, dir, 'user.json'), user);
	};
	put('old', 'from the unnamed export');
	put('named', 'mine', '{"email":"alice@example.com"}');
	const plugin = new SaidTodayPlugin({ workspace: {} }, { id: 'said-today', version: '0.0.0' });
	plugin.stored = { settings: { ...DEFAULT_SETTINGS, timeZone: 'UTC', pick: 'all', chatgpt: { enabled: true, path: folder, account: '' }, consentVersion: 1, previewBeforeWrite: false } };
	await plugin.loadStore();
	let writes = 0;
	plugin.writeDrafts = d => { writes++; return Promise.resolve(d.map(x => x.day)); };
	plugin.editedDays = () => Promise.resolve([]);
	plugin.sectionsNow = days => Promise.resolve(Object.fromEntries(days.map(d => [d, 'a section written before'])));
	plugin.sectionText = () => Promise.resolve('> [!abstract|said-today chatgpt]+ old · *ChatGPT · 10:00*\n> - **10:00** from the unnamed export');
	await plugin.writeDays(['2026-03-10']);
	assert.equal(writes, 0);
	plugin.sectionText = () => Promise.resolve('> [!abstract|said-today claude]+ x · *Claude Code · 09:00*\n> - **09:00** hello');
	await plugin.writeDays(['2026-03-10']);
	assert.equal(writes, 1);
});

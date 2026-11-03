import assert from 'node:assert/strict';
import { test } from 'node:test';
import path from 'node:path';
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

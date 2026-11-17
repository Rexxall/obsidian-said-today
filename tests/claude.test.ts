import assert from 'node:assert/strict';
import { test } from 'node:test';
import path from 'node:path';
import { SEEK_MIN_BYTES, askedAnswers, parseClaudeLines, probeClaude, projectLabel, readClaude, seekOffset, titleBefore } from '../src/sources/claude';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { readLines } from '../src/sources/fsutil';
import { ParseContext } from '../src/types';

const fixtures = process.env.FIXTURES as string;
const ctx = (days: string[]): ParseContext => ({ days: new Set(days), zone: 'Asia/Tokyo', dayStartHour: 4, skipPrefixes: [] });

test('a Claude Code session: typed lines, queued words, title and context', async () => {
	const parsed = await parseClaudeLines(readLines(path.join(fixtures, 'claude/session.jsonl')), { sessionId: 'session', projectLabel: 'garden' }, ctx(['2026-03-10']));
	assert.deepEqual(parsed.utterances.map(x => [x.time, x.text]), [
		['10:00', 'Help me plan the tomato beds'],
		['10:02', 'Cherry and Roma, my key is sk-test-ABCDEFGHIJKLMNOPQRSTUV'],
		['10:05', 'also add basil'],
		['01:30', 'what is this plant? [image]'],
	]);
	assert.equal(parsed.utterances[1].context, 'Sure. Two beds should do. Which varieties?');
	assert.equal(parsed.utterances[0].context, '');
	assert.ok(parsed.utterances.every(x => x.sessionTitle === 'Garden plan' && x.day === '2026-03-10'));
	assert.deepEqual(Array.from(parsed.daysInFile).sort(), ['2026-03-10', '2026-03-11']);
});

test('a session without a title stays untitled; the project folder never names it', async () => {
	const parsed = await parseClaudeLines(readLines(path.join(fixtures, 'claude/untitled.jsonl')), { sessionId: 'u', projectLabel: 'Projects-garden' }, ctx(['2026-03-10']));
	assert.equal(parsed.utterances[0].sessionTitle, '');
	assert.equal(parsed.utterances[0].text, 'Remind me which bulbs go in before the first frost');
	assert.equal(projectLabel('-Users-someone-Projects-garden', '/Users/someone'), 'Projects-garden');
	assert.equal(projectLabel('-Users-someone', '/Users/someone'), '~');
	assert.equal(projectLabel('-tmp-scratch-workspaces-x', '/Users/someone'), 'Scratch');
});

test('the folder reader reports and skips files untouched before the day', async () => {
	const dir = path.join(fixtures, 'claude');
	const probe = probeClaude(path.dirname(dir));
	assert.ok(probe.exists && probe.files >= 2);
	const far = await readClaude(path.dirname(dir), ctx(['2030-01-01']));
	assert.equal(far.report.status, 'empty');
	assert.equal(far.report.files, 0);
	const missing = await readClaude(path.join(fixtures, 'nope'), ctx(['2026-03-10']));
	assert.equal(missing.report.status, 'missing');
});

test('tool output and other days are skipped before parsing; words beside a screenshot survive', async () => {
	const image = 'A'.repeat(300_000);
	const lines = [
		'{"type":"user","timestamp":"2026-03-05T01:00:00.000Z","message":{"role":"user","content":"an older day"}}',
		'{"type":"assistant","timestamp":"2026-03-10T00:59:00.000Z","message":{"role":"assistant","content":[{"type":"tool_use","id":"t1","name":"Read","input":{}}]}}',
		`{"type":"user","timestamp":"2026-03-10T01:00:00.000Z","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"t1","content":"${'x'.repeat(1000)}"}]}}`,
		'{"type":"assistant","timestamp":"2026-03-10T01:00:10.000Z","message":{"role":"assistant","content":[{"type":"text","text":"Here is the chart."}]}}',
		`{"type":"user","timestamp":"2026-03-10T01:01:00.000Z","message":{"role":"user","content":[{"type":"image","source":{"type":"base64","media_type":"image/png","data":"${image}"}},{"type":"text","text":"why is this bar so tall?"}]}}`,
	];
	const parsed = await parseClaudeLines(lines, { sessionId: 's', projectLabel: 'p' }, ctx(['2026-03-10']));
	assert.deepEqual(parsed.utterances.map(x => [x.text, x.context]), [['why is this bar so tall? [image]', 'Here is the chart.']]);
	assert.deepEqual(Array.from(parsed.daysInFile).sort(), ['2026-03-05', '2026-03-10']);
});

test('a long log is entered near the day\'s start, with the title found further back, and reads the same', async () => {
	const root = mkdtempSync(path.join(tmpdir(), 'said-today-seek-'));
	try {
		const dir = path.join(root, '-proj');
		mkdirSync(dir);
		const pad = 'z'.repeat(2_000);
		const lines = ['{"type":"custom-title","customTitle":"Long run","sessionId":"s"}'];
		// Twenty days, about 1 MB each, one typed message a day.
		for (let d = 1; d <= 20; d++) {
			const day = `2026-03-${String(d).padStart(2, '0')}`;
			lines.push(`{"type":"user","timestamp":"${day}T03:00:00.000Z","message":{"role":"user","content":"message of ${day}"}}`);
			for (let i = 0; i < 500; i++) lines.push(`{"type":"progress","timestamp":"${day}T03:${String(i % 60).padStart(2, '0')}:00.000Z","data":"${pad}"}`);
		}
		const file = path.join(dir, 's.jsonl');
		writeFileSync(file, `${lines.join('\n')}\n`);
		const size = Buffer.byteLength(`${lines.join('\n')}\n`);
		assert.ok(size > SEEK_MIN_BYTES);
		const earliest = Date.parse('2026-03-18T19:00:00.000Z');
		const start = seekOffset(file, size, earliest);
		assert.ok(start > size / 2 && start < size, `start ${start} of ${size}`);
		assert.equal(titleBefore(file, start), '');
		assert.equal(titleBefore(file, 1_000), 'Long run');
		const read = await readClaude(root, ctx(['2026-03-19']));
		assert.deepEqual(read.utterances.map(u => [u.text, u.sessionTitle]), [['message of 2026-03-19', '']]);
		const early = await readClaude(root, ctx(['2026-03-01']));
		assert.deepEqual(early.utterances.map(u => [u.text, u.sessionTitle]), [['message of 2026-03-01', 'Long run']]);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

const QUESTIONS = [
	{ question: 'Which beds?', multiSelect: false, options: [{ label: 'Raised' }, { label: 'In the ground' }] },
	{ question: 'Which crops?', multiSelect: true, options: [{ label: 'Tomato' }, { label: 'Basil' }, { label: 'Kale' }] },
];

test('question box: only words the user typed are kept, picked options are not', () => {
	// Single choice, "Other" typed.
	assert.deepEqual(askedAnswers({ questions: QUESTIONS, answers: { 'Which beds?': 'pots on the balcony, the beds get no sun' } }), ['pots on the balcony, the beds get no sun']);
	// Picked options only, single and multi (as a comma string and as a list).
	assert.deepEqual(askedAnswers({ questions: QUESTIONS, answers: { 'Which beds?': 'Raised', 'Which crops?': 'Tomato, Basil' } }), []);
	assert.deepEqual(askedAnswers({ questions: QUESTIONS, answers: { 'Which crops?': ['Tomato', 'Kale'] } }), []);
	// Multi-select mixing options with typed words keeps the typed part only.
	assert.deepEqual(askedAnswers({ questions: QUESTIONS, answers: { 'Which crops?': ['Tomato', 'chillies for Mum'] } }), ['chillies for Mum']);
	assert.deepEqual(askedAnswers({ questions: QUESTIONS, answers: { 'Which crops?': 'Basil, chillies for Mum' } }), ['chillies for Mum']);
	// Notes on a picked option are the user's own.
	assert.deepEqual(askedAnswers({ questions: QUESTIONS, answers: { 'Which beds?': 'Raised' }, annotations: { 'Which beds?': { notes: 'waist high, my back hurts' } } }), ['waist high, my back hurts']);
	// Anything else is not a question box.
	assert.deepEqual(askedAnswers(undefined), []);
	assert.deepEqual(askedAnswers({ stdout: 'ok' }), []);
});

test('question box answers reach the note; other tool results and picked options stay out', async () => {
	const result = (r: object, ts: string) => JSON.stringify({ type: 'user', timestamp: ts, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't9', content: 'The user answered...' }] }, toolUseResult: r });
	const lines = [
		'{"type":"assistant","timestamp":"2026-03-10T01:00:00.000Z","message":{"role":"assistant","content":[{"type":"text","text":"A few questions first."}]}}',
		result({ questions: QUESTIONS, answers: { 'Which beds?': 'Raised', 'Which crops?': ['Tomato', 'chillies for Mum'] }, annotations: { 'Which beds?': { notes: 'waist high' } } }, '2026-03-10T01:01:00.000Z'),
		result({ questions: QUESTIONS, answers: { 'Which beds?': 'In the ground' } }, '2026-03-10T01:02:00.000Z'),
		result({ stdout: 'build ok' }, '2026-03-10T01:03:00.000Z'),
	];
	const parsed = await parseClaudeLines(lines, { sessionId: 's', projectLabel: 'p' }, ctx(['2026-03-10']));
	assert.deepEqual(parsed.utterances.map(x => [x.time, x.text, x.context]), [['10:01', 'waist high\nchillies for Mum', 'A few questions first.']]);
});

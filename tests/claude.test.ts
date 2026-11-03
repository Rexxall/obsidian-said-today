import assert from 'node:assert/strict';
import { test } from 'node:test';
import path from 'node:path';
import { parseClaudeLines, probeClaude, projectLabel, readClaude } from '../src/sources/claude';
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

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, mkdirSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { codexCandidateFiles, parseCodexText, probeCodex, readCodex, readCodexFile } from '../src/sources/codex';
import { readFileBytes, readFileText } from '../src/sources/fsutil';
import { zstdBackend, zstdDecompressText } from '../src/sources/zstd';
import { ParseContext } from '../src/types';

const fixtures = process.env.FIXTURES as string;
const ctx = (days: string[]): ParseContext => ({ days: new Set(days), zone: 'Asia/Tokyo', dayStartHour: 4, skipPrefixes: [] });

test('a user-opened Codex thread: request text only, wrapper stripped, context kept', () => {
	const parsed = parseCodexText(readFileText(path.join(fixtures, 'codex/rollout-user.jsonl')), 'rollout-user', ctx(['2026-03-10']));
	assert.equal(parsed.accepted, true);
	assert.deepEqual(parsed.utterances.map(x => [x.time, x.text, x.context]), [
		['11:01', 'Write a watering schedule', ''],
		['11:02', 'Make it twice a week', 'Here is a weekly schedule: Monday and Thursday.'],
	]);
	assert.equal(parsed.utterances[0].sessionTitle, 'garden');
	assert.equal(parsed.utterances[0].sessionId, 'sess-0001');
	assert.deepEqual(Array.from(parsed.daysInFile).sort(), ['2026-03-10', '2026-03-11']);
});

test('threads Codex started itself are rejected', () => {
	const parsed = parseCodexText(readFileText(path.join(fixtures, 'codex/rollout-review.jsonl')), 'r', ctx(['2026-03-10']));
	assert.equal(parsed.accepted, false);
	assert.equal(parsed.utterances.length, 0);
});

test('.zst logs decode to the same text with the bundled decoder and, when present, the built-in one', () => {
	const plain = readFileText(path.join(fixtures, 'codex/rollout-user.jsonl'));
	const bytes = readFileBytes(path.join(fixtures, 'codex/rollout-user.jsonl.zst'));
	assert.equal(zstdDecompressText(bytes, 'fzstd'), plain);
	if (zstdBackend() === 'node') assert.equal(zstdDecompressText(bytes, 'node'), plain);
	assert.equal(readCodexFile(path.join(fixtures, 'codex/rollout-user.jsonl.zst')), plain);
});

test('candidate files cover the day and the look-back window, in sessions and archived_sessions', () => {
	const root = mkdtempSync(path.join(tmpdir(), 'said-today-codex-'));
	try {
		const put = (day: string, name: string, src: string) => {
			const dir = path.join(root, 'sessions', day.slice(0, 4), day.slice(5, 7), day.slice(8, 10));
			mkdirSync(dir, { recursive: true });
			copyFileSync(path.join(fixtures, 'codex', src), path.join(dir, name));
		};
		put('2026-03-10', 'rollout-2026-03-10T11-00-00-a.jsonl.zst', 'rollout-user.jsonl.zst');
		put('2026-03-01', 'rollout-2026-03-01T09-00-00-b.jsonl', 'rollout-user.jsonl');
		put('2026-02-01', 'rollout-2026-02-01T09-00-00-c.jsonl', 'rollout-user.jsonl');
		put('2026-03-10', 'rollout-2026-03-10T12-00-00-d.jsonl', 'rollout-review.jsonl');
		mkdirSync(path.join(root, 'archived_sessions'));
		copyFileSync(path.join(fixtures, 'codex/rollout-user.jsonl'), path.join(root, 'archived_sessions', 'rollout-2026-03-05T10-00-00-e.jsonl'));
		const files = codexCandidateFiles(root, new Set(['2026-03-10'])).map(f => path.basename(f)).sort();
		assert.deepEqual(files, ['rollout-2026-03-01T09-00-00-b.jsonl', 'rollout-2026-03-05T10-00-00-e.jsonl', 'rollout-2026-03-10T11-00-00-a.jsonl.zst', 'rollout-2026-03-10T12-00-00-d.jsonl']);
		const probe = probeCodex(root);
		assert.deepEqual(probe, { exists: true, files: 4, compressed: 1 });
		const read = readCodex(root, ctx(['2026-03-10']));
		assert.equal(read.report.status, 'ok');
		assert.equal(read.report.files, 4);
		// Three copies of the same thread, the review thread rejected: the duplicates are left for dedupe.
		assert.equal(read.utterances.length, 6);
		assert.equal(readCodex(path.join(root, 'nothing'), ctx(['2026-03-10'])).report.status, 'missing');
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

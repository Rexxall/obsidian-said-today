import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, mkdirSync, copyFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as zlib from 'node:zlib';
import { codexCandidateFiles, codexLines, codexMeta, parseCodexLines, parseCodexText, peekFirstLine, probeCodex, readCodex, readCodexFile } from '../src/sources/codex';
import { readFileBytes, readFileText } from '../src/sources/fsutil';
import { zstdBackend, zstdDecompressText, zstdLines, zstdPeekText } from '../src/sources/zstd';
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
	assert.equal(parsed.utterances[0].sessionTitle, '');
	assert.equal(parsed.utterances[0].sessionId, 'sess-0001');
	assert.deepEqual(Array.from(parsed.daysInFile).sort(), ['2026-03-10', '2026-03-11']);
});

test('codex exec runs are not the user\'s own threads', () => {
	assert.equal(codexMeta('{"type":"session_meta","payload":{"id":"x","originator":"codex_exec","source":"exec","thread_source":"user"}}')?.accepted, false);
	assert.equal(codexMeta('{"type":"session_meta","payload":{"id":"x","originator":"Codex Desktop","source":"vscode","thread_source":"user"}}')?.accepted, true);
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

test('the first line is read from a prefix, compressed or not', () => {
	const plain = peekFirstLine(path.join(fixtures, 'codex/rollout-user.jsonl'));
	const packed = peekFirstLine(path.join(fixtures, 'codex/rollout-user.jsonl.zst'));
	assert.equal(plain, packed);
	assert.deepEqual(codexMeta(plain as string), { accepted: true, id: 'sess-0001', title: 'garden' });
	assert.equal(codexMeta(peekFirstLine(path.join(fixtures, 'codex/rollout-review.jsonl')) as string)?.accepted, false);
	assert.equal(codexMeta('not json'), null);
	assert.deepEqual(codexMeta('{"id":"old","timestamp":"2025-01-01T00:00:00Z"}'), { accepted: true, id: '', title: '' });
	const bytes = readFileBytes(path.join(fixtures, 'codex/rollout-user.jsonl.zst'));
	// A prefix as long as the file decodes it all; a prefix shorter than the first block yields nothing useful, never an error.
	assert.equal(zstdPeekText(bytes, bytes.length, 'fzstd'), readFileText(path.join(fixtures, 'codex/rollout-user.jsonl')));
	assert.ok(zstdPeekText(bytes, 64, 'fzstd') === null || typeof zstdPeekText(bytes, 64, 'fzstd') === 'string');
	// A log large enough for several blocks: the first block comes back from a 64 KiB prefix with both decoders.
	const z = zlib as unknown as { zstdCompressSync?: (b: Uint8Array) => Uint8Array };
	if (z.zstdCompressSync) {
		const first = JSON.stringify({ type: 'session_meta', payload: { thread_source: 'user', id: 'big' } });
		const lines = Array.from({ length: 20000 }, (_, i) => JSON.stringify({ type: 'event_msg', payload: { n: i, text: Math.random().toString(36).repeat(3) } }));
		const big = z.zstdCompressSync(new TextEncoder().encode(`${first}\n${lines.join('\n')}\n`));
		assert.ok(big.length > 65_536);
		for (const backend of ['fzstd', 'node'] as const) {
			const head = zstdPeekText(big, 65_536, backend);
			assert.ok(head && head.startsWith(first) && head.length < 1_200_000, backend);
		}
		// A file larger than the peek window: the first line still comes from the prefix, without an "unexpected end" error.
		const dir = mkdtempSync(path.join(tmpdir(), 'said-today-peek-'));
		try {
			const file = path.join(dir, 'rollout-big.jsonl.zst');
			writeFileSync(file, big);
			assert.equal(peekFirstLine(file), first);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	}
});

test('candidate files cover the day and the look-back window, in sessions and archived_sessions', async () => {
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
		const read = await readCodex(root, ctx(['2026-03-10']));
		assert.equal(read.report.status, 'ok');
		assert.equal(read.report.files, 4);
		// Three copies of the same thread, the review thread rejected: the duplicates are left for dedupe.
		assert.equal(read.utterances.length, 6);
		assert.equal((await readCodex(path.join(root, 'nothing'), ctx(['2026-03-10']))).report.status, 'missing');
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test('compressed logs stream line by line with either decoder and parse the same as in memory', async () => {
	const file = path.join(fixtures, 'codex/rollout-user.jsonl.zst');
	const plain = readFileText(path.join(fixtures, 'codex/rollout-user.jsonl'));
	const want = plain.split('\n').filter(Boolean);
	const collect = async (lines: AsyncIterable<string>) => { const out: string[] = []; for await (const l of lines) if (l) out.push(l); return out; };
	assert.deepEqual(await collect(zstdLines(file, 'fzstd')), want);
	if (zstdBackend() === 'node') assert.deepEqual(await collect(zstdLines(file, 'node')), want);
	const streamed = await parseCodexLines(codexLines(file), 'rollout-user', ctx(['2026-03-10']));
	assert.deepEqual(streamed, parseCodexText(plain, 'rollout-user', ctx(['2026-03-10'])));
	const z = zlib as unknown as { zstdCompressSync?: (b: Uint8Array) => Uint8Array };
	if (z.zstdCompressSync) {
		// Many chunks, and a line far longer than one chunk.
		const lines = [want[0], 'x'.repeat(3_000_000), ...Array.from({ length: 20_000 }, (_, i) => `line ${i} ${'y'.repeat(100)}`)];
		const dir = mkdtempSync(path.join(tmpdir(), 'said-today-stream-'));
		try {
			const big = path.join(dir, 'rollout-big.jsonl.zst');
			writeFileSync(big, z.zstdCompressSync(new TextEncoder().encode(lines.join('\n'))));
			for (const backend of ['fzstd', 'node'] as const) {
				if (backend === 'node' && zstdBackend() !== 'node') continue;
				assert.deepEqual(await collect(zstdLines(big, backend)), lines, backend);
			}
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	}
});

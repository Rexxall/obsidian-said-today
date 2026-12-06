import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';
import SaidTodayPlugin, { STARTUP_DELAY_MS } from '../src/main';
import { probeClaude } from '../src/sources/claude';

/**
 * Counts every way the plugin can touch the disk. The bundled `import * as fs` is a read-only view,
 * so the real module object is patched; the plugin's facade reads it live.
 */
function watchDisk(): { calls: () => number; restore: () => void } {
	const names = ['statSync', 'fstatSync', 'readdirSync', 'readFileSync', 'openSync', 'readSync', 'createReadStream'] as const;
	const saved = new Map<string, unknown>();
	let count = 0;
	const target = createRequire(path.join(process.cwd(), 'noop.js'))('node:fs') as Record<string, unknown>;
	for (const name of names) {
		const original = target[name] as (...args: unknown[]) => unknown;
		saved.set(name, original);
		target[name] = (...args: unknown[]) => { count++; return original(...args); };
	}
	return { calls: () => count, restore: () => { for (const [name, fn] of saved) target[name] = fn; } };
}

function fakeApp(): { app: unknown; layoutReady: () => void } {
	const callbacks: Array<() => void> = [];
	const app = { workspace: { layoutReady: false, onLayoutReady: (cb: () => void) => { callbacks.push(cb); } } };
	return { app, layoutReady: () => { app.workspace.layoutReady = true; callbacks.splice(0).forEach(cb => cb()); } };
}

test('loading reads no files and schedules the catch-up only after the layout is ready, with a delay', async () => {
	const disk = watchDisk();
	const timers: Array<{ delay: number; fn: () => void }> = [];
	const setTimeoutBefore = window.setTimeout;
	(window as unknown as { setTimeout: unknown }).setTimeout = (fn: () => void, delay: number) => { timers.push({ delay, fn }); return 0; };
	try {
		const { app, layoutReady } = fakeApp();
		const plugin = new SaidTodayPlugin(app, { id: 'said-today', version: '0.0.0' });
		plugin.stored = { settings: { consentVersion: 1, claude: { enabled: true, path: process.env.FIXTURES as string } }, progress: { lastScheduledDay: '2026-01-01' } };
		const t0 = performance.now();
		await plugin.onload();
		const ms = performance.now() - t0;
		assert.equal(disk.calls(), 0, 'onload must not touch the disk');
		assert.deepEqual(plugin.commands.map(c => c.id), ['write-today', 'write-day', 'sample-preview', 'review-folders']);
		assert.equal(plugin.settingTabs.length, 1);
		assert.equal(timers.length, 0, 'nothing is scheduled before the layout is ready');
		layoutReady();
		assert.equal(disk.calls(), 0, 'the layout-ready hook itself reads nothing');
		assert.equal(timers.length, 1);
		assert.ok(timers[0].delay >= STARTUP_DELAY_MS, 'the catch-up waits for the window to settle');
		assert.ok(ms < 200, `onload took ${ms.toFixed(1)} ms in Node`);
		probeClaude(process.env.FIXTURES as string);
		assert.ok(disk.calls() > 0, 'the disk watcher does see real reads');
	} finally {
		(window as unknown as { setTimeout: unknown }).setTimeout = setTimeoutBefore;
		disk.restore();
	}
});

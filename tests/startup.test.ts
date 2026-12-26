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
	const cleared: number[] = [];
	const clearTimeoutBefore = window.clearTimeout;
	(window as unknown as { setTimeout: unknown }).setTimeout = (fn: () => void, delay: number) => { timers.push({ delay, fn }); return 41; };
	(window as unknown as { clearTimeout: unknown }).clearTimeout = (id: number) => { cleared.push(id); };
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
		plugin.cleanups.forEach(cb => cb());
		assert.deepEqual(cleared, [41], 'turning the plugin off before the catch-up cancels it');
		assert.ok(ms < 200, `onload took ${ms.toFixed(1)} ms in Node`);
		probeClaude(process.env.FIXTURES as string);
		assert.ok(disk.calls() > 0, 'the disk watcher does see real reads');
	} finally {
		(window as unknown as { setTimeout: unknown }).setTimeout = setTimeoutBefore;
		(window as unknown as { clearTimeout: unknown }).clearTimeout = clearTimeoutBefore;
		disk.restore();
	}
});

test('unloading before layout ready never schedules the catch-up', async t => {
	const { app, layoutReady } = fakeApp();
	const plugin = new SaidTodayPlugin(app, { id: 'said-today', version: '0.0.0' });
	const timer = t.mock.method(window, 'setTimeout', () => 41);
	await plugin.onload();
	plugin.cleanups.forEach(cb => cb());
	layoutReady();
	assert.equal(timer.mock.callCount(), 0);
});

test('the index of the day: on for a fresh install, off once for settings saved before it existed, kept when already set', async () => {
	const load = async (stored: unknown) => {
		const { app } = fakeApp();
		const plugin = new SaidTodayPlugin(app, { id: 'said-today', version: '0.0.0' });
		plugin.stored = stored;
		await plugin.loadStore();
		return plugin;
	};
	const fresh = await load(null);
	assert.equal(fresh.settings.dayIndex, true);
	assert.equal(fresh.stored, null, 'a fresh install writes nothing at load');

	const upgraded = await load({ settings: { consentVersion: 1, overviewLine: true }, progress: {} });
	assert.equal(upgraded.settings.dayIndex, false);
	assert.equal(upgraded.settings.overviewLine, true, 'the overview line they had stays');
	assert.equal((upgraded.stored as { settings: { dayIndex: boolean } }).settings.dayIndex, false, 'saved once, so the next load does not migrate again');
	const again = await load(upgraded.stored);
	assert.equal(again.settings.dayIndex, false);

	const turnedOn = await load({ settings: { dayIndex: true }, progress: {} });
	assert.equal(turnedOn.settings.dayIndex, true);
	const turnedOff = await load({ settings: { dayIndex: false }, progress: {} });
	assert.equal(turnedOff.settings.dayIndex, false);
});

test('a fresh install gets one ribbon icon to choose sources; a vault that already reads a source loads without it', async () => {
	const fresh = new SaidTodayPlugin(fakeApp().app, { id: 'said-today', version: '0.0.0' });
	fresh.stored = null;
	await fresh.onload();
	assert.deepEqual(fresh.ribbonIcons.map(r => r.icon), ['message-square']);
	const reading = new SaidTodayPlugin(fakeApp().app, { id: 'said-today', version: '0.0.0' });
	reading.stored = { settings: { consentVersion: 1, codex: { enabled: true, path: '/nowhere' } } };
	await reading.onload();
	assert.equal(reading.ribbonIcons.length, 0);
});

/** data.json as Obsidian hands it over: null without a file, undefined when it cannot be parsed. */
function onDisk(plugin: SaidTodayPlugin, text: string | null): { files: Map<string, string>; locked: boolean } {
	const disk = { files: new Map<string, string>(), locked: false };
	if (text !== null) disk.files.set('plug/data.json', text);
	(plugin.app as unknown as { vault: unknown }).vault = { configDir: 'cfg', adapter: {
		exists: async (p: string) => disk.files.has(p),
		readBinary: async (p: string) => { if (disk.locked) throw new Error('EACCES'); return new TextEncoder().encode(disk.files.get(p)).buffer; },
		writeBinary: async (p: string, bytes: ArrayBuffer) => { disk.files.set(p, new TextDecoder().decode(bytes)); },
	} };
	plugin.loadData = async () => {
		const now = disk.files.get('plug/data.json');
		if (now === undefined) return null;
		try { return disk.locked ? undefined : JSON.parse(now); } catch { return undefined; }
	};
	plugin.saveData = async data => { disk.files.set('plug/data.json', JSON.stringify(data)); };
	return disk;
}
const SAVED = JSON.stringify({ settings: { consentVersion: 1, dayIndex: true, customRedactions: ['Project Nimbus'] }, progress: { lastScheduledDay: '2026-03-10', written: { '2026-03-10': 'x' } } });

test('settings that cannot be read are not taken for a first install: the file is copied before a save, or left alone', async t => {
	t.mock.method(window, 'setTimeout', (run: () => void) => { queueMicrotask(run); return 1; });
	const load = async (text: string | null, locked = false) => {
		const plugin = new SaidTodayPlugin(fakeApp().app, { id: 'said-today', version: '0.0.0', dir: 'plug' });
		const disk = onDisk(plugin, text);
		disk.locked = locked;
		await plugin.loadStore();
		return { plugin, disk };
	};
	const half = SAVED.slice(0, 60);
	const broken = await load(half);
	assert.equal(broken.disk.files.get('plug/data.json'), half, 'loading changes nothing');
	await broken.plugin.saveSettings();
	const copies = [...broken.disk.files].filter(([name]) => name.includes('unreadable'));
	assert.deepEqual(copies.map(([, text]) => text), [half]);
	assert.equal(JSON.parse(broken.disk.files.get('plug/data.json') ?? '').settings.consentVersion, 0);

	const locked = await load(SAVED, true);
	await locked.plugin.saveSettings();
	assert.deepEqual([...locked.disk.files], [['plug/data.json', SAVED]], 'neither read nor copied: left alone');

	const synced = await load(half);
	synced.disk.files.set('plug/data.json', SAVED);
	await synced.plugin.saveSettings();
	assert.deepEqual([...synced.disk.files], [['plug/data.json', SAVED]], 'whole again: read, not written over');
	assert.deepEqual(synced.plugin.settings.customRedactions, ['Project Nimbus']);
	assert.equal(synced.plugin.progress.lastScheduledDay, '2026-03-10');

	const fresh = await load(null);
	await fresh.plugin.saveSettings();
	assert.deepEqual([...fresh.disk.files.keys()], ['plug/data.json']);
});

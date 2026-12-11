import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { CollectSettings, collectDays } from '../src/collect';
import SaidTodayPlugin from '../src/main';
import { PreviewModal, PreviewOptions, leaveOut } from '../src/previewModal';
import { RenderOptions, renderBlock } from '../src/render';
import { SAMPLE_DAY, SAMPLE_DAY_START, SAMPLE_ZONE, sampleDrafts } from '../src/sample';
import { DEFAULT_SETTINGS } from '../src/settings';
import { DayDraft } from '../src/types';

const fixtures = process.env.FIXTURES as string;
const opts = (over: Partial<RenderOptions> = {}): RenderOptions => ({ ownHeading: '## Said today', includeContext: true, maxPerDay: 0, layout: 'grouped', folded: false, overview: true, quotes: ['「', '」'], ...over });

/** The fixture files laid out the way each app keeps them, read through the real folder readers. */
function fixtureRoots(): { dir: string; settings: (over?: Partial<CollectSettings>) => CollectSettings } {
	const dir = mkdtempSync(path.join(tmpdir(), 'said-today-sample-'));
	const claude = path.join(dir, 'claude', 'demo');
	const codex = path.join(dir, 'codex', 'sessions', '2026', '03', '10');
	mkdirSync(claude, { recursive: true });
	mkdirSync(codex, { recursive: true });
	for (const name of ['session.jsonl', 'untitled.jsonl']) copyFileSync(path.join(fixtures, 'claude', name), path.join(claude, name));
	copyFileSync(path.join(fixtures, 'codex', 'rollout-user.jsonl'), path.join(codex, 'rollout-user.jsonl'));
	const settings = (over: Partial<CollectSettings> = {}): CollectSettings => ({
		...DEFAULT_SETTINGS,
		claude: { enabled: true, path: path.join(dir, 'claude') },
		codex: { enabled: true, path: path.join(dir, 'codex') },
		chatgpt: { enabled: true, path: path.join(fixtures, 'chatgpt'), account: 'alice@example.com' },
		timeZone: SAMPLE_ZONE, dayStartHour: SAMPLE_DAY_START, ...over,
	});
	return { dir, settings };
}

test('the sample renders exactly what a real run over the same fixture logs renders', async () => {
	const { dir, settings } = fixtureRoots();
	try {
		for (const over of [{ pick: 'all' as const }, { pick: 'highlights' as const }, { redact: false }]) {
			const [real] = await collectDays([SAMPLE_DAY], settings(over));
			const [sample] = await sampleDrafts({ ...settings(over), timeZone: 'America/New_York', dayStartHour: 0 });
			assert.deepEqual(sample.entries, real.entries);
			for (const layout of ['grouped', 'timeline'] as const) assert.equal(renderBlock(sample, opts({ layout })), renderBlock(real, opts({ layout })));
		}
		const [all] = await sampleDrafts(settings({ pick: 'all' }));
		assert.deepEqual(new Set(all.entries.map(e => e.source)), new Set(['claude', 'codex', 'chatgpt']));
		assert.ok(all.entries.some(e => e.redactions), 'the sample shows a redaction');
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test('the sample command opens a preview with no write button and touches neither the disk nor the vault', async () => {
	const target = createRequire(path.join(process.cwd(), 'noop.js'))('node:fs') as Record<string, unknown>;
	const names = ['statSync', 'readdirSync', 'readFileSync', 'openSync', 'readSync', 'createReadStream', 'writeFileSync'];
	const saved = names.map(n => [n, target[n]] as const);
	let diskCalls = 0;
	for (const [n, fn] of saved) target[n] = (...args: unknown[]) => { diskCalls++; return (fn as (...a: unknown[]) => unknown)(...args); };
	const vaultCalls: string[] = [];
	const vault = new Proxy({}, { get: (_t, key) => () => { vaultCalls.push(String(key)); throw new Error(`vault.${String(key)} called`); } });
	const app = { vault, workspace: { onLayoutReady: () => undefined }, internalPlugins: { getPluginById: () => { vaultCalls.push('dailyNoteConfig'); return null; } } };
	const opened: PreviewModal[] = [];
	const openBefore = PreviewModal.prototype.open;
	PreviewModal.prototype.open = function (this: PreviewModal) { opened.push(this); };
	try {
		const plugin = new SaidTodayPlugin(app, { id: 'said-today', version: '0.0.0' });
		await plugin.onload();
		let writes = 0;
		plugin.writeDrafts = (d: DayDraft[]) => { writes++; return Promise.resolve(d.map(x => x.day)); };
		const command = plugin.commands.find(c => c.id === 'sample-preview') as unknown as { callback: () => void };
		command.callback();
		await new Promise(resolve => setTimeout(resolve, 20));
		assert.equal(opened.length, 1);
		const modal = opened[0] as unknown as { drafts: DayDraft[]; opts: PreviewOptions };
		assert.equal(modal.opts.onWrite, undefined, 'the sample preview has no write action');
		assert.equal(modal.drafts[0].day, SAMPLE_DAY);
		assert.ok(modal.drafts[0].entries.length > 0);
		// It opens on the note as it would be written: the index and one callout per conversation.
		const note = modal.opts.render?.(modal.drafts[0]) ?? '';
		assert.ok(note.includes('[!abstract|said-today index]') && note.includes('[!abstract|said-today claude]'), note);
		// Exactly what writing puts in the note, heading included (Codex review of 0.4.0: the preview used to leave it out).
		assert.ok(note.includes('## Said today'), 'the preview shows the heading the note gets');
		assert.equal(writes, 0);
		assert.deepEqual(vaultCalls, []);
		assert.equal(diskCalls, 0);
		assert.equal(plugin.settings.consentVersion, 0, 'no folder access was granted along the way');
	} finally {
		PreviewModal.prototype.open = openBefore;
		for (const [n, fn] of saved) target[n] = fn;
	}
});

test('leaving out the words an unnamed conversation was called by renames it, so they leave the index too', () => {
	const e = (sessionId: string, shown: string, sessionTitle = '') => ({ source: 'codex' as const, at: 0, day: '2026-03-10', time: '10:00', sessionId, sessionTitle, text: shown, context: '', hasImage: false, shown, marks: [], contextShown: '', redactions: 0, nextDay: false });
	const summary = (sessionId: string, firstShown: string, sessionTitle = '') => ({ source: 'codex' as const, sessionId, sessionTitle, firstShown, firstTime: '10:00', lastTime: '10:10', firstNextDay: false, lastNextDay: false, messages: 2 });
	const draft: DayDraft = { day: '2026-03-10', entries: [e('a', 'private words'), e('a', 'later words'), e('b', 'named one', 'Garden')], conversations: [summary('a', 'private words'), summary('b', 'named one', 'Garden')], reports: [], omitted: 0, picked: false };
	leaveOut(draft, 0);
	assert.equal(draft.conversations?.[0].firstShown, 'later words');
	leaveOut(draft, 0);
	assert.equal(draft.conversations?.[0].firstShown, '');
	leaveOut(draft, 0);
	assert.equal(draft.conversations?.[1].firstShown, 'named one', 'a named conversation keeps its name');
	assert.equal(draft.entries.length, 0);
});

test('a day already in an open preview is not previewed a second time until that preview closes', async () => {
	const app = { workspace: { onLayoutReady: () => undefined } };
	const opened: PreviewModal[] = [];
	const openBefore = PreviewModal.prototype.open;
	PreviewModal.prototype.open = function (this: PreviewModal) { opened.push(this); };
	try {
		const plugin = new SaidTodayPlugin(app, { id: 'said-today', version: '0.0.0' });
		plugin.stored = { settings: { consentVersion: 1, claude: { enabled: true, path: path.join(process.env.FIXTURES as string, 'claude') } } };
		await plugin.loadStore();
		plugin.editedDays = () => Promise.resolve([]);
		plugin.sectionsNow = () => Promise.resolve({});
		await plugin.writeDays([SAMPLE_DAY]);
		await plugin.writeDays([SAMPLE_DAY]);
		assert.equal(opened.length, 1, 'the second run finds the day already in a preview');
		(opened[0] as unknown as { opts: PreviewOptions }).opts.onClose?.();
		await plugin.writeDays([SAMPLE_DAY]);
		assert.equal(opened.length, 2, 'once it is closed the day can be previewed again');
	} finally {
		PreviewModal.prototype.open = openBefore;
	}
});

// Codex review of 0.4.0, items 6 and 9.
test('the first-run path always previews, and turning the preview off while the logs are read does not lock the day', async () => {
	const app = { workspace: { onLayoutReady: () => undefined } };
	const opened: PreviewModal[] = [];
	const openBefore = PreviewModal.prototype.open;
	PreviewModal.prototype.open = function (this: PreviewModal) { opened.push(this); };
	try {
		const plugin = new SaidTodayPlugin(app, { id: 'said-today', version: '0.0.0' });
		plugin.stored = { settings: { consentVersion: 1, previewBeforeWrite: false, claude: { enabled: true, path: path.join(process.env.FIXTURES as string, 'claude') } } };
		await plugin.loadStore();
		let writes = 0;
		plugin.writeDrafts = (d: DayDraft[]) => { writes++; return Promise.resolve(d.map(x => x.day)); };
		plugin.sectionsNow = () => Promise.resolve({});
		await plugin.writeDays([SAMPLE_DAY], true);
		assert.equal(opened.length, 1, 'a preview opens although the setting is off');
		assert.equal(writes, 0, 'nothing is written before you press Write');
		(opened[0] as unknown as { opts: PreviewOptions }).opts.onClose?.();
		// Preview on when the run starts, switched off while it reads: the run still ends in its preview, and closing it frees the day.
		plugin.settings.previewBeforeWrite = true;
		plugin.saveStore = () => { plugin.settings.previewBeforeWrite = false; return Promise.resolve(); };
		await plugin.writeDays([SAMPLE_DAY]);
		assert.equal(opened.length, 2);
		assert.equal(writes, 0);
		(opened[1] as unknown as { opts: PreviewOptions }).opts.onClose?.();
		plugin.settings.previewBeforeWrite = true;
		plugin.saveStore = () => Promise.resolve();
		await plugin.writeDays([SAMPLE_DAY]);
		assert.equal(opened.length, 3, 'the day was not left marked as in a preview');
	} finally {
		PreviewModal.prototype.open = openBefore;
	}
});

// Codex re-review, round 3.
test('a source that cannot be read does not replace an existing section, and writing a preview drops a saved retry', async () => {
	const app = { workspace: { onLayoutReady: () => undefined } };
	const opened: PreviewModal[] = [];
	const openBefore = PreviewModal.prototype.open;
	PreviewModal.prototype.open = function (this: PreviewModal) { opened.push(this); };
	try {
		const plugin = new SaidTodayPlugin(app, { id: 'said-today', version: '0.0.0' });
		plugin.stored = { settings: { consentVersion: 1, previewBeforeWrite: false, claude: { enabled: true, path: path.join(process.env.FIXTURES as string, 'no-such-folder') } } };
		await plugin.loadStore();
		plugin.saveStore = () => Promise.resolve();
		let writes = 0;
		plugin.writeDrafts = (d: DayDraft[]) => { writes++; return Promise.resolve(d.map(x => x.day)); };
		plugin.sectionsNow = (days: string[]) => Promise.resolve(Object.fromEntries(days.map(d => [d, 'a section written before'])));
		plugin.editedDays = () => Promise.resolve([]);
		await plugin.writeDays([SAMPLE_DAY]);
		assert.equal(writes, 0, 'kept, not replaced by "nothing found"');
		plugin.progress.retry = { day: SAMPLE_DAY, since: 0 };
		await plugin.writeDays([SAMPLE_DAY], true);
		await (opened[0] as unknown as { opts: PreviewOptions }).opts.onWrite?.([{ day: SAMPLE_DAY, entries: [], reports: [], omitted: 0, picked: false }]);
		assert.equal(plugin.progress.retry, undefined, 'the retry is gone from what is saved, so a restart does not collect the day again');
	} finally {
		PreviewModal.prototype.open = openBefore;
	}
});

test('with one of two sources unreadable, a section already there is kept even though the other source found messages', async () => {
	const app = { workspace: { onLayoutReady: () => undefined } };
	const plugin = new SaidTodayPlugin(app, { id: 'said-today', version: '0.0.0' });
	plugin.stored = { settings: { consentVersion: 1, previewBeforeWrite: false,
		claude: { enabled: true, path: path.join(process.env.FIXTURES as string, 'claude') },
		codex: { enabled: true, path: path.join(process.env.FIXTURES as string, 'no-such-folder') } } };
	await plugin.loadStore();
	plugin.saveStore = () => Promise.resolve();
	let writes = 0;
	plugin.writeDrafts = (d: DayDraft[]) => { writes++; return Promise.resolve(d.map(x => x.day)); };
	plugin.sectionsNow = (days: string[]) => Promise.resolve(Object.fromEntries(days.map(d => [d, 'a section written before'])));
	plugin.editedDays = () => Promise.resolve([]);
	await plugin.writeDays([SAMPLE_DAY]);
	assert.equal(writes, 0);
});

test('today written from a preview after the run time counts as the day\'s run, across a restart', async () => {
	const app = { workspace: { onLayoutReady: () => undefined } };
	const opened: PreviewModal[] = [];
	const openBefore = PreviewModal.prototype.open;
	PreviewModal.prototype.open = function (this: PreviewModal) { opened.push(this); };
	try {
		const plugin = new SaidTodayPlugin(app, { id: 'said-today', version: '0.0.0' });
		plugin.stored = { settings: { consentVersion: 1, runTime: '00:00', claude: { enabled: true, path: path.join(process.env.FIXTURES as string, 'claude') } } };
		await plugin.loadStore();
		plugin.saveStore = () => Promise.resolve();
		plugin.sectionsNow = () => Promise.resolve({});
		plugin.writeDrafts = (d: DayDraft[]) => Promise.resolve(d.map(x => x.day));
		const today = plugin.today();
		await plugin.writeDays([today], true);
		await (opened[0] as unknown as { opts: PreviewOptions }).opts.onWrite?.([{ day: today, entries: [], reports: [], omitted: 0, picked: false }]);
		assert.equal(plugin.progress.lastScheduledDay, today);
	} finally {
		PreviewModal.prototype.open = openBefore;
	}
});

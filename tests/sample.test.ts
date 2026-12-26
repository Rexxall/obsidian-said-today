import assert from 'node:assert/strict';
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { CollectSettings, buildDrafts, collectDays } from '../src/collect';
import { ConsentModal } from '../src/consentModal';
import SaidTodayPlugin from '../src/main';
import { PreviewModal, PreviewOptions, leaveOut } from '../src/previewModal';
import { RenderOptions, renderBlock } from '../src/render';
import { SAMPLE_DAY, SAMPLE_DAY_START, SAMPLE_ZONE, sampleDrafts } from '../src/sample';
import { Scheduler } from '../src/scheduler';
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
		plugin.sectionText = () => Promise.resolve('- **10:00** · Claude Code · Pump — check the pump');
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
	plugin.sectionText = () => Promise.resolve('- **10:00** · Codex · Pump — check the pump');
	plugin.editedDays = () => Promise.resolve([]);
	await plugin.writeDays([SAMPLE_DAY]);
	assert.equal(writes, 0);
	plugin.sectionText = () => Promise.resolve('- **10:00** · Claude Code · Pump — check the pump');
	await plugin.writeDays([SAMPLE_DAY]);
	assert.equal(writes, 1, 'it held nothing from the unreadable source: the others are brought up to date');
});

test('today written from a preview after the run time counts as the day\'s run, across a restart', async () => {
	const app = { workspace: { onLayoutReady: () => undefined } };
	const opened: PreviewModal[] = [];
	const openBefore = PreviewModal.prototype.open;
	PreviewModal.prototype.open = function (this: PreviewModal) { opened.push(this); };
	try {
		const plugin = new SaidTodayPlugin(app, { id: 'said-today', version: '0.0.0' });
		plugin.stored = { settings: { consentVersion: 1, runTime: '04:00', claude: { enabled: true, path: path.join(process.env.FIXTURES as string, 'claude') } } };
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

const due = Date.parse(`${SAMPLE_DAY}T23:30:00+09:00`);
const source = { enabled: true, path: fixtures };

test('restarting at the first saved preview fingerprint cannot replay a retry', async () => {
	let note = '# Day\n';
	const app = { vault: {
		getFileByPath: () => ({ path: `${SAMPLE_DAY}.md` }),
		cachedRead: async () => note,
		process: async (_file: unknown, change: (text: string) => string) => { note = change(note); return note; },
	} };
	const plugin = new SaidTodayPlugin(app, { id: 'said-today', version: '0.0.0' });
	plugin.stored = { settings: { consentVersion: 1, timeZone: SAMPLE_ZONE, claude: source, pick: 'all' } };
	await plugin.loadStore();
	const opened: PreviewModal[] = [];
	const openBefore = PreviewModal.prototype.open;
	PreviewModal.prototype.open = function () { opened.push(this); };
	try {
		await plugin.writeDays([SAMPLE_DAY]);
		await new Scheduler(plugin).check(due);
		assert.equal(plugin.progress.retry?.day, SAMPLE_DAY);
		const { drafts, opts } = opened[0] as unknown as { drafts: DayDraft[]; opts: PreviewOptions };
		assert.equal(drafts[0].entries[0].shown, 'Help me plan the tomato beds');
		leaveOut(drafts[0], 0);
		plugin.settings.previewBeforeWrite = false;
		const saves: unknown[] = [];
		plugin.saveData = async data => { saves.push(structuredClone(data)); };
		await opts.onWrite?.(drafts);
		assert.ok(note.includes('Cherry and Roma') && !note.includes('tomato beds'));
		const written = note;
		const restarted = new SaidTodayPlugin(app, { id: 'said-today', version: '0.0.0' });
		restarted.stored = saves[0];
		await restarted.loadStore();
		assert.ok(restarted.progress.written[SAMPLE_DAY]);
		await new Scheduler(restarted).start(due + 60_000);
		assert.equal(note, written, 'the entry left out must stay out after a crash');
		assert.equal(saves.length, 1, 'the fingerprint and the preview decision are saved together');
	} finally {
		PreviewModal.prototype.open = openBefore;
	}
});

test('a successful automatic retry saves its fingerprint without a pending retry', async () => {
	const app = { vault: {
		getFileByPath: () => ({ path: `${SAMPLE_DAY}.md` }),
		cachedRead: async () => '# Day\n',
		process: async (_file: unknown, change: (text: string) => string) => change('# Day\n'),
	} };
	const plugin = new SaidTodayPlugin(app, { id: 'said-today', version: '0.0.0' });
	plugin.stored = {
		settings: { consentVersion: 1, timeZone: SAMPLE_ZONE, claude: source, previewBeforeWrite: false, dayIndex: false },
		progress: { lastScheduledDay: SAMPLE_DAY, retry: { day: SAMPLE_DAY, since: due } },
	};
	await plugin.loadStore();
	const pending: boolean[] = [];
	plugin.saveData = async data => {
		if (data.progress.written[SAMPLE_DAY]) pending.push(!!data.progress.retry);
	};
	await new Scheduler(plugin).start(due + 60_000);
	assert.deepEqual(pending, [false], 'the retry is settled in the same save as the fingerprint');
});

test('cancelling the first ribbon preview across run time prevents a silent write', async t => {
	let now = due - 60_000;
	t.mock.method(Date, 'now', () => now);
	const app = { workspace: { onLayoutReady: () => undefined } };
	const plugin = new SaidTodayPlugin(app, { id: 'said-today', version: '0.0.0' });
	plugin.stored = { settings: { timeZone: SAMPLE_ZONE, previewBeforeWrite: false, pick: 'all' } };
	await plugin.onload();
	plugin.settings.consentVersion = 1;
	plugin.settings.claude = source;
	plugin.saveData = async data => { plugin.stored = structuredClone(data); };
	plugin.sectionsNow = async () => ({});
	const writes: string[] = [];
	plugin.writeDrafts = async drafts => { writes.push(...drafts.map(d => d.day)); return drafts.map(d => d.day); };
	const openBefore = PreviewModal.prototype.open;
	const opened = new Promise<PreviewModal>(resolve => {
		PreviewModal.prototype.open = function () { resolve(this); };
	});
	try {
		plugin.ribbonIcons[0].callback();
		const preview = await opened;
		const scheduler = new Scheduler(plugin);
		now = due;
		await scheduler.check();
		const [draft] = (preview as unknown as { drafts: DayDraft[] }).drafts;
		assert.ok(draft.entries.length > 1);
		leaveOut(draft, 0);
		now = due + 1000;
		preview.onClose();
		await scheduler.check(due + 60_000);
		assert.deepEqual(writes, []);
		assert.equal(plugin.progress.retry, undefined);
		const restarted = new SaidTodayPlugin(app, { id: 'said-today', version: '0.0.0' });
		restarted.stored = structuredClone(plugin.stored);
		await restarted.loadStore();
		restarted.sectionsNow = plugin.sectionsNow;
		restarted.writeDrafts = plugin.writeDrafts;
		await new Scheduler(restarted).start(due + 60_000);
		assert.deepEqual(writes, []);
		await plugin.writeDays([SAMPLE_DAY]);
		assert.deepEqual(writes, [SAMPLE_DAY], 'an explicit write is still allowed');
		await scheduler.check(due + 86_400_000);
		assert.deepEqual(writes, [SAMPLE_DAY, '2026-03-11'], 'the next scheduled day still runs');
	} finally {
		PreviewModal.prototype.open = openBefore;
	}
});

test('the first preview cancelled just after run time also blocks the first timer tick', async t => {
	t.mock.method(Date, 'now', () => due + 1000);
	for (const inFlight of [false, true]) await cancelAtFirstTick(inFlight);
});

async function cancelAtFirstTick(inFlight: boolean): Promise<void> {
	const plugin = new SaidTodayPlugin({}, { id: 'said-today', version: '0.0.0' });
	plugin.stored = { settings: { consentVersion: 1, timeZone: SAMPLE_ZONE, previewBeforeWrite: false, claude: source } };
	await plugin.loadStore();
	plugin.sectionsNow = async () => ({});
	let writes = 0;
	plugin.writeDrafts = async drafts => { writes++; return drafts.map(d => d.day); };
	const opened: PreviewModal[] = [];
	const openBefore = PreviewModal.prototype.open;
	PreviewModal.prototype.open = function () { opened.push(this); };
	try {
		await plugin.writeDays([SAMPLE_DAY], true);
		const scheduler = new Scheduler(plugin);
		const checking = inFlight ? scheduler.check(due + 1000) : undefined;
		opened[0].onClose();
		await (checking ?? scheduler.check(due + 30_000));
		assert.equal(writes, 0, inFlight ? 'during the timer save' : 'before the timer');
	} finally {
		PreviewModal.prototype.open = openBefore;
	}
}

async function previewBeforeRun(t: TestContext, stored?: unknown) {
	const plugin = new SaidTodayPlugin({ workspace: { onLayoutReady: () => undefined } }, { id: 'said-today', version: '0.0.0' });
	plugin.stored = stored ?? { settings: { timeZone: SAMPLE_ZONE, previewBeforeWrite: false, dayIndex: true } };
	plugin.saveData = async data => { plugin.stored = structuredClone(data); };
	plugin.sectionsNow = async () => ({});
	const writes: string[] = [];
	plugin.writeDrafts = async drafts => { writes.push(...drafts.map(d => d.day)); return drafts.map(d => d.day); };
	let click: (() => void) | undefined;
	plugin.addRibbonIcon = (_icon, _title, callback) => {
		click = callback;
		return { remove: () => { click = undefined; } } as HTMLElement;
	};
	await plugin.onload();
	const opened: PreviewModal[] = [];
	t.mock.method(PreviewModal.prototype, 'open', function (this: PreviewModal) { opened.push(this); });
	let consent: ConsentModal | undefined;
	t.mock.method(ConsentModal.prototype, 'open', function (this: ConsentModal) { consent = this; });
	let reading: Promise<string[]> | undefined;
	const write = plugin.writeDays.bind(plugin);
	plugin.writeDays = (...args) => reading = write(...args);
	const clickRibbon = async (beforeClose?: () => Promise<void>) => {
		assert.ok(click, 'the ribbon icon is available');
		click();
		if (consent) {
			// The source dialog saves settings before reporting that it closed.
			plugin.settings.consentVersion = 1;
			plugin.settings.claude = source;
			await plugin.saveSettings();
			await beforeClose?.();
			Object.assign(consent, { saved: true }).onClose();
			consent = undefined;
		}
		await reading;
	};
	const ribbonPreview = async (beforeClose?: () => Promise<void>) => {
		await clickRibbon(beforeClose);
		const modal = opened.shift();
		assert.ok(modal, 'the icon forces a preview');
		return modal;
	};
	return { plugin, writes, opened, clickRibbon, ribbonPreview, hasIcon: () => !!click, scheduler: new Scheduler(plugin) };
}

test('a failed first ribbon read leaves the same-day timer enabled after restart', async t => {
	t.mock.method(Date, 'now', () => due - 60_000);
	const { plugin, clickRibbon, opened, writes } = await previewBeforeRun(t);
	await clickRibbon(async () => {
		assert.equal(plugin.stored.progress.firstPreviewDay, SAMPLE_DAY);
		Object.assign(plugin, { fileCache: () => { throw new Error('log cache unavailable'); } });
	});
	assert.equal(opened.length, 0);
	assert.deepEqual(writes, []);
	assert.equal(plugin.progress.firstPreviewDay, undefined);
	assert.equal(plugin.stored.progress.firstPreviewDay, undefined);
	const restarted = await previewBeforeRun(t, plugin.stored);
	await restarted.scheduler.check(due);
	assert.deepEqual(restarted.writes, [SAMPLE_DAY]);
});

test('a failed ribbon read after cancellation keeps the day protected', async t => {
	t.mock.method(Date, 'now', () => due - 60_000);
	const { plugin, ribbonPreview, clickRibbon, opened, scheduler, writes } = await previewBeforeRun(t);
	(await ribbonPreview()).onClose();
	const { dir, settings } = fixtureRoots();
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	plugin.settings.claude = settings().claude;
	const log = path.join(dir, 'claude', 'demo', 'session.jsonl');
	appendFileSync(log, '\n{"type":"custom-title","customTitle":42}\n');
	await clickRibbon();
	assert.equal(opened.length, 0, 'the malformed title prevented a second preview');
	copyFileSync(path.join(fixtures, 'claude', 'session.jsonl'), log);
	const saved = structuredClone(plugin.stored);
	await scheduler.check(due);
	assert.deepEqual(writes, []);
	const restarted = await previewBeforeRun(t, saved);
	await restarted.scheduler.check(due);
	assert.deepEqual(restarted.writes, []);
	assert.ok(restarted.hasIcon());
});

test('first cancellation before run time blocks the timer and retry after restart', async t => {
	t.mock.method(Date, 'now', () => due - 60_000);
	const { plugin, ribbonPreview, scheduler, writes } = await previewBeforeRun(t);
	(await ribbonPreview()).onClose();
	const saved = structuredClone(plugin.stored);
	await scheduler.check(due);
	await scheduler.check(due + 60_000);
	assert.deepEqual(writes, []);
	const restarted = await previewBeforeRun(t, saved);
	assert.ok(restarted.hasIcon());
	await restarted.scheduler.start(due);
	await restarted.scheduler.check(due);
	assert.deepEqual(restarted.writes, []);
	assert.equal(restarted.plugin.progress.retry, undefined);
});

test('the timer waits between saving the source and opening the first preview', async t => {
	let now = due - 1000;
	t.mock.method(Date, 'now', () => now);
	const { ribbonPreview, scheduler, writes } = await previewBeforeRun(t);
	const preview = await ribbonPreview(async () => {
		now = due;
		await scheduler.check();
	});
	preview.onClose();
	await scheduler.check(due + 60_000);
	assert.deepEqual(writes, []);
});

test('confirming a second ribbon preview restores the same-day timer', async t => {
	t.mock.method(Date, 'now', () => due - 60_000);
	const { ribbonPreview, scheduler, writes, hasIcon } = await previewBeforeRun(t);
	(await ribbonPreview()).onClose();
	const second = await ribbonPreview();
	assert.deepEqual(writes, []);
	const { opts, drafts } = second as unknown as { opts: PreviewOptions; drafts: DayDraft[] };
	await opts.onWrite!(drafts);
	second.onClose();
	assert.equal(hasIcon(), false);
	assert.deepEqual(writes, [SAMPLE_DAY]);
	await scheduler.check(due);
	assert.deepEqual(writes, [SAMPLE_DAY, SAMPLE_DAY]);
});

test('catch-up skips the cancelled day and the next day runs normally', async t => {
	let now = due - 60_000;
	t.mock.method(Date, 'now', () => now);
	const { plugin, ribbonPreview } = await previewBeforeRun(t);
	plugin.progress.lastScheduledDay = '2026-03-08';
	(await ribbonPreview()).onClose();
	now = due + 86_400_000;
	const restarted = await previewBeforeRun(t, structuredClone(plugin.stored));
	await restarted.scheduler.start();
	await restarted.scheduler.check();
	assert.deepEqual(restarted.writes, ['2026-03-09', '2026-03-11']);
	assert.equal(restarted.hasIcon(), false);
});

test('two cancelled ribbon days survive restart, catch-up and a saved retry', async t => {
	let now = due - 60_000;
	t.mock.method(Date, 'now', () => now);
	const { plugin, ribbonPreview } = await previewBeforeRun(t);
	plugin.progress.lastScheduledDay = '2026-03-09';
	(await ribbonPreview()).onClose();
	now += 86_400_000;
	(await ribbonPreview()).onClose();
	for (const retry of [false, true]) {
		const saved = structuredClone(plugin.stored);
		if (retry) saved.progress.retry = { day: SAMPLE_DAY, since: due };
		const restarted = await previewBeforeRun(t, saved);
		await restarted.scheduler.start();
		await restarted.scheduler.check(now + 60_000);
		assert.deepEqual(restarted.writes, []);
		assert.equal(restarted.plugin.progress.retry, undefined);
	}
});

test('confirming a later ribbon day leaves the earlier cancellation in place', async t => {
	let now = due - 60_000;
	t.mock.method(Date, 'now', () => now);
	const { plugin, ribbonPreview } = await previewBeforeRun(t);
	plugin.progress.lastScheduledDay = '2026-03-08';
	(await ribbonPreview()).onClose();
	now += 86_400_000;
	const second = await ribbonPreview();
	const { opts, drafts } = second as unknown as { opts: PreviewOptions; drafts: DayDraft[] };
	await opts.onWrite!(drafts);
	second.onClose();
	const restarted = await previewBeforeRun(t, plugin.stored);
	await restarted.scheduler.start();
	await restarted.scheduler.check(now + 60_000);
	assert.deepEqual(restarted.writes, ['2026-03-09', '2026-03-11']);
});

test('a saved retry cannot replay a cancelled first preview', async t => {
	t.mock.method(Date, 'now', () => due - 60_000);
	const { plugin, ribbonPreview } = await previewBeforeRun(t);
	(await ribbonPreview()).onClose();
	const saved = structuredClone(plugin.stored);
	saved.progress.retry = { day: SAMPLE_DAY, since: due };
	const restarted = await previewBeforeRun(t, saved);
	await restarted.scheduler.start(due);
	assert.deepEqual(restarted.writes, []);
	assert.equal(restarted.plugin.progress.retry, undefined);
});

test('the READMEs describe reply excerpts and reopening a cancelled ribbon preview', async t => {
	t.mock.method(Date, 'now', () => due - 60_000);
	const { plugin, ribbonPreview, hasIcon } = await previewBeforeRun(t);
	const reply = 'One. Two. Three.';
	const [draft] = buildDrafts([SAMPLE_DAY], [{
		source: 'claude', at: due, day: SAMPLE_DAY, time: '23:30', sessionId: 's', sessionTitle: '', text: 'Which one?', context: reply, hasImage: false,
	}], [], { ...plugin.settings, pick: 'all' });
	assert.ok(renderBlock(draft, opts()).includes(reply));
	(await ribbonPreview()).onClose();
	assert.ok(hasIcon());
	(await ribbonPreview()).onClose();
	const docs = [
		['README.md', /last sentence|it shows until a source is on/i, /cancel.*preview.*icon/i],
		['README.zh.md', /最后一句|开了来源之后就不再显示/, /取消.*预览.*图标/],
		['README.ja.md', /最後の一文/, /プレビュー.*キャンセル.*アイコン/],
	] as const;
	for (const [file, outdated, reopen] of docs) {
		const text = readFileSync(path.resolve(fixtures, '../..', file), 'utf8');
		assert.ok(!outdated.test(text), file);
		assert.ok(text.includes('120'), file);
		assert.ok(reopen.test(text), file);
	}
});

test('cancelling an ordinary preview leaves an existing user’s timer alone', async t => {
	t.mock.method(Date, 'now', () => due - 60_000);
	const stored = { settings: { timeZone: SAMPLE_ZONE, consentVersion: 1, claude: source, dayIndex: false }, progress: { lastScheduledDay: '2026-03-09' } };
	const { plugin, opened, scheduler, writes, hasIcon } = await previewBeforeRun(t, stored);
	const before = structuredClone(plugin.progress);
	await plugin.writeDays([SAMPLE_DAY]);
	opened[0].onClose();
	assert.equal(hasIcon(), false);
	assert.deepEqual(plugin.stored.progress, { ...before, files: plugin.progress.files });
	assert.ok(!('firstPreviewDay' in plugin.stored.progress));
	plugin.settings.previewBeforeWrite = false;
	await scheduler.check(due);
	assert.deepEqual(writes, [SAMPLE_DAY]);
});

test('a cancelled day confirmed later is not written again by the next start', async t => {
	let now = due - 60_000;
	t.mock.method(Date, 'now', () => now);
	const { plugin, ribbonPreview } = await previewBeforeRun(t);
	plugin.progress.lastScheduledDay = '2026-03-09';
	(await ribbonPreview()).onClose();
	now += 86_400_000;
	const next = await previewBeforeRun(t, plugin.stored);
	await next.scheduler.start();
	assert.deepEqual(next.writes, []);
	const saved = structuredClone(next.plugin.stored);
	delete saved.progress.firstPreviewDay;
	const last = await previewBeforeRun(t, saved);
	await last.scheduler.start();
	assert.deepEqual(last.writes, []);
});

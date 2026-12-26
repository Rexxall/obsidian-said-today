import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { TestContext, test } from 'node:test';
import { ConsentModal } from '../src/consentModal';
import SaidTodayPlugin from '../src/main';
import { PreviewModal, PreviewOptions } from '../src/previewModal';
import { Scheduler } from '../src/scheduler';
import { DayDraft } from '../src/types';

/** 10 March, 23:50, in Tokyo. */
const T = (day: number, clock: string) => Date.parse(`2026-03-${String(day).padStart(2, '0')}T${clock}:00+09:00`);
const MIN = 60_000;

/** A vault, a log that grows as the clock moves, and the plugin on its default schedule. Nothing opens unless clicked. */
async function evening(t: TestContext, said: Array<[number, string]>, over: Record<string, unknown> = {}, lastScheduledDay = '2026-03-09') {
	let now = 0;
	t.mock.method(Date, 'now', () => now);
	const dir = mkdtempSync(path.join(tmpdir(), 'said-today-quiet-'));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	mkdirSync(path.join(dir, 'demo'));
	const log = path.join(dir, 'demo', 's1.jsonl');
	const notes = new Map<string, string>();
	const app = { workspace: { onLayoutReady: () => undefined }, vault: {
		getFileByPath: (p: string) => notes.has(p) ? { path: p } : null,
		cachedRead: async (f: { path: string }) => notes.get(f.path) ?? '',
		create: async (p: string, text: string) => { notes.set(p, text); return { path: p }; },
		process: async (f: { path: string }, change: (text: string) => string) => { notes.set(f.path, change(notes.get(f.path) ?? '')); return ''; },
	} };
	for (let d = 1; d <= 20; d++) notes.set(`2026-03-${String(d).padStart(2, '0')}.md`, '# Day\n');
	const opened: PreviewModal[] = [];
	t.mock.method(PreviewModal.prototype, 'open', function (this: PreviewModal) { opened.push(this); });
	t.mock.method(ConsentModal.prototype, 'open', () => assert.fail('no page opens by itself'));
	let plugin!: SaidTodayPlugin, scheduler!: Scheduler;
	let reading: Promise<string[]> | undefined;
	const start = async (stored: unknown) => {
		plugin = new SaidTodayPlugin(app, { id: 'said-today', version: '0.0.0' });
		plugin.saveData = async data => { plugin.stored = structuredClone(data); };
		plugin.stored = stored;
		await plugin.onload();
		const write = plugin.writeDays.bind(plugin);
		plugin.writeDays = (...args) => reading = write(...args);
		scheduler = new Scheduler(plugin);
		await scheduler.start();
		await scheduler.check();
	};
	const goto = (at: number) => {
		now = at;
		writeFileSync(log, said.filter(([when]) => when <= now).map(([when, text]) => `${JSON.stringify({ type: 'user', timestamp: new Date(when).toISOString(), message: { content: text } })}\n`).join(''));
		utimesSync(log, now / 1000, now / 1000);
	};
	return {
		opened, notes,
		note: (day: number) => notes.get(`2026-03-${String(day).padStart(2, '0')}.md`) ?? '',
		plugin: () => plugin,
		open: async (at: number, stored?: unknown) => {
			goto(at);
			await start(stored ?? (plugin ? structuredClone(plugin.stored) : { settings: { consentVersion: 1, timeZone: 'Asia/Tokyo', pick: 'all', claude: { enabled: true, path: dir }, ...over }, progress: { lastScheduledDay } }));
		},
		until: async (at: number, step = 5) => { while (now < at) { goto(Math.min(at, now + step * MIN)); await scheduler.check(); } },
		pass: async (at: number) => { now = at; await scheduler.check(); },
		bar: () => (plugin.statusBarItems.filter(i => !i.removed).map(i => i.text)),
		click: async () => { const i = plugin.statusBarItems.find(x => !x.removed); assert.ok(i, 'the status bar shows something to click'); i.click(); await reading; },
		write: async (modal: PreviewModal) => { const { drafts, opts } = modal as unknown as { drafts: DayDraft[]; opts: PreviewOptions }; await opts.onWrite?.(drafts); modal.onClose(); },
	};
}

const NIGHT: Array<[number, string]> = [[T(10, '22:00'), 'Plan the tomato beds'], [T(10, '23:50'), 'Go with drip irrigation'], [T(11, '01:30'), 'Always water before nine'], [T(11, '12:00'), 'Order the seeds']];

test('with the preview off, what you say after the run time is added once the day is over', async t => {
	const e = await evening(t, NIGHT, { previewBeforeWrite: false });
	await e.open(T(10, '21:00'));
	await e.until(T(10, '23:45'));
	assert.ok(e.note(10).includes('tomato beds') && !e.note(10).includes('drip'));
	await e.until(T(11, '04:10'));
	for (const words of ['tomato beds', 'drip irrigation', 'water before nine']) assert.ok(e.note(10).includes(words), words);
	assert.ok(!e.note(11).includes('seeds'));
	await e.until(T(11, '23:40'));
	assert.ok(e.note(11).includes('Order the seeds'));
	assert.equal(e.opened.length, 0);
});

test('the same when Obsidian is closed at night and opened again in the morning', async t => {
	const e = await evening(t, NIGHT, { previewBeforeWrite: false });
	await e.open(T(10, '21:00'));
	await e.until(T(10, '23:35'));
	await e.open(T(11, '09:00'));
	assert.ok(e.note(10).includes('drip irrigation') && e.note(10).includes('water before nine'));
});

test('with nothing said after the run time, the note is left as it is', async t => {
	const e = await evening(t, [NIGHT[0]], { previewBeforeWrite: false });
	await e.open(T(10, '21:00'));
	await e.until(T(10, '23:45'));
	let writes = 0;
	const write = e.plugin().writeDrafts.bind(e.plugin());
	e.plugin().writeDrafts = (...args) => { writes++; return write(...args); };
	await e.until(T(11, '04:10'));
	assert.equal(writes, 0);
	assert.equal(e.plugin().progress.retry, undefined);
});

test('Obsidian opened between midnight and the start of the day collects the day that is ending', async t => {
	const e = await evening(t, NIGHT, { previewBeforeWrite: false });
	await e.open(T(11, '00:05'));
	await e.until(T(11, '23:40'));
	for (const words of ['tomato beds', 'drip irrigation', 'water before nine']) assert.ok(e.note(10).includes(words), words);
	assert.ok(e.note(11).includes('Order the seeds'));
});

test('a run time after midnight belongs to the day that is ending', async t => {
	const e = await evening(t, NIGHT, { previewBeforeWrite: false, runTime: '01:00' });
	await e.open(T(10, '21:00'));
	await e.until(T(11, '00:55'));
	assert.ok(!e.note(10).includes('tomato beds'), 'not yet');
	await e.until(T(11, '01:05'));
	assert.ok(e.note(10).includes('drip irrigation') && !e.note(10).includes('before nine'));
	await e.until(T(11, '20:00'), 30);
	assert.ok(e.note(10).includes('before nine') && !e.note(11).includes('seeds'));
});

test('a day that ended while Obsidian stayed open but asleep is caught up', async t => {
	const e = await evening(t, NIGHT, { previewBeforeWrite: false });
	await e.open(T(10, '21:00'));
	await e.until(T(12, '10:00'), 37 * 60);
	assert.ok(e.note(10).includes('drip irrigation') && e.note(11).includes('Order the seeds'));
});

test('no preview opens by itself: missed days and the run time only show in the status bar, until clicked', async t => {
	const e = await evening(t, NIGHT, {}, '2026-03-07');
	await e.open(T(10, '09:00'));
	assert.equal(e.opened.length, 0);
	assert.deepEqual(e.bar(), ['Said Today: 2 days to preview']);
	await e.until(T(10, '23:40'));
	assert.equal(e.opened.length, 0);
	assert.deepEqual(e.bar(), ['Said Today: 3 days to preview']);
	await e.open(T(10, '23:55'));
	assert.deepEqual(e.bar(), ['Said Today: 3 days to preview'], 'still there after a restart');
	assert.ok(!e.note(10).includes('tomato'), 'nothing is written unseen');
	await e.click();
	assert.equal(e.opened.length, 1);
	assert.deepEqual((e.opened[0] as unknown as { drafts: DayDraft[] }).drafts.map(d => d.day), ['2026-03-08', '2026-03-09', '2026-03-10']);
	await e.write(e.opened[0]);
	assert.deepEqual(e.bar(), []);
	assert.ok(e.note(10).includes('drip irrigation'));
	await e.until(T(11, '03:55'));
	assert.deepEqual(e.bar(), [], 'the day is not over: not offered again yet');
	await e.until(T(11, '04:10'));
	assert.deepEqual(e.bar(), ['Said Today: 2026-03-10 to preview'], 'something was said after it was written');
	await e.open(T(11, '09:00'));
	assert.deepEqual(e.bar(), ['Said Today: 2026-03-10 to preview']);
	await e.click();
	await e.write(e.opened[1]);
	assert.ok(e.note(10).includes('water before nine'));
	assert.deepEqual(e.bar(), []);
	await e.open(T(11, '10:00'));
	assert.deepEqual(e.bar(), []);
	assert.equal(e.opened.length, 2);
});

test('closing the preview without writing settles its days: not offered again, never written', async t => {
	const e = await evening(t, NIGHT, {}, '2026-03-07');
	await e.open(T(10, '23:35'));
	await e.click();
	e.opened[0].onClose();
	assert.deepEqual(e.bar(), []);
	await e.until(T(11, '04:10'));
	await e.open(T(11, '09:00'));
	assert.deepEqual(e.bar(), []);
	assert.ok(![8, 9, 10].some(d => e.note(d).includes('said-today')));
	e.plugin().settings.previewBeforeWrite = false;
	await e.until(T(11, '09:30'));
	assert.ok(![8, 9, 10].some(d => e.note(d).includes('said-today')), 'also with the preview turned off later');
	e.plugin().settings.previewBeforeWrite = true;
	await e.until(T(11, '23:40'));
	assert.deepEqual(e.bar(), ['Said Today: 2026-03-11 to preview']);
});

test('writing today by hand leaves earlier days waiting, across a restart', async t => {
	const e = await evening(t, NIGHT, {}, '2026-03-08');
	await e.open(T(10, '23:35'));
	await e.plugin().writeDays(['2026-03-10']);
	await e.write(e.opened[0]);
	assert.deepEqual(e.bar(), ['Said Today: 2026-03-09 to preview']);
	await e.until(T(10, '23:45'));
	assert.deepEqual(e.bar(), ['Said Today: 2026-03-09 to preview']);
	await e.open(T(11, '03:00'));
	assert.ok(e.bar()[0]);
	await e.click();
	assert.equal((e.opened[1] as unknown as { drafts: DayDraft[] }).drafts[0].day, '2026-03-09');
});

test('entries left out of a preview do not come back when the preview is turned off afterwards', async t => {
	const e = await evening(t, NIGHT);
	await e.open(T(10, '23:35'));
	await e.click();
	const { drafts } = e.opened[0] as unknown as { drafts: DayDraft[] };
	drafts[0].entries = [];
	await e.write(e.opened[0]);
	const kept = e.note(10);
	e.plugin().settingTab?.setControlValue('previewBeforeWrite', false);
	await e.until(T(11, '04:10'));
	assert.equal(e.note(10), kept);
});

test('a preview open at the run time that is closed unwritten: the day waits in the status bar', async t => {
	const e = await evening(t, NIGHT);
	await e.open(T(10, '23:00'));
	await e.plugin().writeDays(['2026-03-10']);
	await e.until(T(10, '23:40'));
	assert.equal(e.opened.length, 1);
	e.opened[0].onClose();
	await e.until(T(10, '23:45'));
	assert.equal(e.opened.length, 1);
	assert.deepEqual(e.bar(), ['Said Today: 2026-03-10 to preview']);
});

test('declined from the status bar with the preview turned off since: still never written', async t => {
	const e = await evening(t, NIGHT);
	await e.open(T(10, '23:35'));
	e.plugin().settings.previewBeforeWrite = false;
	await e.click();
	e.opened[0].onClose();
	await e.until(T(11, '04:10'));
	assert.ok(!e.note(10).includes('tomato'));
});

test('a preview left open overnight and past the next run, then written: what came after it was read is offered', async t => {
	const e = await evening(t, NIGHT);
	await e.open(T(10, '23:35'));
	await e.click();
	await e.until(T(11, '23:45'), 15);
	assert.deepEqual(e.bar(), ['Said Today: 2 days to preview']);
	await e.write(e.opened[0]);
	assert.ok(!e.note(10).includes('before nine'));
	assert.deepEqual(e.bar(), ['Said Today: 2 days to preview'], 'the 10th again, and the 11th');
	await e.click();
	await e.write(e.opened[1]);
	assert.ok(e.note(10).includes('before nine') && e.note(11).includes('Order the seeds'));
	assert.deepEqual(e.bar(), []);
});

test('entries left out of a first preview stay out at the run time, with the preview off', async t => {
	for (const reopened of [false, true]) {
		const e = await evening(t, NIGHT, { previewBeforeWrite: false });
		await e.open(T(10, '22:10'));
		await e.plugin().writeDays(['2026-03-10'], true);
		const { drafts } = e.opened.at(-1) as unknown as { drafts: DayDraft[] };
		drafts[0].entries = [];
		await e.write(e.opened.at(-1)!);
		const kept = e.note(10);
		assert.ok(kept.includes('said-today') && !kept.includes('**22:00** Plan the tomato'));
		// At its run time, or caught up the next morning.
		if (reopened) await e.open(T(11, '09:00')); else await e.until(T(10, '23:45'));
		assert.equal(e.note(10), kept);
		if (reopened) assert.deepEqual(e.bar(), ['Said Today: 2026-03-10 to preview'], 'more was said since: offered, not written');
		else {
			assert.deepEqual(e.bar(), [], 'nothing new yet');
			await e.until(T(11, '04:10'));
			assert.deepEqual(e.bar(), ['Said Today: 2026-03-10 to preview']);
			assert.equal(e.note(10), kept);
		}
	}
});

test('a first preview confirmed whole is still brought up to date at the run time', async t => {
	const e = await evening(t, [NIGHT[0], [T(10, '23:00'), 'Buy a longer hose']], { previewBeforeWrite: false });
	await e.open(T(10, '22:10'));
	await e.plugin().writeDays(['2026-03-10'], true);
	await e.write(e.opened[0]);
	await e.until(T(10, '23:45'));
	assert.ok(e.note(10).includes('longer hose'));
});

test('turned off while the run is reading: nothing is written or saved, and the day is collected the next time it is on', async t => {
	const e = await evening(t, NIGHT, { previewBeforeWrite: false });
	await e.open(T(10, '21:00'));
	await e.until(T(10, '23:25'));
	const plugin = e.plugin();
	const before = e.note(10);
	const editedDays = plugin.editedDays.bind(plugin);
	let saved: unknown;
	plugin.editedDays = async (...args) => { const days = await editedDays(...args); plugin.cleanups.forEach(run => run()); saved = plugin.stored; return days; };
	await e.until(T(10, '23:35'));
	assert.equal(e.note(10), before);
	assert.equal(plugin.stored, saved, 'the old copy saves nothing after it was turned off');
	await e.open(T(10, '23:40'));
	assert.ok(e.note(10).includes('tomato beds'));
	assert.equal(e.plugin().progress.pending, undefined);
});

test('a day whose logs could not be read at the run time is completed once they can be', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async t => {
	const e = await evening(t, [NIGHT[0]], { previewBeforeWrite: false });
	await e.open(T(10, '21:00'));
	await e.until(T(10, '23:25'));
	const project = path.join(e.plugin().settings.claude.path, 'demo');
	chmodSync(project, 0o000);
	try {
		await e.pass(T(10, '23:31'));
		assert.ok(e.note(10).includes('Not read: Claude Code') && !e.note(10).includes('tomato'));
		await e.pass(T(11, '09:00'));
		assert.ok(!e.note(10).includes('tomato'));
	} finally { chmodSync(project, 0o700); }
	await e.until(T(11, '09:30'));
	assert.ok(!e.note(10).includes('tomato'), 'tried once a day');
	await e.until(T(12, '04:10'), 60);
	assert.ok(e.note(10).includes('tomato beds') && !e.note(10).includes('Not read'));
	assert.equal(e.plugin().progress.pending, undefined);
});

test('a folder that can never be read does not hold back what you say later elsewhere', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async t => {
	for (const layout of ['grouped', 'timeline']) for (const dayIndex of [true, false]) {
		const e = await evening(t, NIGHT, { previewBeforeWrite: false });
		await e.open(T(10, '21:00'));
		Object.assign(e.plugin().settings, { layout, dayIndex });
		const locked = path.join(e.plugin().settings.claude.path, 'locked');
		mkdirSync(locked);
		chmodSync(locked, 0o000);
		try {
			await e.until(T(10, '23:45'));
			assert.ok(e.note(10).includes('tomato beds') && e.note(10).includes('Not read: Claude Code'));
			await e.until(T(11, '04:10'));
			assert.ok(e.note(10).includes('drip irrigation') && e.note(10).includes('Always water'), layout);
		} finally { chmodSync(locked, 0o700); }
	}
});

test('a folder that stops being readable after its words were written: they stay in the note', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async t => {
	for (const layout of ['grouped', 'timeline']) {
		const e = await evening(t, NIGHT, { previewBeforeWrite: false });
		await e.open(T(10, '21:00'));
		e.plugin().settings.layout = layout as 'grouped' | 'timeline';
		const other = path.join(e.plugin().settings.claude.path, 'other');
		mkdirSync(other);
		writeFileSync(path.join(other, 's2.jsonl'), `${JSON.stringify({ type: 'user', timestamp: new Date(T(10, '20:00')).toISOString(), message: { content: 'Sharpen the pruning shears' } })}\n`);
		utimesSync(path.join(other, 's2.jsonl'), T(10, '20:00') / 1000, T(10, '20:00') / 1000);
		await e.until(T(10, '23:45'));
		const before = e.note(10);
		assert.ok(before.includes('pruning shears'));
		chmodSync(other, 0o000);
		try {
			await e.until(T(11, '04:10'));
			assert.equal(e.note(10), before);
		} finally { chmodSync(other, 0o700); }
	}
});

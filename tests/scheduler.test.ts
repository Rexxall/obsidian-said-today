import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ScheduleHost, Scheduler, canRun, missedDays } from '../src/scheduler';
import { diaryDay } from '../src/days';

function host(over: Partial<ScheduleHost['settings']> = {}, lastScheduledDay = ''): ScheduleHost & { runs: string[][]; busy: string[] } {
	const h = {
		settings: { runTime: '23:30', catchUpMissedDays: true, consentVersion: 1, claude: { enabled: true }, codex: { enabled: false }, chatgpt: { enabled: false }, ...over },
		progress: { lastScheduledDay } as { lastScheduledDay: string; retry?: { day: string; since: number } },
		runs: [] as string[][],
		zone: () => 'Asia/Tokyo',
		today: (nowMs = Date.now()) => diaryDay(nowMs, 'Asia/Tokyo', 4),
		saveStore: async () => undefined,
		busy: [] as string[],
		writeDays: async (days: string[]) => { h.runs.push(days); return days.filter(d => h.busy.includes(d)); },
	};
	return h;
}
const T = (iso: string) => Date.parse(`${iso}+09:00`);

test('runs once a day after the run time, never before, never without consent or sources', async () => {
	const h = host();
	const s = new Scheduler(h);
	await s.check(T('2026-03-10T23:29:00'));
	assert.deepEqual(h.runs, []);
	await s.check(T('2026-03-10T23:30:00'));
	await s.check(T('2026-03-10T23:45:00'));
	assert.deepEqual(h.runs, [['2026-03-10']]);
	assert.equal(h.progress.lastScheduledDay, '2026-03-10');
	await s.check(T('2026-03-11T02:00:00'));
	assert.deepEqual(h.runs, [['2026-03-10']], 'still the same diary day before 04:00');
	await s.check(T('2026-03-11T23:31:00'));
	assert.deepEqual(h.runs, [['2026-03-10'], ['2026-03-11']]);
	assert.equal(canRun(host({ consentVersion: 0 })), false);
	assert.equal(canRun(host({ claude: { enabled: false } })), false);
});

test('missed days are caught up, at most seven, never today', async () => {
	assert.deepEqual(missedDays('', '2026-03-10'), []);
	assert.deepEqual(missedDays('2026-03-09', '2026-03-10'), []);
	assert.deepEqual(missedDays('2026-03-07', '2026-03-10'), ['2026-03-08', '2026-03-09']);
	assert.deepEqual(missedDays('2026-02-01', '2026-03-10'), ['2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06', '2026-03-07', '2026-03-08', '2026-03-09']);
	const h = host({}, '2026-03-07');
	await new Scheduler(h).start(T('2026-03-10T09:00:00'));
	assert.deepEqual(h.runs, [['2026-03-08', '2026-03-09']]);
	assert.equal(h.progress.lastScheduledDay, '2026-03-09');
	const off = host({ catchUpMissedDays: false }, '2026-03-07');
	await new Scheduler(off).start(T('2026-03-10T09:00:00'));
	assert.deepEqual(off.runs, []);
});

// Codex review of 0.4.0 and re-review: with a preview of today open at the run time, today was never collected again;
// the retry must survive midnight, and must not undo what you left out if you wrote that preview yourself.
test('a run that finds today in an open preview collects it again once the preview closes unwritten, even after midnight', async () => {
	const h = host();
	const s = new Scheduler(h);
	h.busy = ['2026-03-10'];
	await s.check(T('2026-03-10T23:30:00'));
	await s.check(T('2026-03-10T23:31:00'));
	assert.equal(h.runs.length, 2, 'still open: tried again, still busy');
	h.busy = [];
	await s.check(T('2026-03-11T00:05:00'));
	assert.deepEqual(h.runs.at(-1), ['2026-03-10'], 'closed after midnight: yesterday is collected');
	await s.check(T('2026-03-11T00:06:00'));
	assert.equal(h.runs.length, 3, 'once');
});

test('a retry is dropped when you wrote the open preview yourself', async () => {
	const h = host() as ReturnType<typeof host> & { writtenInPreview: (day: string, since: number) => boolean };
	const written = new Map<string, number>();
	h.writtenInPreview = (day, since) => (written.get(day) ?? -1) >= since;
	written.set('2026-03-10', T('2026-03-10T12:00:00'));
	const s = new Scheduler(h);
	h.busy = ['2026-03-10'];
	await s.check(T('2026-03-10T23:30:00'));
	await s.check(T('2026-03-10T23:30:30'));
	assert.equal(h.runs.length, 2, 'a write at noon does not count: the preview open at the run time was not written');
	written.set('2026-03-10', T('2026-03-10T23:31:00'));
	h.busy = [];
	await s.check(T('2026-03-10T23:31:00'));
	await s.check(T('2026-03-10T23:32:00'));
	assert.equal(h.runs.length, 2, 'nothing collected again over what you wrote');
	assert.equal(h.progress.retry, undefined);
});

test('a retry left over when Obsidian was closed is collected on the next start', async () => {
	const h = host({}, '2026-03-10');
	h.progress.retry = { day: '2026-03-10', since: T('2026-03-10T23:30:00') };
	await new Scheduler(h).start(T('2026-03-11T09:00:00'));
	assert.deepEqual(h.runs[0], ['2026-03-10']);
	assert.equal(h.progress.retry, undefined);
});

// Review round 4 (Gemini).
test('a preview written after the run time, before that minute was checked, stands; a retry waits quietly and does not hold up the next day', async () => {
	const h = host() as ReturnType<typeof host> & { writtenInPreview: (day: string, since: number) => boolean; previewOpen: (day: string) => boolean };
	const written = new Map<string, number>([['2026-03-10', T('2026-03-10T23:30:10')]]);
	h.writtenInPreview = (day, since) => (written.get(day) ?? -1) >= since;
	let open = false;
	h.previewOpen = () => open;
	const s = new Scheduler(h);
	await s.check(T('2026-03-10T23:30:45'));
	assert.deepEqual(h.runs, [], 'nothing collected over the write made at 23:30:10');
	h.progress.retry = { day: '2026-03-09', since: 0 };
	open = true;
	await s.check(T('2026-03-11T23:31:00'));
	assert.deepEqual(h.runs, [['2026-03-11']], 'the waiting retry did not run and did not stop the next day');
});

test('after midnight but before the day starts, the diary day\'s run time has passed', () => {
	const h = host({ dayStartHour: 4 } as never);
	const s = new Scheduler(h);
	assert.equal(s.pastRunTime(T('2026-03-11T00:35:00')), true);
	assert.equal(s.pastRunTime(T('2026-03-11T09:00:00')), false);
	assert.equal(s.pastRunTime(T('2026-03-11T23:31:00')), true);
});

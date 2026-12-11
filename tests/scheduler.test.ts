import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ScheduleHost, Scheduler, canRun, missedDays } from '../src/scheduler';
import { diaryDay } from '../src/days';

function host(over: Partial<ScheduleHost['settings']> = {}, lastScheduledDay = ''): ScheduleHost & { runs: string[][]; busy: string[] } {
	const h = {
		settings: { runTime: '23:30', catchUpMissedDays: true, consentVersion: 1, claude: { enabled: true }, codex: { enabled: false }, chatgpt: { enabled: false }, ...over },
		progress: { lastScheduledDay },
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

// Codex review of 0.4.0: with a preview of today open at the run time, today was marked done and never collected again.
test('a run that finds today already in an open preview tries again on a later minute', async () => {
	const h = host();
	const s = new Scheduler(h);
	h.busy = ['2026-03-10'];
	await s.check(T('2026-03-10T23:30:00'));
	assert.equal(h.progress.lastScheduledDay, '', 'not marked done');
	h.busy = [];
	await s.check(T('2026-03-10T23:31:00'));
	assert.deepEqual(h.runs, [['2026-03-10'], ['2026-03-10']]);
	assert.equal(h.progress.lastScheduledDay, '2026-03-10');
});

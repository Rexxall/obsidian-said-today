import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addDays, clockMinutes, clockTime, dayRange, daysBetween, diaryDay, isValidClock, isValidDay, parseIso, resolveZone, zonedToUtc } from '../src/days';

const T = (iso: string) => Date.parse(iso);

test('diary day follows the zone and the day start', () => {
	assert.equal(diaryDay(T('2026-03-10T16:30:00Z'), 'Asia/Tokyo', 0), '2026-03-11');
	assert.equal(diaryDay(T('2026-03-10T16:30:00Z'), 'Asia/Tokyo', 4), '2026-03-10');
	assert.equal(diaryDay(T('2026-03-10T19:30:00Z'), 'Asia/Tokyo', 4), '2026-03-11');
	assert.equal(diaryDay(T('2026-03-10T16:30:00Z'), 'America/Los_Angeles', 0), '2026-03-10');
	assert.equal(clockTime(T('2026-03-10T16:30:00Z'), 'Asia/Tokyo'), '01:30');
});

test('day ranges and wall-clock conversion', () => {
	const [start, end] = dayRange('2026-03-10', 'Asia/Tokyo', 4);
	assert.equal(new Date(start).toISOString(), '2026-03-09T19:00:00.000Z');
	assert.equal(new Date(end).toISOString(), '2026-03-10T19:00:00.000Z');
	assert.equal(new Date(zonedToUtc(2026, 7, 1, 12, 0, 'Europe/Berlin')).toISOString(), '2026-07-01T10:00:00.000Z');
});

test('date helpers', () => {
	assert.equal(addDays('2026-02-28', 1), '2026-03-01');
	assert.deepEqual(daysBetween('2026-03-30', '2026-04-02'), ['2026-03-30', '2026-03-31', '2026-04-01', '2026-04-02']);
	assert.deepEqual(daysBetween('2026-04-02', '2026-03-30'), []);
	assert.ok(isValidDay('2026-02-28') && !isValidDay('2026-02-30') && !isValidDay('2026-2-1'));
	assert.ok(isValidClock('23:30') && !isValidClock('24:00') && !isValidClock('9:5'));
	assert.equal(clockMinutes('23:30'), 1410);
	assert.equal(parseIso('nope'), null);
	assert.equal(parseIso('2026-03-10T00:00:00Z'), T('2026-03-10T00:00:00Z'));
});

test('zone resolution falls back to the system', () => {
	assert.equal(resolveZone('Asia/Tokyo'), 'Asia/Tokyo');
	assert.ok(resolveZone('Not/AZone').length > 0);
});

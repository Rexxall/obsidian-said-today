import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dedupe } from '../src/dedupe';
import { Utterance } from '../src/types';

const u = (over: Partial<Utterance>): Utterance => ({ source: 'claude', at: 0, day: '2026-03-10', time: '10:00', sessionId: 's1', sessionTitle: 'T', text: '', context: '', hasImage: false, ...over });

test('edited-and-resent and repeated messages collapse within a session', () => {
	const out = dedupe([
		u({ at: 1, text: 'Please write the plan for the garden beds now' }),
		u({ at: 2, text: 'Please write the plan for the garden beds now, with dates' }),
		u({ at: 3, text: 'ok' }),
		u({ at: 4, text: 'ok' }),
	]);
	assert.deepEqual(out.map(x => x.text), ['Please write the plan for the garden beds now, with dates', 'ok']);
});

test('a forked session keeps the copy with a title and more messages, once', () => {
	const out = dedupe([
		u({ sessionId: 'fork', sessionTitle: '', at: 1, time: '10:00', text: 'first' }),
		u({ sessionId: 'main', sessionTitle: 'Main', at: 1, time: '10:00', text: 'first' }),
		u({ sessionId: 'main', sessionTitle: 'Main', at: 2, time: '10:01', text: 'second' }),
	]);
	assert.deepEqual(out.map(x => `${x.sessionId}:${x.text}`), ['main:first', 'main:second']);
});

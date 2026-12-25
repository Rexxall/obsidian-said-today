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

const min = 60_000;
test('a short message is not taken for an earlier version of a later one', () => {
	const said = ['不要', '不要改标题，只换图', 'add a test', 'add a test for the parser too', 'Use the red pots for basil please', 'Use the red pots for basil please, and blue for mint'];
	const hours = [0, 360, 420, 660, 670, 800];
	assert.deepEqual(dedupe(said.map((text, i) => u({ at: hours[i] * min, text, context: `reply ${i}` }))).map(x => x.text), said, 'hours apart');
	assert.deepEqual(dedupe([u({ at: 0, text: '不要' }), u({ at: min, text: '不要改标题，只换图' })]).length, 2, 'too short to tell, even a minute apart');
	const similar = ['add a test for the parser', 'add a test for the printer'];
	assert.deepEqual(dedupe(similar.map((text, i) => u({ at: i * min, text, context: `reply ${i}` }))).map(x => x.text), similar, 'a reply in between and different words: two requests');
});

test('edited and sent again within minutes: the last version stays, with or without a reply in between', () => {
	const first = 'Plan the garden beds for spring';
	for (const context of ['same reply', 'another reply']) {
		const out = dedupe([u({ at: 0, text: first, context: 'same reply' }), u({ at: 2 * min, text: `${first}, with dates`, context })]);
		assert.deepEqual(out.map(x => x.text), [`${first}, with dates`]);
	}
});

test('the same words on two days stay on both, collected together or one day at a time', () => {
	const days = [u({ at: 0, day: '2026-03-10', text: 'remember Monday is off' }), u({ at: 1440 * min, day: '2026-03-11', text: 'remember Monday is off' })];
	assert.deepEqual(dedupe(days).map(x => x.day), ['2026-03-10', '2026-03-11']);
	const edited = [u({ at: 0, day: '2026-03-10', text: 'water the tomatoes before nine' }), u({ at: min, day: '2026-03-11', text: 'water the tomatoes before nine, not the basil' })];
	assert.equal(dedupe(edited).length, 2);
});

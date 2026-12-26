import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PER_CONVERSATION, highlightScore, pickHighlights } from '../src/highlights';
import { Utterance } from '../src/types';

const u = (text: string, at: number, sessionId = 's'): Utterance => ({ source: 'claude', at, day: '2026-03-10', time: '10:00', sessionId, sessionTitle: '', text, context: '', hasImage: false });

test('bare replies, links, pasted text and commands are never highlights', () => {
	for (const text of ['好的', '加吧', 'OK!', 'continue', 'はい。', '好 ／ 继续', '好\n继续', 'https://example.com/a', '[image]', '# Task: write a plan', 'npm run build', '-i /tmp/a.png -i /tmp/b.png', '~/Projects/x', '/compact', 'ab', '[pasted material]', 'Read this… [long pasted material cut]']) {
		assert.equal(highlightScore(text), null, text);
	}
	assert.equal(highlightScore('ship it'), 0);
	assert.equal(highlightScore('ship it', ['Ship it!']), null);
});

test('noting, deciding and saying what you like rank above plain requests', () => {
	const plain = highlightScore('make the header blue') as number;
	assert.ok((highlightScore('记一下：周三下午去银行') as number) > plain);
	assert.ok((highlightScore('以后不要用这个漫画风了') as number) > plain);
	assert.ok((highlightScore('I hate how the sidebar jumps') as number) > plain);
	assert.ok((highlightScore('これでいい感じ、このままにしよう') as number) > plain);
	// A short "what now" counts as nothing more than a reply; a real question does.
	assert.ok((highlightScore('为什么这几天的照片这么少呢') as number) > (highlightScore('现在怎么样') as number));
	// Typed words around pasted material still count.
	assert.ok((highlightScore('我觉得这篇不错 [pasted material]') as number) >= 3);
});

test('the pick keeps the best, spreads across conversations, fills up, and returns time order', () => {
	const long = Array.from({ length: 6 }, (_, i) => u(`以后都按这个来，第 ${i} 条规则写清楚`, 10 + i, 'long'));
	const other = [u('make the header blue please', 1, 'b'), u('好的', 2, 'b')];
	const picked = pickHighlights([...long, ...other], 4);
	assert.equal(picked.length, 4);
	assert.equal(picked.filter(p => p.sessionId === 'long').length, PER_CONVERSATION);
	assert.deepEqual(picked.map(p => p.at), [...picked.map(p => p.at)].sort((a, b) => a - b));
	// Only one conversation: the cap gives way so the day still fills.
	assert.equal(pickHighlights(long, 5).length, 5);
	assert.equal(pickHighlights([...long, ...other], 0).length, 7);
});

test('"do not" and "remember to" count; the same follow-up in several sessions is kept once', () => {
	assert.ok((highlightScore('Fix it on the client side, do not touch the API') ?? 0) >= 3);
	assert.ok((highlightScore('Cache it, and remember to note the change in the changelog') ?? 0) >= 5);
	const all = [1, 2, 3, 4, 5].map(i => u('and the lint warning?', i, `s${i}`)).concat([u('Why does the build take four minutes now?', 6, 'b')]);
	const picked = pickHighlights(all, 10);
	assert.equal(picked.filter(p => p.text === 'and the lint warning?').length, 1);
	assert.equal(picked.length, 2);
});

// Codex review of 0.4.0: the follow-up check dropped the decimal point, so "1.5 px" and "15 px" counted as one message.
test('messages that differ only in a decimal point are both kept', () => {
	const picked = pickHighlights([
		{ source: 'claude', at: 1, day: '2026-03-10', time: '10:00', sessionId: 'a', sessionTitle: 'A', text: 'Set the margin to 1.5 px', context: '', hasImage: false },
		{ source: 'codex', at: 2, day: '2026-03-10', time: '10:01', sessionId: 'b', sessionTitle: 'B', text: 'Set the margin to 15 px', context: '', hasImage: false },
	], 10, []);
	assert.equal(picked.length, 2, JSON.stringify(picked.map(p => p.text)));
});

test('messages that differ only in a decimal point are both kept when they fill up a quiet day', () => {
	const u = (at: number, text: string) => ({ source: 'claude' as const, at, day: '2026-03-10', time: '10:00', sessionId: 'a', sessionTitle: 'A', text, context: '', hasImage: false });
	const strong = Array.from({ length: PER_CONVERSATION }, (_, i) => u(i, `Remember to check the build log number ${i} before the release`));
	const picked = pickHighlights([...strong, u(10, 'Set the margin to 1.5 px'), u(11, 'Set the margin to 15 px')], 10, []);
	assert.ok(picked.some(p => p.text.includes('1.5 px')) && picked.some(p => p.text.includes('15 px')), JSON.stringify(picked.map(p => p.text)));
});

test('a ratio and a decimal are different messages', () => {
	const u = (at: number, text: string, sessionId: string) => ({ source: 'claude' as const, at, day: '2026-03-10', time: '10:00', sessionId, sessionTitle: sessionId, text, context: '', hasImage: false });
	const picked = pickHighlights([u(1, 'Set the scale to 1:5', 'a'), u(2, 'Set the scale to 1.5', 'b')], 10, []);
	assert.equal(picked.length, 2, JSON.stringify(picked.map(p => p.text)));
});

test('a leading-dot decimal and a whole number are different messages', () => {
	const u = (at: number, text: string, sessionId: string) => ({ source: 'claude' as const, at, day: '2026-03-10', time: '10:00', sessionId, sessionTitle: sessionId, text, context: '', hasImage: false });
	assert.equal(pickHighlights([u(1, 'Set opacity to .5', 'a'), u(2, 'Set opacity to 5', 'b')], 10, []).length, 2);
});

test('full-width and spaced numbers stay apart; a sentence-ending point does not make a new message', () => {
	const u = (at: number, text: string, sessionId: string) => ({ source: 'claude' as const, at, day: '2026-03-10', time: '10:00', sessionId, sessionTitle: sessionId, text, context: '', hasImage: false });
	assert.equal(pickHighlights([u(1, '把比例改成 1：5', 'a'), u(2, '把比例改成 15', 'b')], 10, []).length, 2);
	assert.equal(pickHighlights([u(1, 'Use port 80 80 to test', 'a'), u(2, 'Use port 8080 to test', 'b')], 10, []).length, 2);
	assert.equal(pickHighlights([u(1, 'Remember to check step 1', 'a'), u(2, 'Remember to check step 1.', 'b')], 10, []).length, 1);
});

test('a label before a number does not make two messages', () => {
	const u = (at: number, text: string, sessionId: string) => ({ source: 'claude' as const, at, day: '2026-03-10', time: '10:00', sessionId, sessionTitle: sessionId, text, context: '', hasImage: false });
	assert.equal(pickHighlights([u(1, 'Remember to check port: 80', 'a'), u(2, 'Remember to check port:80', 'b')], 10, []).length, 1);
});

test('many links followed by words are scored at once; links alone are still no highlight', () => {
	const links = Array.from({ length: 40 }, (_, i) => `https://example.org/page-${i}/`).join(' ');
	const t0 = performance.now();
	assert.notEqual(highlightScore(`${links} remember to read these`), null);
	assert.ok(performance.now() - t0 < 200);
	assert.equal(highlightScore(links), null);
	assert.equal(highlightScore('/https://example.org/a\nhttps://example.org/b /'), null);
});

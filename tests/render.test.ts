import assert from 'node:assert/strict';
import { test } from 'node:test';
import { END_MARK, START_MARK, applyBlock, parseHeading, renderBlock, showContext } from '../src/render';
import { DayDraft, Entry } from '../src/types';

const entry = (over: Partial<Entry>): Entry => ({ source: 'claude', at: 0, day: '2026-03-10', time: '10:00', sessionId: 's', sessionTitle: 'Garden plan', text: 'x', shown: 'x', marks: [], context: '', contextShown: '', redactions: 0, hasImage: false, nextDay: false, ...over });
const draft = (over: Partial<DayDraft> = {}): DayDraft => ({ day: '2026-03-10', entries: [], reports: [{ source: 'claude', status: 'ok', files: 1, entries: 1 }], omitted: 0, ...over });

test('the block lists entries, context, the overflow and the sources not read', () => {
	const block = renderBlock(draft({
		entries: [entry({ shown: 'Help me plan', contextShown: 'Which varieties?' }), entry({ source: 'codex', time: '11:01', sessionTitle: 'garden', shown: 'Write a schedule' })],
		reports: [{ source: 'claude', status: 'ok', files: 1, entries: 2 }, { source: 'codex', status: 'missing', files: 0, entries: 0 }, { source: 'chatgpt', status: 'empty', files: 1, entries: 0, detail: 'nothing for this day' }],
		omitted: 3,
	}), { ownHeading: '## Said today', includeContext: true, maxPerDay: 2 });
	assert.equal(block, [
		START_MARK,
		'## Said today',
		'',
		'- *Claude Code said: Which varieties?*',
		'- **10:00** · Claude Code · Garden plan — 「Help me plan」',
		'- **11:01** · Codex · garden — 「Write a schedule」',
		'- *…and 3 more not shown (limit 2 a day).*',
		'',
		'*Not read: Codex (folder not found); ChatGPT (nothing for this day).*',
		END_MARK,
	].join('\n'));
	const empty = renderBlock(draft(), { ownHeading: '', includeContext: false, maxPerDay: 0 });
	assert.ok(empty.includes('*Nothing you said was found for this day.*'));
});

test('the assistant line comes before the words that answered it, once per run of replies', () => {
	const entries = [
		entry({ time: '10:00', shown: 'first', contextShown: 'Two beds should do.' }),
		entry({ time: '10:01', shown: 'second', contextShown: 'Two beds should do.' }),
		entry({ time: '10:02', source: 'chatgpt', sessionId: 'c', sessionTitle: 'Bread', shown: 'other chat', contextShown: 'Feed it daily.' }),
		entry({ time: '10:03', shown: 'third', contextShown: 'Two beds should do.' }),
		entry({ time: '10:04', shown: 'fourth', contextShown: 'Roma ripens later.' }),
		entry({ time: '10:05', source: 'codex', sessionId: 'x', sessionTitle: 'Bread', shown: 'same words elsewhere', contextShown: 'Roma ripens later.' }),
	];
	assert.deepEqual(entries.map((_, i) => showContext(entries, i)), [true, false, true, false, true, false]);
	const block = renderBlock(draft({ entries }), { ownHeading: '', includeContext: true, maxPerDay: 0 });
	assert.deepEqual(block.split('\n').slice(1, -1), [
		'- *Claude Code said: Two beds should do.*',
		'- **10:00** · Claude Code · Garden plan — 「first」',
		'- **10:01** · Claude Code · Garden plan — 「second」',
		'- *ChatGPT said: Feed it daily.*',
		'- **10:02** · ChatGPT · Bread — 「other chat」',
		'- **10:03** · Claude Code · Garden plan — 「third」',
		'- *Claude Code said: Roma ripens later.*',
		'- **10:04** · Claude Code · Garden plan — 「fourth」',
		'- **10:05** · Codex · Bread — 「same words elsewhere」',
	]);
	const silent = renderBlock(draft({ entries }), { ownHeading: '', includeContext: false, maxPerDay: 0 });
	assert.ok(!silent.includes(' said: '));
});

test('words typed after midnight carry a next-day mark', () => {
	const block = renderBlock(draft({ entries: [entry({ time: '23:50', shown: 'late' }), entry({ time: '01:30', shown: 'later still', nextDay: true })] }), { ownHeading: '', includeContext: true, maxPerDay: 0 });
	assert.deepEqual(block.split('\n').slice(1, -1), [
		'- **23:50** · Claude Code · Garden plan — 「late」',
		'- **01:30** (next day) · Claude Code · Garden plan — 「later still」',
	]);
});

test('between existing markers only that span changes', () => {
	const note = `---\ntitle: x\n---\nMorning notes\n\n${START_MARK}\nold\n${END_MARK}\n\n## Evening\nmy own words\n`;
	const out = applyBlock(note, `${START_MARK}\nnew\n${END_MARK}`, 'Anything');
	assert.equal(out, `---\ntitle: x\n---\nMorning notes\n\n${START_MARK}\nnew\n${END_MARK}\n\n## Evening\nmy own words\n`);
});

test('without markers: at the end, or under the chosen heading', () => {
	const block = `${START_MARK}\nb\n${END_MARK}`;
	assert.equal(applyBlock('', block, ''), `${block}\n`);
	assert.equal(applyBlock('text\n\n', block, ''), `text\n\n${block}\n`);
	assert.equal(applyBlock('text\n', block, 'Said today'), `text\n\n## Said today\n\n${block}\n`);
	assert.equal(applyBlock('text\n', block, '### AI'), `text\n\n### AI\n\n${block}\n`);
	const note = '# Day\n\n## Log\nkept line\n\n\n## Later\nmore\n';
	assert.equal(applyBlock(note, block, 'Log'), `# Day\n\n## Log\nkept line\n\n${block}\n\n## Later\nmore\n`);
	assert.equal(applyBlock('## Log\n', block, '## Log'), `## Log\n\n${block}`);
	assert.deepEqual(parseHeading('### Said today'), { text: 'Said today', level: 3 });
	assert.deepEqual(parseHeading('  Said today '), { text: 'Said today', level: 2 });
});

test('re-running keeps everything outside the markers byte for byte', () => {
	const outside = `# 2026-03-10\n\nmy words\n\n${START_MARK}\nv1\n${END_MARK}\n\n- [ ] todo\n`;
	const v2 = applyBlock(outside, `${START_MARK}\nv2\n${END_MARK}`, '');
	const v3 = applyBlock(v2, `${START_MARK}\nv3\n${END_MARK}`, '');
	assert.equal(v3.replace('v3', 'v1'), outside);
});

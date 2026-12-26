import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { END_MARK, RenderOptions, START_MARK, applyBlock, clipTitle, conversationTitle, losesMessages, escapeBody, escapeTitle, fallbackTitle, extractBlock, fingerprint, groupByConversation, indexLines, parseHeading, renderBlock, resolveQuotes, showContext, withoutRemoteImages } from '../src/render';
import { ConversationSummary, DayDraft, Entry } from '../src/types';

const entry = (over: Partial<Entry>): Entry => ({ source: 'claude', at: 0, day: '2026-03-10', time: '10:00', sessionId: 's', sessionTitle: 'Garden plan', text: 'x', shown: 'x', marks: [], context: '', contextShown: '', redactions: 0, hasImage: false, nextDay: false, ...over });
const draft = (over: Partial<DayDraft> = {}): DayDraft => ({ day: '2026-03-10', entries: [], reports: [{ source: 'claude', status: 'ok', files: 1, entries: 1 }], omitted: 0, picked: false, ...over });
const timeline = (over: Partial<RenderOptions> = {}): RenderOptions => ({ ownHeading: '', includeContext: true, maxPerDay: 0, layout: 'timeline', folded: false, overview: false, quotes: ['「', '」'], ...over });
const grouped = (over: Partial<RenderOptions> = {}): RenderOptions => ({ ...timeline(), layout: 'grouped', overview: true, quotes: ['', ''], ...over });

test('the block lists entries, context, the overflow and the sources not read', () => {
	const block = renderBlock(draft({
		entries: [entry({ shown: 'Help me plan', contextShown: 'Which varieties?' }), entry({ source: 'codex', time: '11:01', sessionTitle: 'garden', shown: 'Write a schedule' })],
		reports: [{ source: 'claude', status: 'ok', files: 1, entries: 2 }, { source: 'codex', status: 'missing', files: 0, entries: 0 }, { source: 'chatgpt', status: 'empty', files: 1, entries: 0, detail: 'nothing for this day' }],
		omitted: 3,
	}), timeline({ ownHeading: '## Said today', maxPerDay: 2 }));
	assert.equal(block, [
		START_MARK,
		'## Said today',
		'',
		'- *Claude Code said: Which varieties?*',
		'- **10:00** · Claude Code · Garden plan — 「Help me plan」',
		'- **11:01** · Codex · garden — 「Write a schedule」',
		'',
		'*…and 3 more not shown (limit 2 a day).*',
		'',
		'*Not read: Codex (folder not found).*',
		END_MARK,
	].join('\n'));
	const empty = renderBlock(draft(), timeline({ includeContext: false }));
	assert.ok(empty.includes('*Nothing you said was found for this day.*'));
	const emptyGrouped = renderBlock(draft(), grouped());
	assert.equal(emptyGrouped, `${START_MARK}\n*Nothing you said was found for this day.*\n${END_MARK}`);
});

test('grouped: one quote callout per conversation, in the order first spoken to, with an overview line', () => {
	const entries = [
		entry({ time: '10:00', shown: 'Help me plan the tomato beds' }),
		entry({ time: '10:00', source: 'chatgpt', sessionId: 'c', sessionTitle: 'Bread starter', shown: 'How do I keep a starter alive?' }),
		entry({ time: '10:01', source: 'chatgpt', sessionId: 'c', sessionTitle: 'Bread starter', shown: 'Can I keep it in the fridge?', contextShown: 'Feed it daily.' }),
		entry({ time: '10:02', shown: 'Cherry and Roma', contextShown: 'Sure. Two beds should do.' }),
		entry({ time: '10:05', shown: 'also add basil', contextShown: 'Sure. Two beds should do.' }),
		entry({ time: '12:00', sessionId: 'u', sessionTitle: '', shown: 'Remind me which bulbs go in before the first frost' }),
		entry({ time: '01:30', shown: 'what is this plant? [image]', nextDay: true, contextShown: 'Sure. Two beds should do.' }),
	];
	const block = renderBlock(draft({ entries, reports: [{ source: 'claude', status: 'ok', files: 1, entries: 5 }, { source: 'codex', status: 'empty', files: 2, entries: 0, detail: 'nothing for this day' }] }), grouped({ ownHeading: '## Said today' }));
	assert.equal(block, [
		START_MARK,
		'## Said today',
		'',
		'> [!abstract|said-today index]+ 3 conversations · 7 messages',
		'> 1. **10:00 – 01:30 (next day)** Garden plan · *Claude Code · 4 messages*',
		'> 2. **10:00 – 10:01** Bread starter · *ChatGPT · 2 messages*',
		'> 3. **12:00** Remind me which bulbs go in… · *Claude Code · 1 message*',
		'',
		'> [!abstract|said-today claude]+ Garden plan · *Claude Code · 10:00 – 01:30 (next day)*',
		'> - **10:00** Help me plan the tomato beds',
		'>     - *Claude Code: Sure. Two beds should do.*',
		'> - **10:02** Cherry and Roma',
		'> - **10:05** also add basil',
		'> - **01:30** (next day) what is this plant? [image]',
		'',
		'> [!abstract|said-today chatgpt]+ Bread starter · *ChatGPT · 10:00 – 10:01*',
		'> - **10:00** How do I keep a starter alive?',
		'>     - *ChatGPT: Feed it daily.*',
		'> - **10:01** Can I keep it in the fridge?',
		'',
		'> [!abstract|said-today claude]+ Remind me which bulbs go in… · *Claude Code · 12:00*',
		'> - **12:00** Remind me which bulbs go in before the first frost',
		END_MARK,
	].join('\n'));
	const folded = renderBlock(draft({ entries: entries.slice(0, 1) }), grouped({ folded: true, overview: false, quotes: ['“', '”'], includeContext: false }));
	assert.equal(folded, `${START_MARK}\n> [!abstract|said-today claude]- Garden plan · *Claude Code · 10:00*\n> - **10:00** “Help me plan the tomato beds”\n${END_MARK}`);
	assert.deepEqual(groupByConversation(entries).map(c => c.entries.length), [4, 2, 1]);
	assert.equal(conversationTitle({ source: 'codex', sessionId: 'x', title: 'garden', entries: [entry({ time: '11:00', source: 'codex' }), entry({ time: '11:00', source: 'codex' })] }), 'garden · *Codex · 11:00*');
});

test('the assistant line before the first message of a conversation stays a top-level item', () => {
	const entries = [entry({ time: '09:00', shown: 'carrying on from last night', contextShown: 'Good night, then.' }), entry({ time: '09:01', shown: 'yes' })];
	const block = renderBlock(draft({ entries }), grouped({ overview: false }));
	assert.deepEqual(block.split('\n').slice(1, -1), [
		'> [!abstract|said-today claude]+ Garden plan · *Claude Code · 09:00 – 09:01*',
		'> - *Claude Code: Good night, then.*',
		'> - **09:00** carrying on from last night',
		'> - **09:01** yes',
	]);
});

test('worst-case text: markers in titles are escaped, links and tags in your words are defused, long titles are clipped', () => {
	assert.equal(escapeTitle('2*3 grid _draft_ [[not a link]] #todo <b>'), '2\\*3 grid \\_draft\\_ \\[\\[not a link\\]\\] \\#todo \\<b>');
	assert.equal(escapeBody('use `*args` and **kwargs, see [[Garden plan]] and #todo, issue #12, a<b, <div>'), 'use `*args` and **kwargs, see \\[\\[Garden plan]] and \\#todo, issue #12, a\\<b, \\<div>');
	const long = 'Investigating why the nightly backup job silently skips the archived_sessions folder when the disk is nearly full';
	assert.equal(clipTitle(long), 'Investigating why the nightly backup job silently skips the…');
	assert.ok(Array.from(clipTitle(long)).length <= 61);
	assert.equal(clipTitle('short'), 'short');
	assert.equal(clipTitle('这'.repeat(70)), `${'这'.repeat(60)}…`);
	assert.equal(fallbackTitle('帮我看看这段关于番茄苗移栽时间的笔记有没有写错，特别是夜间最低温度那一条'), '帮我看看这段关于番茄苗移栽时间的笔记有没有写错…');
	const entries = [
		entry({ sessionTitle: '2*3 grid _draft_', shown: 'see [[Garden plan]] and #todo', contextShown: 'Try <b>bold</b>.' }),
		entry({ time: '10:01', sessionTitle: '2*3 grid _draft_', shown: 'ok', contextShown: 'Try <b>bold</b>.' }),
	];
	const block = renderBlock(draft({ entries }), grouped({ overview: false }));
	assert.deepEqual(block.split('\n').slice(1, -1), [
		'> [!abstract|said-today claude]+ 2\\*3 grid \\_draft\\_ · *Claude Code · 10:00 – 10:01*',
		'> - *Claude Code: Try \\<b>bold\\</b>.*',
		'> - **10:00** see \\[\\[Garden plan]] and \\#todo',
		'> - **10:01** ok',
	]);
});

test('a conversation held entirely after midnight says so once, in the title', () => {
	const night = [entry({ time: '00:30', shown: 'still awake', nextDay: true }), entry({ time: '01:10', shown: 'tag it', nextDay: true })];
	const block = renderBlock(draft({ entries: night }), grouped({ overview: false }));
	assert.deepEqual(block.split('\n').slice(1, -1), [
		'> [!abstract|said-today claude]+ Garden plan · *Claude Code · 00:30 – 01:10 (next day)*',
		'> - **00:30** still awake',
		'> - **01:10** tag it',
	]);
	const mixed = [entry({ time: '23:50', shown: 'late' }), entry({ time: '01:30', shown: 'later', nextDay: true })];
	assert.ok(renderBlock(draft({ entries: mixed }), grouped()).includes('> - **01:30** (next day) later'));
});

test('untitled conversations are named by their first words, in both layouts', () => {
	assert.equal(fallbackTitle('Remind me which bulbs go in before the first frost'), 'Remind me which bulbs go in…');
	assert.equal(fallbackTitle('Short one.'), 'Short one');
	assert.equal(fallbackTitle('Write a watering schedule'), 'Write a watering schedule');
	assert.equal(fallbackTitle('Supercalifragilisticexpialidocious-and-then-some-more-letters'), 'Supercalifragilisticexpi…');
	assert.equal(fallbackTitle('[image]'), 'Untitled conversation');
	assert.equal(fallbackTitle('这是一个没有空格的很长很长的中文句子用来测试截断是否正确'), '这是一个没有空格的很长很长的中文句子用来测试截断…');
	const e = entry({ sessionTitle: '', shown: 'Where do I plant the garlic this year, by the fence?' });
	const line = renderBlock(draft({ entries: [e] }), timeline()).split('\n')[1];
	assert.equal(line, '- **10:00** · Claude Code · Where do I plant the garlic… — 「Where do I plant the garlic this year, by the fence?」');
});

test('quotation marks follow the interface language when set to auto', () => {
	assert.deepEqual(resolveQuotes('auto', 'en'), ['', '']);
	assert.deepEqual(resolveQuotes('auto', 'ja'), ['「', '」']);
	assert.deepEqual(resolveQuotes('auto', 'zh-TW'), ['「', '」']);
	assert.deepEqual(resolveQuotes('none', 'ja'), ['', '']);
	assert.deepEqual(resolveQuotes('curly', 'ja'), ['“', '”']);
	assert.deepEqual(resolveQuotes('corner', 'en'), ['「', '」']);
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
	const block = renderBlock(draft({ entries }), timeline());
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
	const silent = renderBlock(draft({ entries }), timeline({ includeContext: false }));
	assert.ok(!silent.includes(' said: '));
});

test('words typed after midnight carry a next-day mark', () => {
	const block = renderBlock(draft({ entries: [entry({ time: '23:50', shown: 'late' }), entry({ time: '01:30', shown: 'later still', nextDay: true })] }), timeline());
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

test('the index lists every conversation of the day, also those with no highlight below, with the whole span', () => {
	const e = (at: number, text: string) => ({ source: 'claude' as const, at, day: '2026-03-10', time: '10:00', sessionId: 's', sessionTitle: 'Plan', text, context: '', hasImage: false, shown: text, marks: [], contextShown: '', redactions: 0, nextDay: false });
	const conversations = [
		{ source: 'claude' as const, sessionId: 's', sessionTitle: 'Plan', firstShown: 'keep this', firstTime: '10:00', lastTime: '10:40', firstNextDay: false, lastNextDay: false, messages: 6 },
		{ source: 'codex' as const, sessionId: 'x', sessionTitle: '', firstShown: 'Write a *migration* for [[species]]', firstTime: '23:10', lastTime: '00:20', firstNextDay: false, lastNextDay: true, messages: 4 },
	];
	const block = renderBlock(draft({ entries: [e(1, 'keep this')], conversations, omitted: 9, picked: true }), grouped());
	assert.ok(block.includes([
		'> [!abstract|said-today index]+ 2 conversations · 10 messages',
		'> 1. **10:00 – 10:40** Plan · *Claude Code · 6 messages*',
		'> 2. **23:10 – 00:20 (next day)** Write a \\*migration\\* for \\[\\[species\\]\\] · *Codex · 4 messages*',
	].join('\n')), block);
	// The conversation's own title shows its whole span, not only the listed highlight.
	assert.ok(block.includes('> [!abstract|said-today claude]+ Plan · *Claude Code · 10:00 – 10:40*'));
	assert.ok(block.includes('*Highlights only; 9 more not listed.*'));
	assert.ok(!block.includes('limit'));
	// Nothing picked, but conversations happened: the index still shows them and no "nothing found" line.
	const none = renderBlock(draft({ entries: [], conversations, omitted: 10, picked: true }), grouped());
	assert.ok(none.includes('2 conversations') && !none.includes('Nothing you said'));
	assert.equal(indexLines(conversations).length, 3);
	// Turned off: no index.
	assert.ok(!renderBlock(draft({ entries: [e(1, 'keep this')], conversations }), grouped({ overview: false })).includes('said-today index'));
	// Turned off with the overview line on, as for users upgrading from 0.3.0: the old one-line count.
	const counted = renderBlock(draft({ entries: [e(1, 'keep this')], conversations, omitted: 9, picked: true }), grouped({ overview: false, countLine: true }));
	assert.ok(counted.includes('*1 app · 1 conversation · 1 of 10 messages*') && !counted.includes('said-today index'), counted);
	assert.ok(!renderBlock(draft({ entries: [e(1, 'keep this')], conversations }), grouped({ countLine: true })).includes(' app · '), 'the index replaces the count line');
});

test('an unnamed conversation is called by its first words in the index and its callout, even when they are not listed', () => {
	const listed = entry({ sessionId: 'x', source: 'codex', sessionTitle: '', time: '11:10', shown: 'Should the rollback also restore the old index?' });
	const conversations = [{ source: 'codex' as const, sessionId: 'x', sessionTitle: '', firstShown: 'Write a migration that renames the column', firstTime: '11:01', lastTime: '11:10', firstNextDay: false, lastNextDay: false, messages: 3 }];
	const block = renderBlock(draft({ entries: [listed], conversations }), grouped());
	assert.ok(block.includes('> 1. **11:01 – 11:10** Write a migration that renames the… · *Codex · 3 messages*'), block);
	assert.ok(block.includes('> [!abstract|said-today codex]+ Write a migration that renames the… · *Codex · 11:01 – 11:10*'), block);
});

test('a section edited by hand after it was written is noticed by its fingerprint', async () => {
	const { default: SaidTodayPlugin } = await import('../src/main');
	const block = renderBlock(draft({ entries: [entry({ shown: 'Help me plan' })] }), grouped({ ownHeading: '## Said today' }));
	assert.equal(extractBlock(`# Day\n\n${block}\n\nafter`), block);
	assert.equal(extractBlock('no markers'), null);
	let note = `# Day\n\n${block}\n`;
	const app = { vault: { getFileByPath: (p: string) => (p === '2026-03-10.md' ? {} : null), cachedRead: () => Promise.resolve(note) }, workspace: { onLayoutReady: () => undefined }, internalPlugins: { getPluginById: () => null } };
	const plugin = new SaidTodayPlugin(app as never, { id: 'said-today', version: '0.0.0' } as never);
	plugin.progress.written['2026-03-10'] = fingerprint(block);
	assert.deepEqual(await plugin.editedDays(['2026-03-10', '2026-03-11']), []);
	note = note.replace('Help me plan', 'Help me plan (my own note: took an hour)');
	assert.deepEqual(await plugin.editedDays(['2026-03-10']), ['2026-03-10']);
	// A day written by an older version (or whose record was dropped) has no fingerprint, so it cannot be told apart
	// from an edited one and is reported too (Codex review of 0.4.0: such days were overwritten without a word).
	delete plugin.progress.written['2026-03-10'];
	assert.deepEqual(await plugin.editedDays(['2026-03-10']), ['2026-03-10']);
});


// Upgraders start with the index off; their notes must come out exactly as 0.3.0 wrote them.
// The expected blocks were rendered by 0.3.0's render.ts from these same inputs (its `overview` is today's `countLine`).
test('with the index off, the block is byte-for-byte what 0.3.0 wrote, titles of unnamed conversations included', () => {
	const expected = JSON.parse(readFileSync(path.join(process.env.FIXTURES as string, 'render-0.3.0-index-off.json'), 'utf8')) as string[];
	const conv = (over: Partial<ConversationSummary>): ConversationSummary => ({ source: 'codex', sessionId: 'u', sessionTitle: '', firstShown: 'ok', firstTime: '09:00', lastTime: '09:03', firstNextDay: false, lastNextDay: false, messages: 4, ...over });
	const drafts: DayDraft[] = [
		// An unnamed Codex conversation whose first message ("ok") was not picked; the listed ones come later.
		draft({ picked: true, omitted: 2, reports: [{ source: 'codex', status: 'ok', files: 1, entries: 4 }],
			entries: [entry({ source: 'codex', sessionId: 'u', sessionTitle: '', time: '09:01', shown: 'my meeting notes need a summary', text: 'my meeting notes need a summary' }), entry({ source: 'codex', sessionId: 'u', sessionTitle: '', time: '09:02', shown: 'remember to send it', contextShown: 'Here is the summary.' })],
			conversations: [conv({})] }),
		// Two named conversations, a kept reply and a message after midnight.
		draft({ reports: [{ source: 'claude', status: 'ok', files: 1, entries: 3 }],
			entries: [entry({ time: '10:00', shown: 'Help me plan the beds' }), entry({ source: 'chatgpt', sessionId: 'c', sessionTitle: 'Bread starter', time: '10:05', shown: 'Keep it in the fridge?', contextShown: 'Feed it daily.' }), entry({ time: '01:10', shown: 'One more thing', nextDay: true })],
			conversations: [conv({ source: 'claude', sessionId: 's', sessionTitle: 'Garden plan', firstShown: 'Help', firstTime: '09:50', lastTime: '01:30', lastNextDay: true, messages: 6 }), conv({ source: 'chatgpt', sessionId: 'c', sessionTitle: 'Bread starter', firstTime: '10:05', lastTime: '10:05', messages: 1 })] }),
		// Nothing listed although the day had a conversation.
		draft({ picked: true, omitted: 3, reports: [{ source: 'codex', status: 'ok', files: 1, entries: 3 }], conversations: [conv({})] }),
	];
	const blocks: string[] = [];
	for (const layout of ['grouped', 'timeline'] as const)
		for (const countLine of [true, false])
			for (const folded of [false, true])
				for (const d of drafts) blocks.push(renderBlock(d, { ownHeading: '## Said today', includeContext: true, maxPerDay: 0, layout, folded, quotes: ['「', '」'], overview: false, countLine }));
	assert.equal(blocks.length, expected.length);
	blocks.forEach((b, i) => assert.equal(b, expected[i], `case ${i}`));
});

test('with the index on, timeline lines name each conversation as the index does', () => {
	const summary: ConversationSummary = { source: 'codex', sessionId: 'u', sessionTitle: '', firstShown: 'Plan the move', firstTime: '09:00', lastTime: '09:03', firstNextDay: false, lastNextDay: false, messages: 3 };
	const block = renderBlock(draft({ entries: [entry({ source: 'codex', sessionId: 'u', sessionTitle: '', time: '09:02', shown: 'remember the boxes' })], conversations: [summary] }), timeline({ overview: true }));
	const line = block.split('\n').find(l => l.startsWith('- **09:02**'));
	assert.ok(line?.includes(' · Plan the move — '), line);
});

// Codex review of 0.4.0: rendering the preview loaded remote images, so opening it could make a request.
test('the preview shows every image embed as text, whatever its form, so opening it loads nothing', () => {
	const md = 'a ![chart](https://example.org/c.png) b ![chart [Q4]](https://example.org/q.png) c ![x][ref]\n\n[ref]: https://example.org/r.png\nd ![local](./chart.png) e \\![done]';
	const safe = withoutRemoteImages(md);
	assert.ok(!safe.includes('!['), safe);
	assert.ok(safe.includes('example.org/q.png'), safe);
	assert.ok(!withoutRemoteImages('\\\\![图](https://example.org/p.png)').includes('!['), 'two backslashes before it too');
});

// Codex review of 0.4.0: a section edited while its preview was open was replaced on Write, the edit lost.
test('writing re-checks the section: an edit made while the preview was open is kept and the day is skipped', async () => {
	const { default: SaidTodayPlugin } = await import('../src/main');
	const block = renderBlock(draft({ entries: [entry({ shown: 'Help me plan' })] }), grouped({ ownHeading: '## Said today' }));
	let note = `# Day\n\n${block}\n`;
	const file = { path: '2026-03-10.md' };
	const app = {
		vault: { getFileByPath: (p: string) => (p === file.path ? file : null), cachedRead: () => Promise.resolve(note), process: (_f: unknown, fn: (t: string) => string) => { note = fn(note); return Promise.resolve(note); } },
		workspace: { onLayoutReady: () => undefined }, internalPlugins: { getPluginById: () => null },
	};
	const plugin = new SaidTodayPlugin(app as never, { id: 'said-today', version: '0.0.0' } as never);
	plugin.saveStore = () => Promise.resolve();
	plugin.progress.written['2026-03-10'] = fingerprint(block);
	const seen = await plugin.sectionsNow(['2026-03-10']);
	note = note.replace('Help me plan', 'Help me plan (added by hand while the preview was open)');
	await plugin.writeDrafts([draft({ entries: [entry({ shown: 'Something new' })] })], seen);
	assert.ok(note.includes('added by hand while the preview was open') && !note.includes('Something new'), note);
	// Unchanged since the preview opened: written.
	const seenNow = await plugin.sectionsNow(['2026-03-10']);
	await plugin.writeDrafts([draft({ entries: [entry({ shown: 'Something new' })] })], seenNow);
	assert.ok(note.includes('Something new') && !note.includes('added by hand'), note);
});

// Codex re-review: a section deleted while its preview was open came back on Write; a template with empty markers
// made the first write of a new day count as an edit and do nothing.
test('a section deleted while the preview is open stays deleted; template markers in a new note are written into', async () => {
	const { default: SaidTodayPlugin } = await import('../src/main');
	const block = renderBlock(draft({ entries: [entry({ shown: 'Help me plan' })] }), grouped({ ownHeading: '## Said today' }));
	const notes = new Map<string, string>([['2026-03-10.md', `# Day\n\n${block}\n`]]);
	const template = `# Day\n\n<!-- said-today:start -->\n<!-- said-today:end -->\n`;
	const app = {
		vault: {
			getFileByPath: (p: string) => (notes.has(p) ? { path: p } : null),
			cachedRead: (f: { path: string }) => Promise.resolve(notes.get(f.path) ?? ''),
			process: (f: { path: string }, fn: (t: string) => string) => { notes.set(f.path, fn(notes.get(f.path) ?? '')); return Promise.resolve(notes.get(f.path)); },
			create: (p: string) => { notes.set(p, template); return Promise.resolve({ path: p }); },
			getAbstractFileByPath: () => ({}),
		},
		workspace: { onLayoutReady: () => undefined }, internalPlugins: { getPluginById: () => null },
	};
	const plugin = new SaidTodayPlugin(app as never, { id: 'said-today', version: '0.0.0' } as never);
	plugin.saveStore = () => Promise.resolve();
	plugin.progress.written['2026-03-10'] = fingerprint(block);
	const seen = await plugin.sectionsNow(['2026-03-10', '2026-03-11']);
	notes.set('2026-03-10.md', '# Day\n\nmy own words only\n');
	await plugin.writeDrafts([draft({ entries: [entry({ shown: 'Something new' })] })], seen);
	assert.equal(notes.get('2026-03-10.md'), '# Day\n\nmy own words only\n');
	await plugin.writeDrafts([draft({ day: '2026-03-11', entries: [entry({ day: '2026-03-11', shown: 'Fresh day' })] })], seen);
	assert.ok(notes.get('2026-03-11.md')?.includes('Fresh day'), notes.get('2026-03-11.md'));
});

// Codex re-review, round 2.
test('a deleted note or a section deleted with the preview off is not put back; a template section with your own words is kept', async () => {
	const { default: SaidTodayPlugin } = await import('../src/main');
	const block = renderBlock(draft({ entries: [entry({ shown: 'Help me plan' })] }), grouped({ ownHeading: '## Said today' }));
	const notes = new Map<string, string>([['2026-03-10.md', `# Day\n\n${block}\n`]]);
	let template = `# Day\n\n<!-- said-today:start -->\n<!-- said-today:end -->\n`;
	const app = {
		vault: {
			getFileByPath: (p: string) => (notes.has(p) ? { path: p } : null),
			cachedRead: (f: { path: string }) => Promise.resolve(notes.get(f.path) ?? ''),
			process: (f: { path: string }, fn: (t: string) => string) => { notes.set(f.path, fn(notes.get(f.path) ?? '')); return Promise.resolve(notes.get(f.path)); },
			create: (p: string) => { notes.set(p, template); return Promise.resolve({ path: p }); },
			getAbstractFileByPath: () => ({}),
		},
		workspace: { onLayoutReady: () => undefined }, internalPlugins: { getPluginById: () => null },
	};
	const plugin = new SaidTodayPlugin(app as never, { id: 'said-today', version: '0.0.0' } as never);
	plugin.saveStore = () => Promise.resolve();
	plugin.progress.written['2026-03-10'] = fingerprint(block);
	const next = () => draft({ entries: [entry({ shown: 'Something new' })] });
	// Whole note deleted while the preview was open.
	const seen = await plugin.sectionsNow(['2026-03-10']);
	notes.delete('2026-03-10.md');
	await plugin.writeDrafts([next()], seen);
	assert.equal(notes.has('2026-03-10.md'), false, 'the deleted note is not made again');
	// Preview off: the section the plugin wrote was deleted by hand; a scheduled run leaves it deleted.
	notes.set('2026-03-10.md', '# Day\n\nmine\n');
	await plugin.writeDrafts([next()]);
	assert.equal(notes.get('2026-03-10.md'), '# Day\n\nmine\n');
	// A template's markers already hold words of yours (a sync landed first): kept.
	template = `# Day\n\n<!-- said-today:start -->\nmy own note\n<!-- said-today:end -->\n`;
	await plugin.writeDrafts([draft({ day: '2026-03-12', entries: [entry({ day: '2026-03-12', shown: 'Fresh day' })] })], await plugin.sectionsNow(['2026-03-12']));
	assert.ok(notes.get('2026-03-12.md')?.includes('my own note') && !notes.get('2026-03-12.md')?.includes('Fresh day'), notes.get('2026-03-12.md'));
});

// Codex re-review, round 3.
test('emptying a section in an open preview, or deleting a note that had no section, is kept; an empty template section is written into', async () => {
	const { default: SaidTodayPlugin } = await import('../src/main');
	const block = renderBlock(draft({ entries: [entry({ shown: 'Help me plan' })] }), grouped({ ownHeading: '## Said today' }));
	const empty = `<!-- said-today:start -->\n<!-- said-today:end -->`;
	const notes = new Map<string, string>([['2026-03-10.md', `# Day\n\n${block}\n`], ['2026-03-11.md', '# Day\n\nno section yet\n'], ['2026-03-12.md', `# Day\n\n${empty}\n`]]);
	const app = {
		vault: {
			getFileByPath: (p: string) => (notes.has(p) ? { path: p } : null),
			cachedRead: (f: { path: string }) => Promise.resolve(notes.get(f.path) ?? ''),
			process: (f: { path: string }, fn: (t: string) => string) => { notes.set(f.path, fn(notes.get(f.path) ?? '')); return Promise.resolve(notes.get(f.path)); },
			create: (p: string) => { notes.set(p, ''); return Promise.resolve({ path: p }); },
			getAbstractFileByPath: () => ({}),
		},
		workspace: { onLayoutReady: () => undefined }, internalPlugins: { getPluginById: () => null },
	};
	const plugin = new SaidTodayPlugin(app as never, { id: 'said-today', version: '0.0.0' } as never);
	plugin.saveStore = () => Promise.resolve();
	plugin.progress.written['2026-03-10'] = fingerprint(block);
	const days = ['2026-03-10', '2026-03-11', '2026-03-12'];
	assert.deepEqual(await plugin.editedDays(days), [], 'an empty template section is not an edit');
	const seen = await plugin.sectionsNow(days);
	notes.set('2026-03-10.md', `# Day\n\n${empty}\n`);
	notes.delete('2026-03-11.md');
	const d = (day: string) => draft({ day, entries: [entry({ day, shown: 'Something new' })] });
	await plugin.writeDrafts(days.map(d), seen);
	assert.equal(notes.get('2026-03-10.md'), `# Day\n\n${empty}\n`, 'the emptied section stays empty');
	assert.equal(notes.has('2026-03-11.md'), false, 'the deleted note is not made again');
	assert.ok(notes.get('2026-03-12.md')?.includes('Something new'), 'the template section is filled');
});

test('backslashes before a tag cannot unescape it, and no backtick lets an image through the preview', () => {
	assert.equal(escapeBody('\\<img src="https://example.org/p.png">'), '\\\\\\<img src="https://example.org/p.png">');
	for (const md of ['use `![alt](x.png)` then ![y](https://e.org/y.png)', '``a ![img](https://example.org/p.png) `', '\\` ![img](https://example.org/p.png) `']) assert.ok(!withoutRemoteImages(md).includes('!['), md);
});

test('a section the plugin wrote that was removed or emptied since is reported before it would be written again', async () => {
	const { default: SaidTodayPlugin } = await import('../src/main');
	let note = '# Day\n\nno section now\n';
	const app = { vault: { getFileByPath: () => ({}), cachedRead: () => Promise.resolve(note) }, workspace: { onLayoutReady: () => undefined }, internalPlugins: { getPluginById: () => null } };
	const plugin = new SaidTodayPlugin(app as never, { id: 'said-today', version: '0.0.0' } as never);
	plugin.progress.written['2026-03-10'] = 'abc';
	assert.deepEqual(await plugin.editedDays(['2026-03-10']), ['2026-03-10']);
	note = '# Day\n\n<!-- said-today:start -->\n<!-- said-today:end -->\n';
	assert.deepEqual(await plugin.editedDays(['2026-03-10']), ['2026-03-10']);
});

test('a note deleted after the plugin wrote to it is reported before a preview would make it again', async () => {
	const { default: SaidTodayPlugin } = await import('../src/main');
	const app = { vault: { getFileByPath: () => null, cachedRead: () => Promise.resolve('') }, workspace: { onLayoutReady: () => undefined }, internalPlugins: { getPluginById: () => null } };
	const plugin = new SaidTodayPlugin(app as never, { id: 'said-today', version: '0.0.0' } as never);
	assert.deepEqual(await plugin.editedDays(['2026-03-10']), [], 'never written: nothing to report');
	plugin.progress.written['2026-03-10'] = 'abc';
	assert.deepEqual(await plugin.editedDays(['2026-03-10']), ['2026-03-10']);
});

test('markers written in a sentence, in a code block or without their end never widen the section over your words', () => {
	const block = `${START_MARK}\nv1\n${END_MARK}`;
	const v2 = `${START_MARK}\nv2\n${END_MARK}`;
	for (const before of [
		`The section starts at \`${START_MARK}\` in the file.\n\nmy own words`,
		`It sits between ${START_MARK} and ${END_MARK} in the file.\n\nmy own words`,
		`\`\`\`html\n${START_MARK}\n${END_MARK}\n\`\`\`\n\nmy own words`,
		`${START_MARK}\n\nmy own words`,
	]) {
		const note = `${before}\n\n${block}\n\nafter\n`;
		assert.equal(extractBlock(note), block, before);
		assert.equal(applyBlock(note, v2, ''), `${before}\n\n${v2}\n\nafter\n`, before);
		assert.equal(applyBlock(`${before}\n`, v2, ''), `${before}\n\n${v2}\n`, 'without a section, one is added at the end');
	}
});

test('an end marker inside your quoted words does not end the section early', () => {
	const block = renderBlock(draft({ entries: [entry({ shown: `why is ${END_MARK} there` }), entry({ time: '10:01', shown: 'second' })] }), grouped());
	const note = `a\n\n${block}\n\nb\n`;
	assert.equal(extractBlock(note), block);
	assert.equal(applyBlock(note, `${START_MARK}\nnew\n${END_MARK}`, ''), `a\n\n${START_MARK}\nnew\n${END_MARK}\n\nb\n`);
});

test('template markers still take the section: on one line, indented, in a quote, with CRLF line ends', () => {
	const v = `${START_MARK}\nv\n${END_MARK}`;
	assert.equal(applyBlock(`# Day\n${START_MARK}${END_MARK}\nx`, v, ''), `# Day\n${v}\nx`);
	assert.equal(applyBlock(`# Day\n  ${START_MARK} ${END_MARK} mine\nx`, v, ''), `# Day\n  ${v} mine\nx`);
	assert.equal(extractBlock(`# Day\r\n${START_MARK}\r\n${END_MARK}\r\nx`), `${START_MARK}\r\n${END_MARK}`);
	assert.equal(extractBlock(`> ${START_MARK}\n> ${END_MARK}`), `${START_MARK}\n> ${END_MARK}`);
});

test('a section is found after a code block in a list, after a fence left open, and behind a list mark', () => {
	const block = `${START_MARK}\n> - v1\n${END_MARK}`;
	const v2 = `${START_MARK}\n> - v2\n${END_MARK}`;
	const empty = `${START_MARK}\n${END_MARK}`;
	for (const before of [
		'- ```bash\n  npm test\n  ```',
		'1. ```bash\n   npm test\n   ```',
		'- [ ] ```js\n  run()\n  ```',
		'- outer\n    - ```bash\n      npm test\n      ```',
		'1. step\n    ```bash\n    npm test\n    ```',
		'```\nnever closed',
		'- ```bash\n  never closed',
		'```\nnever closed\n\n```js\nnever closed either',
	]) for (const after of ['after', '```js\nrun()\n```', '```\nplain\n```']) {
		const note = `${before}\n\n${block}\n\n${after}\n`;
		assert.equal(extractBlock(note), block, note);
		assert.equal(applyBlock(note, v2, ''), `${before}\n\n${v2}\n\n${after}\n`, note);
	}
	for (const [open, close] of [['- ', ''], ['- ', '- '], ['1. ', '   '], ['- [ ] ', '  '], ['Log: ', '']]) {
		const note = `# Day\n${open}${START_MARK}\nv1\n${close}${END_MARK}\nafter\n`;
		assert.equal(applyBlock(note, v2, ''), `# Day\n${open}${v2}\nafter\n`, note);
	}
	assert.equal(applyBlock(`Log: ${START_MARK}${END_MARK}\nafter\n`, v2, ''), `Log: ${v2}\nafter\n`);
	assert.equal(applyBlock(`\`\`\`\nnever closed\n\n${empty}\n`, v2, ''), `\`\`\`\nnever closed\n\n${v2}\n`, 'a template section after an open fence');
});

test('markers that are only shown stay yours: in a code block of a list item, or named in two sentences', () => {
	const v2 = `${START_MARK}\nv2\n${END_MARK}`;
	for (const note of [
		`- \`\`\`html\n  ${START_MARK}\n  ${END_MARK}\n  \`\`\``,
		`1. step\n    \`\`\`html\n    ${START_MARK}\n    ${END_MARK}\n    \`\`\``,
		`It starts at \`${START_MARK}\`.\n\nmy own words\n\nIt ends at \`${END_MARK}\`.`,
		`It starts at ${START_MARK} here.\n\nmy own words\n\nIt ends at ${END_MARK} there.`,
	]) assert.equal(applyBlock(`${note}\n`, v2, ''), `${note}\n\n${v2}\n`, note);
});

test('an example of the section in a closed code block stays yours, with words in it too', () => {
	const v2 = `${START_MARK}\nv2\n${END_MARK}`;
	for (const note of [
		`\`\`\`html\n${START_MARK}\nyour words appear here\n${END_MARK}\n\`\`\``,
		`\`\`\`\n${START_MARK}\nyour words appear here\n${END_MARK}\n\`\`\`\n\n\`\`\`\nnever closed`,
		`~~~~\n${START_MARK}\nyour words appear here\n${END_MARK}\n~~~~`,
		`- \`\`\`md\n  ${START_MARK}\n  your words appear here\n  ${END_MARK}\n  \`\`\``,
	]) {
		assert.equal(extractBlock(note), null, note);
		assert.equal(applyBlock(`${note}\n`, v2, ''), `${note}\n\n${v2}\n`, note);
	}
});

test('a conversation missing from the index counts as lost, also when another one makes up for its messages', () => {
	const index = (...rows: string[]) => `${START_MARK}\n> [!abstract|said-today index]+ ${rows.length} conversations · 4 messages\n${rows.map((r, i) => `> ${i + 1}. ${r}`).join('\n')}\n${END_MARK}`;
	const pump = '**10:00 – 10:05** Pump · *Codex · 2 messages*';
	const beds = '**11:00** Beds · *Codex · 2 messages*';
	const other = '**09:00** Pump · *Claude Code · 2 messages*';
	assert.equal(losesMessages(index(pump, other), index(beds, other), ['codex']), true);
	assert.equal(losesMessages(index(pump), index('**12:00** Pump · *Codex · 2 messages*'), ['codex']), true, 'another conversation of the same name');
	assert.equal(losesMessages(index(pump), index('**10:00** Pump · *Codex · 1 message*', beds), ['codex']), true);
	assert.equal(losesMessages(index(pump, other), index(beds, '**10:00 – 12:00** Pump · *Codex · 3 messages*'), ['codex']), false);
});

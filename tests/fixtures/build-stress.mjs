// Invented worst-case Claude Code logs for stress-testing the daily note: long titles and sentences, URLs and paths without spaces,
// Chinese and Japanese, emoji, Markdown markers, a conversation with no user messages, one held entirely after midnight,
// thirty ordinary conversations (about 200 messages on 2026-03-12), nothing on the 13th and one message on the 14th.
// Nothing here comes from a real log.
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import path from 'node:path';
// Usage: node tests/fixtures/build-stress.mjs <output folder>  (point the plugin's Claude Code folder at the parent of that folder)
const target = process.argv[2];
if (!target) throw new Error('Give the output folder, e.g. node tests/fixtures/build-stress.mjs /tmp/said-today-stress/Projects-garden');
const out = path.resolve(target);
rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true });
const jst = iso => new Date(`${iso}+09:00`).toISOString();
const line = o => `${JSON.stringify(o)}\n`;
const user = (ts, text) => line({ type: 'user', timestamp: jst(ts), message: { role: 'user', content: text } });
const ai = (ts, text) => line({ type: 'assistant', timestamp: jst(ts), message: { role: 'assistant', content: [{ type: 'text', text }] } });
const title = (t, id) => line({ type: 'custom-title', customTitle: t, sessionId: id });
const files = {};
// 1 long title, long sentence, URL, path
files['s01'] = [
	title('Investigating why the nightly backup job silently skips the archived_sessions folder when the disk is nearly full and the retry queue overflows', 's01'),
	user('2026-03-12T09:02:00', 'So here is the whole situation as far as I can reconstruct it: the backup ran at two in the morning, the log says it finished, but the archived_sessions folder from last Tuesday is simply not in the destination, and when I look at the disk usage graph there is a spike right around that time that goes to ninety-eight percent, which makes me think the job started skipping folders without logging it, and I want to know whether that is a known behaviour of the sync tool, whether the retry queue has a size limit we are hitting, and what the cheapest way to detect this automatically would be so it never happens again without someone noticing a week later like I just did, ideally something that writes one line into the daily note.'),
	ai('2026-03-12T09:02:40', 'The sync tool drops entries when the queue exceeds 10,000 items and only logs that at debug level.'),
	user('2026-03-12T09:05:00', 'https://example.com/docs/backup/retry-queue-size-limits-and-silent-failures?section=archived_sessions&from=2026-03-03&to=2026-03-10&verbosity=debug&highlight=queue_overflow#known-issues'),
	user('2026-03-12T09:06:00', '/Volumes/Backup-2026/nightly/2026-03-10/home/someone/.codex/archived_sessions/2026/03/04/rollout-2026-03-04T21-15-33-019c6a2b-7d1e-7f45-9b3a-4e2d8c1f0a77.jsonl.zst'),
].join('');
// 2 Chinese, untitled
files['s02'] = [
	user('2026-03-12T10:10:00', '帮我看看这段关于番茄苗移栽时间的笔记有没有写错，特别是夜间最低温度那一条'),
	ai('2026-03-12T10:10:30', '夜温稳定在 10 ℃ 以上再移栽比较稳妥。'),
	user('2026-03-12T10:12:00', '那就改成十度，再把浇水频率写进去'),
	user('2026-03-12T10:13:00', '顺便把去年邻居说的那几个品种也列上'),
].join('');
// 3 Japanese, titled, emoji
files['s03'] = [
	title('週末のスパイスカレー', 's03'),
	user('2026-03-12T11:00:00', '週末に本格的なスパイスカレーを作りたい。玉ねぎは何分くらい炒めればいい？ 🍛'),
	ai('2026-03-12T11:00:40', '飴色になるまで、弱めの中火で20分ほどが目安です。'),
	user('2026-03-12T11:03:00', 'わかった、では「玉ねぎを飴色になるまで炒める」からメモを始める ✨'),
].join('');
// 4 emoji title
files['s04'] = [
	title('🍅🍅🍅 tomato beds 🌱 v2 🎉', 's04'),
	user('2026-03-12T11:30:00', 'ok 👍'),
	user('2026-03-12T11:31:00', '🎉'),
].join('');
// 5 only the assistant spoke
files['s05'] = [
	title('A run with no questions', 's05'),
	ai('2026-03-12T12:00:00', 'Scheduled run finished. Nothing to report.'),
].join('');
// 6 whole conversation after midnight
files['s06'] = [
	title('Night shift', 's06'),
	user('2026-03-13T00:30:00', 'still awake, can you check whether the deploy finished?'),
	ai('2026-03-13T00:31:00', 'It finished at 00:12; all checks green.'),
	user('2026-03-13T01:10:00', 'good, then tag it'),
	user('2026-03-13T02:45:00', 'going to bed now, write down what we did'),
].join('');
// 7 markdown-ish text, odd title
files['s07'] = [
	title('2*3 grid _draft_ [[not a link]]', 's07'),
	user('2026-03-12T13:00:00', 'use `*args` and **kwargs here, see [[Garden plan]] and #todo for the rest'),
	user('2026-03-12T13:01:00', '> this line starts with a quote mark'),
	user('2026-03-12T13:02:00', '- and this one looks like a list item'),
	user('2026-03-12T13:03:00', 'x'),
].join('');
// 8..37 thirty ordinary conversations, six messages each
const verbs = ['Fix', 'Rename', 'Explain', 'Refactor', 'Test', 'Document', 'Profile', 'Split', 'Review', 'Trace'];
const nouns = ['the settings tab', 'the zstd reader', 'the consent page', 'the scheduler', 'the ZIP parser', 'the redaction rules', 'the preview modal', 'the daily note writer', 'the dedupe pass', 'the date helpers'];
for (let i = 0; i < 30; i++) {
	const id = `s${String(i + 8).padStart(2, '0')}`;
	const h = 13 + Math.floor(i / 4); const m = (i % 4) * 15;
	const t = `${verbs[i % 10]} ${nouns[(i * 3) % 10]} #${i + 1}`;
	const lines = [title(t, id)];
	for (let k = 0; k < 6; k++) {
		const ts = `2026-03-12T${String(h).padStart(2, '0')}:${String(m + k * 2).padStart(2, '0')}:00`;
		if (k === 2) lines.push(ai(ts, `Done. ${nouns[(i * 3) % 10]} now has ${i + 2} tests.`));
		lines.push(user(ts, [`${verbs[i % 10].toLowerCase()} ${nouns[(i * 3) % 10]}`, 'run the tests again', 'why did that fail?', 'ok apply it', 'and the lint warning?', 'commit with a one-line message'][k]));
	}
	files[id] = lines.join('');
}
// one message on 2026-03-14, nothing on 2026-03-13 (the night-shift lines belong to the 12th)
files['s99'] = [title('Weekend', 's99'), user('2026-03-14T16:20:00', 'remind me to water the seedlings tomorrow')].join('');
for (const [k, v] of Object.entries(files)) writeFileSync(path.join(out, `${k}.jsonl`), v);
console.log(Object.keys(files).length, 'files');

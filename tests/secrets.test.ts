import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CollectSettings, buildDrafts } from '../src/collect';
import { RenderOptions, renderBlock } from '../src/render';
import { Utterance } from '../src/types';

// Made-up secrets, each typed the way people paste them. The value after `=>` must never reach the note.
const SECRETS: Array<[string, string]> = [
	['password: tomato1234', 'tomato1234'],
	['wifiPassword: Kiwi2026!', 'Kiwi2026'],
	['db_password=hunter2x ok', 'hunter2x'],
	['密码是 abc12345', 'abc12345'],
	['パスワード：sakura2026', 'sakura2026'],
	['ATM暗証番号=7x9; verify', '7x9'],
	['pw is blue99sky', 'blue99sky'],
	['key sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123', 'abcdefghijklmnopqrstuvwxyz0123'],
	['sk-proj-abcdefghijklmnop1234', 'abcdefghijklmnop1234'],
	['ghp_abcdefghijklmnopqrstuvwxyz0123', 'abcdefghijklmnopqrstuvwxyz0123'],
	['AKIAIOSFODNN7EXAMPLE', 'AKIAIOSFODNN7EXAMPLE'],
	['postgres://user:s3cretpw@db.example.org:5432/app', 's3cretpw'],
	['https://example.org/cb?token=abcdef123456&x=1', 'abcdef123456'],
	['https://example.org/?password=tomato123(secretTail)', 'secretTail'],
	['card 4111 1111 1111 1111 exp 12/29', '4111 1111 1111 1111'],
	['mail alice@example.org please', 'alice@example.org'],
];

const settings: CollectSettings = {
	claude: { enabled: true, path: '' },
	codex: { enabled: false, path: '' },
	chatgpt: { enabled: false, path: '', account: '' },
	timeZone: 'UTC', dayStartHour: 0, skipPrefixes: [], excludeTitles: [], pick: 'all', highlightsPerDay: 10, skipReplies: [],
	maxPerDay: 0, maxChars: 40, redact: true, customRedactions: [],
};

function utterances(): Utterance[] {
	return SECRETS.flatMap(([typed], i): Utterance[] => [
		// The secret in your words, in an untitled conversation (named by those words), and in the assistant's line.
		{ source: 'claude', at: i * 1000, day: '2026-03-10', time: '10:00', sessionId: `a${i}`, sessionTitle: '', text: `here it is ${typed}`, context: `Use ${typed} for now.`, hasImage: false },
		// The secret in a conversation title.
		{ source: 'claude', at: i * 1000 + 1, day: '2026-03-10', time: '10:01', sessionId: `b${i}`, sessionTitle: `Setup ${typed}`, text: 'thanks', context: '', hasImage: false },
	]);
}

test('no built-in secret reaches the written section, in any layout', () => {
	const [draft] = buildDrafts(['2026-03-10'], utterances(), [{ source: 'claude', status: 'ok', files: 1, entries: 0 }], settings);
	for (const layout of ['grouped', 'timeline'] as const) for (const overview of [true, false]) {
		const opts: RenderOptions = { ownHeading: '## Said today', includeContext: true, maxPerDay: 0, layout, folded: false, overview, countLine: true, quotes: ['', ''] };
		const note = renderBlock(draft, opts);
		for (const [typed, value] of SECRETS) assert.ok(!note.includes(value), `${layout}${overview ? ' + index' : ''}: "${value}" from "${typed}" is in the note`);
	}
});

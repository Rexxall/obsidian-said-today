import assert from 'node:assert/strict';
import { test } from 'node:test';
import { moment } from 'obsidian';
import { dailyNotePath, fillTemplate } from '../src/dailyNote';

test('the note path follows the core plugin folder and format', () => {
	assert.equal(dailyNotePath({ folder: 'Journal/Daily', format: 'YYYY-MM-DD' }, '2026-03-10'), 'Journal/Daily/2026-03-10.md');
	assert.equal(dailyNotePath({ folder: '', format: 'YYYY/MM/DD dddd' }, '2026-03-10'), '2026/03/10 Tuesday.md');
});

test('template variables are filled like the core plugin does', () => {
	const now = moment('2026-03-10 21:05', 'YYYY-MM-DD HH:mm');
	const out = fillTemplate('# {{title}}\n{{date}} · {{date:dddd}} · {{time}} · {{time:HH}}h', '2026-03-10', 'YYYY-MM-DD', now, '2026-03-10');
	assert.equal(out, '# 2026-03-10\n2026-03-10 · Tuesday · 21:05 · 21h');
});

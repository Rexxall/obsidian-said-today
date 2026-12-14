import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Setting } from 'obsidian';
import { ConsentModal } from '../src/consentModal';
import SaidTodayPlugin from '../src/main';
import { SaidTodaySettingTab } from '../src/settings';

type Tab = SaidTodaySettingTab & { updates: number };
interface Row { name?: string; desc?: unknown; render?: (setting: Setting) => void; items?: Row[] }

/** A plugin loaded the way Obsidian loads it, with the Daily notes options it would find. Sources stay off. */
async function loaded(stored: unknown, daily = { folder: 'Journal', format: 'YYYY-MM-DD', template: '' }): Promise<{ plugin: SaidTodayPlugin & { stored: unknown }; tab: Tab; daily: typeof daily }> {
	const app = { workspace: { onLayoutReady: () => undefined }, internalPlugins: { getPluginById: () => ({ enabled: true, instance: { options: daily } }) } };
	const plugin = new SaidTodayPlugin(app as never, { id: 'said-today', version: '0.0.0' } as never) as SaidTodayPlugin & { stored: unknown; settingTabs: unknown[] };
	plugin.stored = stored;
	await plugin.onload();
	return { plugin, tab: plugin.settingTabs[0] as Tab, daily };
}

const find = (rows: Row[], name: string): Row | undefined => {
	for (const row of rows) {
		if (row.name === name) return row;
		const inner = row.items && find(row.items, name);
		if (inner) return inner;
	}
	return undefined;
};

test('saving the folder page redraws the settings tab, also when it was opened from the ribbon or a command', async () => {
	const { plugin, tab } = await loaded(null);
	// The ribbon icon and the review command open the page with nothing to do when it closes.
	const page = new ConsentModal(plugin, null, () => undefined);
	await page.save({ claude: false, codex: true, chatgpt: false });
	assert.equal(tab.updates, 1, 'the tab, open or opened later, shows what was just saved');
	assert.equal(plugin.settings.codex.enabled, true);
	assert.equal((plugin.stored as { settings: { consentVersion: number } }).settings.consentVersion, 1);
});

test('a source switched on before consent stays off, in the tab and in the saved settings, until the folder page is saved', async () => {
	const { plugin, tab } = await loaded(null);
	await tab.setControlValue('claude.enabled', true);
	assert.equal(tab.getControlValue('claude.enabled'), false);
	assert.equal(plugin.settings.consentVersion, 0);
	assert.equal(plugin.stored, null, 'nothing is saved before the folder page is');
	assert.equal(tab.updates, 1, 'the switch is drawn again, off, behind the folder page');
});

test('the daily note row shows the Daily notes settings as they are when the tab is drawn, not when it was built', async () => {
	const { tab, daily } = await loaded(null);
	const row = find(tab.getSettingDefinitions() as Row[], 'Where notes go');
	assert.ok(row?.render, 'the row reads the settings when drawn');
	const setting = new Setting(null as never) as Setting & { desc: unknown };
	row.render(setting);
	assert.match(String(setting.desc), /Folder "Journal"/);
	daily.folder = 'Diary/2026';
	row.render(setting);
	assert.match(String(setting.desc), /Folder "Diary\/2026"/);
});

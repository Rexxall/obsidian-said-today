import { Modal, Setting } from 'obsidian';
import type SaidTodayPlugin from './main';
import { CONSENT_VERSION, SOURCE_REASON } from './settings';
import { expandHome, shortenHome } from './sources/fsutil';
import { SOURCE_IDS, SOURCE_LABEL, SourceId } from './types';

/** First-run page: every folder read outside the vault, why, and a switch for each. */
export class ConsentModal extends Modal {
	private saved = false;

	constructor(private plugin: SaidTodayPlugin, private preselect: SourceId | null, private onDone: (saved: boolean) => void) {
		super(plugin.app);
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.addClass('said-today-consent');
		this.setTitle('Folders read outside your vault');
		contentEl.createEl('p', { text: 'These folders on this computer are read, read-only, and only your daily notes are written. Nothing is sent anywhere, and no message text is stored by the plugin. Turn on only what you want read.' });
		const settings = this.plugin.settings;
		const choice: Record<SourceId, boolean> = { claude: settings.claude.enabled, codex: settings.codex.enabled, chatgpt: settings.chatgpt.enabled };
		if (this.preselect) choice[this.preselect] = true;
		for (const id of SOURCE_IDS) {
			const path = expandHome(settings[id].path);
			const desc = new DocumentFragment();
			if (path) desc.createEl('code', { text: shortenHome(path) });
			else desc.createSpan({ cls: 'said-today-consent-empty', text: 'No folder chosen yet; set it in settings.' });
			desc.createEl('br');
			desc.appendText(SOURCE_REASON[id]);
			new Setting(contentEl).setName(SOURCE_LABEL[id]).setDesc(desc).addToggle(t => t.setValue(choice[id]).onChange(v => { choice[id] = v; }));
		}
		new Setting(contentEl).setClass('said-today-footer')
			.addButton(b => b.setButtonText('See a sample').setClass('said-today-sample').onClick(() => void this.plugin.showSample()))
			.addButton(b => b.setButtonText('Cancel').onClick(() => this.close()))
			.addButton(b => b.setCta().setButtonText('Save').onClick(async () => {
				for (const id of SOURCE_IDS) settings[id].enabled = choice[id];
				settings.consentVersion = CONSENT_VERSION;
				await this.plugin.saveSettings();
				this.saved = true;
				this.close();
			}));
	}

	onClose(): void {
		this.contentEl.empty();
		this.onDone(this.saved);
	}
}

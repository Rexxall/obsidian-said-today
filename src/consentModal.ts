import { Modal, Setting } from 'obsidian';
import { t } from './i18n';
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
		this.setTitle(t('Folders read outside your vault', '读取库外的文件夹', '保管庫の外で読み取るフォルダ'));
		contentEl.createEl('p', { text: t(
			'These folders on this computer are read, read-only, and only your daily notes are written. Nothing is sent anywhere, and no message text is stored by the plugin. Turn on only what you want read.',
			'插件只读本机的这些文件夹，只往日记里写。数据不会外发，插件也不保存消息原文。只开启你允许读取的来源。',
			'この端末のフォルダを読み取り、デイリーノートにだけ書き込みます。データを外部に送信したり、プラグイン内にメッセージ本文を保存したりすることはありません。読み取りを許可するものだけをオンにしてください。',
		) });
		const settings = this.plugin.settings;
		const choice: Record<SourceId, boolean> = { claude: settings.claude.enabled, codex: settings.codex.enabled, chatgpt: settings.chatgpt.enabled };
		if (this.preselect) choice[this.preselect] = true;
		for (const id of SOURCE_IDS) {
			const path = expandHome(settings[id].path);
			const desc = new DocumentFragment();
			if (path) desc.createEl('code', { text: shortenHome(path) });
			else desc.createSpan({ cls: 'said-today-consent-empty', text: t('No folder chosen yet; set it in settings.', '还没选文件夹，可在设置中指定。', '設定でフォルダを指定してください。') });
			desc.createEl('br');
			desc.appendText(SOURCE_REASON[id]);
			new Setting(contentEl).setName(SOURCE_LABEL[id]).setDesc(desc).addToggle(t => t.setValue(choice[id]).onChange(v => { choice[id] = v; }));
		}
		new Setting(contentEl).setClass('said-today-footer')
			.addButton(b => b.setButtonText(t('See a sample', '查看示例', 'サンプルを見る')).setClass('said-today-sample').onClick(() => void this.plugin.showSample()))
			.addButton(b => b.setButtonText(t('Cancel', '取消', 'キャンセル')).onClick(() => this.close()))
			.addButton(b => b.setCta().setButtonText(t('Save', '保存', '保存')).onClick(() => this.save(choice)));
	}

	/** Stores the switches and the consent, then redraws the settings tab, open or not, so it shows them. */
	async save(choice: Record<SourceId, boolean>): Promise<void> {
		const settings = this.plugin.settings;
		for (const id of SOURCE_IDS) settings[id].enabled = choice[id];
		settings.consentVersion = CONSENT_VERSION;
		await this.plugin.saveSettings();
		this.saved = true;
		this.plugin.settingTab?.update();
		this.close();
	}

	onClose(): void {
		this.contentEl.empty();
		this.onDone(this.saved);
	}
}

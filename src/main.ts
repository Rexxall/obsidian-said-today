import { Notice, Plugin, getLanguage } from 'obsidian';
import { t } from './i18n';
import { collectDays } from './collect';
import { ConsentModal } from './consentModal';
import { dailyNoteConfig, dailyNotePath, ensureDailyNote } from './dailyNote';
import { DateModal } from './dateModal';
import { addDays, diaryDay, resolveZone } from './days';
import { PreviewModal, PreviewOptions } from './previewModal';
import { RenderOptions, applyBlock, extractBlock, fingerprint, renderBlock, resolveQuotes } from './render';
import { sampleDrafts } from './sample';
import { Scheduler } from './scheduler';
import { CONSENT_VERSION, DEFAULT_SETTINGS, SaidTodaySettingTab, SaidTodaySettings, mergeSettings, migrateSettings } from './settings';
import { FileCache, FileRecord } from './sources/cache';
import { DayDraft } from './types';

/** Besides settings, only bookkeeping is stored: which days ran, and which days each log file covers. Never message text. */
export interface Progress {
	lastScheduledDay: string;
	lastWrittenDay: string;
	files: Record<string, FileRecord>;
	/** For each day written, a fingerprint of the section as written, to notice when you edited it since. */
	written: Record<string, string>;
}

interface Store {
	settings: SaidTodaySettings;
	progress: Progress;
}

const DEFAULT_PROGRESS: Progress = { lastScheduledDay: '', lastWrittenDay: '', files: {}, written: {} };
const WRITTEN_LIMIT = 120;
const FILE_CACHE_LIMIT = 4000;
/** The catch-up reads logs, so it waits this long after the layout is ready; startup itself reads nothing. */
export const STARTUP_DELAY_MS = 3_000;

export default class SaidTodayPlugin extends Plugin {
	settings: SaidTodaySettings = { ...DEFAULT_SETTINGS };
	progress: Progress = { ...DEFAULT_PROGRESS, files: {}, written: {} };
	private scheduler = new Scheduler(this);
	/** Days shown in a preview that is still open, so a catch-up and a manual run do not stack two previews of one day. */
	private previewing = new Set<string>();

	/** Whether any source may be read: consent given and at least one source turned on. */
	hasSourceOn(): boolean {
		const s = this.settings;
		return s.consentVersion >= CONSENT_VERSION && (s.claude.enabled || s.codex.enabled || s.chatgpt.enabled);
	}

	async onload(): Promise<void> {
		await this.loadStore();
		this.addSettingTab(new SaidTodaySettingTab(this));
		this.addCommand({ id: 'write-today', name: t('Write today', '写入今天的日记', '今日のデイリーノートに書き込む'), callback: () => void this.writeDays([this.today()]) });
		this.addCommand({ id: 'write-day', name: t('Write a chosen day', '选择日期写入日记', '日付を選んで書き込む'), callback: () => new DateModal(this.app, addDays(this.today(), -1), day => void this.writeDays([day])).open() });
		this.addCommand({ id: 'sample-preview', name: t('See a sample preview', '预览示例', 'サンプルをプレビュー'), callback: () => void this.showSample() });
		this.addCommand({ id: 'review-folders', name: t('Review folders read outside the vault', '查看读取的库外文件夹', '保管庫の外で読み取るフォルダを確認'), callback: () => new ConsentModal(this, null, () => undefined).open() });
		// Until a source is on there is nothing to run, so a first-time user gets one ribbon icon that opens the source list.
		// Vaults that already read a source load without it, as before.
		if (!this.hasSourceOn()) {
			this.addRibbonIcon('message-square', t('Said Today: choose what to read', 'Said Today：选择要读取的来源', 'Said Today：読み込み元を選ぶ'), () => {
				if (this.hasSourceOn()) void this.writeDays([this.today()]);
				else new ConsentModal(this, null, saved => { if (saved && this.hasSourceOn()) void this.writeDays([this.today()]); }).open();
			});
		}
		this.registerInterval(window.setInterval(() => void this.scheduler.check(), 60_000));
		this.app.workspace.onLayoutReady(() => {
			window.setTimeout(() => void this.scheduler.start().then(() => this.scheduler.check()), STARTUP_DELAY_MS);
		});
	}

	zone(): string {
		return resolveZone(this.settings.timeZone);
	}

	today(nowMs = Date.now()): string {
		return diaryDay(nowMs, this.zone(), this.settings.dayStartHour);
	}

	async loadStore(): Promise<void> {
		const raw = (await this.loadData()) as Partial<Store> | null;
		this.settings = mergeSettings(raw?.settings);
		const p = raw?.progress;
		this.progress = {
			lastScheduledDay: typeof p?.lastScheduledDay === 'string' ? p.lastScheduledDay : '',
			lastWrittenDay: typeof p?.lastWrittenDay === 'string' ? p.lastWrittenDay : '',
			files: p?.files && typeof p.files === 'object' ? p.files : {},
			written: p?.written && typeof p.written === 'object' ? p.written : {},
		};
		if (migrateSettings(this.settings, raw)) await this.saveStore();
	}

	async saveStore(): Promise<void> {
		const paths = Object.keys(this.progress.files);
		if (paths.length > FILE_CACHE_LIMIT) {
			paths.sort((a, b) => this.progress.files[a].mtime - this.progress.files[b].mtime);
			for (const p of paths.slice(0, paths.length - FILE_CACHE_LIMIT)) delete this.progress.files[p];
		}
		const days = Object.keys(this.progress.written).sort();
		for (const day of days.slice(0, Math.max(0, days.length - WRITTEN_LIMIT))) delete this.progress.written[day];
		await this.saveData({ settings: this.settings, progress: this.progress } satisfies Store);
	}

	saveSettings(): Promise<void> {
		return this.saveStore();
	}

	private fileCache(): FileCache {
		const files = this.progress.files;
		return { get: p => files[p], set: (p, record) => { files[p] = record; } };
	}

	/** Collects the days, previews them when that is on, and writes them into the daily notes. */
	async writeDays(days: string[]): Promise<void> {
		if (this.settings.consentVersion < CONSENT_VERSION) {
			new ConsentModal(this, null, saved => { if (saved) void this.writeDays(days); }).open();
			return;
		}
		if (!this.settings.claude.enabled && !this.settings.codex.enabled && !this.settings.chatgpt.enabled) {
			new Notice(t('Turn on at least one source in the plugin settings first.', '请先在插件设置中开启至少一个来源。', 'プラグイン設定で、読み込み元を少なくとも1つ有効にしてください。'));
			return;
		}
		if (this.settings.previewBeforeWrite) {
			const open = days.filter(d => this.previewing.has(d));
			if (open.length) {
				const dates = open.join(', ');
				new Notice(t(`The preview of ${dates} is already open.`, `${dates} 的预览已打开。`, `${dates} のプレビューはすでに開いています。`));
			}
			days = days.filter(d => !this.previewing.has(d));
			if (!days.length) return;
			for (const d of days) this.previewing.add(d);
		}
		const release = () => { for (const d of days) this.previewing.delete(d); };
		const notice = new Notice(days.length === 1
			? t(`Reading ${days[0]}…`, `正在读取 ${days[0]} 的记录…`, `${days[0]} の記録を読み込み中…`)
			: t(`Reading ${days.length} days…`, `正在读取 ${days.length} 天的记录…`, `${days.length} 日分の記録を読み込み中…`), 0);
		let drafts: DayDraft[];
		try {
			drafts = await collectDays(days, this.settings, this.fileCache());
		} catch (error) {
			notice.hide();
			release();
			const reason = error instanceof Error ? error.message : String(error);
			new Notice(t(`The logs could not be read: ${reason}`, `无法读取日志：${reason}`, `ログを読み込めませんでした：${reason}`));
			return;
		}
		notice.hide();
		let edited: string[];
		try {
			await this.saveStore();
			edited = await this.editedDays(drafts.map(d => d.day));
			if (this.settings.previewBeforeWrite) {
				new PreviewModal(this, drafts, { ...this.previewOptions(), edited, onWrite: d => this.writeDrafts(d), onClose: release }).open();
				return;
			}
		} catch (error) {
			// A preview that never opened would keep these days marked as open until Obsidian restarts.
			release();
			throw error;
		}
		// Without a preview there is no one to ask, so a section you changed by hand is left alone.
		if (edited.length) {
			const dates = edited.join(', ');
			new Notice(t(
				`Not written: ${dates}. You changed its Said today section since it was written; turn on Preview before writing to replace it.`,
				`已跳过 ${dates}。你改过日记里的 Said today 一节。如需替换，请开启“写入前预览”。`,
				`${dates} の「Said today」セクションには手動の変更があるため、書き込みをスキップしました。置き換えるには「書き込み前にプレビュー」を有効にしてください。`,
			));
		}
		const kept = drafts.filter(d => !edited.includes(d.day));
		if (kept.length) await this.writeDrafts(kept);
	}

	/** Days whose section in the note differs from what was last written there: edited by hand since. */
	async editedDays(days: string[]): Promise<string[]> {
		const cfg = dailyNoteConfig(this.app);
		const edited: string[] = [];
		for (const day of days) {
			const known = this.progress.written[day];
			if (!known) continue;
			const file = this.app.vault.getFileByPath(dailyNotePath(cfg, day));
			if (!file) continue;
			const block = extractBlock(await this.app.vault.cachedRead(file));
			if (block !== null && fingerprint(block) !== known) edited.push(day);
		}
		return edited;
	}

	/** Made-up logs bundled with the plugin, shown in the usual preview with no way to write. Needs no folder access. */
	async showSample(): Promise<void> {
		const drafts = await sampleDrafts(this.settings);
		new PreviewModal(this, drafts, this.previewOptions()).open();
	}

	/** The preview shows the section as the note will render it (without its heading), with the note's quotation marks. */
	previewOptions(): PreviewOptions {
		const options = this.renderOptions('');
		return { redactionOn: this.settings.redact, includeContext: this.settings.includeContext, quotes: options.quotes, render: draft => renderBlock(draft, options) };
	}

	/** Layout choices from the settings; the quotation marks follow the interface language when set to auto. */
	renderOptions(ownHeading: string): RenderOptions {
		const s = this.settings;
		return { ownHeading, includeContext: s.includeContext, maxPerDay: s.maxPerDay, layout: s.layout, folded: s.foldConversations, overview: s.dayIndex, countLine: s.overviewLine, quotes: resolveQuotes(s.quotes, getLanguage()) };
	}

	async writeDrafts(drafts: DayDraft[]): Promise<void> {
		const cfg = dailyNoteConfig(this.app);
		const heading = this.settings.heading.trim();
		const written: string[] = [];
		for (const draft of drafts) {
			const file = await ensureDailyNote(this.app, cfg, draft.day);
			const block = renderBlock(draft, this.renderOptions(heading ? '' : '## Said today'));
			await this.app.vault.process(file, text => applyBlock(text, block, heading));
			this.progress.written[draft.day] = fingerprint(block);
			written.push(file.path);
			if (draft.day > this.progress.lastWrittenDay) this.progress.lastWrittenDay = draft.day;
		}
		await this.saveStore();
		new Notice(written.length === 1
			? t(`Written to ${written[0]}`, `已写入 ${written[0]}`, `${written[0]} に書き込みました`)
			: t(`Written to ${written.length} notes`, `已写入 ${written.length} 篇日记`, `${written.length} 件のノートに書き込みました`));
	}
}

import { Notice, Plugin, getLanguage } from 'obsidian';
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

	async onload(): Promise<void> {
		await this.loadStore();
		this.addSettingTab(new SaidTodaySettingTab(this));
		this.addCommand({ id: 'write-today', name: 'Write today', callback: () => void this.writeDays([this.today()]) });
		this.addCommand({ id: 'write-day', name: 'Write a chosen day', callback: () => new DateModal(this.app, addDays(this.today(), -1), day => void this.writeDays([day])).open() });
		this.addCommand({ id: 'sample-preview', name: 'See a sample preview', callback: () => void this.showSample() });
		this.addCommand({ id: 'review-folders', name: 'Review folders read outside the vault', callback: () => new ConsentModal(this, null, () => undefined).open() });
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
			new Notice('Turn on at least one source in the plugin settings first.');
			return;
		}
		if (this.settings.previewBeforeWrite) {
			const open = days.filter(d => this.previewing.has(d));
			if (open.length) new Notice(`The preview of ${open.join(', ')} is already open.`);
			days = days.filter(d => !this.previewing.has(d));
			if (!days.length) return;
			for (const d of days) this.previewing.add(d);
		}
		const release = () => { for (const d of days) this.previewing.delete(d); };
		const notice = new Notice(`Reading ${days.length === 1 ? days[0] : `${days.length} days`}…`, 0);
		let drafts: DayDraft[];
		try {
			drafts = await collectDays(days, this.settings, this.fileCache());
		} catch (error) {
			notice.hide();
			release();
			new Notice(`The logs could not be read: ${error instanceof Error ? error.message : String(error)}`);
			return;
		}
		notice.hide();
		await this.saveStore();
		const edited = await this.editedDays(drafts.map(d => d.day));
		if (this.settings.previewBeforeWrite) {
			new PreviewModal(this, drafts, { ...this.previewOptions(), edited, onWrite: d => this.writeDrafts(d), onClose: release }).open();
			return;
		}
		// Without a preview there is no one to ask, so a section you changed by hand is left alone.
		if (edited.length) new Notice(`Not written: ${edited.join(', ')}. You changed its Said today section since it was written; turn on Preview before writing to replace it.`);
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
		new Notice(written.length === 1 ? `Written to ${written[0]}` : `Written to ${written.length} notes`);
	}
}

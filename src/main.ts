import { Notice, Plugin, getLanguage } from 'obsidian';
import { t } from './i18n';
import { collectDays } from './collect';
import { ConsentModal } from './consentModal';
import { dailyNoteConfig, dailyNotePath, ensureDailyNote } from './dailyNote';
import { readDataFile, setAside } from './dataFile';
import { DateModal } from './dateModal';
import { addDays, diaryDay, resolveZone } from './days';
import { PreviewModal, PreviewOptions } from './previewModal';
import { RenderOptions, applyBlock, extractBlock, fingerprint, isEmptyBlock, losesMessages, renderBlock, resolveQuotes, unread } from './render';
import { sampleDrafts } from './sample';
import { MAX_CATCH_UP_DAYS, OpenDay, Scheduler, awaitingPreview } from './scheduler';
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
	/** A scheduled day found in an open preview, and when: collected again once that preview closes unwritten. */
	retry?: { day: string; since: number };
	/** Automatic writes for this diary day wait for confirmation from the first-run icon. */
	firstPreviewDay?: string;
	/** Only present when more than one day is waiting for confirmation. */
	earlierPreviewDays?: string[];
	/** The last day that ran, until what was said after the run has been added. */
	open?: OpenDay;
	/** Days the schedule collected that wait in the status bar for you to open their preview. */
	ready?: string[];
	/** Days still to be collected: their run was cut short, or a source that is there could not be read. */
	pending?: string[];
	/** Days written from a preview with entries left out, and when they were read: the schedule asks before it writes them again. */
	trimmed?: Record<string, number>;
}

interface Store {
	settings: SaidTodaySettings;
	progress: Progress;
}

/** sectionsNow(): the day's note does not exist; its section is empty. */
const NO_NOTE = '\u0000no note';
const EMPTY_SECTION = '\u0000empty';

const DEFAULT_PROGRESS: Progress = { lastScheduledDay: '', lastWrittenDay: '', files: {}, written: {} };
const WRITTEN_LIMIT = 120;
const FILE_CACHE_LIMIT = 4000;
/** The catch-up reads logs, so it waits this long after the layout is ready; startup itself reads nothing. */
export const STARTUP_DELAY_MS = 3_000;

/** A source that is there but could not be read, or not whole. A folder that does not exist is for the settings to fix. */
const partlyRead = (draft: DayDraft): boolean => draft.reports.some(r => !!r.failed || r.status === 'error');

export default class SaidTodayPlugin extends Plugin {
	settings: SaidTodaySettings = { ...DEFAULT_SETTINGS };
	progress: Progress = { ...DEFAULT_PROGRESS, files: {}, written: {} };
	private scheduler = new Scheduler(this);
	/** Open previews by day. The value is true for a preview forced by the first-run icon. */
	private previewing = new Map<string, boolean>();
	/** When each day was last written from a preview this session; a scheduled retry leaves those alone. */
	private previewWrites = new Map<string, number>();
	/** Kept through the first preview so a cancelled preview can be opened again. */
	private firstRunIcon: HTMLElement | null = null;
	/** Shown only while days wait for a preview. */
	private statusBar: HTMLElement | null = null;
	private choosingSource = false;
	/** Turned off: a run still reading must not write or save any more. */
	private unloaded = false;
	/** data.json is there but could not be read: what is in memory is not what you had, and must not replace it unseen. */
	private dataUnreadable = false;
	/** The source dialog saved this day before its first read, so a failed read can undo just that hold. */
	private firstReadDay?: string;
	/** Redrawn whenever the folder page saves, wherever that page was opened from. */
	settingTab: SaidTodaySettingTab | null = null;

	previewOpen(day: string): boolean {
		return this.previewing.has(day);
	}

	firstPreviewOpen(day: string): boolean {
		return this.previewing.get(day) === true;
	}

	writtenInPreview(day: string, since: number): boolean {
		return (this.previewWrites.get(day) ?? -1) >= since;
	}

	/** Whether any source may be read: consent given and at least one source turned on. */
	hasSourceOn(): boolean {
		const s = this.settings;
		return s.consentVersion >= CONSENT_VERSION && (s.claude.enabled || s.codex.enabled || s.chatgpt.enabled);
	}

	async onload(): Promise<void> {
		this.register(() => { this.unloaded = true; });
		await this.loadStore();
		this.settingTab = new SaidTodaySettingTab(this);
		this.addSettingTab(this.settingTab);
		this.addCommand({ id: 'write-today', name: t('Write today', '写入今天的日记', '今日のデイリーノートに書き込む'), callback: () => void this.writeDays([this.today()]) });
		this.addCommand({ id: 'write-day', name: t('Write a chosen day', '选择日期写入日记', '日付を選んで書き込む'), callback: () => new DateModal(this.app, addDays(this.today(), -1), day => void this.writeDays([day])).open() });
		this.addCommand({ id: 'sample-preview', name: t('See a sample preview', '预览示例', 'サンプルをプレビュー'), callback: () => void this.showSample() });
		this.addCommand({ id: 'review-folders', name: t('Review folders read outside the vault', '查看读取的库外文件夹', '保管庫の外で読み取るフォルダを確認'), callback: () => new ConsentModal(this, null, () => undefined).open() });
		if (!this.hasSourceOn() || (this.progress.firstPreviewDay && awaitingPreview(this.progress, this.today()))) {
			this.firstRunIcon = this.addRibbonIcon('message-square', t('Said Today: choose what to read', 'Said Today：选择要读取的来源', 'Said Today：読み込み元を選ぶ'), () => {
				if (this.hasSourceOn()) return void this.writeDays([this.today()], true);
				// The dialog saves the source before its close callback starts the preview.
				this.choosingSource = true;
				new ConsentModal(this, null, saved => {
					this.choosingSource = false;
					if (saved && this.hasSourceOn()) void this.writeDays([this.today()], true);
				}).open();
			});
		}
		this.showReady();
		this.registerInterval(window.setInterval(() => void this.everyMinute(), 60_000));
		this.app.workspace.onLayoutReady(() => {
			if (this.unloaded) return;
			// Cleared on unload, so a plugin turned off in the first seconds reads and writes nothing afterwards.
			const timer = window.setTimeout(() => void this.scheduler.start().then(() => this.scheduler.check()), STARTUP_DELAY_MS);
			this.register(() => window.clearTimeout(timer));
		});
	}

	private async everyMinute(): Promise<void> {
		// Whole again, for example once a sync has finished.
		if (this.dataUnreadable) {
			await this.loadStore();
			if (!this.dataUnreadable) this.settingTab?.update();
		}
		await this.scheduler.check();
	}

	zone(): string {
		return resolveZone(this.settings.timeZone);
	}

	today(nowMs = Date.now()): string {
		return diaryDay(nowMs, this.zone(), this.settings.dayStartHour);
	}

	async loadStore(): Promise<void> {
		const read = await readDataFile(() => this.loadData(), false);
		if (read.state === 'unreadable' && !this.dataUnreadable) new Notice(t(
			'Said Today could not read its settings file (data.json), so its default settings are shown and nothing is collected. A copy of the file is kept before anything is saved over it.',
			'Said Today 读不出设置文件（data.json），暂时显示默认设置，也不会收集。覆盖它之前会先留一份副本。',
			'Said Today の設定ファイル（data.json）を読み込めないため、初期設定を表示し、収集を止めています。上書きする前にコピーを残します。',
		), 10000);
		this.dataUnreadable = read.state === 'unreadable';
		this.useStore(read.state === 'ok' ? read.data : null);
		if (read.state === 'ok' && migrateSettings(this.settings, read.data)) await this.saveStore();
	}

	private useStore(raw: Partial<Store> | null): void {
		this.settings = mergeSettings(raw?.settings);
		const p = raw?.progress;
		this.progress = {
			lastScheduledDay: typeof p?.lastScheduledDay === 'string' ? p.lastScheduledDay : '',
			lastWrittenDay: typeof p?.lastWrittenDay === 'string' ? p.lastWrittenDay : '',
			files: p?.files && typeof p.files === 'object' ? p.files : {},
			written: p?.written && typeof p.written === 'object' ? p.written : {},
			retry: p?.retry && typeof p.retry.day === 'string' && typeof p.retry.since === 'number' ? p.retry : undefined,
		};
		if (typeof p?.firstPreviewDay === 'string') this.progress.firstPreviewDay = p.firstPreviewDay;
		if (Array.isArray(p?.earlierPreviewDays)) this.progress.earlierPreviewDays = p.earlierPreviewDays.filter(day => typeof day === 'string');
		if (p?.open && typeof p.open.day === 'string' && typeof p.open.since === 'number') this.progress.open = p.open;
		if (Array.isArray(p?.ready)) this.progress.ready = p.ready.filter(day => typeof day === 'string');
		if (Array.isArray(p?.pending)) this.progress.pending = p.pending.filter(day => typeof day === 'string');
		if (p?.trimmed && typeof p.trimmed === 'object') this.progress.trimmed = p.trimmed;
	}

	/** Copies an unreadable data.json aside before the first save over it. Returns false when nothing may be saved. */
	private async mayOverwrite(): Promise<boolean> {
		const found = await setAside(this.app.vault.adapter, this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`, this.today());
		if (found.state === 'unreadable') {
			new Notice(t(
				'Not saved: the settings file of Said Today (data.json) can be neither read nor copied.',
				'没有保存：Said Today 的设置文件（data.json）既读不出，也无法复制。',
				'保存していません。Said Today の設定ファイル（data.json）を読み込むこともコピーすることもできません。',
			), 10000);
			return false;
		}
		this.dataUnreadable = false;
		if (found.state === 'ok') {
			this.useStore(found.data);
			this.settingTab?.update();
			new Notice(t(
				'The settings file of Said Today can be read again. Your saved settings are back; please make your last change once more.',
				'Said Today 的设置文件又能读取了，已恢复原来的设置。刚才的改动请再做一次。',
				'Said Today の設定ファイルを再び読み込めました。保存済みの設定に戻したので、直前の変更をもう一度行ってください。',
			), 10000);
			return false;
		}
		if (found.state === 'aside' && found.backup) new Notice(t(`The unreadable settings file was kept as ${found.backup}.`, `读不出的设置文件已另存为 ${found.backup}。`, `読み込めなかった設定ファイルを ${found.backup} として残しました。`), 10000);
		return true;
	}

	/** The quiet way to say that days are waiting for their preview: a line in the status bar, there until you act on it. */
	private showReady(): void {
		const p = this.progress;
		const oldest = addDays(this.today(), -MAX_CATCH_UP_DAYS);
		const days = p.ready?.filter(day => day >= oldest) ?? [];
		if (days.length) p.ready = days;
		else delete p.ready;
		if (!days.length) {
			this.statusBar?.remove();
			this.statusBar = null;
			return;
		}
		if (!this.statusBar) {
			this.statusBar = this.addStatusBarItem();
			this.statusBar.addClass('mod-clickable');
			this.statusBar.setAttribute('aria-label', t('Open the preview', '打开预览', 'プレビューを開く'));
			this.statusBar.setAttribute('data-tooltip-position', 'top');
			this.statusBar.addEventListener('click', () => void this.writeDays([...this.progress.ready ?? []], false, 'statusBar'));
		}
		this.statusBar.setText(days.length === 1
			? t(`Said Today: ${days[0]} to preview`, `Said Today：${days[0]} 待预览`, `Said Today：${days[0]} を確認`)
			: t(`Said Today: ${days.length} days to preview`, `Said Today：${days.length} 天待预览`, `Said Today：${days.length} 日分を確認`));
	}

	private addReady(days: string[]): void {
		this.progress.ready = Array.from(new Set([...this.progress.ready ?? [], ...days])).sort();
	}

	private dropPending(days: string[]): void {
		const p = this.progress;
		if (p.pending) p.pending = p.pending.filter(day => !days.includes(day));
		if (!p.pending?.length) delete p.pending;
	}

	/** Tries the pending days again; one whose section is written already waits until every source can be read. */
	async collectPending(): Promise<void> {
		const p = this.progress;
		const today = this.today();
		const oldest = addDays(today, -MAX_CATCH_UP_DAYS);
		this.dropPending(p.pending?.filter(day => day < oldest || day > today) ?? []);
		const days = p.pending?.filter(day => !awaitingPreview(p, day) && !this.previewing.has(day) && p.retry?.day !== day) ?? [];
		if (!days.length) return;
		let ready = days;
		if (!this.settings.previewBeforeWrite) {
			const drafts = await collectDays(days, this.settings, this.fileCache());
			ready = drafts.filter(d => !partlyRead(d) || !p.written[d.day]).map(d => d.day);
		}
		if (ready.length) await this.writeDays(ready, false, 'schedule');
	}

	private dropReady(days: string[]): void {
		if (this.progress.ready) this.progress.ready = this.progress.ready.filter(day => !days.includes(day));
	}

	/** The day has ended. A section you confirmed is offered again rather than rewritten: what you left out must stay out. */
	async finishDay(open: OpenDay): Promise<void> {
		if (this.progress.ready?.includes(open.day)) return;
		const [draft] = await collectDays([open.day], this.settings, this.fileCache());
		if ((draft.lastAt ?? 0) <= open.since) return;
		if (open.asked) this.addReady([open.day]);
		else await this.writeDays([open.day], false, 'schedule');
	}

	async saveStore(): Promise<void> {
		// A run that outlives the plugin would put back what was saved before it was turned on again.
		if (this.unloaded || (this.dataUnreadable && !await this.mayOverwrite())) return;
		this.showReady();
		// A source turned on in the settings: the first-run icon has done its job.
		if (this.firstRunIcon && this.hasSourceOn() && !awaitingPreview(this.progress, this.today())) {
			this.firstRunIcon.remove?.();
			this.firstRunIcon = null;
		}
		const paths = Object.keys(this.progress.files);
		if (paths.length > FILE_CACHE_LIMIT) {
			paths.sort((a, b) => this.progress.files[a].mtime - this.progress.files[b].mtime);
			for (const p of paths.slice(0, paths.length - FILE_CACHE_LIMIT)) delete this.progress.files[p];
		}
		const days = Object.keys(this.progress.written).sort();
		for (const day of days.slice(0, Math.max(0, days.length - WRITTEN_LIMIT))) delete this.progress.written[day];
		const oldest = addDays(this.today(), -MAX_CATCH_UP_DAYS - 1);
		for (const day of Object.keys(this.progress.trimmed ?? {})) if (day < oldest) delete this.progress.trimmed?.[day];
		await this.saveData({ settings: this.settings, progress: this.progress } satisfies Store);
	}

	saveSettings(): Promise<void> {
		if (this.choosingSource && this.hasSourceOn()) {
			const day = this.today();
			if (this.holdFirstPreview(day)) this.firstReadDay = day;
		}
		return this.saveStore();
	}

	/** Returns false if an earlier preview already protected this day. */
	private holdFirstPreview(day: string): boolean {
		const p = this.progress;
		if (awaitingPreview(p, day)) return false;
		if (p.firstPreviewDay) (p.earlierPreviewDays ??= []).push(p.firstPreviewDay);
		p.firstPreviewDay = day;
		return true;
	}

	private releaseFirstPreview(day: string): void {
		const p = this.progress;
		if (!awaitingPreview(p, day)) return;
		if (p.firstPreviewDay === day) {
			const previous = p.earlierPreviewDays?.pop();
			if (previous) p.firstPreviewDay = previous;
			else delete p.firstPreviewDay;
		} else if (p.earlierPreviewDays) p.earlierPreviewDays = p.earlierPreviewDays.filter(d => d !== day);
		if (!p.earlierPreviewDays?.length) delete p.earlierPreviewDays;
	}

	private fileCache(): FileCache {
		const files = this.progress.files;
		return { get: p => files[p], set: (p, record) => { files[p] = record; } };
	}

	/**
	 * Collects the days and writes them, through the preview when it is on (or `forcePreview`). Returns the days left
	 * out because a preview of them is already open, so the scheduler can try them again once it closes.
	 * The schedule opens nothing by itself: days that need you wait in the status bar, and a click there previews them.
	 */
	async writeDays(days: string[], forcePreview = false, from?: 'schedule' | 'statusBar'): Promise<string[]> {
		if (from === 'schedule' && (this.settings.previewBeforeWrite || this.settings.consentVersion < CONSENT_VERSION)) {
			this.addReady(days.filter(d => !this.previewing.has(d)));
			this.dropPending(days);
			await this.saveStore();
			return days.filter(d => this.previewing.has(d));
		}
		if (this.settings.consentVersion < CONSENT_VERSION) {
			new ConsentModal(this, null, saved => { if (saved) void this.writeDays(days, forcePreview, from); }).open();
			return [];
		}
		if (!this.hasSourceOn()) {
			new Notice(t('Turn on at least one source in the plugin settings first.', '请先在插件设置中开启至少一个来源。', 'プラグイン設定で、読み込み元を少なくとも1つ有効にしてください。'));
			return [];
		}
		if (from === 'schedule') {
			days = await this.askAboutTrimmed(days);
			if (!days.length) return [];
		}
		// Decided once: turning the setting off while the logs are read must not leave days marked as in a preview.
		const preview = forcePreview || from === 'statusBar' || this.settings.previewBeforeWrite;
		const open = days.filter(d => this.previewing.has(d));
		if (open.length) {
			const dates = open.join(', ');
			new Notice(t(`The preview of ${dates} is already open.`, `${dates} 的预览已打开。`, `${dates} のプレビューはすでに開いています。`));
			days = days.filter(d => !this.previewing.has(d));
			if (!days.length) return open;
		}
		if (preview) for (const d of days) this.previewing.set(d, forcePreview);
		const firstRead = forcePreview && (this.holdFirstPreview(days[0]) || this.firstReadDay === days[0]);
		if (forcePreview) this.firstReadDay = undefined;
		const release = () => { if (preview) for (const d of days) this.previewing.delete(d); };
		const notice = new Notice(days.length === 1
			? t(`Reading ${days[0]}…`, `正在读取 ${days[0]} 的记录…`, `${days[0]} の記録を読み込み中…`)
			: t(`Reading ${days.length} days…`, `正在读取 ${days.length} 天的记录…`, `${days.length} 日分の記録を読み込み中…`), 0);
		const readAt = Date.now();
		let drafts: DayDraft[];
		try {
			drafts = await collectDays(days, this.settings, this.fileCache());
		} catch (error) {
			notice.hide();
			release();
			if (firstRead) {
				this.releaseFirstPreview(days[0]);
				await this.saveStore();
			}
			const reason = error instanceof Error ? error.message : String(error);
			new Notice(t(`The logs could not be read: ${reason}`, `无法读取日志：${reason}`, `ログを読み込めませんでした：${reason}`));
			return open;
		}
		notice.hide();
		// Turned off meanwhile: left for the next time it is on.
		const stopped = [...open, ...days];
		if (this.unloaded) return stopped;
		let edited: string[];
		let seen: Record<string, string | null>;
		try {
			await this.saveStore();
			seen = await this.sectionsNow(drafts.map(d => d.day));
			edited = await this.editedDays(drafts.map(d => d.day), seen);
			if (this.unloaded) return stopped;
			if (preview) {
				let confirmed = false;
				const listed = new Map(drafts.map(d => [d.day, d.entries.length]));
				new PreviewModal(this, drafts, { ...this.previewOptions(), edited, onWrite: async d => {
					const done = await this.writeDrafts(d, seen);
					for (const day of done) {
						this.previewWrites.set(day, Date.now());
						this.releaseFirstPreview(day);
						const trimmed = d.some(x => x.day === day && x.entries.length < (listed.get(day) ?? 0));
						if (trimmed) (this.progress.trimmed ??= {})[day] = readAt;
						else delete this.progress.trimmed?.[day];
					}
					this.finishScheduledRun(done);
					this.settle(done, readAt, true);
					// Left open until its day was over and another had run: look for later words now, no check will.
					const over = done.find(day => day < this.today() && day === this.today(readAt) && this.progress.open?.day !== day);
					if (over) await this.finishDay({ day: over, since: readAt, asked: true }).catch(() => this.addReady([over]));
					await this.saveStore();
					confirmed = true;
				}, onClose: () => {
					release();
					// A cancelled first-run preview must not be followed by an unattended write.
					const settled = !confirmed && this.declined(days);
					if ((forcePreview && !confirmed && this.finishScheduledRun(days)) || settled) void this.saveStore();
				} }).open();
				return open;
			}
		} catch (error) {
			// A preview that never opened would keep these days marked as open until Obsidian restarts.
			release();
			throw error;
		}
		// Without a preview there is no one to ask, so a section that may hold your edits is left alone.
		if (edited.length) this.noticeSkipped(edited);
		// A source that could not be read, or whose export was left out, would drop its messages from a section already there: keep that section, unless
		// it holds nothing that would be lost.
		const unreadable: string[] = [];
		for (const d of drafts) {
			const sources = d.reports.filter(r => unread(r) || r.leftOut).map(r => r.source);
			if (!sources.length || seen[d.day] === null || seen[d.day] === NO_NOTE || seen[d.day] === EMPTY_SECTION) continue;
			const old = await this.sectionText(d.day);
			if (old === null || losesMessages(old, renderBlock(d, this.renderOptions('')), sources)) unreadable.push(d.day);
		}
		if (unreadable.length) new Notice(t(
			`Not written: ${unreadable.join(', ')}. A source was not read in full, so the section already there was kept rather than written without it.`,
			`已跳过 ${unreadable.join('、')}：有来源没有读全，保留了日记里原有的这一节。`,
			`${unreadable.join('、')} は書き込みませんでした。すべては読み込めなかった対象があるため、既存のセクションをそのままにしました。`,
		), 10000);
		const kept = drafts.filter(d => !edited.includes(d.day) && !unreadable.includes(d.day));
		const done = kept.length ? await this.writeDrafts(kept) : [];
		if (this.unloaded) return stopped;
		const before = JSON.stringify([this.progress.pending, this.progress.trimmed]);
		const settled = this.settle(done, readAt, false);
		for (const day of done) delete this.progress.trimmed?.[day];
		// Read without one of its sources: tried again on later days.
		const partly = drafts.filter(d => partlyRead(d) && !edited.includes(d.day)).map(d => d.day);
		this.dropPending(drafts.map(d => d.day).filter(day => !partly.includes(day)));
		if (from === 'schedule' && partly.length) this.progress.pending = Array.from(new Set([...this.progress.pending ?? [], ...partly])).sort();
		if (settled || before !== JSON.stringify([this.progress.pending, this.progress.trimmed])) await this.saveStore();
		return open;
	}

	/** Takes out the days you wrote with entries left out; with anything new said since, they wait in the status bar. */
	private async askAboutTrimmed(days: string[]): Promise<string[]> {
		const trimmed = this.progress.trimmed ?? {};
		const ask = days.filter(day => trimmed[day] !== undefined && !this.previewing.has(day));
		if (!ask.length) return days;
		const drafts = await collectDays(ask, this.settings, this.fileCache());
		if (this.unloaded) return days;
		this.addReady(drafts.filter(d => (d.lastAt ?? 0) > trimmed[d.day]).map(d => d.day));
		this.dropPending(ask);
		await this.saveStore();
		return days.filter(day => !ask.includes(day));
	}

	/** Resolve only the run that overlapped this preview, including the minute before the timer first checks. */
	private finishScheduledRun(days: string[]): boolean {
		const today = this.today();
		const retry = this.progress.retry;
		const pending = !!retry && days.includes(retry.day);
		const due = days.includes(today) && this.progress.lastScheduledDay < today && this.scheduler.pastRunTime();
		if (pending) this.progress.retry = undefined;
		if (due) this.progress.lastScheduledDay = today;
		return pending || due;
	}

	/** These days were written with everything said up to `readAt`. Returns whether that changed the progress. */
	private settle(days: string[], readAt: number, asked: boolean): boolean {
		const p = this.progress;
		const today = this.today();
		const waiting = !!p.ready?.some(day => days.includes(day));
		this.dropReady(days);
		if (asked) this.dropPending(days);
		// Its run may have been declined before; now that it is written, what comes later belongs in it too.
		const day = p.open && days.includes(p.open.day) ? p.open.day : days.includes(today) && p.lastScheduledDay === today ? today : undefined;
		if (day) p.open = { day, since: readAt, ...(asked || (p.open?.day === day && p.open.asked) ? { asked: true } : {}) };
		return waiting || !!day;
	}

	/** A preview closed without writing: its days are not offered again. Returns whether that changed the progress. */
	private declined(days: string[]): boolean {
		const p = this.progress;
		const offered = p.ready?.filter(day => days.includes(day)) ?? [];
		this.dropReady(days);
		this.dropPending(days);
		// A run that found this preview open is still to come (`retry`), and a section written before keeps its later words.
		const open = !!p.open && days.includes(p.open.day) && !p.open.asked && p.retry?.day !== p.open.day && (offered.includes(p.open.day) || this.settings.previewBeforeWrite);
		if (open) delete p.open;
		return !!offered.length || open;
	}

	/** The section now in a day's note; null when the note or the section does not exist. */
	async sectionText(day: string): Promise<string | null> {
		const file = this.app.vault.getFileByPath(dailyNotePath(dailyNoteConfig(this.app), day));
		return file && extractBlock(await this.app.vault.cachedRead(file));
	}

	/** The section now in each day's note, as a fingerprint; null where the note or the section does not exist. */
	async sectionsNow(days: string[]): Promise<Record<string, string | null>> {
		const cfg = dailyNoteConfig(this.app);
		const now: Record<string, string | null> = {};
		for (const day of days) {
			const file = this.app.vault.getFileByPath(dailyNotePath(cfg, day));
			if (!file) { now[day] = NO_NOTE; continue; }
			const block = extractBlock(await this.app.vault.cachedRead(file));
			// An empty section (markers alone, as a daily-note template may have them) holds nothing of yours.
			now[day] = block === null ? null : isEmptyBlock(block) ? EMPTY_SECTION : fingerprint(block);
		}
		return now;
	}

	/**
	 * Days whose section may hold your own edits: it differs from what was last written there, or it has no record
	 * (written by 0.3.0 or earlier, or so long ago that the record was dropped), so the plugin cannot tell.
	 */
	async editedDays(days: string[], now?: Record<string, string | null>): Promise<string[]> {
		const sections = now ?? await this.sectionsNow(days);
		return days.filter(day => {
			const now = sections[day];
			const known = this.progress.written[day];
			// The note itself was deleted after the plugin wrote to it: writing would make it again.
			if (now === NO_NOTE) return !!known;
			// Written by the plugin, then removed or emptied by you: writing would put it back.
			if (now === null || now === EMPTY_SECTION) return !!known && known !== EMPTY_SECTION;
			return now !== known;
		});
	}

	/** Made-up logs bundled with the plugin, shown in the usual preview with no way to write. Needs no folder access. */
	async showSample(): Promise<void> {
		const drafts = await sampleDrafts(this.settings);
		// The sample is not anyone's note: nothing in the vault is looked up for it.
		new PreviewModal(this, drafts, { ...this.previewOptions(), sourcePath: undefined }).open();
	}

	/** The preview shows the section as the note will render it (without its heading), with the note's quotation marks. */
	previewOptions(): PreviewOptions {
		// Exactly what writing renders, heading included, resolved against the day's note.
		const options = this.renderOptions(this.settings.heading.trim() ? '' : '## Said today');
		return { redactionOn: this.settings.redact, includeContext: this.settings.includeContext, quotes: options.quotes, named: options.overview, render: draft => renderBlock(draft, options), sourcePath: day => dailyNotePath(dailyNoteConfig(this.app), day) };
	}

	/** Layout choices from the settings; the quotation marks follow the interface language when set to auto. */
	renderOptions(ownHeading: string): RenderOptions {
		const s = this.settings;
		return { ownHeading, includeContext: s.includeContext, maxPerDay: s.maxPerDay, layout: s.layout, folded: s.foldConversations, overview: s.dayIndex, countLine: s.overviewLine, quotes: resolveQuotes(s.quotes, getLanguage()) };
	}

	/**
	 * Writes each day's section. Right before replacing it, the section in the note is checked again: it must be what
	 * the plugin last wrote, or what was there when the preview opened (`seen`, whose warning you accepted). A section
	 * changed in between is left alone and reported, so edits made while a preview is open are never lost.
	 */
	async writeDrafts(drafts: DayDraft[], seen?: Record<string, string | null>): Promise<string[]> {
		const cfg = dailyNoteConfig(this.app);
		const heading = this.settings.heading.trim();
		const written: string[] = [];
		const days: string[] = [];
		const skipped: string[] = [];
		for (const draft of drafts) {
			// Turned off during a run. A preview you confirm is still written.
			if (this.unloaded && !seen) break;
			const known = this.progress.written[draft.day];
			const shown = seen?.[draft.day];
			const exists = !!this.app.vault.getFileByPath(dailyNotePath(cfg, draft.day));
			// What the section may be now without holding anything of yours: what the preview showed (no note there meant
			// you chose to write it anew), or without a preview, what the plugin last wrote.
			const expected = shown === undefined ? known ?? null : shown === NO_NOTE ? null : shown;
			// The note was there when the preview opened, or holds a section the plugin wrote: gone now means you removed it.
			if (!exists && (shown === undefined ? !!known : shown !== NO_NOTE)) { skipped.push(draft.day); continue; }
			const file = await ensureDailyNote(this.app, cfg, draft.day);
			const block = renderBlock(draft, this.renderOptions(heading ? '' : '## Said today'));
			let changed = false;
			await this.app.vault.process(file, text => {
				const current = extractBlock(text);
				const now = current === null ? null : isEmptyBlock(current) ? EMPTY_SECTION : fingerprint(current);
				const removed = (now === null || now === EMPTY_SECTION) && expected !== null && expected !== now;
				const fine = now === null || now === expected || (now === EMPTY_SECTION && expected === null) || (shown === undefined && now === known);
				if (removed || !fine) {
					changed = true;
					return text;
				}
				return applyBlock(text, block, heading);
			});
			if (changed) { skipped.push(draft.day); continue; }
			this.progress.written[draft.day] = fingerprint(block);
			// Never persist a new fingerprint with a retry that would overwrite it on restart.
			if (this.progress.retry?.day === draft.day) this.progress.retry = undefined;
			written.push(file.path);
			days.push(draft.day);
			if (draft.day > this.progress.lastWrittenDay) this.progress.lastWrittenDay = draft.day;
		}
		// A preview saves once in onWrite, together with the day's scheduling decision.
		if (!seen) await this.saveStore();
		if (skipped.length) this.noticeSkipped(skipped, !!seen);
		if (!written.length) return days;
		new Notice(written.length === 1
			? t(`Written to ${written[0]}`, `已写入 ${written[0]}`, `${written[0]} に書き込みました`)
			: t(`Written to ${written.length} notes`, `已写入 ${written.length} 篇日记`, `${written.length} 件のノートに書き込みました`));
		return days;
	}

	/** Days left alone because their section may hold your own edits. */
	noticeSkipped(days: string[], fromPreview = this.settings.previewBeforeWrite): void {
		const dates = days.join(', ');
		if (fromPreview) {
			new Notice(t(
				`Not written: ${dates}. Its Said today section changed or was removed while the preview was open; run it again to see it first.`,
				`已跳过 ${dates}：预览打开期间，这一天日记里的 Said today 一节被改过或删掉了。再运行一次，可以先看到它。`,
				`${dates} は書き込みませんでした。プレビュー中に「Said today」セクションが変更または削除されました。もう一度実行すると、先に確認できます。`,
			), 10000);
			return;
		}
		new Notice(t(
			`Not written: ${dates}. Its Said today section may hold your own edits (changed since it was written, or written by an older version); turn on Preview before writing to replace it.`,
			`已跳过 ${dates}：这一天日记里的 Said today 一节可能有你自己的修改（写入后改过，或由旧版本写入）。如需替换，请开启“写入前预览”。`,
			`${dates} は書き込みませんでした。「Said today」セクションに手動の変更がある可能性があります（書き込み後の変更、または旧バージョンでの書き込み）。置き換えるには「書き込み前にプレビュー」を有効にしてください。`,
		), 10000);
	}
}

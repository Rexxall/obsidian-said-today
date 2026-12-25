import { addDays, clockMinutes, clockTime, daysBetween } from './days';

export const MAX_CATCH_UP_DAYS = 7;

/** What the scheduler needs from the plugin. */
export interface ScheduleHost {
	settings: { runTime: string; dayStartHour?: number; catchUpMissedDays: boolean; consentVersion: number; claude: { enabled: boolean }; codex: { enabled: boolean }; chatgpt: { enabled: boolean } };
	progress: { lastScheduledDay: string; retry?: { day: string; since: number }; firstPreviewDay?: string; earlierPreviewDays?: string[] };
	zone(): string;
	today(nowMs?: number): string;
	saveStore(): Promise<void>;
	/** Returns the days left out because a preview of them is already open. */
	writeDays(days: string[]): Promise<string[]>;
	/** Whether a preview of this day was written since `since` (when the run found it open): then that write stands. */
	writtenInPreview?(day: string, since: number): boolean;
	/** Whether a preview of this day is open right now. */
	previewOpen?(day: string): boolean;
	firstPreviewOpen?(day: string): boolean;
}

export function canRun(h: ScheduleHost): boolean {
	return h.settings.consentVersion > 0 && (h.settings.claude.enabled || h.settings.codex.enabled || h.settings.chatgpt.enabled);
}

/** The icon can be used again on a later day before the earlier one has been confirmed. */
export function awaitingPreview(p: ScheduleHost['progress'], day: string): boolean {
	return p.firstPreviewDay === day || !!p.earlierPreviewDays?.includes(day);
}

/** Days after the last scheduled one and before today, at most MAX_CATCH_UP_DAYS. */
export function missedDays(lastScheduledDay: string, today: string): string[] {
	if (!lastScheduledDay || lastScheduledDay >= today) return [];
	const yesterday = addDays(today, -1);
	const days = daysBetween(addDays(lastScheduledDay, 1), yesterday);
	return days.slice(-MAX_CATCH_UP_DAYS);
}

export class Scheduler {
	constructor(private host: ScheduleHost) {}

	/** On start: offer the days missed while Obsidian was closed. */
	async start(nowMs = Date.now()): Promise<void> {
		if (!canRun(this.host)) return;
		// A retry left over when Obsidian was closed: no preview is open now, so the day is collected.
		if (this.host.progress.retry) await this.retry();
		if (!this.host.settings.catchUpMissedDays) return;
		const today = this.host.today(nowMs);
		const passed = missedDays(this.host.progress.lastScheduledDay, today);
		if (!passed.length) return;
		// Days waiting for a preview count as passed too: once you confirm one by hand, no later start writes it again.
		const missed = passed.filter(day => !awaitingPreview(this.host.progress, day));
		this.host.progress.lastScheduledDay = addDays(today, -1);
		await this.host.saveStore();
		if (missed.length) await this.host.writeDays(missed);
	}

	/** Every minute: once the run time has passed, collect today once. */
	async check(nowMs = Date.now()): Promise<void> {
		if (!canRun(this.host)) return;
		if (this.host.progress.retry) await this.retry();
		const due = clockMinutes(this.host.settings.runTime);
		const now = clockMinutes(clockTime(nowMs, this.host.zone()));
		if (due === null || now === null || now < due) return;
		const today = this.host.today(nowMs);
		if (this.host.progress.lastScheduledDay >= today) return;
		this.host.progress.lastScheduledDay = today;
		// The first-run preview may close during the save. Never queue an automatic retry behind it.
		const firstPreview = this.host.firstPreviewOpen?.(today);
		await this.host.saveStore();
		if (firstPreview || this.host.firstPreviewOpen?.(today) || awaitingPreview(this.host.progress, today)) return;
		// Written from a preview since the run time (before this minute's check came round): that write stands.
		const dueAt = nowMs - (now - due) * 60_000 - (nowMs % 60_000);
		if (this.host.writtenInPreview?.(today, dueAt)) return;
		// A preview of today already open (opened by hand before the run time) would miss what you said since.
		if ((await this.host.writeDays([today])).includes(today)) {
			this.host.progress.retry = { day: today, since: nowMs };
			await this.host.saveStore();
		}
	}

	/** Whether the run time has passed today. */
	pastRunTime(nowMs = Date.now()): boolean {
		const due = clockMinutes(this.host.settings.runTime);
		const now = clockMinutes(clockTime(nowMs, this.host.zone()));
		if (due === null || now === null) return false;
		// Before the day starts (after midnight), the diary day is still yesterday's, whose run time has passed.
		const start = (this.host.settings.dayStartHour ?? 0) * 60;
		return now >= due || (now < start && due >= start);
	}

	/**
	 * A day the run found in an open preview. You wrote that preview since: it stands, and what you left out stays
	 * out. Closed without writing: collect again, whatever the time, and after a restart too.
	 */
	private async retry(): Promise<void> {
		const pending = this.host.progress.retry;
		if (!pending) return;
		// Its preview is still open: wait quietly, without a notice every minute.
		if (this.host.previewOpen?.(pending.day)) return;
		if (!awaitingPreview(this.host.progress, pending.day)
			&& !this.host.writtenInPreview?.(pending.day, pending.since)
			&& (await this.host.writeDays([pending.day])).includes(pending.day)) return;
		if (this.host.progress.retry !== pending) return;
		this.host.progress.retry = undefined;
		await this.host.saveStore();
	}
}

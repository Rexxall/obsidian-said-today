import { addDays, clockMinutes, clockTime, daysBetween } from './days';

export const MAX_CATCH_UP_DAYS = 7;

/** A day whose run is over but which is not: what you say until it ends is added then. */
export interface OpenDay {
	day: string;
	/** Everything said before this is in what was written, or was shown to you. */
	since: number;
	/** You confirmed its section in a preview, so it is not written again without asking. */
	asked?: boolean;
}

/** What the scheduler needs from the plugin. */
export interface ScheduleHost {
	settings: { runTime: string; dayStartHour?: number; catchUpMissedDays: boolean; consentVersion: number; claude: { enabled: boolean }; codex: { enabled: boolean }; chatgpt: { enabled: boolean } };
	progress: { lastScheduledDay: string; retry?: { day: string; since: number }; firstPreviewDay?: string; earlierPreviewDays?: string[]; open?: OpenDay; pending?: string[] };
	zone(): string;
	today(nowMs?: number): string;
	saveStore(): Promise<void>;
	/** Returns the days left out because a preview of them is already open. */
	writeDays(days: string[], forcePreview?: boolean, from?: 'schedule'): Promise<string[]>;
	/** A day has ended: adds what was said after `since`, if anything. */
	finishDay?(open: OpenDay): Promise<void>;
	/** Collects again the days in `progress.pending`: their run was cut short, or a source could not be read then. */
	collectPending?(): Promise<void>;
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

/** These days are being collected; they stay listed until that is done, so an interrupted run is not lost. */
function addPending(p: ScheduleHost['progress'], days: string[]): void {
	if (days.length) p.pending = Array.from(new Set([...p.pending ?? [], ...days])).sort();
}

export class Scheduler {
	/** Set once the layout is ready; until then the vault may not list every note. */
	private started = false;
	/** The day the pending ones were last tried on: once a day, and once after every start. */
	private pendingTried = '';

	constructor(private host: ScheduleHost) {}

	/** Minutes since the diary day began. A run time after midnight comes at the end of that day, not before it. */
	private elapsed(clock: number): number {
		return (clock - (this.host.settings.dayStartHour ?? 0) * 60 + 1440) % 1440;
	}

	/** Minutes since the run time of this diary day; negative before it, null when the run time is not a clock time. */
	private sinceDue(nowMs: number): number | null {
		const due = clockMinutes(this.host.settings.runTime);
		const now = clockMinutes(clockTime(nowMs, this.host.zone()));
		return due === null || now === null ? null : this.elapsed(now) - this.elapsed(due);
	}

	/** On start: the days missed while Obsidian was closed. */
	async start(nowMs = Date.now()): Promise<void> {
		this.started = true;
		if (!canRun(this.host)) return;
		// A retry left over when Obsidian was closed: no preview is open now, so the day is collected.
		if (this.host.progress.retry) await this.retry();
		await this.catchUp(nowMs);
	}

	/** The end of the last day that ran, and the days since that did not: Obsidian was closed, or the computer asleep. */
	private async catchUp(nowMs: number): Promise<void> {
		await this.finish(nowMs);
		const today = this.host.today(nowMs);
		if (this.pendingTried !== today) {
			this.pendingTried = today;
			await this.host.collectPending?.();
		}
		if (!this.host.settings.catchUpMissedDays) return;
		const passed = missedDays(this.host.progress.lastScheduledDay, today);
		if (!passed.length) return;
		// Days waiting for a preview count as passed too: once you confirm one by hand, no later start writes it again.
		const missed = passed.filter(day => !awaitingPreview(this.host.progress, day));
		this.host.progress.lastScheduledDay = addDays(today, -1);
		addPending(this.host.progress, missed);
		await this.host.saveStore();
		if (missed.length) await this.host.writeDays(missed, false, 'schedule');
	}

	/** Once the diary day that last ran has ended, adds what was said after its run. */
	private async finish(nowMs: number): Promise<void> {
		const open = this.host.progress.open;
		if (!open || open.day >= this.host.today(nowMs) || this.host.previewOpen?.(open.day)) return;
		// Taken off first: reading may outlast the minute until the next check.
		delete this.host.progress.open;
		if (!awaitingPreview(this.host.progress, open.day)) await this.host.finishDay?.(open);
		await this.host.saveStore();
	}

	/** Every minute: once the run time has passed, collect today once. */
	async check(nowMs = Date.now()): Promise<void> {
		if (!canRun(this.host)) return;
		if (this.host.progress.retry) await this.retry();
		if (this.started) await this.catchUp(nowMs);
		const late = this.sinceDue(nowMs);
		if (late === null || late < 0) return;
		const today = this.host.today(nowMs);
		if (this.host.progress.lastScheduledDay >= today) return;
		this.host.progress.lastScheduledDay = today;
		const dueAt = nowMs - late * 60_000 - (nowMs % 60_000);
		// Written from a preview since the run time (before this minute's check came round): that write stands.
		const written = !!this.host.writtenInPreview?.(today, dueAt);
		this.host.progress.open = written ? { day: today, since: dueAt, asked: true } : { day: today, since: nowMs };
		// The first-run preview may close during the save. Never queue an automatic retry behind it.
		const firstPreview = this.host.firstPreviewOpen?.(today);
		if (!written && !firstPreview && !awaitingPreview(this.host.progress, today)) addPending(this.host.progress, [today]);
		await this.host.saveStore();
		if (firstPreview || this.host.firstPreviewOpen?.(today) || awaitingPreview(this.host.progress, today)) return;
		if (written || this.host.writtenInPreview?.(today, dueAt)) return;
		// A preview of today already open (opened by hand before the run time) would miss what you said since.
		if ((await this.host.writeDays([today], false, 'schedule')).includes(today)) {
			this.host.progress.retry = { day: today, since: nowMs };
			await this.host.saveStore();
		}
	}

	/** Whether the run time has passed today. */
	pastRunTime(nowMs = Date.now()): boolean {
		return (this.sinceDue(nowMs) ?? -1) >= 0;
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
			&& (await this.host.writeDays([pending.day], false, 'schedule')).includes(pending.day)) return;
		if (this.host.progress.retry !== pending) return;
		this.host.progress.retry = undefined;
		await this.host.saveStore();
	}
}

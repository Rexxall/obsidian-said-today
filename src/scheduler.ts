import { addDays, clockMinutes, clockTime, daysBetween } from './days';

export const MAX_CATCH_UP_DAYS = 7;

/** What the scheduler needs from the plugin. */
export interface ScheduleHost {
	settings: { runTime: string; catchUpMissedDays: boolean; consentVersion: number; claude: { enabled: boolean }; codex: { enabled: boolean }; chatgpt: { enabled: boolean } };
	progress: { lastScheduledDay: string };
	zone(): string;
	today(nowMs?: number): string;
	saveStore(): Promise<void>;
	/** Returns the days left out because a preview of them is already open. */
	writeDays(days: string[]): Promise<string[]>;
	/** Whether a preview of this day was written since the run found it open: then that write stands. */
	writtenInPreview?(day: string): boolean;
}

export function canRun(h: ScheduleHost): boolean {
	return h.settings.consentVersion > 0 && (h.settings.claude.enabled || h.settings.codex.enabled || h.settings.chatgpt.enabled);
}

/** Days after the last scheduled one and before today, at most MAX_CATCH_UP_DAYS. */
export function missedDays(lastScheduledDay: string, today: string): string[] {
	if (!lastScheduledDay || lastScheduledDay >= today) return [];
	const yesterday = addDays(today, -1);
	const days = daysBetween(addDays(lastScheduledDay, 1), yesterday);
	return days.slice(-MAX_CATCH_UP_DAYS);
}

export class Scheduler {
	/** A day the run found already in an open preview, collected again once that preview is closed without writing. */
	private pending: string | null = null;

	constructor(private host: ScheduleHost) {}

	/** On start: offer the days missed while Obsidian was closed. */
	async start(nowMs = Date.now()): Promise<void> {
		if (!canRun(this.host) || !this.host.settings.catchUpMissedDays) return;
		const today = this.host.today(nowMs);
		const missed = missedDays(this.host.progress.lastScheduledDay, today);
		if (!missed.length) return;
		this.host.progress.lastScheduledDay = addDays(today, -1);
		await this.host.saveStore();
		await this.host.writeDays(missed);
	}

	/** Every minute: once the run time has passed, collect today once. */
	async check(nowMs = Date.now()): Promise<void> {
		if (!canRun(this.host)) return;
		if (this.pending) {
			const day = this.pending;
			// You wrote that preview yourself: what you left out stays out. Closed without writing: collect again,
			// whatever the time, so a preview left open past midnight does not lose the day.
			if (this.host.writtenInPreview?.(day)) this.pending = null;
			else if (!(await this.host.writeDays([day])).includes(day)) this.pending = null;
			return;
		}
		const due = clockMinutes(this.host.settings.runTime);
		const now = clockMinutes(clockTime(nowMs, this.host.zone()));
		if (due === null || now === null || now < due) return;
		const today = this.host.today(nowMs);
		if (this.host.progress.lastScheduledDay >= today) return;
		this.host.progress.lastScheduledDay = today;
		await this.host.saveStore();
		// A preview of today already open (opened by hand before the run time) would miss what you said since.
		if ((await this.host.writeDays([today])).includes(today)) this.pending = today;
	}
}

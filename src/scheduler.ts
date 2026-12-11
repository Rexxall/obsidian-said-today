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
		const due = clockMinutes(this.host.settings.runTime);
		const now = clockMinutes(clockTime(nowMs, this.host.zone()));
		if (due === null || now === null || now < due) return;
		const today = this.host.today(nowMs);
		const before = this.host.progress.lastScheduledDay;
		if (before >= today) return;
		this.host.progress.lastScheduledDay = today;
		await this.host.saveStore();
		// A preview of today already open (opened by hand before the run time) would miss what you said since:
		// try again on a later minute, once it is closed.
		const busy = await this.host.writeDays([today]);
		if (busy.includes(today)) {
			this.host.progress.lastScheduledDay = before;
			await this.host.saveStore();
		}
	}
}

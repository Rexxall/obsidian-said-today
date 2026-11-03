const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const CLOCK_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isValidZone(zone: string): boolean {
	if (!zone) return false;
	try {
		new Intl.DateTimeFormat('en-US', { timeZone: zone });
		return true;
	} catch {
		return false;
	}
}

/** The zone to use: the setting when valid, otherwise the system zone. */
export function resolveZone(setting: string): string {
	if (isValidZone(setting)) return setting;
	const system = Intl.DateTimeFormat().resolvedOptions().timeZone;
	return isValidZone(system) ? system : 'UTC';
}

interface Parts { year: number; month: number; day: number; hour: number; minute: number }

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(zone: string): Intl.DateTimeFormat {
	let f = formatters.get(zone);
	if (!f) {
		f = new Intl.DateTimeFormat('en-US', {
			timeZone: zone, hourCycle: 'h23',
			year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
		});
		formatters.set(zone, f);
	}
	return f;
}

export function zonedParts(ms: number, zone: string): Parts {
	const out: Parts = { year: 0, month: 0, day: 0, hour: 0, minute: 0 };
	for (const part of formatter(zone).formatToParts(new Date(ms))) {
		const value = Number(part.value);
		if (part.type === 'year') out.year = value;
		else if (part.type === 'month') out.month = value;
		else if (part.type === 'day') out.day = value;
		else if (part.type === 'hour') out.hour = value % 24;
		else if (part.type === 'minute') out.minute = value;
	}
	return out;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Which diary day a moment belongs to. Hours before `dayStartHour` count as the previous day. */
export function diaryDay(ms: number, zone: string, dayStartHour: number): string {
	const p = zonedParts(ms - dayStartHour * 3600_000, zone);
	return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

export function clockTime(ms: number, zone: string): string {
	const p = zonedParts(ms, zone);
	return `${pad(p.hour)}:${pad(p.minute)}`;
}

/** Epoch ms of a wall-clock moment in a zone. */
export function zonedToUtc(year: number, month: number, day: number, hour: number, minute: number, zone: string): number {
	let guess = Date.UTC(year, month - 1, day, hour, minute);
	for (let i = 0; i < 2; i++) {
		const p = zonedParts(guess, zone);
		const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
		guess += Date.UTC(year, month - 1, day, hour, minute) - asUtc;
	}
	return guess;
}

/** [start, end) of a diary day in epoch ms. */
export function dayRange(day: string, zone: string, dayStartHour: number): [number, number] {
	const m = DAY_RE.exec(day);
	if (!m) throw new Error(`Not a date: ${day}`);
	const start = zonedToUtc(Number(m[1]), Number(m[2]), Number(m[3]), dayStartHour, 0, zone);
	const next = addDays(day, 1);
	const n = DAY_RE.exec(next);
	const end = zonedToUtc(Number(n?.[1]), Number(n?.[2]), Number(n?.[3]), dayStartHour, 0, zone);
	return [start, end];
}

export function isValidDay(day: string): boolean {
	const m = DAY_RE.exec(day);
	if (!m) return false;
	const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
	return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

export function addDays(day: string, n: number): string {
	const m = DAY_RE.exec(day);
	if (!m) throw new Error(`Not a date: ${day}`);
	const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + n));
	return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** Every day from `from` to `to` inclusive, in order. */
export function daysBetween(from: string, to: string): string[] {
	const out: string[] = [];
	for (let d = from; d <= to && out.length < 400; d = addDays(d, 1)) out.push(d);
	return out;
}

export function isValidClock(text: string): boolean {
	return CLOCK_RE.test(text);
}

/** Minutes since midnight of "HH:mm"; null when malformed. */
export function clockMinutes(text: string): number | null {
	const m = CLOCK_RE.exec(text);
	return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** Parses an ISO timestamp; null when unreadable. */
export function parseIso(value: unknown): number | null {
	if (typeof value !== 'string' || !value) return null;
	const ms = Date.parse(value);
	return Number.isFinite(ms) ? ms : null;
}

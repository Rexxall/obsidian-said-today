/** Remembers, per log file, which diary days it contains, so unchanged files are not parsed again. No text is stored. */
export interface FileRecord {
	mtime: number;
	size: number;
	days: string[];
}

export interface FileCache {
	get(path: string): FileRecord | undefined;
	set(path: string, record: FileRecord): void;
}

export const NO_CACHE: FileCache = { get: () => undefined, set: () => undefined };

export function unchangedAndIrrelevant(record: FileRecord | undefined, mtime: number, size: number, days: Set<string>): boolean {
	if (!record || record.mtime !== mtime || record.size !== size) return false;
	return !record.days.some(d => days.has(d));
}

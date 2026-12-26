import { fs, os, path, readline } from './node';

export function homeDir(): string {
	return os.homedir();
}

/** `~` and `~/x` to the home folder; other paths unchanged. */
export function expandHome(p: string): string {
	const trimmed = (p || '').trim();
	if (trimmed === '~') return homeDir();
	if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) return path.join(homeDir(), trimmed.slice(2));
	return trimmed;
}

/** The home folder shown as `~` again, for settings and notes. */
export function shortenHome(p: string): string {
	const home = homeDir();
	return p.startsWith(home) ? `~${p.slice(home.length)}` : p;
}

/** Whether a failed read means the file or folder is not there, rather than there but not readable. */
function isAbsent(error: unknown): boolean {
	const code = (error as { code?: unknown } | null)?.code;
	return code === 'ENOENT' || code === 'ENOTDIR';
}

/** `onUnreadable` hears of something that exists but cannot be read: that is not the same as nothing there. */
export function statOrNull(p: string, onUnreadable?: () => void): { isDirectory: boolean; isFile: boolean; mtime: number; size: number } | null {
	try {
		const s = fs.statSync(p);
		return { isDirectory: s.isDirectory(), isFile: s.isFile(), mtime: s.mtimeMs, size: s.size };
	} catch (error) {
		if (!isAbsent(error)) onUnreadable?.();
		return null;
	}
}

export function isDirectory(p: string, onUnreadable?: () => void): boolean {
	return !!statOrNull(p, onUnreadable)?.isDirectory;
}

export function isFile(p: string, onUnreadable?: () => void): boolean {
	return !!statOrNull(p, onUnreadable)?.isFile;
}

export function listDir(p: string, onUnreadable?: () => void): string[] {
	try {
		return fs.readdirSync(p);
	} catch (error) {
		if (!isAbsent(error)) onUnreadable?.();
		return [];
	}
}

export function readFileBytes(p: string): Uint8Array {
	return fs.readFileSync(p);
}

export function readFileText(p: string): string {
	return fs.readFileSync(p, 'utf8');
}

/** The first `length` bytes of a file. */
export function readFilePrefix(p: string, length: number): Uint8Array {
	return readFileRange(p, 0, length);
}

/** `length` bytes of a file from `position`; fewer at the end. */
export function readFileRange(p: string, position: number, length: number): Uint8Array {
	const fd = fs.openSync(p, 'r');
	try {
		const buf = new Uint8Array(length);
		const n = fs.readSync(fd, buf, 0, length, position);
		return buf.subarray(0, n);
	} finally {
		fs.closeSync(fd);
	}
}

/** Lets the window paint between files; setImmediate is not throttled when the window is hidden. */
export function yieldToUi(): Promise<void> {
	const w = window as unknown as { setImmediate?: (cb: () => void) => void };
	return new Promise(resolve => { if (w.setImmediate) w.setImmediate(resolve); else window.setTimeout(resolve, 0); });
}

export function bytesToText(bytes: Uint8Array): string {
	return new TextDecoder('utf-8').decode(bytes);
}

/** Streams a text file line by line, so large logs are not held in memory. From `start`, the line cut in half there is dropped. */
export async function* readLines(p: string, start = 0): AsyncGenerator<string> {
	const stream = fs.createReadStream(p, start > 0 ? { encoding: 'utf8', start } : { encoding: 'utf8' });
	const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
	let partial = start > 0;
	try {
		for await (const line of rl) {
			if (partial) { partial = false; continue; }
			yield line;
		}
	} finally {
		rl.close();
		stream.destroy();
	}
}

export { path };

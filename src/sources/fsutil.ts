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

export function statOrNull(p: string): { isDirectory: boolean; isFile: boolean; mtime: number; size: number } | null {
	try {
		const s = fs.statSync(p);
		return { isDirectory: s.isDirectory(), isFile: s.isFile(), mtime: s.mtimeMs, size: s.size };
	} catch {
		return null;
	}
}

export function isDirectory(p: string): boolean {
	return !!statOrNull(p)?.isDirectory;
}

export function isFile(p: string): boolean {
	return !!statOrNull(p)?.isFile;
}

export function listDir(p: string): string[] {
	try {
		return fs.readdirSync(p);
	} catch {
		return [];
	}
}

export function readFileBytes(p: string): Uint8Array {
	return fs.readFileSync(p);
}

export function readFileText(p: string): string {
	return fs.readFileSync(p, 'utf8');
}

export function bytesToText(bytes: Uint8Array): string {
	return new TextDecoder('utf-8').decode(bytes);
}

/** Streams a text file line by line, so large logs are not held in memory. */
export async function* readLines(p: string): AsyncGenerator<string> {
	const stream = fs.createReadStream(p, { encoding: 'utf8' });
	const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
	try {
		for await (const line of rl) yield line;
	} finally {
		rl.close();
		stream.destroy();
	}
}

export { path };

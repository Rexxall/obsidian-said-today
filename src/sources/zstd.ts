import { bytesToText } from './fsutil';
import { fs, fzstd, zlib } from './node';

/** Node 22.15 and later ship zstd in `zlib`; older runtimes use the bundled pure-JS decoder (fzstd, MIT). */
export function zstdBackend(): 'node' | 'fzstd' {
	return typeof zlib.zstdDecompressSync === 'function' ? 'node' : 'fzstd';
}

export function zstdDecompress(input: Uint8Array, backend: 'node' | 'fzstd' = zstdBackend()): Uint8Array {
	if (backend === 'node' && zlib.zstdDecompressSync) return zlib.zstdDecompressSync(input);
	return fzstd.decompress(input);
}

export function zstdDecompressText(input: Uint8Array, backend?: 'node' | 'fzstd'): string {
	return bytesToText(zstdDecompress(input, backend));
}

/** Enough compressed input to finish the first zstd block (128 KiB raw) in almost every log. */
export const PEEK_BYTES = 262_144;

/**
 * Decodes only the start of a compressed log: the first block or two, from a prefix of the
 * input. Enough to read the first line and decide whether the file needs reading at all.
 * Null when the prefix cannot be decoded.
 */
export function zstdPeekText(input: Uint8Array, prefixBytes = PEEK_BYTES, backend: 'node' | 'fzstd' = zstdBackend()): string | null {
	if (input.length <= prefixBytes) return zstdDecompressText(input, backend);
	const head = input.subarray(0, prefixBytes);
	try {
		if (backend === 'node' && zlib.zstdDecompressSync) {
			return bytesToText(zlib.zstdDecompressSync(head, { finishFlush: zlib.constants?.ZSTD_e_continue ?? 0 }));
		}
		const chunks: Uint8Array[] = [];
		const stream = new fzstd.Decompress(chunk => { chunks.push(chunk); });
		stream.push(head, false);
		let size = 0;
		for (const c of chunks) size += c.length;
		const out = new Uint8Array(size);
		let at = 0;
		for (const c of chunks) { out.set(c, at); at += c.length; }
		return bytesToText(out);
	} catch {
		return null;
	}
}

/** Decompressed chunks of a .zst file as it is read: the built-in stream when there is one, else fzstd fed chunk by chunk. */
async function* zstdChunks(file: string, backend: 'node' | 'fzstd'): AsyncGenerator<Uint8Array> {
	const input = fs.createReadStream(file, { highWaterMark: 1 << 20 });
	try {
		if (backend === 'node' && zlib.createZstdDecompress) {
			const output = input.pipe(zlib.createZstdDecompress());
			try {
				for await (const chunk of output) yield chunk;
			} finally {
				output.destroy();
			}
			return;
		}
		const pending: Uint8Array[] = [];
		const stream = new fzstd.Decompress(chunk => { pending.push(chunk); });
		let held: Uint8Array | null = null;
		for await (const chunk of input) {
			// One chunk is held back so the last can be pushed as final.
			if (held) stream.push(held, false);
			held = chunk;
			while (pending.length) yield pending.shift() as Uint8Array;
		}
		stream.push(held ?? new Uint8Array(0), true);
		while (pending.length) yield pending.shift() as Uint8Array;
	} finally {
		input.destroy();
	}
}

/** The lines of a .zst text file, decoded as it is read so the whole file is never in memory at once. */
export async function* zstdLines(file: string, backend: 'node' | 'fzstd' = zstdBackend()): AsyncGenerator<string> {
	const decoder = new TextDecoder('utf-8');
	// Pieces of a line that spans chunks; joined once, so a long line is not copied again for every chunk.
	let parts: string[] = [];
	for await (const chunk of zstdChunks(file, backend)) {
		const text = decoder.decode(chunk, { stream: true });
		let start = 0;
		for (let nl = text.indexOf('\n'); nl !== -1; nl = text.indexOf('\n', start)) {
			parts.push(text.slice(start, nl));
			yield parts.join('');
			parts = [];
			start = nl + 1;
		}
		if (start < text.length) parts.push(text.slice(start));
	}
	parts.push(decoder.decode());
	const last = parts.join('');
	if (last) yield last;
}

import { bytesToText } from './fsutil';
import { fzstd, zlib } from './node';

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

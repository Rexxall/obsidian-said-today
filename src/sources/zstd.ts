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

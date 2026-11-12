// The community directory's scanner lints without Node's type definitions, so every Node module
// goes through these small typed facades: the rest of the code never touches an untyped value.
import * as fsModule from 'fs';
import * as fzstdModule from 'fzstd';
import * as osModule from 'os';
import * as pathModule from 'path';
import * as readlineModule from 'readline';
import * as zlibModule from 'zlib';

export interface Stats {
	isDirectory(): boolean;
	isFile(): boolean;
	mtimeMs: number;
	size: number;
}

export interface ReadStream {
	destroy(): void;
}

/** A byte stream read with `for await`. */
export interface ByteStream extends AsyncIterable<Uint8Array> {
	destroy(): void;
	pipe<T>(destination: T): T;
}

export interface Fs {
	statSync(p: string): Stats;
	fstatSync(fd: number): Stats;
	readdirSync(p: string): string[];
	readFileSync(p: string): Uint8Array;
	readFileSync(p: string, encoding: 'utf8'): string;
	openSync(p: string, flags: 'r'): number;
	readSync(fd: number, buffer: Uint8Array, offset: number, length: number, position: number): number;
	closeSync(fd: number): void;
	createReadStream(p: string, options: { encoding: 'utf8'; start?: number }): ReadStream;
	createReadStream(p: string, options?: { highWaterMark?: number }): ByteStream;
}

export interface Readline {
	createInterface(options: { input: ReadStream; crlfDelay: number }): AsyncIterable<string> & { close(): void };
}

export interface Os {
	homedir(): string;
}

export interface Path {
	join(...parts: string[]): string;
	basename(p: string): string;
	dirname(p: string): string;
}

export interface Zlib {
	inflateRawSync(input: Uint8Array): Uint8Array;
	zstdDecompressSync?: (input: Uint8Array, options?: { finishFlush?: number }) => Uint8Array;
	constants?: { ZSTD_e_continue?: number };
	createZstdDecompress?: () => ByteStream;
}

export interface Fzstd {
	decompress(input: Uint8Array): Uint8Array;
	Decompress: new (onData: (chunk: Uint8Array, final: boolean) => void) => { push(chunk: Uint8Array, final?: boolean): void };
}

export const fs = fsModule as unknown as Fs;
export const readline = readlineModule as unknown as Readline;
export const os = osModule as unknown as Os;
export const path = pathModule as unknown as Path;
export const zlib = zlibModule as unknown as Zlib;
export const fzstd = fzstdModule as unknown as Fzstd;

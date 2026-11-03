import { fs, zlib } from './node';

/** One file inside a ZIP archive. */
export interface ZipEntry {
	name: string;
	method: number;
	compressedSize: number;
	size: number;
	offset: number;
}

const EOCD = 0x06054b50;
const EOCD64_LOCATOR = 0x07064b50;
const EOCD64 = 0x06064b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

function readAt(fd: number, position: number, length: number): Uint8Array {
	const buf = new Uint8Array(length);
	let done = 0;
	while (done < length) {
		const n = fs.readSync(fd, buf, done, length - done, position + done);
		if (n <= 0) break;
		done += n;
	}
	return done === length ? buf : buf.subarray(0, done);
}

const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const u16 = (bytes: Uint8Array, at: number) => view(bytes).getUint16(at, true);
const u32 = (bytes: Uint8Array, at: number) => view(bytes).getUint32(at, true);
const u64 = (bytes: Uint8Array, at: number) => Number(view(bytes).getBigUint64(at, true));
const decoder = new TextDecoder('utf-8');

/** Lists the entries of a ZIP file (plain and ZIP64). Only the central directory is read. */
export function listZip(filePath: string): ZipEntry[] {
	const fd = fs.openSync(filePath, 'r');
	try {
		const fileSize = fs.fstatSync(fd).size;
		const tailLength = Math.min(fileSize, 65_557);
		const tail = readAt(fd, fileSize - tailLength, tailLength);
		let eocd = -1;
		for (let i = tail.length - 22; i >= 0; i--) {
			if (u32(tail, i) === EOCD) { eocd = i; break; }
		}
		if (eocd === -1) throw new Error('Not a ZIP file');
		let count = u16(tail, eocd + 10);
		let dirSize = u32(tail, eocd + 12);
		let dirOffset = u32(tail, eocd + 16);
		if (count === 0xffff || dirSize === 0xffffffff || dirOffset === 0xffffffff) {
			const loc = eocd - 20;
			if (loc >= 0 && u32(tail, loc) === EOCD64_LOCATOR) {
				const rec = readAt(fd, u64(tail, loc + 8), 56);
				if (rec.length === 56 && u32(rec, 0) === EOCD64) {
					count = u64(rec, 32);
					dirSize = u64(rec, 40);
					dirOffset = u64(rec, 48);
				}
			}
		}
		const dir = readAt(fd, dirOffset, dirSize);
		const entries: ZipEntry[] = [];
		let pos = 0;
		for (let i = 0; i < count && pos + 46 <= dir.length; i++) {
			if (u32(dir, pos) !== CENTRAL) break;
			const method = u16(dir, pos + 10);
			let compressedSize = u32(dir, pos + 20);
			let size = u32(dir, pos + 24);
			const nameLength = u16(dir, pos + 28);
			const extraLength = u16(dir, pos + 30);
			const commentLength = u16(dir, pos + 32);
			let offset = u32(dir, pos + 42);
			const name = decoder.decode(dir.subarray(pos + 46, pos + 46 + nameLength));
			let extraPos = pos + 46 + nameLength;
			const extraEnd = extraPos + extraLength;
			while (extraPos + 4 <= extraEnd) {
				const id = u16(dir, extraPos);
				const len = u16(dir, extraPos + 2);
				if (id === 0x0001) {
					let p = extraPos + 4;
					if (size === 0xffffffff && p + 8 <= extraEnd) { size = u64(dir, p); p += 8; }
					if (compressedSize === 0xffffffff && p + 8 <= extraEnd) { compressedSize = u64(dir, p); p += 8; }
					if (offset === 0xffffffff && p + 8 <= extraEnd) offset = u64(dir, p);
				}
				extraPos += 4 + len;
			}
			entries.push({ name, method, compressedSize, size, offset });
			pos = extraEnd + commentLength;
		}
		return entries;
	} finally {
		fs.closeSync(fd);
	}
}

/** Reads and inflates one entry. Supports stored (0) and deflate (8) entries. */
export function readZipEntry(filePath: string, entry: ZipEntry): Uint8Array {
	const fd = fs.openSync(filePath, 'r');
	try {
		const header = readAt(fd, entry.offset, 30);
		if (header.length < 30 || u32(header, 0) !== LOCAL) throw new Error(`Bad local header for ${entry.name}`);
		const dataStart = entry.offset + 30 + u16(header, 26) + u16(header, 28);
		const raw = readAt(fd, dataStart, entry.compressedSize);
		if (entry.method === 0) return raw;
		if (entry.method === 8) return zlib.inflateRawSync(raw);
		throw new Error(`Unsupported compression method ${entry.method} for ${entry.name}`);
	} finally {
		fs.closeSync(fd);
	}
}

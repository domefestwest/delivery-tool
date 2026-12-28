/**
 * zip.js: writes and reads "stored" (uncompressed) zip files of any size.
 *
 * Video does not shrink when zipped, so files are copied in as they are. Written
 * in Node because the tools built into Windows and older Macs fail or behave
 * differently above 2 to 4 GB. Large files use the standard zip64 fields.
 */
const fs = require('fs');
const crypto = require('crypto');
const zlib = require('zlib');
const { CancelledError } = require('./engine');

const CHUNK = 4 * 1024 * 1024;
const MAX32 = 0xffffffff;
const UTF8 = 0x0800;

function dosTime(d) {
  const y = Math.min(2107, Math.max(1980, d.getFullYear()));
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: ((y - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

function zip64Extra(values) {
  const b = Buffer.alloc(4 + values.length * 8);
  b.writeUInt16LE(1, 0); b.writeUInt16LE(values.length * 8, 2);
  values.forEach((v, i) => b.writeBigUInt64LE(BigInt(v), 4 + i * 8));
  return b;
}

function localHeader(e) {
  const big = e.size >= MAX32;
  const extra = big ? zip64Extra([e.size, e.size]) : Buffer.alloc(0);
  const h = Buffer.alloc(30);
  h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(big ? 45 : 20, 4); h.writeUInt16LE(UTF8, 6);
  h.writeUInt16LE(e.dos.time, 10); h.writeUInt16LE(e.dos.date, 12); h.writeUInt32LE(e.crc >>> 0, 14);
  h.writeUInt32LE(big ? MAX32 : e.size, 18); h.writeUInt32LE(big ? MAX32 : e.size, 22);
  h.writeUInt16LE(e.name.length, 26); h.writeUInt16LE(extra.length, 28);
  return Buffer.concat([h, e.name, extra]);
}

function centralHeader(e) {
  const bigSize = e.size >= MAX32;
  const bigOffset = e.offset >= MAX32;
  const values = [...(bigSize ? [e.size, e.size] : []), ...(bigOffset ? [e.offset] : [])];
  const extra = values.length ? zip64Extra(values) : Buffer.alloc(0);
  const h = Buffer.alloc(46);
  h.writeUInt32LE(0x02014b50, 0); h.writeUInt16LE((3 << 8) | 45, 4); h.writeUInt16LE(values.length ? 45 : 20, 6); h.writeUInt16LE(UTF8, 8);
  h.writeUInt16LE(e.dos.time, 12); h.writeUInt16LE(e.dos.date, 14); h.writeUInt32LE(e.crc >>> 0, 16);
  h.writeUInt32LE(bigSize ? MAX32 : e.size, 20); h.writeUInt32LE(bigSize ? MAX32 : e.size, 24);
  h.writeUInt16LE(e.name.length, 28); h.writeUInt16LE(extra.length, 30);
  h.writeUInt32LE(((0o100644 << 16) >>> 0), 38); h.writeUInt32LE(bigOffset ? MAX32 : e.offset, 42);
  return Buffer.concat([h, e.name, extra]);
}

function endRecords(entries, start, size) {
  const parts = [];
  if (start >= MAX32 || size >= MAX32 || entries >= 0xffff) {
    const z = Buffer.alloc(56);
    z.writeUInt32LE(0x06064b50, 0); z.writeBigUInt64LE(44n, 4); z.writeUInt16LE((3 << 8) | 45, 12); z.writeUInt16LE(45, 14);
    z.writeBigUInt64LE(BigInt(entries), 24); z.writeBigUInt64LE(BigInt(entries), 32);
    z.writeBigUInt64LE(BigInt(size), 40); z.writeBigUInt64LE(BigInt(start), 48);
    const loc = Buffer.alloc(20);
    loc.writeUInt32LE(0x07064b50, 0); loc.writeBigUInt64LE(BigInt(start + size), 8); loc.writeUInt32LE(1, 16);
    parts.push(z, loc);
  }
  const e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0);
  e.writeUInt16LE(Math.min(entries, 0xffff), 8); e.writeUInt16LE(Math.min(entries, 0xffff), 10);
  e.writeUInt32LE(Math.min(size, MAX32), 12); e.writeUInt32LE(Math.min(start, MAX32), 16);
  return Buffer.concat([...parts, e]);
}

class ZipWriter {
  static async create(file) {
    const z = new ZipWriter();
    z.fh = await fs.promises.open(file, 'wx'); // never overwrites
    z.pos = 0; z.entries = [];
    return z;
  }

  async write(buf, at = null) {
    let done = 0;
    const pos = at == null ? this.pos : at;
    while (done < buf.length) done += (await this.fh.write(buf, done, buf.length - done, pos + done)).bytesWritten;
    if (at == null) this.pos += buf.length;
  }

  /** Streams a file in. Returns { sha256, md5 }. Fails if the file changes while being read. */
  async addFile(name, file, { signal, onBytes } = {}) {
    const src = await fs.promises.open(file, 'r');
    try {
      const before = await src.stat();
      const e = { name: Buffer.from(name, 'utf8'), size: before.size, offset: this.pos, crc: 0, dos: dosTime(before.mtime) };
      await this.write(localHeader(e));
      const hash = crypto.createHash('sha256');
      const md5 = crypto.createHash('md5');
      const buf = Buffer.allocUnsafe(CHUNK);
      let read = 0;
      for (;;) {
        if (signal && signal.aborted) throw new CancelledError();
        const { bytesRead } = await src.read(buf, 0, CHUNK, read);
        if (!bytesRead) break;
        const part = buf.subarray(0, bytesRead);
        hash.update(part); md5.update(part); e.crc = zlib.crc32(part, e.crc);
        read += bytesRead;
        if (read > e.size) break;
        await this.write(part);
        if (onBytes) onBytes(bytesRead);
      }
      const after = await src.stat();
      if (read !== e.size || after.size !== before.size || after.mtimeMs !== before.mtimeMs) {
        throw new Error('A file changed while it was being packaged. Make sure nothing else is writing to it, then try again.');
      }
      await this.write(localHeader(e), e.offset); // now with the checksum
      this.entries.push(e);
      return { sha256: hash.digest('hex'), md5: md5.digest('hex') };
    } finally { await src.close(); }
  }

  async addBuffer(name, data) {
    const e = { name: Buffer.from(name, 'utf8'), size: data.length, offset: this.pos, crc: zlib.crc32(data), dos: dosTime(new Date()) };
    await this.write(Buffer.concat([localHeader(e), data]));
    this.entries.push(e);
  }

  async finish() {
    const start = this.pos;
    const dir = Buffer.concat(this.entries.map(centralHeader));
    await this.write(dir);
    await this.write(endRecords(this.entries.length, start, dir.length));
    await this.fh.sync();
    await this.close();
  }

  async close() { if (this.fh) { await this.fh.close(); this.fh = null; } }
}

async function readAt(fh, pos, len) {
  const b = Buffer.alloc(len);
  let done = 0;
  while (done < len) {
    const { bytesRead } = await fh.read(b, done, len - done, pos + done);
    if (!bytesRead) throw new Error('This zip file is incomplete.');
    done += bytesRead;
  }
  return b;
}

/** Lists the entries of a zip from its directory: [{ name, size, method, crc, offset }]. */
async function listZip(fh) {
  const { size } = await fh.stat();
  const tail = await readAt(fh, Math.max(0, size - 65557), Math.min(size, 65557));
  const at = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  if (at < 0) throw new Error('This zip file is incomplete. Please copy or download it again.');
  let count = tail.readUInt16LE(at + 10);
  let dirSize = tail.readUInt32LE(at + 12);
  let dirStart = tail.readUInt32LE(at + 16);
  if (at >= 20 && tail.readUInt32LE(at - 20) === 0x07064b50) {
    const z = await readAt(fh, Number(tail.readBigUInt64LE(at - 12)), 56);
    if (z.readUInt32LE(0) !== 0x06064b50) throw new Error('This zip file is damaged.');
    count = Number(z.readBigUInt64LE(32)); dirSize = Number(z.readBigUInt64LE(40)); dirStart = Number(z.readBigUInt64LE(48));
  }
  if (count > 10000 || dirSize > 16 * 1024 * 1024 || dirStart + dirSize > size) throw new Error('This zip file is damaged.');
  const d = await readAt(fh, dirStart, dirSize);
  const out = [];
  let p = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > d.length || d.readUInt32LE(p) !== 0x02014b50) throw new Error('This zip file is damaged.');
    const n = d.readUInt16LE(p + 28); const x = d.readUInt16LE(p + 30); const c = d.readUInt16LE(p + 32);
    const e = { method: d.readUInt16LE(p + 10), crc: d.readUInt32LE(p + 16), stored: d.readUInt32LE(p + 20), size: d.readUInt32LE(p + 24), offset: d.readUInt32LE(p + 42), name: d.toString('utf8', p + 46, p + 46 + n) };
    let q = p + 46 + n; const end = q + x;
    while (q + 4 <= end) {
      const id = d.readUInt16LE(q); const len = d.readUInt16LE(q + 2); let r = q + 4;
      if (id === 1) for (const k of ['size', 'stored', 'offset']) if (e[k] === MAX32 && r + 8 <= q + 4 + len) { e[k] = Number(d.readBigUInt64LE(r)); r += 8; }
      q += 4 + len;
    }
    out.push(e); p = end + c;
  }
  return out;
}

async function dataStart(fh, e) {
  const h = await readAt(fh, e.offset, 30);
  if (h.readUInt32LE(0) !== 0x04034b50) throw new Error('This zip file is damaged.');
  return e.offset + 30 + h.readUInt16LE(26) + h.readUInt16LE(28);
}

async function hashRange(fh, start, size, { signal, onBytes } = {}) {
  const hash = crypto.createHash('sha256');
  const md5 = crypto.createHash('md5');
  const buf = Buffer.allocUnsafe(CHUNK);
  let crc = 0; let done = 0;
  while (done < size) {
    if (signal && signal.aborted) throw new CancelledError();
    const { bytesRead } = await fh.read(buf, 0, Math.min(CHUNK, size - done), start + done);
    if (!bytesRead) throw new Error('The file ended too early. It is incomplete.');
    const part = buf.subarray(0, bytesRead);
    hash.update(part); md5.update(part); crc = zlib.crc32(part, crc); done += bytesRead;
    if (onBytes) onBytes(bytesRead);
  }
  return { sha256: hash.digest('hex'), md5: md5.digest('hex'), crc };
}

module.exports = { ZipWriter, listZip, dataStart, hashRange, readAt };

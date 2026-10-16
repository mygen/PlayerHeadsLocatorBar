// Minimal ZIP reader/writer so the whole site runs in the browser with no
// libraries. Writes stored (uncompressed) entries — the payload is almost all
// PNG, which is already compressed. Reads stored and deflated entries.

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});

export function crc32(data) {
  let c = 0xffffffff;
  for (const b of data) c = CRC_TABLE[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// files: { 'path/in/zip': Uint8Array }
export function zip(files) {
  const parts = [], central = [];
  let offset = 0, count = 0;
  for (const [name, data] of Object.entries(files)) {
    const path = encoder.encode(name), crc = crc32(data);

    const local = new Uint8Array(30), v = new DataView(local.buffer);
    v.setUint32(0, 0x04034b50, true);
    v.setUint16(4, 20, true);
    v.setUint16(6, 0x800, true); // UTF-8 names
    v.setUint32(14, crc, true);
    v.setUint32(18, data.length, true);
    v.setUint32(22, data.length, true);
    v.setUint16(26, path.length, true);
    parts.push(local, path, data);

    const cd = new Uint8Array(46), cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x800, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, path.length, true);
    cv.setUint32(42, offset, true);
    central.push(cd, path);

    offset += local.length + path.length + data.length;
    count++;
  }
  const centralSize = central.reduce((n, p) => n + p.length, 0);
  const end = new Uint8Array(22), ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, count, true);
  ev.setUint16(10, count, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end], { type: 'application/octet-stream' });
}

const MAX_ARCHIVE = 150 * 1024 * 1024;
const MAX_UNPACKED = 256 * 1024 * 1024;

async function inflate(packed, expectedSize) {
  if (typeof DecompressionStream === 'undefined') throw Error('Your browser is too old to open compressed add-ons. Update it and try again.');
  const reader = new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const chunks = [];
  let read = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    read += value.length;
    if (read > expectedSize) { await reader.cancel(); throw Error('The add-on archive is damaged.'); }
    chunks.push(value);
  }
  const out = new Uint8Array(read);
  let pos = 0;
  for (const c of chunks) { out.set(c, pos); pos += c.length; }
  return out;
}

// Returns Map<path, Uint8Array>. Rejects unsafe paths, encryption and ZIP64.
export async function unzip(buffer) {
  if (buffer.byteLength > MAX_ARCHIVE) throw Error('Choose an add-on smaller than 150 MB.');
  const bytes = new Uint8Array(buffer), view = new DataView(buffer);

  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50 && i + 22 + view.getUint16(i + 20, true) === bytes.length) { end = i; break; }
  }
  if (end < 0) throw Error("That file isn't a .mcaddon or ZIP.");
  if (view.getUint16(end + 4, true) || view.getUint16(end + 6, true)) throw Error('Multi-part ZIP files are not supported.');
  const count = view.getUint16(end + 10, true);
  if (count === 65535) throw Error('ZIP64 files are not supported.');

  const files = new Map();
  let cursor = view.getUint32(end + 16, true), total = 0;
  for (let i = 0; i < count; i++) {
    if (cursor + 46 > bytes.length || view.getUint32(cursor, true) !== 0x02014b50) throw Error('The add-on archive is damaged.');
    const flags = view.getUint16(cursor + 8, true);
    const method = view.getUint16(cursor + 10, true);
    const crc = view.getUint32(cursor + 16, true);
    const compressed = view.getUint32(cursor + 20, true);
    const size = view.getUint32(cursor + 24, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extra = view.getUint16(cursor + 30, true);
    const comment = view.getUint16(cursor + 32, true);
    const offset = view.getUint32(cursor + 42, true);
    const name = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLength)).replace(/\\/g, '/');
    cursor += 46 + nameLength + extra + comment;

    if (name.startsWith('/') || name.split('/').includes('..') || files.has(name)) throw Error('The add-on contains an unsafe or duplicate file path.');
    if (flags & 1) throw Error('Password-protected add-ons are not supported.');
    total += size;
    if (total > MAX_UNPACKED) throw Error('The unpacked add-on is larger than 256 MB.');
    if (name.endsWith('/')) continue;
    if (offset + 30 > bytes.length || view.getUint32(offset, true) !== 0x04034b50) throw Error('The add-on archive is damaged.');

    const start = offset + 30 + view.getUint16(offset + 26, true) + view.getUint16(offset + 28, true);
    if (start + compressed > bytes.length) throw Error('The add-on archive is truncated.');
    const packed = bytes.subarray(start, start + compressed);
    let data;
    if (method === 0) data = packed;
    else if (method === 8) data = await inflate(packed, size);
    else throw Error('The add-on uses an unsupported ZIP compression.');
    if (data.length !== size || crc32(data) !== crc) throw Error('The add-on archive is damaged.');
    files.set(name, data);
  }
  return files;
}

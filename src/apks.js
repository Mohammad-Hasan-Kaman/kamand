'use strict';
/**
 * Kamand - Google Play split-APK bundle (.apks) writer (6.2.0).
 *
 * A Play app that ships as a base APK plus config splits is only
 * installable as a set: the base alone refuses to install, and a
 * loose folder of parts asks the user to know that. Split
 * installers (SAI, APKMirror Installer) open ONE bundle file - a
 * plain ZIP of the APKs - and install the set in one tap. This
 * module writes that bundle after a Play download lands: stored
 * (uncompressed) entries, because APKs are already compressed
 * inside and recompressing them would only burn CPU; the entry
 * names are the part names the download landed under.
 *
 * Hand-rolled on purpose: the app carries no runtime dependencies,
 * and a stored-entry ZIP is a small, fully testable format. Every
 * entry carries its real CRC-32 and sizes in the local header (no
 * data descriptors - Java/Android ZIP readers, which the split
 * installers use, cannot stream stored entries without them), so
 * each part is read twice: once to checksum, once to copy, both
 * streamed so a multi-gigabyte game never blocks the main thread
 * or sits in memory. ZIP64 extra fields are written when a size
 * or offset passes 4 GiB.
 *
 * Node-only (main process / engine); never loaded by the renderer.
 */
const fs = require('fs');
const path = require('path');

/* CRC-32 (IEEE) table, built once. */
const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c;
  }
  return table;
})();

function crc32Update(crc, buf) {
  let c = crc ^ 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  }
  return (c ^ 0xFFFFFFFF) >>> 0;
}

/** Stream a file once: its CRC-32 and exact size. */
function crc32OfFile(file) {
  return new Promise((resolve, reject) => {
    let crc = 0;
    let size = 0;
    const rs = fs.createReadStream(file);
    rs.on('data', (chunk) => { crc = crc32Update(crc, chunk); size += chunk.length; });
    rs.on('error', reject);
    rs.on('end', () => resolve({ crc: crc >>> 0, size }));
  });
}

function dosDateTime(date) {
  const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  const year = Math.min(2107, Math.max(1980, d.getFullYear()));
  const dosDate = ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  const dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
  return { dosDate, dosTime };
}

const ZIP64_LIMIT = 0xFFFFFFFF;

function zip64Extra(values) {
  const buf = Buffer.alloc(4 + values.length * 8);
  buf.writeUInt16LE(0x0001, 0);
  buf.writeUInt16LE(values.length * 8, 2);
  values.forEach((v, i) => buf.writeBigUInt64LE(BigInt(v), 4 + i * 8));
  return buf;
}

/**
 * Local file header for one stored entry. Sizes ride in a ZIP64
 * extra field when either passes the 4 GiB limit.
 */
function localHeader(nameBuf, crc, size, mtime) {
  const big = size >= ZIP64_LIMIT;
  const extra = big ? zip64Extra([size, size]) : Buffer.alloc(0);
  const { dosDate, dosTime } = dosDateTime(mtime);
  const head = Buffer.alloc(30);
  head.writeUInt32LE(0x04034b50, 0);
  head.writeUInt16LE(big ? 45 : 20, 4); // version needed
  head.writeUInt16LE(0x0800, 6); // UTF-8 entry names
  head.writeUInt16LE(0, 8); // stored
  head.writeUInt16LE(dosTime, 10);
  head.writeUInt16LE(dosDate, 12);
  head.writeUInt32LE(crc >>> 0, 14);
  head.writeUInt32LE(big ? ZIP64_LIMIT : size, 18);
  head.writeUInt32LE(big ? ZIP64_LIMIT : size, 22);
  head.writeUInt16LE(nameBuf.length, 26);
  head.writeUInt16LE(extra.length, 28);
  return Buffer.concat([head, nameBuf, extra]);
}

/** Central directory record for one stored entry. */
function centralHeader(nameBuf, crc, size, offset, mtime) {
  const bigSize = size >= ZIP64_LIMIT;
  const bigOffset = offset >= ZIP64_LIMIT;
  const extraValues = [];
  if (bigSize) extraValues.push(size, size);
  if (bigOffset) extraValues.push(offset);
  const extra = extraValues.length ? zip64Extra(extraValues) : Buffer.alloc(0);
  const { dosDate, dosTime } = dosDateTime(mtime);
  const head = Buffer.alloc(46);
  head.writeUInt32LE(0x02014b50, 0);
  head.writeUInt16LE(45, 4); // version made by
  head.writeUInt16LE((bigSize || bigOffset) ? 45 : 20, 6); // version needed
  head.writeUInt16LE(0x0800, 8);
  head.writeUInt16LE(0, 10); // stored
  head.writeUInt16LE(dosTime, 12);
  head.writeUInt16LE(dosDate, 14);
  head.writeUInt32LE(crc >>> 0, 16);
  head.writeUInt32LE(bigSize ? ZIP64_LIMIT : size, 20);
  head.writeUInt32LE(bigSize ? ZIP64_LIMIT : size, 24);
  head.writeUInt16LE(nameBuf.length, 28);
  head.writeUInt16LE(extra.length, 30);
  head.writeUInt16LE(0, 32); // comment length
  head.writeUInt16LE(0, 34); // disk number start
  head.writeUInt16LE(0, 36); // internal attributes
  head.writeUInt32LE(0, 38); // external attributes
  head.writeUInt32LE(bigOffset ? ZIP64_LIMIT : offset, 42);
  return Buffer.concat([head, nameBuf, extra]);
}

/** End-of-central-directory records (ZIP64 pair first when needed). */
function endRecords(count, cdSize, cdOffset) {
  const big = count >= 0xFFFF || cdSize >= ZIP64_LIMIT || cdOffset >= ZIP64_LIMIT;
  const parts = [];
  if (big) {
    const z64 = Buffer.alloc(56);
    z64.writeUInt32LE(0x06064b50, 0);
    z64.writeBigUInt64LE(44n, 4); // record size after this field
    z64.writeUInt16LE(45, 12);
    z64.writeUInt16LE(45, 14);
    z64.writeUInt32LE(0, 16);
    z64.writeUInt32LE(0, 20);
    z64.writeBigUInt64LE(BigInt(count), 24);
    z64.writeBigUInt64LE(BigInt(count), 32);
    z64.writeBigUInt64LE(BigInt(cdSize), 40);
    z64.writeBigUInt64LE(BigInt(cdOffset), 48);
    const locator = Buffer.alloc(20);
    locator.writeUInt32LE(0x07064b50, 0);
    locator.writeUInt32LE(0, 4);
    locator.writeBigUInt64LE(BigInt(cdOffset + cdSize), 8);
    locator.writeUInt32LE(1, 16);
    parts.push(z64, locator);
  }
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(big && count >= 0xFFFF ? 0xFFFF : count, 8);
  eocd.writeUInt16LE(big && count >= 0xFFFF ? 0xFFFF : count, 10);
  eocd.writeUInt32LE(cdSize >= ZIP64_LIMIT ? ZIP64_LIMIT : cdSize, 12);
  eocd.writeUInt32LE(cdOffset >= ZIP64_LIMIT ? ZIP64_LIMIT : cdOffset, 16);
  eocd.writeUInt16LE(0, 20);
  parts.push(eocd);
  return Buffer.concat(parts);
}

function writeAll(ws, buf) {
  return new Promise((resolve, reject) => {
    if (ws.write(buf)) { resolve(); return; }
    const onDrain = () => { cleanup(); resolve(); };
    const onError = (e) => { cleanup(); reject(e); };
    const cleanup = () => { ws.off('drain', onDrain); ws.off('error', onError); };
    ws.once('drain', onDrain);
    ws.once('error', onError);
  });
}

async function copyFileInto(ws, file) {
  let copied = 0;
  for await (const chunk of fs.createReadStream(file)) {
    copied += chunk.length;
    await writeAll(ws, chunk);
  }
  return copied;
}

/**
 * Write entries [{ name, filePath }] as one .apks bundle at
 * outPath. Writes to a .part sibling first and renames, so a
 * crash or cancel never leaves a half bundle wearing the real
 * name. opts.isCanceled() is polled between entries.
 * Resolves { size, entries: [{ name, size, crc }] }.
 */
async function writeApksBundle(entries, outPath, opts) {
  const isCanceled = (opts && opts.isCanceled) || (() => false);
  const partPath = outPath + '.part';
  const prepared = [];
  for (const entry of entries) {
    if (isCanceled()) throw new Error('canceled');
    const stat = fs.statSync(entry.filePath);
    const { crc, size } = await crc32OfFile(entry.filePath);
    if (size !== stat.size) throw new Error('bundle-part-changed');
    prepared.push({
      name: String(entry.name),
      nameBuf: Buffer.from(String(entry.name), 'utf8'),
      filePath: entry.filePath,
      crc, size, mtime: stat.mtime, offset: 0,
    });
  }
  const ws = fs.createWriteStream(partPath);
  let offset = 0;
  try {
    for (const entry of prepared) {
      if (isCanceled()) throw new Error('canceled');
      entry.offset = offset;
      const head = localHeader(entry.nameBuf, entry.crc, entry.size, entry.mtime);
      await writeAll(ws, head);
      offset += head.length;
      const copied = await copyFileInto(ws, entry.filePath);
      if (copied !== entry.size) throw new Error('bundle-part-changed');
      offset += copied;
    }
    const cdOffset = offset;
    for (const entry of prepared) {
      const record = centralHeader(entry.nameBuf, entry.crc, entry.size, entry.offset, entry.mtime);
      await writeAll(ws, record);
      offset += record.length;
    }
    const tail = endRecords(prepared.length, offset - cdOffset, cdOffset);
    await writeAll(ws, tail);
    offset += tail.length;
    await new Promise((resolve, reject) => {
      ws.once('error', reject);
      ws.end(resolve);
    });
  } catch (e) {
    ws.destroy();
    try { fs.unlinkSync(partPath); } catch (_) { /* already gone */ }
    throw e;
  }
  fs.renameSync(partPath, outPath);
  return {
    size: offset,
    entries: prepared.map((e) => ({ name: e.name, size: e.size, crc: e.crc })),
  };
}

/**
 * Decide the bundle for one Play download's parts
 * ([{ name, size?, ... }] in install order). Only APK parts ride
 * the bundle; an OBB / asset file stays beside it, because split
 * installers do not carry OBBs. A single APK needs no bundle.
 * Returns { bundleName, apkParts, otherParts } or null.
 */
function planBundle(parts, pkg) {
  const list = Array.isArray(parts) ? parts.filter((p) => p && p.name) : [];
  const apkParts = list.filter((p) => /\.apk$/i.test(String(p.name)));
  if (apkParts.length < 2) return null;
  const otherParts = list.filter((p) => !/\.apk$/i.test(String(p.name)));
  const base = apkParts[0];
  const stem = String(base.name).replace(/\.apk$/i, '');
  const bundleName = (stem || String(pkg || 'app')) + '.apks';
  return { bundleName, apkParts, otherParts };
}

module.exports = {
  crc32Update, crc32OfFile, writeApksBundle, planBundle,
  localHeader, centralHeader, endRecords,
};

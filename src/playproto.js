'use strict';
/**
 * KamanTube - minimal Protocol Buffers wire decoder (pure).
 *
 * Google Play's FDFE endpoints speak protobuf with no published
 * schema the app can ship; the clients that speak it (Aurora's
 * GPlayApi, gplaydl, gpapi) all navigate by field number with a
 * small generic walker. This is that walker in JS: it decodes a
 * buffer into an ordered field list and offers the navigation
 * helpers the Play response parsers (src/gplay.js) are built on.
 *
 * A decoded field is { n, w, v }:
 *   w 0 (varint)  -> v is a BigInt (sizes and version codes pass
 *                    2^31, so plain numbers are not safe mid-parse)
 *   w 1 (64-bit)  -> v is a Buffer of 8 bytes
 *   w 2 (LEN)     -> v is a Buffer (a string, packed run or a
 *                    nested message - the caller decides)
 *   w 5 (32-bit)  -> v is a Buffer of 4 bytes
 *
 * Pure: no I/O, no globals beyond this module. Loaded by the unit
 * tests and the main process; the renderer never needs it.
 */

function readVarint(buf, pos) {
  let result = 0n;
  let shift = 0n;
  let p = pos;
  for (;;) {
    if (p >= buf.length) throw new Error('protobuf: truncated varint');
    const byte = buf[p++];
    result |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) break;
    shift += 7n;
    if (shift > 70n) throw new Error('protobuf: varint too long');
  }
  return { value: result, next: p };
}

/** Decode a whole buffer into its ordered field list. */
function decode(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input || []);
  const fields = [];
  let pos = 0;
  while (pos < buf.length) {
    const tag = readVarint(buf, pos);
    pos = tag.next;
    const n = Number(tag.value >> 3n);
    const w = Number(tag.value & 7n);
    if (n === 0) throw new Error('protobuf: field number 0');
    if (w === 0) {
      const v = readVarint(buf, pos);
      pos = v.next;
      fields.push({ n, w, v: v.value });
    } else if (w === 1) {
      if (pos + 8 > buf.length) throw new Error('protobuf: truncated 64-bit');
      fields.push({ n, w, v: buf.subarray(pos, pos + 8) });
      pos += 8;
    } else if (w === 2) {
      const len = readVarint(buf, pos);
      pos = len.next;
      const size = Number(len.value);
      if (size < 0 || pos + size > buf.length) throw new Error('protobuf: truncated field');
      fields.push({ n, w, v: buf.subarray(pos, pos + size) });
      pos += size;
    } else if (w === 5) {
      if (pos + 4 > buf.length) throw new Error('protobuf: truncated 32-bit');
      fields.push({ n, w, v: buf.subarray(pos, pos + 4) });
      pos += 4;
    } else {
      throw new Error(`protobuf: unsupported wire type ${w}`);
    }
  }
  return fields;
}

/** First field with number n (any wire type), or null. */
function first(fields, n) {
  for (const f of fields || []) if (f.n === n) return f;
  return null;
}

/** Every field with number n, in order. */
function all(fields, n) {
  return (fields || []).filter((f) => f.n === n);
}

/** Raw bytes of the first length-delimited field n, or null. */
function firstBytes(fields, n) {
  const f = first(fields, n);
  return f && f.w === 2 ? Buffer.from(f.v) : null;
}

/** Every length-delimited occurrence of field n, as Buffers. */
function allBytes(fields, n) {
  return all(fields, n).filter((f) => f.w === 2).map((f) => Buffer.from(f.v));
}

/** UTF-8 string of the first length-delimited field n ('' when absent). */
function firstString(fields, n) {
  const b = firstBytes(fields, n);
  return b ? b.toString('utf8') : '';
}

/** Number of the first varint field n (null when absent). */
function firstInt(fields, n) {
  const f = first(fields, n);
  if (!f || f.w !== 0) return null;
  return Number(f.v);
}

/** Float of the first 32-bit field n (null when absent). */
function firstFloat(fields, n) {
  const f = first(fields, n);
  if (!f || f.w !== 5) return null;
  return f.v.readFloatLE(0);
}

/**
 * Walk a nested path of length-delimited fields, e.g.
 * navigate(raw, 1, 2, 4) decodes raw, descends into field 1, then
 * 2, then 4, and returns the innermost field list ([] when any
 * step is missing).
 */
function navigate(input, ...path) {
  let data = Buffer.isBuffer(input) ? input : Buffer.from(input || []);
  try {
    for (const num of path) {
      const fields = decode(data);
      const sub = firstBytes(fields, num);
      if (sub === null) return [];
      data = sub;
    }
    return decode(data);
  } catch (_) {
    // Undecodable bytes are a miss, not a crash: the response
    // parsers turn "nothing found" into their own error codes.
    return [];
  }
}

/**
 * Every printable string of length >= minLen anywhere in the
 * buffer - the delivery parser's last-resort net (mirrors the
 * reference clients' tree walk when a response shape shifts).
 */
function extractStrings(input, minLen = 4) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input || []);
  const out = [];
  let cur = [];
  const flush = () => {
    if (cur.length >= minLen) out.push(Buffer.from(cur).toString('utf8'));
    cur = [];
  };
  for (const byte of buf) {
    if (byte >= 0x20 && byte < 0x7f) cur.push(byte);
    else flush();
  }
  flush();
  return out;
}

const protoApi = {
  decode, first, all, firstBytes, allBytes, firstString, firstInt, firstFloat,
  navigate, extractStrings,
};
if (typeof module !== 'undefined' && module.exports) module.exports = protoApi;

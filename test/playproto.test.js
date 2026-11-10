'use strict';
/**
 * Unit tests for src/playproto.js - the protobuf wire decoder the
 * Play FDFE parsers navigate with.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const P = require('../src/playproto');

/* Tiny encoder for building wire bytes in tests. */
function varint(n) {
  let v = BigInt(n);
  const out = [];
  do {
    let b = Number(v & 0x7fn);
    v >>= 7n;
    if (v > 0n) b |= 0x80;
    out.push(b);
  } while (v > 0n);
  return Buffer.from(out);
}
function tag(n, w) { return varint((BigInt(n) << 3n) | BigInt(w)); }
function intField(n, v) { return Buffer.concat([tag(n, 0), varint(v)]); }
function bytesField(n, b) { return Buffer.concat([tag(n, 2), varint(b.length), b]); }
function strField(n, s) { return bytesField(n, Buffer.from(s, 'utf8')); }
function fixed32Field(n, x) {
  const b = Buffer.alloc(4);
  b.writeFloatLE(x, 0);
  return Buffer.concat([tag(n, 5), b]);
}

test('decode: varint, string, nested and 32-bit fields keep order', () => {
  const inner = Buffer.concat([strField(1, 'in'), intField(2, 7)]);
  const buf = Buffer.concat([
    intField(1, 300), strField(2, 'hello'), bytesField(3, inner), fixed32Field(4, 4.5),
  ]);
  const fields = P.decode(buf);
  assert.equal(fields.length, 4);
  assert.equal(P.firstInt(fields, 1), 300);
  assert.equal(P.firstString(fields, 2), 'hello');
  assert.equal(P.firstFloat(fields, 4), 4.5);
  const nested = P.decode(P.firstBytes(fields, 3));
  assert.equal(P.firstString(nested, 1), 'in');
  assert.equal(P.firstInt(nested, 2), 7);
});

test('decode: large varints survive (sizes and ids beyond 2^31)', () => {
  const buf = intField(1, 5_500_000_000);
  assert.equal(P.firstInt(P.decode(buf), 1), 5_500_000_000);
});

test('decode: repeated fields are all returned by all/allBytes', () => {
  const buf = Buffer.concat([strField(5, 'a'), strField(5, 'b'), intField(5, 9)]);
  const fields = P.decode(buf);
  assert.deepEqual(P.allBytes(fields, 5).map((b) => b.toString()), ['a', 'b']);
  assert.equal(P.all(fields, 5).length, 3);
  assert.equal(P.firstString(fields, 5), 'a'); // first wins, like the reference parsers
});

test('navigate: walks nested length-delimited paths, [] on a miss', () => {
  const leaf = Buffer.concat([strField(9, 'leaf')]);
  const buf = bytesField(1, bytesField(2, bytesField(4, leaf)));
  const fields = P.navigate(buf, 1, 2, 4);
  assert.equal(P.firstString(fields, 9), 'leaf');
  assert.deepEqual(P.navigate(buf, 1, 7, 4), []);
  assert.deepEqual(P.navigate(Buffer.alloc(0), 1), []);
});

test('decode: malformed input throws instead of looping', () => {
  assert.throws(() => P.decode(Buffer.from([0x08])), /truncated/);
  assert.throws(() => P.decode(Buffer.from([0x0f, 0x00])), /wire type|field number/);
  assert.throws(() => P.decode(Buffer.from([0x12, 0x7f, 0x41])), /truncated/);
});

test('extractStrings: finds printable runs in binary noise', () => {
  const buf = Buffer.concat([
    Buffer.from([0x00, 0x01, 0xff]),
    Buffer.from('https://android.clients.google.com/market/download/x', 'utf8'),
    Buffer.from([0x00]),
    Buffer.from('ab', 'utf8'),
  ]);
  const strings = P.extractStrings(buf);
  assert.ok(strings.some((s) => s.includes('android.clients.google.com')));
  assert.ok(!strings.includes('ab')); // below the default minimum length
});

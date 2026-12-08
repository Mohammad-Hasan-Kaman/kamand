'use strict';
/**
 * Round 16, item 3 tests (v6.1.16): the queue row's
 * "downloaded / total" stops jumping mid-download.
 *
 * yt-dlp's per-part total estimate jumps (observed: 144.7 ->
 * 125.4 -> 94.5 -> 77.9 -> 81.8 MB, the final value correct),
 * so the denominator jumped with it. Keeping the plain
 * maximum is wrong the other way: HLS/DASH totals balloon
 * (12 -> 47 MB before settling at 6.18 for a 5.64 MB file),
 * and the max would keep the phantom peak (round 8, item 5).
 * The stabilizer holds the shown total until a lower one
 * repeats three lines running, then locks onto it; a rise
 * (a joining part) applies at once.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { createTotalStabilizer } = require('../src/yt');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const ytSrc = read('src/yt.js');

const feed = (s, seq) => seq.map((v) => s(v));

test('r16 item 3: the observed jump sequence holds 144.7 until 81.8 repeats three times', () => {
  const s = createTotalStabilizer();
  const out = feed(s, [144.7, 125.4, 94.5, 77.9, 81.8, 81.8, 81.8]);
  // The first line establishes the total; the five lines after
  // it hold 144.7 (125.4, 94.5 and 77.9 each appear once, the
  // first two 81.8s are only the first and second repeats), and
  // the third 81.8 locks the display onto the correct final
  // value. The denominator never jumps mid-download.
  assert.deepEqual(out, [144.7, 144.7, 144.7, 144.7, 144.7, 144.7, 81.8]);
  assert.equal(out.filter((v) => v === 144.7).length, 6, 'six lines show 144.7');
  assert.equal(out[out.length - 1], 81.8, 'the final value is the correct one');
});

test('r16 item 3: the HLS balloon locks onto the settled total, not the peak', () => {
  const s = createTotalStabilizer();
  const out = feed(s, [12, 47, 6.18, 6.18, 6.18]);
  assert.deepEqual(out, [12, 47, 47, 47, 6.18]);
  assert.equal(out[out.length - 1], 6.18, 'the 47 MB phantom peak is never the final total');
});

test('r16 item 3: a genuine rise applies at once and a one-off dip does not stick', () => {
  const s = createTotalStabilizer();
  // A joining part raises the total legitimately (video done,
  // audio joins: ~10.7 MB -> ~11.5 MB inside one bucket).
  assert.deepEqual(feed(s, [10.7, 11.5]), [10.7, 11.5]);
  // A single lower line, then a rise again: the dip never
  // shows, and the rise is not held back by the pending dip.
  const t = createTotalStabilizer();
  assert.deepEqual(feed(t, [100, 90, 110]), [100, 100, 110]);
  // Values within ±1% of each other count as the same value
  // for the three-repeat rule.
  const u = createTotalStabilizer();
  assert.deepEqual(feed(u, [100, 50.4, 50, 50.2]), [100, 100, 100, 50.2]);
});

test('r16 item 3: the run wires one stabilizer per run and derives pct from it', () => {
  assert.ok(ytSrc.includes('const totalStabilizer = createTotalStabilizer();'),
    'one stabilizer instance per run');
  assert.ok(ytSrc.includes('tot = totalStabilizer(tot);'),
    'pushProgress feeds the aggregate estimate through it');
  assert.ok(ytSrc.includes('shownPct = Math.min(99, Math.max(shownPct, (down / tot) * 100));'),
    'pct is computed from the stabilized total, after the stabilizer runs');
  assert.ok(ytSrc.includes('createTotalStabilizer'), 'the helper is exported for the unit test');
});

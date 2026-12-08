'use strict';
/**
 * Round 18, item 2 tests (v6.1.18): the total stabilizer's
 * ceiling is only as tight as the yt-dlp estimate it is
 * anchored to - and that estimate itself overshoots.
 *
 * Observed on the PC (round 17, human test item 2, Rick
 * Astley 1080p): the formats summed to ~122.3 MB against a
 * real 84.5 MB file, so the round-17 cap x 1.25 ceiling let
 * the shown total peak at 152.9 MB (1.81x real) - the clamp
 * worked, the anchor was loose. The sequence, MB:
 *   87.3 -> 152.9 -> 114.9 -> 107.3 -> 95.0 -> 97.2 ->
 *   99.3 -> 89.3 -> 84.3 -> 85.9
 * A rise of more than 25% over the shown total no longer
 * applies at once: it goes through the same pending/repeat
 * gate a dip needs (3 repeats inside ±10%). The one-off
 * 152.9 spike never confirms and never shows.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { createTotalStabilizer } = require('../src/yt');

const feed = (s, seq) => seq.map((v) => s(v));
// The observed round-17 sequence, MB; the real file is 84.5.
const RICK_ASTLEY = [87.3, 152.9, 114.9, 107.3, 95.0, 97.2, 99.3, 89.3, 84.3, 85.9];
const REAL = 84.5;
// Video ~119.0 MB + audio ~3.3 MB, as the renderer knew it.
const FORMAT_SUM = 122.3;

test('r18 item 2: the Rick Astley spike never shows; the peak is 1.18x real, not 1.81x', () => {
  const out = feed(createTotalStabilizer(FORMAT_SUM), RICK_ASTLEY);
  // Round 19, item 2 (updated): the first estimate no longer
  // shows at once - it needs three repeats like any other
  // unconfirmed value, so the first six lines show nothing
  // and the settled 99.3 locks on instead of the 87.3. The
  // 152.9 spike still never shows; the peak is lower than
  // before (99.3, 1.18x real) and the tail still settles.
  assert.deepEqual(out, [0, 0, 0, 0, 0, 0, 99.3, 99.3, 99.3, 85.9],
    'the 152.9 spike is held pending and never confirmed; the settled tail still locks on');
  assert.ok(Math.max(...out) <= REAL * 1.3, 'the shown peak stays within 1.3x the real total');
  assert.ok(Math.max(...out) < 152.9, 'the old 152.9 peak is gone');
  assert.equal(out[out.length - 1], 85.9, 'the display settles near the real total (85.9 vs 84.5)');
});

test('r18 item 2: a genuine big join still lands, after three repeats of the new total', () => {
  // Audio lands late on a small video: the total jumps ~50%.
  // It is real, so it repeats on every following progress
  // line - and confirms on the third one, a couple of lines
  // late instead of never.
  // Round 19, item 2 (updated): the baseline itself needs
  // three repeats first, so the first two lines show nothing;
  // the join still lands on its third repeat.
  assert.deepEqual(
    feed(createTotalStabilizer(100), [10.7, 10.7, 10.7, 16.0, 16.0, 16.0]),
    [0, 0, 10.7, 10.7, 10.7, 16.0],
    'a repeated big rise is a real join, not a spike');
});

test('r18 item 2: a small rise still applies at once - an ordinary join is not delayed', () => {
  // Round 19, item 2 (updated): a two-line feed never
  // confirms a baseline, so nothing shows yet; with one more
  // repeat the baseline confirms and the small rise still
  // applies at once.
  assert.deepEqual(
    feed(createTotalStabilizer(100), [10.7, 10.7, 10.7, 11.5]),
    [0, 0, 10.7, 11.5], 'a rise inside 25% is a joining part');
  assert.deepEqual(
    feed(createTotalStabilizer(100), [100, 90, 110]),
    [0, 0, 110], 'a rise of 10% over the shown total still lands');
});

test('r18 item 2: a one-off spike followed by the old value never shows', () => {
  // Round 19, item 2 (updated): the returning value itself
  // needs three repeats, so it lands on the fifth line; the
  // spike still never shows.
  assert.deepEqual(
    feed(createTotalStabilizer(1000), [50, 90, 50, 50, 50]),
    [0, 0, 0, 0, 50], 'the spike is held pending, then discarded by the returning value');
});

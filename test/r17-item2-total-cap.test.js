'use strict';
/**
 * Round 17, item 2 tests (v6.1.17): the total stabilizer's
 * 3-repeat gate cannot hold a spike on its own.
 *
 * Round 16's gate failed because an inflated estimate repeats
 * on consecutive progress lines too: every fresh plateau
 * passed it. Observed on the PC (round 16, human test item 3):
 * 74.6 -> 109.0 -> 246.7 -> 341.3 -> 59.6 -> 44.2 -> 50.6 ->
 * 47.4 -> 49.4 MB for a 46.0 MB file - a 7.4x peak, where the
 * old gate showed 341.3. The fix separates a joining part
 * from same-part inflation with a ceiling: the selected
 * formats' size sum x 1.25 when the renderer knew it
 * (job.sizeCap), else 2x the first estimate. A rise inside
 * the ceiling still applies at once (a joining part); above
 * it the estimate is clamped. The repeat band widened from
 * ±1% to ±10% because the settled tail wobbles ~±10% line to
 * line, so the old band never locked onto the real total.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { createTotalStabilizer } = require('../src/yt');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const app = read('renderer/app.js');
const ytSrc = read('src/yt.js');

const feed = (s, seq) => seq.map((v) => s(v));
// The observed round-16 sequence, MB; the real file is 46.0.
const OBSERVED = [74.6, 109.0, 246.7, 341.3, 59.6, 44.2, 50.6, 47.4, 49.4];
const REAL = 46.0;

test('r17 item 2: the observed spike is capped at 1.25x the real total when the format sum is known', () => {
  const out = feed(createTotalStabilizer(REAL), OBSERVED);
  assert.equal(Math.max(...out), REAL * 1.25, 'the shown peak never passes the cap x 1.25');
  assert.ok(Math.max(...out) < 341.3 / 2, 'the old 341.3 peak is gone, not just shaved');
  assert.equal(out[out.length - 1], 49.4, 'the display settles near the real total (49.4 vs 46.0)');
  // Round 19, item 2 (updated): the first estimate no longer
  // shows at once, so the first two lines show nothing and the
  // capped 57.5 only appears once it confirms on its third
  // repeat. The peak and the settled tail are unchanged.
  assert.deepEqual(out, [0, 0, 57.5, 57.5, 57.5, 57.5, 57.5, 57.5, 49.4]);
});

test('r17 item 2: without a format sum the spike is still bounded at 2x the first estimate', () => {
  // Round 18, item 2 (updated): a big rise now needs
  // confirmation before it shows at all, so the 109.0/246.7/
  // 341.3 spike never confirms and never appears - the peak
  // is the first estimate itself, which is still inside the
  // old 2x bound (74.6 < 149.2). The tail still locks on.
  // Round 19, item 2 (updated): the first estimate no longer
  // shows at once either, so nothing unconfirmed ever shows
  // at all - the peak is now the settled total itself (49.4),
  // still inside the old 2x bound, and the tail still locks on.
  const out = feed(createTotalStabilizer(), OBSERVED);
  assert.equal(Math.max(...out), 49.4, 'nothing unconfirmed ever shows; the peak is the settled total itself');
  assert.ok(Math.max(...out) < 341.3 / 2, 'the 341.3 peak is gone here too');
  assert.equal(out[out.length - 1], 49.4, 'the wobbling tail still locks onto the settled total');
});

test('r17 item 2: a genuine joining part inside the cap still applies at once', () => {
  // Video done, audio joins: ~10.7 MB -> ~11.5 MB.
  // Round 19, item 2 (updated): a two-line feed never
  // confirms a baseline, so nothing shows yet; with one more
  // repeat the baseline confirms and the join still applies
  // at once.
  assert.deepEqual(feed(createTotalStabilizer(100), [10.7, 10.7, 10.7, 11.5]), [0, 0, 10.7, 11.5]);
  // A late join is not held back by the ceiling either.
  assert.deepEqual(feed(createTotalStabilizer(100), [10.7, 10.7, 10.7, 11.5, 11.5]), [0, 0, 10.7, 11.5, 11.5]);
  // A one-off dip still does not stick, and a rise inside the
  // ceiling still lands (110 is under the 100 x 1.25 cap) - on
  // its third repeat, since the baseline itself was never
  // confirmed before it.
  assert.deepEqual(feed(createTotalStabilizer(100), [100, 90, 110]), [0, 0, 110]);
});

test('r17 item 2: the ceiling is fixed by the first estimate and never ratchets up', () => {
  const s = createTotalStabilizer();
  // Without the fix, clamping to 2x the *shown* total would let
  // each clamped spike raise the ceiling for the next one.
  // Round 18, item 2 (updated): the 10 -> 19 jump is a big
  // rise (>25%), so it now waits for confirmation instead of
  // applying at once - it lands on its third repeat, and the
  // ceiling still stays 2x the first estimate (20), however
  // many plateaus climb.
  // Round 19, item 2 (updated): the 10 itself never shows
  // either - it never repeats before the 19 arrives - so the
  // first three lines show nothing and the 19 still lands on
  // its third repeat.
  const out = feed(s, [10, 19, 19, 19, 38, 38, 38, 76]);
  assert.deepEqual(out, [0, 0, 0, 19, 20, 20, 20, 20],
    'the first value never shows unconfirmed; the big rise confirms on its third repeat; the ceiling stays 2x the first estimate (20)');
});

test('r17 item 2: the renderer passes the selected formats size sum to the engine', () => {
  assert.ok(app.includes('const videoSizeCap = () => {'),
    'the preview computes the video size cap from the chosen row plus best audio');
  assert.ok(app.includes("sizeCap: videoSizeCap() || undefined"),
    'the video download carries the cap');
  assert.ok(app.includes("sizeCap: (info.audio && info.audio.size) || undefined"),
    'the audio-only download carries the audio size as its cap');
  assert.ok(app.includes('sizeCap: input.sizeCap || 0,'),
    'enqueue keeps the cap on the job');
  assert.ok(app.includes('sizeCap: j.sizeCap || undefined,'),
    'the pump passes the cap to the engine over IPC');
  assert.ok(ytSrc.includes('createTotalStabilizer(\n        job && job.sizeCap ? Number(job.sizeCap) / 1024 : 0);'),
    'the engine feeds the cap (bytes to KB) into the stabilizer');
  assert.ok(app.includes("if (!v) v = (quals[0] && quals[0].size) || 0;"),
    "'best' takes the top row's size, since it carries no row of its own");
});

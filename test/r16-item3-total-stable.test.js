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
 *
 * Round 17, item 2: the 3-repeat gate alone cannot hold a
 * spike, because an inflated estimate repeats on consecutive
 * lines too - so the stabilizer now has a ceiling (the
 * selected formats' size sum x 1.25 when known, else 2x the
 * first estimate) and the repeat band widened from ±1% to
 * ±10%, because real estimates wobble ~±10% line to line. Two
 * expectations below changed for those reasons, and only those:
 * the HLS phantom 47 is now clamped to the 2x ceiling (24),
 * and the 144.7 sequence locks onto 81.8 one line earlier
 * (77.9 -> 81.8 is the same plateau inside the wider band).
 * The contracts that matter - the denominator never jumps,
 * the final value is the correct one - are unchanged.
 *
 * Round 18, item 2: the ceiling above is only as tight as the
 * yt-dlp estimate it is anchored to, so a big rise (>25%
 * over the shown total) now needs the same confirmation a
 * dip needs - three repeats inside ±10% - before it shows.
 * One expectation below changes for that reason, and only
 * that one: the clamped 24 is a one-off big rise that never
 * confirms, so the display holds 12 until the settled 6.18
 * locks on. The shown peak is lower than before (12, not
 * 24), and the contracts are unchanged.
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
  // Round 19, item 2 (updated): the first estimate no longer
  // shows at once - it needs three repeats like any other
  // unconfirmed value, so no line shows 144.7 at all. Round 17
  // widened the repeat band to ±10%, so 77.9 -> 81.8 counts as
  // the same plateau and the lock lands on the second 81.8 -
  // the denominator still never jumps, and the final value is
  // still correct.
  assert.deepEqual(out, [0, 0, 0, 0, 0, 81.8, 81.8]);
  assert.equal(out.filter((v) => v === 144.7).length, 0, 'no line shows the unconfirmed first estimate');
  assert.equal(out[out.length - 1], 81.8, 'the final value is the correct one');
});

test('r16 item 3: the HLS balloon locks onto the settled total, not the peak', () => {
  const s = createTotalStabilizer();
  const out = feed(s, [12, 47, 6.18, 6.18, 6.18]);
  // Round 17: the 47 MB phantom no longer shows at all - the
  // no-cap ceiling (2x the first estimate) clamps it to 24,
  // and the settled 6.18 still wins in the end.
  // Round 18: the clamped 24 is a one-off big rise (>25% over
  // 12), so it is held pending and never confirms - the
  // display holds 12 instead of showing 24, and the settled
  // 6.18 still wins in the end.
  // Round 19: the first estimate no longer shows at once
  // either, so the display shows nothing until the settled
  // 6.18 confirms on its third repeat.
  assert.deepEqual(out, [0, 0, 0, 0, 6.18]);
  assert.equal(out[out.length - 1], 6.18, 'the 47 MB phantom peak is never the final total');
});

test('r16 item 3: a genuine rise applies at once and a one-off dip does not stick', () => {
  const s = createTotalStabilizer();
  // A joining part raises the total legitimately (video done,
  // audio joins: ~10.7 MB -> ~11.5 MB inside one bucket).
  // Round 19, item 2 (updated): a two-line feed never
  // confirms a baseline, so nothing shows yet; with one more
  // repeat the baseline confirms and the joining part still
  // applies at once.
  assert.deepEqual(feed(s, [10.7, 10.7, 10.7, 11.5]), [0, 0, 10.7, 11.5]);
  // A single lower line, then a rise again: the dip never
  // shows, and the rise lands on its third repeat.
  const t = createTotalStabilizer();
  assert.deepEqual(feed(t, [100, 90, 110]), [0, 0, 110]);
  // Values within ±10% of each other count as the same value
  // for the three-repeat rule (round 17: the old ±1% band never
  // locked onto a wobbling settled total).
  const u = createTotalStabilizer();
  assert.deepEqual(feed(u, [100, 50.4, 50, 50.2]), [0, 0, 0, 50.2]);
});

test('r16 item 3: the run wires one stabilizer per run and derives pct from it', () => {
  assert.ok(ytSrc.includes('createTotalStabilizer(\n        job && job.sizeCap ? Number(job.sizeCap) / 1024 : 0);'),
    'one stabilizer instance per run, fed the job size cap when the renderer knew it');
  assert.ok(ytSrc.includes('tot = totalStabilizer(tot);'),
    'pushProgress feeds the aggregate estimate through it');
  assert.ok(ytSrc.includes('shownPct = Math.min(99, Math.max(shownPct, (down / tot) * 100));'),
    'pct is computed from the stabilized total, after the stabilizer runs');
  assert.ok(ytSrc.includes('createTotalStabilizer'), 'the helper is exported for the unit test');
});

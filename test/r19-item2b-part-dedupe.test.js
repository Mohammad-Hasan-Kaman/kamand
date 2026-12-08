'use strict';
// Round 19, item 2 remainder (hunt #2): the Rick 480p total
// jumped to 30.9 MB (1.84x the real 17.6 MB file) at t=11.4 s,
// and the inflated audio estimate repeated 3 times, so the
// 3-repeat gate confirmed it. One cause sits in the parts
// aggregation itself: yt-dlp re-prints a Destination line when
// it restarts a file inside one run, so the same destination
// can hold two part slots - and the total summed both. The
// verifier already dedupes destinations the same way; the
// progress total now does too, latest slot per destination.
// (The per-part audio clamp the hunt suggested is not possible
// in the engine alone: the job carries only the video+audio
// size sum as sizeCap, never the audio size on its own. The
// item-11 sized-row fix tightens that sum instead - Rick 480p's
// cap falls from 25.3 MB to 17.5 MB, so its ceiling falls from
// 31.6 MB to 21.9 MB, 1.24x real at worst.)
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { sumPartTotals } = require('../src/yt');

test('item 2 remainder: a re-printed Destination counts once', () => {
  // Rick 480p shape: video part 14.3 MB, audio part 3.4 MB
  // whose Destination line printed 3 times (restarted file).
  const parts = [
    { finalKb: 14300, downKb: 14300 },
    { finalKb: 3400, downKb: 3400 },
    { finalKb: 3400, downKb: 3400 },
    { finalKb: 3400, downKb: 3400 },
  ];
  const dests = ['v.mp4', 'a.m4a', 'a.m4a', 'a.m4a'];
  assert.deepEqual(sumPartTotals(parts, dests), { tot: 17700, down: 17700 });
});

test('item 2 remainder: distinct destinations still sum', () => {
  const parts = [
    { finalKb: 14300, downKb: 7000 },
    { finalKb: 3400, downKb: 3400 },
  ];
  assert.deepEqual(
    sumPartTotals(parts, ['v.mp4', 'a.m4a']),
    { tot: 17700, down: 10400 });
});

test('item 2 remainder: the latest slot wins, and a dest-less slot counts', () => {
  // The restarted slot carries the newer estimate; the slot
  // from before any Destination line has no dest to dedupe by.
  const parts = [
    { finalKb: 100, downKb: 50 },
    { finalKb: 5000, downKb: 1000 },
    { finalKb: 9000, downKb: 4000 },
  ];
  assert.deepEqual(
    sumPartTotals(parts, [undefined, 'v.mp4', 'v.mp4']),
    { tot: 9100, down: 4050 });
  // Downloaded is clamped to its own part total.
  assert.deepEqual(
    sumPartTotals([{ finalKb: 100, downKb: 999 }], ['v.mp4']),
    { tot: 100, down: 100 });
});

'use strict';
// Round 19, item 2: the total's ceiling also applies to the
// FIRST estimate. The first value used to show at once, so a
// loose first line displayed unconfirmed: round 18, Rick
// Astley 720p, the feed was 43.7 MB against a real 30.0 MB
// file (1.53x), and the 43.7 showed before the settled 30.5
// ever arrived. The first value now needs the same evidence
// a dip or a big rise needs - three repeats inside ±10% -
// before it shows.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createTotalStabilizer } = require('../src/yt');

const feed = (stabilizer, seq) => seq.map((v) => stabilizer(v));

test('item 2: the round-18 Rick 720p first estimate never shows', () => {
  // Live feed, round 18: 43.7 -> 31.1 -> 29.9 -> 30.5 MB for a
  // real 30.0 MB file. The 43.7 spike never repeats (31.1
  // follows) and never shows; the settled 30.5 locks on
  // instead: peak 30.5 MB, 1.02x real (was 43.7 MB, 1.53x).
  assert.deepEqual(feed(createTotalStabilizer(), [43.7, 31.1, 29.9, 30.5]), [0, 0, 0, 30.5]);
  // Same feed with the format-size cap the app would have
  // attached (ceiling 43.75 MB): identical, the gate does the
  // work, not the cap.
  assert.deepEqual(feed(createTotalStabilizer(35), [43.7, 31.1, 29.9, 30.5]), [0, 0, 0, 30.5]);
});

test('item 2: a stable total still appears, three lines late', () => {
  // Golden Berry 360p, round 18: a single 9.5 MB value repeated
  // on every line. The total appears on the third line, at the
  // true value; the two lines before it show nothing (0).
  assert.deepEqual(feed(createTotalStabilizer(), [9.5, 9.5, 9.5]), [0, 0, 9.5]);
});

test('item 2: a download that ends early shows no total at all', () => {
  // Two progress lines and done: no value ever confirmed, so
  // the UI never shows a total - the download simply completes
  // without one, instead of flashing an unconfirmed number.
  assert.deepEqual(feed(createTotalStabilizer(), [10.7, 11.5]), [0, 0]);
});

test('item 2: the first value is gated, the joining-part rules are not', () => {
  // Once a baseline is confirmed, a small rise still applies
  // at once (round 16's join case, extended by one repeat so
  // the baseline can confirm first).
  assert.deepEqual(feed(createTotalStabilizer(), [10.7, 10.7, 10.7, 11.5]), [0, 0, 10.7, 11.5]);
  // A dip still never shows and the rise still lands.
  assert.deepEqual(feed(createTotalStabilizer(), [100, 90, 110]), [0, 0, 110]);
});

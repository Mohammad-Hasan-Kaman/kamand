'use strict';
/**
 * Round 25, Q25-3 (v6.1.27): the cross-kind pin merge in
 * mergeHistoryEntry had no time cap at all - a genuine
 * re-download 8 hours later was swallowed into the old entry
 * and left no record of its own. The pin halves now merge only
 * while the pin is still one ongoing download: within a 30
 * minute pin window of the existing entry, or while that entry
 * is still 'skipped' (its second half has not landed yet).
 * Once the entry records a completed pin ('done'), a later
 * cross-kind arrival is a fresh download with its own entry.
 *
 * The 30 minute window (not 120 s) keeps round 22, N3 intact:
 * pin 498's halves finished ~7 minutes apart, and a slow
 * second half must still merge.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const app = read('renderer/app.js');

function fnBody(src, startMarker, endMarker) {
  const start = src.indexOf(startMarker);
  assert.ok(start >= 0, `${startMarker} must exist`);
  const end = src.indexOf(endMarker, start);
  assert.ok(end > start, `${endMarker} must follow ${startMarker}`);
  return src.slice(start, end);
}

function reviveMerge() {
  const body = fnBody(app,
    'function mergeHistoryEntry(list, entry, nowMs) {',
    'function pushHistory(j) {');
  return eval(`(${body.trim().replace(/;$/, '')})`); // eslint-disable-line no-eval
}

const PIN_URL = 'https://www.pinterest.com/pin/498140408800084351/';
const HOUR = 3600000;

function entry(kind, status, when) {
  return {
    title: 'Pinterest video #498140408800084351', url: PIN_URL,
    platform: 'pinterest', status, when, kind,
  };
}

test('Q25-3: a genuine re-download 8 hours later is its own entry (the hunt repro)', () => {
  const merge = reviveMerge();
  const t0 = 1796754721000;
  let list = merge([], entry('video', 'done', t0), t0);
  list = merge(list, entry('image', 'skipped', t0 + 5000), t0 + 5000);
  assert.equal(list.length, 1, 'the pin halves merge into one entry');
  list = merge(list, entry('video', 'done', t0 + 8 * HOUR), t0 + 8 * HOUR);
  assert.equal(list.length, 2, 'the re-download 8 hours later is a second entry, not swallowed');
  assert.equal(list[0].status, 'done', 'the new entry records the re-download');
  assert.equal(list[0].when, t0 + 8 * HOUR, 'the new entry keeps the re-download time');
  assert.equal(list[0].kind, 'video', 'the new entry is the video half');
});

test('Q25-3: a re-fetch of the image 8 hours after a completed pin is its own entry', () => {
  const merge = reviveMerge();
  const t0 = 1796754721000;
  let list = merge([], entry('video', 'done', t0), t0);
  list = merge(list, entry('image', 'skipped', t0 + 5000), t0 + 5000);
  assert.equal(list.length, 1, 'the pin halves merge into one entry');
  list = merge(list, entry('image', 'skipped', t0 + 8 * HOUR), t0 + 8 * HOUR);
  assert.equal(list.length, 2, 'the later image re-fetch is not swallowed into the completed pin');
});

test('Q25-3 (N3 kept): image skipped, video done 7 minutes later still merges', () => {
  const merge = reviveMerge();
  const t0 = 1796754721000;
  let list = merge([], entry('image', 'skipped', t0), t0);
  list = merge(list, entry('video', 'done', t0 + 420000), t0 + 420000);
  assert.equal(list.length, 1, 'pin 498 stays one history entry, 7 minutes apart');
  assert.equal(list[0].status, 'done', 'the newer done overwrites the skip');
  assert.equal(list[0].when, t0 + 420000, 'the entry keeps the newer time');
});

test('Q25-3 (N3 kept, reverse order): video done, image skipped 7 minutes later still merges', () => {
  const merge = reviveMerge();
  const t0 = 1796754721000;
  let list = merge([], entry('video', 'done', t0), t0);
  list = merge(list, entry('image', 'skipped', t0 + 420000), t0 + 420000);
  assert.equal(list.length, 1, 'the halves merge whichever order they finish in, inside the pin window');
  assert.equal(list[0].status, 'done', 'done still outranks the later skip');
});

test('Q25-3: a long video finishing 2 hours after its image skipped still merges', () => {
  const merge = reviveMerge();
  const t0 = 1796754721000;
  let list = merge([], entry('image', 'skipped', t0), t0);
  list = merge(list, entry('video', 'done', t0 + 2 * HOUR), t0 + 2 * HOUR);
  assert.equal(list.length, 1, 'the pin is not done until its second half lands, however long the video takes');
  assert.equal(list[0].status, 'done', 'the video completion completes the pin');
});

test('Q25-3: the pin window ends - a cross-kind arrival 31 minutes after a done pin is separate', () => {
  const merge = reviveMerge();
  const t0 = 1796754721000;
  let list = merge([], entry('video', 'done', t0), t0);
  list = merge(list, entry('image', 'skipped', t0 + 31 * 60000), t0 + 31 * 60000);
  assert.equal(list.length, 2, '31 minutes after a completed pin, the image arrival is a fresh entry');
});

test('Q25-3: inside the pin window - a cross-kind arrival at 30 minutes still merges', () => {
  const merge = reviveMerge();
  const t0 = 1796754721000;
  let list = merge([], entry('video', 'done', t0), t0);
  list = merge(list, entry('image', 'skipped', t0 + 30 * 60000), t0 + 30 * 60000);
  assert.equal(list.length, 1, 'at the 30 minute edge the halves are still one download session');
});

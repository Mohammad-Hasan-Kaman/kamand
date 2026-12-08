'use strict';
// Round 19, item 20: "overall progress" lied. One skipped row
// (zero bytes moved) read "overall 100%"; one skipped row plus one
// 61% download read 80%. The old bar averaged per-row pct and
// counted a skipped row as 100% (round 14, item 1's rule).
// The bar is now byte-based over jobs with a known total - a
// finished job counts its whole total (its downloaded counter is
// video bytes only, per the hunt) - skipped rows are not counted
// at all, and the line hides when nothing measurable is running
// instead of claiming a percentage.
// Round 20, item 20 (updated): the round-19 rule still lied - an
// active row with no numbers yet was dropped from the denominator,
// so a skipped row plus a starting row read "overall 100%", and a
// row at 21/21 KB read 100% while still downloading. An active row
// with no total now counts as 0% of an unknown total, and the bar
// never reads 100% while any row is still active.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const appSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8');

test('item 20: the overall bar is byte-based, skipped excluded (round 20, item 20 updated)', () => {
  assert.ok(appSrc.includes("['downloading', 'merging', 'queued', 'paused', 'done'].includes(j.status))"),
    'updateOverall must count active and done jobs, skipped excluded');
  assert.ok(appSrc.includes("if (j.status === 'done') { doneBytes += j.totalKb || 0; totalBytes += j.totalKb || 0; continue; }"),
    'a finished job must count its whole total');
  assert.ok(appSrc.includes('doneBytes += Math.min(j.downloadedKb || 0, j.totalKb);'),
    'an active job must count its clamped bytes');
  assert.ok(appSrc.includes('let pct = totalBytes > 0 ? (doneBytes / totalBytes) * 100 : 0;'),
    'the percentage must be bytes over bytes, not a per-row average');
});

test('item 20: an active row never lets the bar read 100% (round 20, item 20)', () => {
  assert.ok(appSrc.includes('if (active) pct = Math.min(pct, 99);'),
    'the bar must cap at 99% while any row is still downloading, merging, queued or paused');
  assert.ok(appSrc.includes('let doneBytes = 0; let totalBytes = 0; let active = false;'),
    'the active flag must ride the same loop as the byte sums');
  // No totalKb gate on the filter: a row with no numbers yet is
  // counted (as 0% of an unknown total), not dropped.
  assert.ok(!appSrc.includes("['downloading', 'merging', 'queued', 'paused', 'done'].includes(j.status) && (j.totalKb > 0)"),
    'no totalKb gate may drop a number-less active row from the denominator');
});

test('item 20: the line hides when nothing measurable is running', () => {
  assert.ok(appSrc.includes('if (!counted.length) { wrap.hidden = true; return; }'),
    'updateOverall must hide the line when no counted job exists');
});

test('item 20: the old skipped-as-100% shapes are gone', () => {
  assert.ok(!appSrc.includes("['downloading', 'merging', 'queued', 'done', 'skipped'].includes(j.status)"),
    'no overall filter may include skipped');
  assert.ok(!appSrc.includes("(j.status === 'done' || j.status === 'skipped') ? 100 : j.pct || 0"),
    'no skipped-as-100% term may remain in the overall bar');
});

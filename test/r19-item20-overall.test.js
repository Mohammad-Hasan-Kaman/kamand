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
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const appSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8');

test('item 20: the overall bar is byte-based over jobs with a known total, skipped excluded', () => {
  assert.ok(appSrc.includes("['downloading', 'merging', 'queued', 'paused', 'done'].includes(j.status) && (j.totalKb > 0)"),
    'updateOverall must count only jobs with a known total, skipped excluded');
  assert.ok(appSrc.includes("doneBytes += j.status === 'done' ? j.totalKb : Math.min(j.downloadedKb || 0, j.totalKb);"),
    'a finished job must count its whole total, an active job its clamped bytes');
  assert.ok(appSrc.includes('const pct = totalBytes > 0 ? (doneBytes / totalBytes) * 100 : 0;'),
    'the percentage must be bytes over bytes, not a per-row average');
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

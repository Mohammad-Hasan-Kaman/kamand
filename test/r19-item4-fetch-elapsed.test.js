'use strict';
// Round 19, item 4 (ORIGINAL): a slow info fetch showed it is still
// loading by ticking the elapsed time onto the status line
// ("fetching info 0:01") and onto the cancel-row clock.
// Round 23-ui-timer, FIRST order (2026-12-09 ~07:11): remove the
// timer entirely - superseded within a minute.
// Round 23-ui-timer, CORRECTED order (owner, 2026-12-09 ~07:12):
// the timer STAYS - only its place was wrong. The round-19
// status-line ticker is removed because it put the time after /
// below the cancel button ("پشت دکمه لغو"); the timer now lives
// only in the cancel row's #detail-elapsed span, in the DOM
// BEFORE the cancel button, ticking mm:ss as before, and the
// status line stays on the static fetchingInfo text
// ("در حال بررسی اطلاعات"). This file asserts that layout.
// Round 25 (owner order 2026-12-09 ~16:02, supersedes the
// round-23 placement): the #detail-elapsed span is GONE - the
// screenshot showed it beside the cancel button, on a different
// line from the status text. The counter now ticks INSIDE the
// status line itself, in the same element: "در حال بررسی اطلاعات
// · 0:00", one line.
// Round 28 (owner order 2026-12-10): the cancel button itself
// moves INTO the status line's row - it sat in its own row
// ABOVE the "fetching info" bar, which the owner called ugly.
// The button is now the row's end (left in RTL) beside the
// flexing status line; the old #detail-cancel-row wrapper is
// gone. This file asserts that layout too.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const i18n = require('../src/i18n');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const appSrc = read('renderer/app.js');
const html = read('renderer/index.html');

test('r19 item 4 (r25 status-line): the fetch timer still ticks, inside the status line itself', () => {
  assert.ok(appSrc.includes('fetchTicker = setInterval(paint, 500);'),
    'the fetch clock still ticks every half second while the fetch runs');
  assert.ok(appSrc.includes("status.textContent = `${T.fetchingInfo} · ${scanElapsedText(Date.now() - startedAt)}`;"),
    'the clock counts up from the fetch start in mm:ss, inside the status line element');
  assert.ok(!html.includes('id="detail-elapsed"'),
    'no separate elapsed element exists in the markup any more');
  assert.ok(!appSrc.includes("qs('#detail-elapsed')"),
    'no code reads a separate elapsed element any more');
});

test('r19 item 4 (r25 status-line): no timer text is appended after the cancel button', () => {
  assert.ok(!appSrc.includes('const fetchTick = setInterval(() => {'),
    'the round-19 status-line ticker is gone');
  assert.ok(!appSrc.includes('clearInterval(fetchTick);'),
    'no status-line ticker is cleared (it no longer exists)');
  assert.ok(!appSrc.includes('status.textContent = `${T.fetchingInfo} ${scanElapsedText(Date.now() - fetchT0)}`'),
    'no elapsed time is appended to the status line');
  assert.ok(appSrc.includes('status.textContent = T.fetchingInfo;'),
    'the in-flight status line starts from the static fetchingInfo text before the ticker paints');
  const afterCancel = html.slice(html.indexOf('id="detail-cancel"'));
  assert.ok(!afterCancel.includes('elapsed'),
    'no elapsed element exists after the cancel button in the markup');
});

test('r19 item 4 (r25 status-line): the fetch bar text is exactly "در حال بررسی اطلاعات"', () => {
  assert.equal(i18n.getI18n('fa').fetchingInfo, 'در حال بررسی اطلاعات');
});

test('r19 item 4 (r28 cancel-inline): the cancel button sits in line with the fetching-info bar', () => {
  assert.ok(!html.includes('id="detail-cancel-row"'),
    'no separate cancel row above the status line any more');
  const row = html.slice(html.indexOf('id="detail-fetch-row"'), html.indexOf('id="detail-preview"'));
  assert.ok(row.includes('id="detail-status"'),
    'the status line lives in the fetch row');
  assert.ok(row.includes('id="detail-cancel"'),
    'the cancel button lives in the same fetch row');
  assert.ok(row.indexOf('id="detail-status"') < row.indexOf('id="detail-cancel"'),
    'status first, button at the row end (left in RTL)');
  assert.ok(appSrc.includes("qs('#detail-cancel').hidden = !on;"),
    'the running UI toggles the button itself, not a wrapper row');
  assert.ok(!appSrc.includes("qs('#detail-cancel-row')"),
    'no code toggles the old cancel row any more');
  const css = read('renderer/styles.css');
  assert.ok(css.includes('.detail-fetch-row'),
    'the fetch row has its own styling');
  assert.ok(/\.detail-fetch-row\s*\{[^}]*display:\s*flex[^}]*align-items:\s*center/.test(css),
    'the fetch row is a centered flex row');
  assert.ok(css.includes('.detail-fetch-row:not(:has(> :not([hidden])))'),
    'the row hides itself while both children are hidden');
  assert.ok(/\.detail-fetch-row\s+\.status-line\s*\{[^}]*flex:\s*1/.test(css),
    'the status line flexes to fill the row beside the button');
});

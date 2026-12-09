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
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const i18n = require('../src/i18n');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const appSrc = read('renderer/app.js');
const html = read('renderer/index.html');

test('r19 item 4 (r23-ui-timer corrected): the fetch timer still ticks, in the cancel row before the button', () => {
  assert.ok(appSrc.includes('fetchTicker = setInterval(paint, 500);'),
    'the cancel-row clock still ticks every half second while the fetch runs');
  assert.ok(appSrc.includes("el.textContent = scanElapsedText(Date.now() - startedAt);"),
    'the clock counts up from the fetch start in mm:ss');
  assert.ok(html.includes('id="detail-elapsed"'),
    'the detail page still carries the elapsed element');
  const row = html.slice(html.indexOf('id="detail-cancel-row"'));
  assert.ok(row.indexOf('id="detail-elapsed"') < row.indexOf('id="detail-cancel"'),
    'the timer element comes before the cancel button in the DOM');
});

test('r19 item 4 (r23-ui-timer corrected): no timer text is appended after the cancel button', () => {
  assert.ok(!appSrc.includes('const fetchTick = setInterval(() => {'),
    'the round-19 status-line ticker is gone');
  assert.ok(!appSrc.includes('clearInterval(fetchTick);'),
    'no status-line ticker is cleared (it no longer exists)');
  assert.ok(!appSrc.includes('status.textContent = `${T.fetchingInfo} ${scanElapsedText(Date.now() - fetchT0)}`'),
    'no elapsed time is appended to the status line');
  assert.ok(appSrc.includes('status.textContent = T.fetchingInfo;'),
    'the in-flight status line is the static fetchingInfo text only');
  const afterCancel = html.slice(html.indexOf('id="detail-cancel"'));
  assert.ok(!afterCancel.includes('elapsed'),
    'no elapsed element exists after the cancel button in the markup');
});

test('r19 item 4 (r23-ui-timer corrected): the fetch bar text is exactly "در حال بررسی اطلاعات"', () => {
  assert.equal(i18n.getI18n('fa').fetchingInfo, 'در حال بررسی اطلاعات');
});

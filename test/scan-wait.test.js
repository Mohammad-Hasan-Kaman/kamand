'use strict';
/**
 * v5.0.1 scan-wait tests (source pins).
 *
 * Two structural fixes ride on main.js / renderer source shape:
 * the render must WAIT through protection interstitials instead
 * of scanning the transfer shell, and the whole scan shares one
 * overall budget across its route attempts. The detector itself
 * is unit-tested in pagescan.test.js; the live wait behaviour
 * needs a real Chromium window, so here the wiring is pinned.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const mainJs = read('main.js');
const appJs = read('renderer/app.js');

test('v501 scan budget: one overall deadline, shared by every attempt', () => {
  assert.match(mainJs, /const overallDeadline = Date\.now\(\) \+ 120000;/,
    'the page:scan handler opens a 120 s overall budget');
  assert.match(mainJs, /const deadline = Math\.min\(Date\.now\(\) \+ 60000, overallDeadline \|\| Infinity\);/,
    'each attempt caps its ~60 s deadline at what the overall budget leaves');
  assert.match(mainJs, /attemptScan\(url, mode, ctl, overallDeadline\)/,
    'attempts receive the shared deadline');
  assert.match(mainJs, /if \(lastResult && Date\.now\(\) >= overallDeadline\) break;/,
    'once the shared budget is spent, no further mode is started');
});

test('v501 scan wait: the render waits through transfer pages', () => {
  assert.match(mainJs, /pagescan\.isTransferPage\.toString\(\)/,
    'the transfer detector is injected into the page as the probe');
  assert.match(mainJs, /did-finish-load/,
    'a transfer navigation is awaited before the new page is judged');
  assert.match(mainJs, /Math\.min\(5000, left\(\)\)/,
    'the probe and the load wait are raced at ~5 s of remaining budget');
  assert.match(mainJs, /left\(\) <= 12000/,
    'budget is held back for the final HTML and password grabs');
  assert.match(mainJs, /Math\.min\(1200, Math\.max\(0, left\(\) - 12000\)\)/,
    'the poll interval is ~1.2 s and never eats the reserve');
});

test('v501 scan clock: the ticker re-queries its readout on every tick', () => {
  assert.match(appJs, /const paintElapsed = \(\) => \{\s*const el = qs\('#scan-elapsed'\);/,
    'each paint re-queries #scan-elapsed instead of holding a possibly detached node');
  assert.match(appJs, /scanTicker = setInterval\(paintElapsed, 500\);/,
    'the interval paints through that re-querying helper');
});

test('v501 scan outcome: attemptScan routes its verdict through pagescan.scanOutcome', () => {
  assert.match(mainJs, /const outcome = pagescan\.scanOutcome\(\{/,
    'the attempt result is decided by the pure outcome helper, not an inline items.length gate');
  assert.match(mainJs, /hasLoginLink: pagescan\.hasLoginLink\(html, finalUrl\)/,
    'the login-link signal is fed into the helper');
  assert.match(mainJs, /return \{ title: parsed\.title, items: outcome\.items, needsLogin: outcome\.needsLogin \};/,
    'the attempt returns exactly what the helper decided');
});

test('v501 follow naming: followed items are named by the activity anchor', () => {
  assert.match(mainJs, /pagescan\.parseFollowLinks\(html, finalUrl\)/,
    'the follow loop still reads its links from the pure parser');
  assert.match(mainJs, /ses\.fetch\(link\.url,/,
    'the loop fetches the URL the parser carried');
  assert.match(mainJs, /pagescan\.anchorNameFor\(it\.url, it\.name, link\.text\)/,
    'an item parsed off the activity page is renamed by the anchor when its address names nothing');
  assert.match(mainJs, /pagescan\.anchorNameFor\(furl, pagescan\.scanNameOf\(furl\), link\.text\)/,
    'a file served AT the activity address (the six "view.php" rows) is named by the anchor');
});

test('v501 login watch: the login window closes itself once the sign-in lands', () => {
  assert.match(mainJs, /const LOGIN_WATCH_GRACE_MS = 10000;/,
    'the watch waits out a grace period before its first probe');
  assert.match(mainJs, /const LOGIN_WATCH_POLL_MS = 2000;/,
    'the watch polls every ~2 s');
  assert.match(mainJs, /const LOGIN_WATCH_PROBE_MS = 3000;/,
    'each password probe is raced at ~3 s');
  assert.match(mainJs, /watchScanLogin\(win\);/,
    'every fresh login window is watched');
  const watch = mainJs.slice(mainJs.indexOf('function watchScanLogin'), mainJs.indexOf("ipcMain.handle('page:scan-login'"));
  assert.match(watch, /input\[type=\\\\"password\\\\"\]/,
    'the probe looks for a password field on the current page');
  assert.match(watch, /\\\/login\|\\\/signin\|\\\/auth\\b/,
    'a login-shaped path never counts as logged in');
  assert.match(watch, /if \(!probe \|\| typeof probe !== 'object'\) return;/,
    'a failed probe is ignored, never counted');
  assert.match(watch, /let sawPassword = false;/,
    'the watch starts out never having seen the login form');
  assert.match(watch, /if \(probe\.hasPassword\) \{ sawPassword = true; streak = 0; return; \}/,
    'a page carrying the form marks it seen and resets the streak');
  assert.match(watch, /if \(!sawPassword\) return;/,
    'before the form was seen, no page can count as logged in - a transfer shell cannot close the window');
  assert.match(watch, /pagescan\.isTransferPage\.toString\(\)/,
    'the probe runs the transfer-page detector inside the login window');
  assert.match(watch, /if \(probe\.transfer\) \{ streak = 0; return; \}/,
    'a transfer page never counts toward the logged-in streak, even after the form was seen');
  assert.match(watch, /if \(streak >= 2\) \{\s*stop\(\);\s*try \{ win\.close\(\); \}/,
    'two consecutive logged-in probes close the window');
  assert.match(watch, /win\.on\('closed', stop\);/,
    'the watch stops when the window closes by any path');
});

test('v501 scan-login diagnostics: the login window lifecycle is traced under the dev flag', () => {
  assert.match(mainJs, /const SCANLOGIN_DEBUG = !!process\.env\.KAMANTUBE_DEV;/,
    'the scan-login trace is gated on the dev env flag alone');
  assert.match(mainJs, /scanlogin\.log/,
    'the trace lands in scanlogin.log in the app data folder');
  assert.match(mainJs, /render-process-gone/,
    'a dead renderer in the login window leaves a trace line');
  assert.match(mainJs, /watcher closing window/,
    'a watcher-initiated close is traced as such, apart from any other close');
});

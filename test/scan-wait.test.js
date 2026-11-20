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

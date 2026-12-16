'use strict';
/**
 * Round 12, items 1 + 3 tests (v6.1.12).
 *
 * Item 1 - the Go button in Persian sat on the LEFT of the link
 * box (live test of 6.1.11: button centre x=59, input centre
 * x=506, direction rtl). The cause is the rows' flex: in RTL the
 * DOM-first input takes the right (start) side and the button
 * lands left. This round REVERSED the owner's 2026-11-19 call
 * that wanted the button left (and removed the v4.2-v4.7
 * row-reverse rule): the button now sits at the reading start,
 * on the RIGHT, in RTL, and LTR is untouched (no rule under
 * dir=ltr, so its natural flow keeps input left, button right).
 *
 * ROUND 20 (2026-12-08) REVERSES round 12 again, by the owner's
 * direct order, and GENERALIZES it: EVERY button that confirms
 * a link or text typed into an input box sits on the LEFT in
 * RTL - «برو» was only the example. The row-reverse rule is
 * gone; an explicit flex-direction: row rule records the
 * natural flow for .paste-box, .search-row and .scan-login-other.
 * The item-1 tests below assert the round-20 rule; the item-3
 * tests are untouched.
 *
 * Item 3 - the "fetching info" status text on the detail page
 * never cleared after a Pinterest pin card completed: the line
 * was hidden on success (status.hidden = true) but its text was
 * never cleared, so anything reading the status saw a fetch that
 * never ended (the live test polled its textContent for 150 s).
 * Every path that hides the line now clears its text too; the
 * stale-fetch returns still touch nothing, because a newer fetch
 * owns the line by then.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const css = read('renderer/styles.css');
const app = read('renderer/app.js');
const html = read('renderer/index.html');

// CSS comments mention row-reverse in prose; strip them so only
// real declarations are counted.
const cssNoComments = css.replace(/\/\*[\s\S]*?\*\//g, '');

test('r12 item 1: RTL input rows keep natural flow, so the action button sits on the left (round 20 reverses round 12)', () => {
  assert.match(cssNoComments,
    /html\[dir="rtl"\] \.paste-box,\s*html\[dir="rtl"\] \.search-row,\s*html\[dir="rtl"\] \.scan-login-other \{ flex-direction: row; \}/,
    'one RTL-scoped row rule covers .paste-box, .search-row and .scan-login-other');
  assert.equal((cssNoComments.match(/row-reverse/g) || []).length, 0,
    'no row-reverse declaration remains in the stylesheet');
  assert.ok(!/html\[dir="ltr"\][^{]*flex-direction/.test(cssNoComments),
    'no LTR rule touches the row direction');
});

test('r12 item 1: the round-20 general rule is recorded, naming the reversal of round 12', () => {
  assert.ok(css.includes('round 20, 2026-12-08'),
    'the reversal is recorded with its date');
  assert.ok(css.includes('REVERSES round 12 (2026-12-07)'),
    'the comment names the reversal explicitly');
  assert.ok(css.includes('GENERAL rule'),
    'the comment states the rule covers every input-box button, not just «برو»');
});

test('r12 item 1: the fix is CSS-only - the DOM order (input, then button) is untouched', () => {
  assert.ok(html.indexOf('id="home-url"') < html.indexOf('id="home-fetch"'),
    'home row keeps input before button in the markup');
  assert.ok(html.indexOf('id="search-input"') < html.indexOf('id="search-btn"'),
    'platform search keeps input before button in the markup');
  assert.ok(html.indexOf('id="site-url"') < html.indexOf('id="site-fetch"'),
    'site row keeps input before button in the markup');
});

test('r12 item 3: every path that hides the detail status also clears its text', () => {
  // startFetch hides the line on six paths: direct-file card,
  // info came back empty for an unsupported host (twice: the
  // null-info path and the catch path), the login offer (twice:
  // the swallowed wall in the null-info path and the thrown wall
  // in the catch path, round 13), and success. A seventh
  // hide+clear site is the search status line (v6.1.39,
  // mountScanResults) - a different element, same discipline.
  const cleared = (app.match(/status\.hidden = true; status\.textContent = '';/g) || []).length;
  assert.equal(cleared, 7, 'seven hide sites clear the text');
  assert.ok(!/status\.hidden = true;\n/.test(app),
    'no bare hide-without-clear remains in the renderer');
});

test('r12 item 3: stale-fetch returns still touch nothing', () => {
  assert.equal((app.match(/if \(mySeq !== fetchSeq\) return;/g) || []).length, 2,
    'both stale guards are intact: a newer fetch owns the line');
  assert.ok(app.includes('status.hidden = true; status.textContent = \'\';\n    mountPreview(mount, info, url);'),
    'the success path hides the line, clears the text, then mounts the card');
});

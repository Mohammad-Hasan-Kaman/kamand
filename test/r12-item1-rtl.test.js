'use strict';
/**
 * Round 12, items 1 + 3 tests (v6.1.12).
 *
 * Item 1 - the Go button in Persian sat on the LEFT of the link
 * box (live test of 6.1.11: button centre x=59, input centre
 * x=506, direction rtl). The cause is the rows' flex: in RTL the
 * DOM-first input takes the right (start) side and the button
 * lands left. This round REVERSES the owner's 2026-11-19 call
 * that wanted the button left (and removed the v4.2-v4.7
 * row-reverse rule): the button now sits at the reading start,
 * on the RIGHT, in RTL, and LTR is untouched (no rule under
 * dir=ltr, so its natural flow keeps input left, button right).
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

test('r12 item 1: RTL input rows reverse, so the action button sits on the right', () => {
  assert.match(cssNoComments,
    /html\[dir="rtl"\] \.paste-box,\s*html\[dir="rtl"\] \.search-row \{ flex-direction: row-reverse; \}/,
    'one RTL-scoped row-reverse rule covers .paste-box and .search-row');
  assert.equal((cssNoComments.match(/row-reverse/g) || []).length, 1,
    'exactly one row-reverse declaration in the stylesheet');
  assert.ok(!/html\[dir="ltr"\][^{]*row-reverse/.test(cssNoComments),
    'no LTR rule touches the row direction');
});

test('r12 item 1: the 2026-11-19 "button on the left" call is gone, not left to contradict', () => {
  assert.ok(!css.includes('must\n * sit on the LEFT of the box'),
    'the old left-side instruction is removed');
  assert.ok(css.includes('round 12, 2026-12-07'),
    'the reversal is recorded with its date');
  assert.ok(css.includes('REVERSES the'),
    'the comment names the reversal explicitly');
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
  // in the catch path, round 13), and success.
  const cleared = (app.match(/status\.hidden = true; status\.textContent = '';/g) || []).length;
  assert.equal(cleared, 6, 'six hide sites clear the text');
  assert.ok(!/status\.hidden = true;\n/.test(app),
    'no bare hide-without-clear remains in the renderer');
});

test('r12 item 3: stale-fetch returns still touch nothing', () => {
  assert.equal((app.match(/if \(mySeq !== fetchSeq\) return;/g) || []).length, 2,
    'both stale guards are intact: a newer fetch owns the line');
  assert.ok(app.includes('status.hidden = true; status.textContent = \'\';\n    mountPreview(mount, info, url);'),
    'the success path hides the line, clears the text, then mounts the card');
});

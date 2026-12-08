'use strict';
// Round 20, item 22 (owner's direct order, 2026-12-08 20:51,
// generalized 20:54): EVERY button that confirms a link or text
// typed into an input box sits on the LEFT in RTL - «برو» was
// only the example. The round-12 row-reverse rule put them all
// on the right; it is gone, and an explicit flex-direction: row
// rule records the natural flow for every input-row class.
// Inventory (8 buttons; the folder-picker buttons are NOT in
// it - #pf-dir-pick / #s-dir-pick sit next to a read-only path
// label, not a text input, so no typed text is confirmed there):
//   home #home-fetch <- #home-url            (.paste-box)
//   scan #scan-go <- #scan-url               (.paste-box)
//   platform #pf-fetch <- #pf-url            (.paste-box)
//   site #site-fetch <- #site-url            (.paste-box)
//   platform search #search-btn <- #search-input (.search-row)
//   site search #site-search-btn <- #site-search-input
//     (.search-row, built dynamically in renderer/app.js)
//   library #lib-refresh <- #lib-search      (.search-row.lib-toolbar)
//   scan other-site #scan-login-other-go <- #scan-login-other-input
//     (.scan-login-other; already left - no row-reverse ever
//     applied to it - but it is named in the rule so the
//     general rule covers it explicitly)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const css = read('renderer/styles.css');
const html = read('renderer/index.html');
const app = read('renderer/app.js');
const cssNoComments = css.replace(/\/\*[\s\S]*?\*\//g, '');

// input id, button id, row class, source file the pair lives in.
const PAIRS = [
  ['home-url', 'home-fetch', 'paste-box', html],
  ['scan-url', 'scan-go', 'paste-box', html],
  ['pf-url', 'pf-fetch', 'paste-box', html],
  ['site-url', 'site-fetch', 'paste-box', html],
  ['search-input', 'search-btn', 'search-row', html],
  ['lib-search', 'lib-refresh', 'search-row', html],
  ['scan-login-other-input', 'scan-login-other-go', 'scan-login-other', html],
  ['site-search-input', 'site-search-btn', 'search-row', app],
];

test('r20 item 22: no row-reverse anywhere in the stylesheet', () => {
  assert.equal((cssNoComments.match(/row-reverse/g) || []).length, 0,
    'the round-12 reversal is fully gone, not half-kept');
});

test('r20 item 22: one explicit RTL row rule covers all three input-row classes', () => {
  assert.match(cssNoComments,
    /html\[dir="rtl"\] \.paste-box,\s*html\[dir="rtl"\] \.search-row,\s*html\[dir="rtl"\] \.scan-login-other \{ flex-direction: row; \}/,
    'paste-box + search-row + scan-login-other share one RTL flex-direction: row rule');
  assert.ok(!/html\[dir="ltr"\][^{]*flex-direction/.test(cssNoComments),
    'LTR keeps its natural flow (input left, button right) - no LTR rule');
});

test('r20 item 22: every input-adjacent confirm button follows its input in the markup', () => {
  // Natural RTL flex flow puts the DOM-last child on the left, so
  // input-before-button in the markup IS button-on-the-left in RTL.
  for (const [inputId, btnId, rowClass, src] of PAIRS) {
    const i = src.indexOf(`id="${inputId}"`);
    const b = src.indexOf(`id="${btnId}"`);
    assert.ok(i !== -1, `${inputId} exists`);
    assert.ok(b !== -1, `${btnId} exists`);
    assert.ok(i < b, `${btnId} (${rowClass}) comes after ${inputId} in the markup`);
  }
});

test('r20 item 22: the dynamic YouTube site-search row is a .search-row', () => {
  assert.ok(app.includes(`row.className = 'search-row';`),
    'the dynamically built site-search row carries the covered class');
  assert.ok(app.includes('id="site-search-btn"'),
    'the dynamic row has the confirm button');
});

test('r20 item 22: the folder-picker buttons are NOT input-box buttons', () => {
  // They sit next to a read-only .dir-path span, not an input, so
  // the general rule does not move them; guard against a future
  // "fix" sweeping them in by asserting their neighbours.
  for (const id of ['pf-dir-pick', 's-dir-pick']) {
    assert.ok(html.includes(`id="${id}"`), `${id} exists`);
  }
  assert.ok(!/id="(pf|s)-dir-pick"[^>]*>[\s\S]{0,200}<(input|select|textarea)/.test(html),
    'no input follows a folder-picker button in its row');
  assert.ok(!/<input[^>]*id="(pf|s)-dir-(path|pick)"/.test(html),
    'the folder path is a span, not an input');
});

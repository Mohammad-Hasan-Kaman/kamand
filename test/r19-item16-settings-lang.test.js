'use strict';
// Round 19, item 16: one language control, and nav buttons a
// screen reader can name. The settings page carried a second
// language select (#s-lang) duplicating the header's
// #lang-select - both with the same 7 options and value fa -
// and the five .nav-btn buttons were icon-only with no
// aria-label and no title. The settings select is gone (the
// header's is the one control) and each nav button now carries
// data-i18n-title and data-i18n-aria for the same key its
// visible span already uses, which applyStrings turns into a
// title and an aria-label. Static check: the renderer has no
// DOM in node, so the markup itself is the contract.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'index.html'), 'utf8');

test('item 16: exactly one language control, the header one', () => {
  assert.equal((html.match(/id="lang-select"/g) || []).length, 1);
  assert.equal(html.includes('id="s-lang"'), false);
});

test('item 16: all five nav buttons carry title and aria-label keys', () => {
  const btns = [...html.matchAll(/<button class="nav-btn"[^>]*>/g)];
  assert.equal(btns.length, 5);
  for (const [tag] of btns) {
    const title = /data-i18n-title="([^"]+)"/.exec(tag);
    const aria = /data-i18n-aria="([^"]+)"/.exec(tag);
    assert.ok(title, `${tag} needs data-i18n-title`);
    assert.ok(aria, `${tag} needs data-i18n-aria`);
    assert.equal(aria[1], title[1], 'aria-label and title name the same string');
  }
});

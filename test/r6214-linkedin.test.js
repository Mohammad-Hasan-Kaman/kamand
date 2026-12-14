'use strict';
// 6.2.14: LinkedIn lnkd.in short links resolve on the Electron
// session; a bare LinkedIn 403 maps to plain login wording and
// the in-app login offer.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const psc = require('../src/pagescan');

const err403 = 'ERROR: [generic] dVvxDWjJ: Unable to download webpage: HTTP Error 403: Forbidden';

test('linkedin 403 is login-required, other hosts are not', () => {
  assert.ok(psc.isLoginRequiredError(err403, 'https://lnkd.in/dVvxDWjJ'));
  assert.ok(psc.isLoginRequiredError(err403, 'https://www.linkedin.com/posts/x-activity-1'));
  assert.ok(!psc.isLoginRequiredError(err403, 'https://example.com/page'));
  assert.ok(!psc.isLoginRequiredError(err403, null));
});

test('short-link resolver and plain wording are wired', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const app = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8');
  const i18n = fs.readFileSync(path.join(__dirname, '..', 'src', 'i18n.js'), 'utf8');
  assert.ok(main.includes('resolveLinkedInShort'));
  assert.ok((main.match(/resolveLinkedInShort\(url\)/g) || []).length >= 2);
  assert.ok((app.match(/linkedinLoginNeeded/g) || []).length >= 2);
  assert.strictEqual((i18n.match(/linkedinLoginNeeded:/g) || []).length, 7);
});

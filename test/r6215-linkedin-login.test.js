'use strict';
// 6.2.15: the LinkedIn login offer opened the pasted lnkd.in
// short link itself, which answers a bare 403 Forbidden - the
// sign-in window showed the wall instead of a form. The offer
// now opens linkedin.com/login, and the login watcher counts
// linkedin.com as the same site as the lnkd.in target.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const psc = require('../src/pagescan');

test('linkedin login opens the real login page, never the short link', () => {
  assert.equal(psc.scanLoginOpenUrl('https://lnkd.in/p/dVvxDWjJ', {}), 'https://www.linkedin.com/login');
  assert.equal(psc.scanLoginOpenUrl('https://www.linkedin.com/posts/x-activity-1', {}), 'https://www.linkedin.com/login');
  assert.equal(psc.scanLoginOpenUrl('https://linkedin.com/feed/', {}), 'https://www.linkedin.com/login');
  // Other hosts keep the historical behaviour.
  assert.equal(psc.scanLoginOpenUrl('https://www.reddit.com/r/test/comments/1/', {}),
    'https://www.reddit.com/r/test/comments/1/');
});

test('loginVerdict: linkedin.com form counts for an lnkd.in target', () => {
  const base = {
    currentHost: 'www.linkedin.com', targetHost: 'lnkd.in', formHost: 'www.linkedin.com',
    hasPassword: false, isLoginPath: false, isTransfer: false, isChallenge: false,
  };
  assert.equal(psc.loginVerdict(base), true, 'settled linkedin.com page after the form counts');
  assert.equal(psc.loginVerdict({ ...base, isLoginPath: true }), false, 'still on /login never counts');
  assert.equal(psc.loginVerdict({ ...base, currentHost: 'elsewhere.example.com' }), true,
    'form on the same site (lnkd.in alias) keeps the historical rule');
});

test('scan cookies export carries linkedin.com cookies for lnkd.in jobs', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.ok(main.includes("host === 'lnkd.in'"));
  assert.ok(main.includes("cookies.get({ url: 'https://www.linkedin.com/' })"));
});

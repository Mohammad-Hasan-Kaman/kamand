'use strict';
/* 6.2.27 (owner's order): the "open the dedicated platform
 * section" button is gone from Vimeo and every other major
 * platform (Reddit already lost it in 6.2.26). Nothing else
 * on the site page changes: the login button, the YouTube
 * search row and the rest stay. Google sign-in untouched. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'renderer', 'app.js'), 'utf8');

test('site page never builds the dedicated-section button', () => {
  assert.doesNotMatch(app, /openPlatformSection/);
});

test('login button and YouTube search row stay on the site page', () => {
  assert.match(app, /curSiteMajor = majorOf \|\| '';\s+paintSiteLoginBtn\(\);/);
  assert.match(app, /id="site-search-input"/);
  assert.match(app, /id="site-search-btn"/);
});

'use strict';
// Round 19, item 15: the "Log in on the site" button must open
// a sign-in page, not the video itself. The detail page's login
// offer opened the Vimeo video URL (https://vimeo.com/76979871)
// while its label promised the site's login - Vimeo's real
// sign-in lives at /log_in (the same address the in-app web
// login already uses in src/weblogin.js). Other sites keep
// opening the target page (or a learned sign-in host's root).
const test = require('node:test');
const assert = require('node:assert/strict');
const { scanLoginOpenUrl } = require('../src/pagescan');

test('item 15: a Vimeo video URL opens the real login page', () => {
  assert.equal(
    scanLoginOpenUrl('https://vimeo.com/76979871', {}),
    'https://vimeo.com/log_in');
  assert.equal(
    scanLoginOpenUrl('https://www.vimeo.com/76979871', {}),
    'https://vimeo.com/log_in');
});

test('item 15: a learned Vimeo sign-in host does not win over /log_in', () => {
  assert.equal(
    scanLoginOpenUrl('https://vimeo.com/76979871', { 'vimeo.com': 'vimeo.com' }),
    'https://vimeo.com/log_in');
});

test('item 15: other sites keep the target page or the learned host', () => {
  assert.equal(
    scanLoginOpenUrl('https://www.reddit.com/r/test/comments/1/', {}),
    'https://www.reddit.com/r/test/comments/1/');
  assert.equal(
    scanLoginOpenUrl('https://example.com/video/9', { 'example.com': 'login.example.com' }),
    'https://login.example.com/');
  assert.equal(scanLoginOpenUrl('not a url', {}), 'not a url');
});

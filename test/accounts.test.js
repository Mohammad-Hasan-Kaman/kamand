'use strict';
/**
 * Unit tests for src/accounts.js - per-platform account access
 * resolution (v4): a platform override wins, 'inherit' and missing
 * entries fall back to the global Settings default.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const A = require('../src/accounts');
const { detect } = require('../src/providers');

const GLOBAL_BROWSER = { accountMode: 'browser', accountBrowser: 'chrome', cookiesFile: '' };
const GLOBAL_FILE = { accountMode: 'file', accountBrowser: 'chrome', cookiesFile: 'C:/me/cookies.txt' };
const GLOBAL_OFF = { accountMode: 'off', accountBrowser: 'chrome', cookiesFile: '' };

test('global default: browser, file and off map to engine opts', () => {
  assert.deepEqual(A.globalOpts(GLOBAL_BROWSER), { cookiesBrowser: 'chrome' });
  assert.deepEqual(A.globalOpts(GLOBAL_FILE), { cookiesFile: 'C:/me/cookies.txt' });
  assert.equal(A.globalOpts(GLOBAL_OFF), null);
  assert.equal(A.globalOpts({ accountMode: 'browser', accountBrowser: '' }), null);
  assert.equal(A.globalOpts(null), null);
});

test('no platform entry -> inherit the global default', () => {
  assert.deepEqual(A.resolveForPlatform(null, GLOBAL_BROWSER, 'youtube'), { cookiesBrowser: 'chrome' });
  assert.deepEqual(A.resolveForPlatform({}, GLOBAL_FILE, 'tiktok'), { cookiesFile: 'C:/me/cookies.txt' });
  assert.equal(A.resolveForPlatform(undefined, GLOBAL_OFF, 'x'), null);
});

test("explicit 'inherit' entry -> global default", () => {
  const map = { instagram: { mode: 'inherit', browser: 'edge', cookiesFile: '' } };
  assert.deepEqual(A.resolveForPlatform(map, GLOBAL_BROWSER, 'instagram'), { cookiesBrowser: 'chrome' });
});

test("platform 'off' beats a global browser default", () => {
  const map = { instagram: { mode: 'off', browser: '', cookiesFile: '' } };
  assert.equal(A.resolveForPlatform(map, GLOBAL_BROWSER, 'instagram'), null);
});

test('platform browser/file overrides use their own values', () => {
  const map = {
    youtube: { mode: 'browser', browser: 'firefox', cookiesFile: '' },
    tiktok: { mode: 'file', browser: '', cookiesFile: 'D:/tk.txt' },
  };
  assert.deepEqual(A.resolveForPlatform(map, GLOBAL_OFF, 'youtube'), { cookiesBrowser: 'firefox' });
  assert.deepEqual(A.resolveForPlatform(map, GLOBAL_OFF, 'tiktok'), { cookiesFile: 'D:/tk.txt' });
  // untouched platforms still inherit (here: off)
  assert.equal(A.resolveForPlatform(map, GLOBAL_OFF, 'x'), null);
});

test('override without its value falls back to the global default', () => {
  const map = { youtube: { mode: 'browser', browser: '', cookiesFile: '' } };
  assert.deepEqual(A.resolveForPlatform(map, GLOBAL_FILE, 'youtube'),
    { cookiesFile: 'C:/me/cookies.txt' });
});

test('resolveForUrl detects the platform from the URL', () => {
  const map = { instagram: { mode: 'off', browser: '', cookiesFile: '' } };
  assert.equal(A.resolveForUrl(map, GLOBAL_BROWSER, 'https://www.instagram.com/reel/ABC/', detect), null);
  assert.deepEqual(A.resolveForUrl(map, GLOBAL_BROWSER, 'https://www.youtube.com/watch?v=1', detect),
    { cookiesBrowser: 'chrome' });
  // unknown site -> the 'web' pseudo-platform, no entry -> global
  assert.deepEqual(A.resolveForUrl(map, GLOBAL_BROWSER, 'https://vimeo.com/1', detect),
    { cookiesBrowser: 'chrome' });
});

test('modeOf normalises stored values', () => {
  assert.equal(A.modeOf(null, 'youtube'), 'inherit');
  assert.equal(A.modeOf({ youtube: { mode: 'file' } }, 'youtube'), 'file');
  assert.equal(A.modeOf({ youtube: { mode: 'bogus' } }, 'youtube'), 'inherit');
});

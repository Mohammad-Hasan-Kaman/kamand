'use strict';
/**
 * Unit tests for src/accounts.js - per-platform account access
 * resolution (v4.1): account access lives entirely on each platform
 * page. There is no global default and no 'inherit' mode; every
 * platform defaults to 'off', and directory ('web') sites get no
 * account options at all.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const A = require('../src/accounts');
const { detect } = require('../src/providers');

test('modes are exactly off/browser/file/weblogin (no inherit)', () => {
  assert.deepEqual(A.MODES, ['off', 'browser', 'file', 'weblogin']);
});

test("weblogin resolves to the in-app-login flag (v4.2, Instagram's primary path)", () => {
  const map = { instagram: { mode: 'weblogin', browser: 'chrome', cookiesFile: '' } };
  assert.deepEqual(A.resolveForPlatform(map, 'instagram'), { igWebLogin: true });
  assert.equal(A.modeOf(map, 'instagram'), 'weblogin');
});

test('weblogin generalizes: the yt-dlp platforms resolve to their platform id', () => {
  // Owner's directive: the in-app login is NOT Instagram-only -
  // every platform that restricts anonymous downloads offers it,
  // and the main process turns the id into that platform's
  // derived cookies file.
  for (const id of ['youtube', 'tiktok', 'x', 'pinterest', 'reddit', 'vimeo']) {
    const map = { [id]: { mode: 'weblogin', browser: 'chrome', cookiesFile: '' } };
    assert.deepEqual(A.resolveForPlatform(map, id), { webLogin: id }, id);
    assert.equal(A.modeOf(map, id), 'weblogin', id);
  }
  assert.deepEqual(A.WEBLOGIN_PLATFORMS, ['instagram', 'youtube', 'tiktok', 'x', 'pinterest', 'reddit', 'vimeo']);
});

test('a stored weblogin on a platform without an in-app login resolves to nothing', () => {
  const map = { play: { mode: 'weblogin', browser: 'chrome', cookiesFile: '' } };
  assert.equal(A.resolveForPlatform(map, 'play'), null);
});

test('no entry -> off (null) for every platform', () => {
  assert.equal(A.resolveForPlatform(null, 'youtube'), null);
  assert.equal(A.resolveForPlatform({}, 'instagram'), null);
  assert.equal(A.resolveForPlatform(undefined, 'x'), null);
});

test("platform 'off' -> null even with stored values", () => {
  const map = { instagram: { mode: 'off', browser: 'chrome', cookiesFile: 'C:/c.txt' } };
  assert.equal(A.resolveForPlatform(map, 'instagram'), null);
});

test('platform browser/file entries resolve to their own values', () => {
  const map = {
    youtube: { mode: 'browser', browser: 'firefox', cookiesFile: '' },
    tiktok: { mode: 'file', browser: '', cookiesFile: 'D:/tk.txt' },
  };
  assert.deepEqual(A.resolveForPlatform(map, 'youtube'), { cookiesBrowser: 'firefox' });
  assert.deepEqual(A.resolveForPlatform(map, 'tiktok'), { cookiesFile: 'D:/tk.txt' });
  // a platform without an entry stays off - nothing leaks across
  assert.equal(A.resolveForPlatform(map, 'x'), null);
});

test('browser/file entry missing its value resolves to off (no fallback)', () => {
  assert.equal(A.resolveForPlatform({ youtube: { mode: 'browser', browser: '' } }, 'youtube'), null);
  assert.equal(A.resolveForPlatform({ youtube: { mode: 'file', cookiesFile: '' } }, 'youtube'), null);
});

test("migration: a stored v4.0 'inherit' entry resolves to off", () => {
  const map = { youtube: { mode: 'inherit', browser: 'chrome', cookiesFile: '' } };
  assert.equal(A.resolveForPlatform(map, 'youtube'), null);
  assert.equal(A.modeOf(map, 'youtube'), 'off');
});

test('resolveForUrl detects the platform from the URL', () => {
  const map = {
    instagram: { mode: 'browser', browser: 'edge', cookiesFile: '' },
    youtube: { mode: 'off', browser: '', cookiesFile: '' },
  };
  assert.deepEqual(A.resolveForUrl(map, 'https://www.instagram.com/reel/ABC/', detect),
    { cookiesBrowser: 'edge' });
  assert.equal(A.resolveForUrl(map, 'https://www.youtube.com/watch?v=1', detect), null);
});

test("resolveForUrl: directory ('web') sites get NO account options", () => {
  // Even a (hypothetical) 'web' entry must not apply: only real
  // platform pages carry account access.
  const map = { web: { mode: 'browser', browser: 'chrome', cookiesFile: '' } };
  assert.equal(A.resolveForUrl(map, 'https://www.dailymotion.com/video/x123', detect), null);
  assert.equal(A.resolveForUrl(map, 'not a url', detect), null);
  assert.equal(A.resolveForUrl(map, '', detect), null);
});

test('modeOf normalises stored values, default off', () => {
  assert.equal(A.modeOf(null, 'youtube'), 'off');
  assert.equal(A.modeOf({ youtube: { mode: 'file' } }, 'youtube'), 'file');
  assert.equal(A.modeOf({ youtube: { mode: 'browser' } }, 'youtube'), 'browser');
  assert.equal(A.modeOf({ youtube: { mode: 'bogus' } }, 'youtube'), 'off');
});

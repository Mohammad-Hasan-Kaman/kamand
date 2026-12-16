'use strict';
/**
 * Unit tests for src/github.js - release URL parsing and API
 * response shaping, against a recorded-shape fixture.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const GH = require('../src/github');

test('parseReleaseUrl: tagged, latest and bare releases URLs', () => {
  assert.deepEqual(GH.parseReleaseUrl('https://github.com/yt-dlp/yt-dlp/releases/tag/2026.10.26'),
    { owner: 'yt-dlp', repo: 'yt-dlp', tag: '2026.10.26' });
  assert.deepEqual(GH.parseReleaseUrl('https://github.com/yt-dlp/yt-dlp/releases'),
    { owner: 'yt-dlp', repo: 'yt-dlp', tag: null });
  assert.deepEqual(GH.parseReleaseUrl('https://github.com/yt-dlp/yt-dlp/releases/latest'),
    { owner: 'yt-dlp', repo: 'yt-dlp', tag: null });
  assert.equal(GH.isReleaseUrl('https://github.com/a/b/releases/tag/v1.0'), true);
});

test('parseReleaseUrl: repo pages, asset links and other hosts -> null', () => {
  assert.equal(GH.parseReleaseUrl('https://github.com/yt-dlp/yt-dlp'), null);
  assert.equal(GH.parseReleaseUrl('https://github.com/yt-dlp/yt-dlp/releases/download/2026.10.26/yt-dlp.exe'), null);
  assert.equal(GH.parseReleaseUrl('https://github.com/yt-dlp/yt-dlp/issues'), null);
  assert.equal(GH.parseReleaseUrl('https://example.com/a/b/releases/tag/v1'), null);
  assert.equal(GH.parseReleaseUrl('not a url'), null);
});

test('apiUrlFor: tags endpoint vs latest endpoint', () => {
  assert.equal(GH.apiUrlFor({ owner: 'a', repo: 'b', tag: 'v1.2' }),
    'https://api.github.com/repos/a/b/releases/tags/v1.2');
  assert.equal(GH.apiUrlFor({ owner: 'a', repo: 'b', tag: null }),
    'https://api.github.com/repos/a/b/releases/latest');
});

const RELEASE_JSON = {
  name: 'Release 2026.10.26',
  tag_name: '2026.10.26',
  assets: [
    { name: 'yt-dlp.exe', size: 18425773, browser_download_url: 'https://github.com/yt-dlp/yt-dlp/releases/download/2026.10.26/yt-dlp.exe' },
    { name: 'yt-dlp.tar.gz', size: 2100000, browser_download_url: 'https://github.com/yt-dlp/yt-dlp/releases/download/2026.10.26/yt-dlp.tar.gz' },
    { name: 'broken-no-url', size: 5 },
  ],
};

test('parseRelease: assets mapped with name, size and download URL', () => {
  const parsed = GH.parseReleaseUrl('https://github.com/yt-dlp/yt-dlp/releases/tag/2026.10.26');
  const info = GH.parseRelease(RELEASE_JSON, 'https://github.com/yt-dlp/yt-dlp/releases/tag/2026.10.26', parsed);
  assert.equal(info.type, 'github');
  assert.equal(info.title, 'yt-dlp/yt-dlp');
  assert.equal(info.tag, '2026.10.26');
  // 6.2.2: the release's source zip rides after the release
  // files; the asset without a download URL is still dropped.
  assert.equal(info.assets.length, 3);
  assert.deepEqual(info.assets[0], {
    name: 'yt-dlp.exe', size: 18425773,
    url: 'https://github.com/yt-dlp/yt-dlp/releases/download/2026.10.26/yt-dlp.exe',
  });
  assert.deepEqual(info.assets[2], {
    name: 'yt-dlp-2026.10.26-source.zip', size: 0,
    url: 'https://github.com/yt-dlp/yt-dlp/archive/refs/tags/2026.10.26.zip',
    source: true,
  });
  assert.equal(GH.parseRelease(null, 'u', parsed), null);
});

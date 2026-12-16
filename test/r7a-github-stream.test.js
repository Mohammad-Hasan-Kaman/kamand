'use strict';
/**
 * r7a GitHub + stream-match tests (round 7, items 15/32):
 * the curl output parser for the per-route GitHub API fallback,
 * and the no-match info object the UI shows when YouTube has no
 * match for a track. Pure logic, no network.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const github = require('../src/github');
const streammatch = require('../src/streammatch');

/* ------------------------------------------------- github.parseCurlOutput */

const RELEASE_BODY = JSON.stringify({
  tag_name: 'v1.0.0', name: 'Release 1.0.0',
  assets: [{ name: 'app-setup.exe', size: 123, browser_download_url: 'https://example.com/app-setup.exe' }],
});

test('github parseCurlOutput: plain 200 with a JSON body', () => {
  const got = github.parseCurlOutput(`HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n${RELEASE_BODY}`);
  assert.equal(got.status, 200);
  assert.equal(got.json.tag_name, 'v1.0.0');
  assert.equal(got.json.assets[0].name, 'app-setup.exe');
});

test('github parseCurlOutput: a proxy CONNECT block is skipped', () => {
  const raw = 'HTTP/1.1 200 Connection established\r\n\r\n'
    + `HTTP/2 200\r\ncontent-type: application/json\r\n\r\n${RELEASE_BODY}`;
  const got = github.parseCurlOutput(raw);
  assert.equal(got.status, 200);
  assert.equal(got.json.tag_name, 'v1.0.0');
});

test('github parseCurlOutput: 403 rate-limit and 404 keep their status, no json', () => {
  const limited = github.parseCurlOutput('HTTP/2 403\r\n\r\n{"message":"API rate limit exceeded for 1.2.3.4."}');
  assert.equal(limited.status, 403);
  assert.equal(limited.json, null);
  const missing = github.parseCurlOutput('HTTP/2 404\r\n\r\n{"message":"Not Found"}');
  assert.equal(missing.status, 404);
  assert.equal(missing.json, null);
});

test('github parseCurlOutput: empty output (curl-level failure) is status 0', () => {
  assert.deepEqual(github.parseCurlOutput(''), { status: 0, body: '', json: null });
  assert.deepEqual(github.parseCurlOutput(null), { status: 0, body: '', json: null });
});

test('github curlArgsFor: proxy, headers and the API url', () => {
  const args = github.curlArgsFor('https://api.github.com/repos/o/r/releases/latest', 'socks5h://127.0.0.1:1819');
  assert.ok(args.includes('--proxy'));
  assert.ok(args.includes('socks5h://127.0.0.1:1819'));
  assert.ok(args.includes('Accept: application/vnd.github+json'));
  assert.ok(args.includes('User-Agent: Kamand'));
  assert.equal(args[args.length - 1], 'https://api.github.com/repos/o/r/releases/latest');
  const direct = github.curlArgsFor('https://api.github.com/repos/o/r/releases/latest', '');
  assert.ok(!direct.includes('--proxy'));
});

test('github parseRelease: the parsed 200 shapes into the detail info', () => {
  const info = github.parseRelease(JSON.parse(RELEASE_BODY), 'https://github.com/o/r/releases/latest', { owner: 'o', repo: 'r', tag: null });
  assert.equal(info.type, 'github');
  assert.equal(info.title, 'o/r');
  // 6.2.2: the tag's source zip rides after the release files.
  assert.equal(info.assets.length, 2);
  assert.equal(info.assets[0].url, 'https://example.com/app-setup.exe');
  assert.equal(info.assets[1].name, 'r-v1.0.0-source.zip');
  assert.equal(info.assets[1].source, true);
});

/* ------------------------------------------------- streammatch.noMatchInfo */

test('streammatch noMatchInfo: the item-32 contract shape', () => {
  const info = streammatch.noMatchInfo('spotify', 'Never Gonna Give You Up Rick Astley', 'https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT');
  assert.equal(info.matchStatus, 'none');
  assert.equal(info.searchedTitle, 'Never Gonna Give You Up Rick Astley');
  assert.equal(info.title, 'Never Gonna Give You Up Rick Astley');
  assert.deepEqual(info.streamMatch, { source: 'spotify', query: 'Never Gonna Give You Up Rick Astley' });
  assert.equal(info.url, 'https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT');
  assert.deepEqual(info.qualities, []);
  assert.equal(info.audio, null);
});

test('streammatch noMatchInfo: blank query stays blank, never crashes', () => {
  const info = streammatch.noMatchInfo('apple', '  ', 'https://music.apple.com/x');
  assert.equal(info.matchStatus, 'none');
  assert.equal(info.title, '');
});

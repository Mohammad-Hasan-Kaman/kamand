'use strict';
/**
 * Unit tests for src/weblogin.js - the pure half of the in-app
 * login for the yt-dlp platforms (v4.2 generalization): platform
 * specs, cookie-domain filtering, session detection, and the
 * Electron-cookie -> Netscape-file conversion yt-dlp consumes.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const W = require('../src/weblogin');

const NOW = 1_800_000_000; // fixed clock for the expiry cases
const FUTURE = NOW + 86_400;
const PAST = NOW - 86_400;

function cookie(over) {
  return {
    name: 'c', value: 'v', domain: '.youtube.com', hostOnly: false,
    path: '/', secure: true, httpOnly: false, session: false,
    expirationDate: FUTURE, ...over,
  };
}

test('specs: the six yt-dlp platforms, unique partitions, https login pages', () => {
  assert.deepEqual(W.PLATFORM_IDS, ['youtube', 'tiktok', 'x', 'pinterest', 'reddit', 'vimeo']);
  const parts = new Set();
  for (const id of W.PLATFORM_IDS) {
    const s = W.specFor(id);
    assert.ok(s, id);
    assert.match(s.loginUrl, /^https:\/\//, id);
    assert.ok(s.sessionCookies.length >= 1, id);
    assert.equal(W.partitionFor(id), `persist:kaman-${id}`);
    assert.ok(!parts.has(W.partitionFor(id)), 'partitions unique');
    parts.add(W.partitionFor(id));
    // A login window must not smell of Electron (Google refuses
    // sign-ins from browsers it cannot vouch for).
    assert.ok(!/electron/i.test(s.userAgent), id);
  }
  // Instagram is deliberately NOT served here (its session feeds
  // src/ig.js, and its partition keeps the 'ig' suffix).
  assert.equal(W.specFor('instagram'), null);
  assert.equal(W.specFor('play'), null);
});

test('domain filtering: own domains and subdomains in, foreign domains out', () => {
  const yt = W.specFor('youtube');
  const list = [
    cookie({ name: 'SID', domain: '.youtube.com' }),
    cookie({ name: 'SAPISID', domain: '.google.com' }),
    cookie({ name: 'sub', domain: '.accounts.google.com' }),
    cookie({ name: 'nodot', domain: 'youtube.com' }),
    cookie({ name: 'evil', domain: '.notyoutube.com' }),
    cookie({ name: 'suffix', domain: '.youtube.com.evil.com' }),
    cookie({ name: 'other', domain: '.tiktok.com' }),
  ];
  const kept = W.filterCookies(list, yt, NOW).map((c) => c.name);
  assert.deepEqual(kept, ['SID', 'SAPISID', 'sub', 'nodot']);
});

test('domain filtering: pinterest regional TLDs match the host pattern', () => {
  const pin = W.specFor('pinterest');
  const list = [
    cookie({ name: '_pinterest_sess', domain: '.pinterest.com' }),
    cookie({ name: '_pinterest_sess', domain: '.pinterest.de' }),
    cookie({ name: 'x', domain: '.pinterest.evil.com' }),
    cookie({ name: 'y', domain: '.google.com' }),
  ];
  assert.equal(W.filterCookies(list, pin, NOW).length, 2);
});

test('expired cookies drop; session cookies (no expiry) stay', () => {
  const yt = W.specFor('youtube');
  const list = [
    cookie({ name: 'dead', expirationDate: PAST }),
    cookie({ name: 'edge', expirationDate: NOW }),
    cookie({ name: 'live', expirationDate: FUTURE }),
    cookie({ name: 'sess', session: true, expirationDate: undefined }),
  ];
  const kept = W.filterCookies(list, yt, NOW).map((c) => c.name);
  assert.deepEqual(kept, ['live', 'sess']);
});

test('hasSession: the named session cookie must be present and non-empty', () => {
  const tk = W.specFor('tiktok');
  assert.equal(W.hasSession([cookie({ name: 'sessionid', value: 'abc', domain: '.tiktok.com' })], tk, NOW), true);
  assert.equal(W.hasSession([cookie({ name: 'sessionid', value: '', domain: '.tiktok.com' })], tk, NOW), false);
  assert.equal(W.hasSession([cookie({ name: 'other', value: 'abc', domain: '.tiktok.com' })], tk, NOW), false);
  // An EXPIRED session cookie is no session.
  assert.equal(W.hasSession([cookie({ name: 'sessionid', value: 'abc', domain: '.tiktok.com', expirationDate: PAST })], tk, NOW), false);
  // X's auth_token lives on either of its two domains.
  const x = W.specFor('x');
  assert.equal(W.hasSession([cookie({ name: 'auth_token', value: 't', domain: '.twitter.com' })], x, NOW), true);
});

test('netscape conversion: flags, HttpOnly prefix, session expiry 0', () => {
  const yt = W.specFor('youtube');
  const list = [
    cookie({ name: 'SID', value: 's1', domain: '.google.com', httpOnly: true, expirationDate: FUTURE }),
    cookie({ name: 'hostonly', value: 'h', domain: 'youtube.com', hostOnly: true, secure: false, session: true, expirationDate: undefined }),
  ];
  const text = W.cookiesToNetscape(list, yt, NOW);
  const lines = text.trim().split('\n');
  assert.equal(lines[0], '# Netscape HTTP Cookie File');
  assert.deepEqual(lines[1].split('\t'),
    ['#HttpOnly_.google.com', 'TRUE', '/', 'TRUE', String(FUTURE), 'SID', 's1']);
  assert.deepEqual(lines[2].split('\t'),
    ['youtube.com', 'FALSE', '/', 'FALSE', '0', 'hostonly', 'h']);
});

test('sessionFileText: null without a session, a full file with one', () => {
  const pin = W.specFor('pinterest');
  assert.equal(W.sessionFileText([cookie({ name: 'csrftoken', domain: '.pinterest.com' })], pin, NOW), null);
  const text = W.sessionFileText([cookie({ name: '_pinterest_sess', value: 's', domain: '.pinterest.com' })], pin, NOW);
  assert.match(text, /_pinterest_sess\ts/);
});

test('round 8: Reddit session is reddit_session on reddit.com', () => {
  const rd = W.specFor('reddit');
  assert.equal(rd.loginUrl, 'https://www.reddit.com/login/');
  assert.equal(W.partitionFor('reddit'), 'persist:kaman-reddit');
  assert.equal(W.hasSession([cookie({ name: 'reddit_session', value: 'abc', domain: '.reddit.com' })], rd, NOW), true);
  assert.equal(W.hasSession([cookie({ name: 'reddit_session', value: 'abc', domain: '.www.reddit.com' })], rd, NOW), true);
  // Any other Reddit cookie is not a session.
  assert.equal(W.hasSession([cookie({ name: 'token', value: 'abc', domain: '.reddit.com' })], rd, NOW), false);
  assert.equal(W.hasSession([cookie({ name: 'reddit_session', value: 'abc', domain: '.notreddit.com' })], rd, NOW), false);
  const text = W.sessionFileText([cookie({ name: 'reddit_session', value: 's', domain: '.reddit.com' })], rd, NOW);
  assert.match(text, /reddit_session\ts/);
});

test('round 8: Vimeo session is the vimeo cookie on vimeo.com', () => {
  const vm = W.specFor('vimeo');
  assert.equal(vm.loginUrl, 'https://vimeo.com/log_in');
  assert.equal(W.partitionFor('vimeo'), 'persist:kaman-vimeo');
  assert.equal(W.hasSession([cookie({ name: 'vimeo', value: 'abc', domain: '.vimeo.com' })], vm, NOW), true);
  assert.equal(W.hasSession([cookie({ name: 'vimeo', value: 'abc', domain: '.player.vimeo.com' })], vm, NOW), true);
  assert.equal(W.hasSession([cookie({ name: 'vimeo_gdpr', value: 'abc', domain: '.vimeo.com' })], vm, NOW), false);
  assert.equal(W.hasSession([cookie({ name: 'vimeo', value: 'abc', domain: '.notvimeo.com' })], vm, NOW), false);
});

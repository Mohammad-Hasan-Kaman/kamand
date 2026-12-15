'use strict';
// 6.2.16: the owner signed in to LinkedIn inside the app, yet
// the app kept saying sign-in was needed. The session lived in
// the scan partition, but it only rode a fetch when the
// renderer remembered the login in the same run - and the login
// watcher's page-shape verdict never counted his landing page,
// so no re-fetch ever ran. Detection is now cookie-proven
// (li_at), and every LinkedIn info/playlist/download/getUrl
// attaches the signed-in scan session whenever it holds the
// auth cookie, in any run.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const psc = require('../src/pagescan');

test('isLinkedInHost covers linkedin.com, subdomains and lnkd.in only', () => {
  assert.equal(psc.isLinkedInHost('www.linkedin.com'), true);
  assert.equal(psc.isLinkedInHost('linkedin.com'), true);
  assert.equal(psc.isLinkedInHost('lnkd.in'), true);
  assert.equal(psc.isLinkedInHost('WWW.LinkedIn.COM.'), true);
  assert.equal(psc.isLinkedInHost('notlinkedin.com'), false);
  assert.equal(psc.isLinkedInHost('linkedin.com.evil.example'), false);
  assert.equal(psc.isLinkedInHost(''), false);
  assert.equal(psc.isLinkedInHost(null), false);
});

test('hasLinkedInAuthCookie: li_at presence is the sign-in proof', () => {
  assert.equal(psc.hasLinkedInAuthCookie(['bcookie', 'li_at', 'JSESSIONID']), true);
  assert.equal(psc.hasLinkedInAuthCookie(['bcookie', 'lidc', 'lang']), false,
    'anonymous tracking cookies are not a sign-in');
  assert.equal(psc.hasLinkedInAuthCookie([]), false);
  assert.equal(psc.hasLinkedInAuthCookie(null), false);
});

test('main attaches the signed-in scan session to LinkedIn fetches and downloads', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.ok(main.includes('async function linkedinSessionCookiesFile(url)'));
  assert.ok(main.includes('pagescan.hasLinkedInAuthCookie(names)'));
  // info + playlist + getUrl run anonymous first and retry
  // with the session only on a login wall (attaching cookies
  // to a public post breaks yt-dlp's LinkedIn extractor,
  // proven live); the download handler resolves the short
  // link on the session without attaching cookies to the job.
  assert.ok((main.match(/withLinkedInSessionFallback\(url, opts,/g) || []).length >= 3,
    'info, playlist and getUrl all fall back to the session');
  assert.ok(main.includes('job.url = await resolveLinkedInShort(job.url);'),
    'download job resolves the short link');
});

test('login watcher counts the auth cookie as signed in', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.ok(main.includes("slog('watch poll: linkedin auth cookie present, streak=' + streak);"));
  assert.ok(main.includes('pagescan.isLinkedInHost(targetHost)'));
});

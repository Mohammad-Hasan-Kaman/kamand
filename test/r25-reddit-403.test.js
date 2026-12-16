'use strict';
// Round 25, item R25-1: a bare Reddit 403 was a dead end.
//
// Reddit answers an anonymous fetch with "Unable to download
// webpage: HTTP Error 403: Blocked" - no login words in it - so
// the detail page showed the raw jargon ("fetch failed - ERROR:
// [Reddit] ... HTTP Error 403: Blocked") and the in-app login
// offer never appeared: friendlyError's Reddit branch and
// isLoginRequiredError both only matched login keywords. A bare
// 403 on a Reddit page now maps to the Reddit login wording and
// earns the login offer, gated on a Reddit URL so another host's
// 403 never borrows it. The actual sign-in stays the user's own
// step, in the site's real page; these tests cover the mapping,
// not a live login.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const P = require('../src/pagescan');
const i18n = require('../src/i18n');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const app = read('renderer/app.js');

// Same extraction as r19-item9: friendlyError is a pure function
// over (T, accountOpts) once pulled out of the renderer source.
function extract(name) {
  const start = app.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${name} not found in renderer/app.js`);
  const end = app.indexOf('\n}\n', start);
  assert.ok(end > start, `${name} has no column-0 closing brace`);
  return app.slice(start, end + 3);
}

const T = i18n.getI18n('fa');
const factory = new Function('T', 'accountOpts',
  `${extract('friendlyError')}\nreturn { friendlyError };`);
const { friendlyError } = factory(T, () => null);

const POST_URL = 'https://www.reddit.com/r/videos/comments/1xkav20/guy_saving_the_deer/';
const BARE_403 = 'ERROR: [Reddit] 1xkav20: Unable to download webpage: HTTP Error 403: Blocked';
const BARE_403_NO_TAG = 'ERROR: Unable to download webpage: HTTP Error 403: Blocked';

test('r25-1: isLoginRequiredError takes a bare Reddit 403 as a login wall', () => {
  assert.equal(P.isLoginRequiredError(BARE_403, POST_URL), true,
    'the hunt reproduction: 403 on a reddit.com post URL');
  assert.equal(P.isLoginRequiredError(BARE_403_NO_TAG, 'https://v.redd.it/61j51qvwkgwc1'), true,
    'a tag-less 403 on a redd.it URL counts too');
  assert.equal(P.isLoginRequiredError(BARE_403), true,
    'no URL passed: the message\'s own [Reddit] tag is the gate');
});

test('r25-1: the 403 gate stays Reddit-only', () => {
  assert.equal(P.isLoginRequiredError(BARE_403, 'https://www.youtube.com/watch?v=x'), false,
    'a passed non-Reddit URL wins over the [Reddit] tag');
  assert.equal(P.isLoginRequiredError(BARE_403_NO_TAG, 'https://www.youtube.com/watch?v=x'), false,
    'a tag-less 403 on another host is a plain failure');
  assert.equal(P.isLoginRequiredError('HTTP Error 404: Not Found', POST_URL), false,
    'a missing post is not a wall');
  assert.equal(P.isLoginRequiredError('Unable to download webpage: timeout', POST_URL), false);
  assert.equal(P.isLoginRequiredError('', POST_URL), false);
  assert.equal(P.isLoginRequiredError(null, POST_URL), false);
});

test('r25-1: a bot-worded 403 still never earns the login button', () => {
  assert.equal(
    P.isLoginRequiredError("Sign in to confirm you're not a bot (HTTP Error 403)", POST_URL), false,
    'a challenge is not an account the user can sign into');
});

test('r25-1: the old login wordings still count', () => {
  assert.equal(P.isLoginRequiredError('Account authentication is required'), true);
  assert.equal(P.isLoginRequiredError('login required'), true);
  assert.equal(P.isLoginRequiredError('Please sign in to watch this video'), true);
});

test('r25-1: friendlyError maps a bare Reddit 403 to the login wording, raw text gone', () => {
  assert.equal(friendlyError(BARE_403, POST_URL), T.redditLoginNeeded);
  assert.equal(friendlyError(BARE_403_NO_TAG, 'https://v.redd.it/61j51qvwkgwc1'), T.redditLoginNeeded);
  const out = friendlyError(BARE_403, POST_URL);
  assert.ok(!/403|Blocked|ERROR/.test(out), 'no raw HTTP code or engine wording remains');
  // The keyword path still maps the same way.
  assert.equal(
    friendlyError('ERROR: [Reddit] x: Account authentication is required', POST_URL),
    T.redditLoginNeeded);
});

test('r25-1: another host\'s 403 never borrows the Reddit wording', () => {
  const out = friendlyError(BARE_403, 'https://www.youtube.com/watch?v=x');
  assert.notEqual(out, T.redditLoginNeeded);
  // 6.2.28: the raw extractor sentence never stays the answer -
  // another host's 403 is the plain generic failure, no raw text.
  assert.equal(out, T.fetchFailed, 'it falls back to the plain generic failure');
  assert.ok(!/403|Blocked|ERROR/.test(out), 'no raw HTTP code or engine wording remains');
  assert.equal(
    friendlyError('ERROR: something 403', 'https://example.com/v/1'),
    T.fetchFailed);
});

test('r25-1: the login wording exists in every language', () => {
  for (const lang of i18n.langs) {
    const dict = i18n.getI18n(lang);
    assert.equal(typeof dict.redditLoginNeeded, 'string', `${lang}.redditLoginNeeded missing`);
    assert.ok(dict.redditLoginNeeded.trim().length > 0, `${lang}.redditLoginNeeded empty`);
    assert.ok(!/403|Blocked/.test(dict.redditLoginNeeded), `${lang}.redditLoginNeeded must not carry raw text`);
  }
  assert.equal(T.redditLoginNeeded,
    'ردیت برای دانلود نیاز به ورود به حساب دارد؛ در صفحه ردیت دکمه «ورود» را بزنید و وارد حسابتان شوید، بعد دوباره تلاش کنید.');
});

test('r25-1: all three login-wall call sites pass the URL', () => {
  assert.ok(app.includes('PSC.isLoginRequiredError(lastInfoErr && lastInfoErr.message, url)'),
    'the swallowed detail error is checked with its URL');
  assert.equal((app.match(/PSC\.isLoginRequiredError\(e && e\.message, url\)/g) || []).length, 2,
    'the thrown detail error and the scan error are both checked with their URL');
});

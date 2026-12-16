'use strict';
// Round 25, F2: an Instagram CDN link is signed - once its
// signature expires the server answers 403 and the queued job
// retried the same dead URL forever, while the row showed curl's
// raw "curl: (22) ... error: 403". The 403 is now a hard failure
// for Instagram only (src/queue.js - other platforms keep 403
// retryable), the queue never re-queues it, and the row says
// plainly that the link expired and the post must be fetched
// again (renderer/app.js terminalErrorText + src/i18n.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const i18n = require('../src/i18n');
const Q = require('../src/queue');

const appSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8')
  // The tree ships CRLF; normalize so the '\n}\n' terminator in extract() matches on either ending.
  .replace(/\r\n/g, '\n');

// Same extraction as test/r19-item9-friendly-errors.test.js:
// both mappers end with a closing brace at column 0.
function extract(name) {
  const start = appSrc.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${name} not found in renderer/app.js`);
  const end = appSrc.indexOf('\n}\n', start);
  assert.ok(end > start, `${name} has no column-0 closing brace`);
  return appSrc.slice(start, end + 3);
}

const T = i18n.getI18n('fa');
const factory = new Function('T', 'accountOpts',
  `${extract('terminalErrorText')}\n${extract('friendlyError')}\nreturn { terminalErrorText, friendlyError };`);
const { terminalErrorText } = factory(T, () => null);

const CURL_403 = 'curl: (22) The requested URL returned error: 403';

test('F2: the expired-link string exists in every language and carries no raw text', () => {
  for (const lang of i18n.langs) {
    const dict = i18n.getI18n(lang);
    assert.equal(typeof dict.errIgLinkExpired, 'string', `${lang}.errIgLinkExpired missing`);
    assert.ok(dict.errIgLinkExpired.trim().length > 0, `${lang}.errIgLinkExpired empty`);
    assert.ok(!/curl|403|HTTP/.test(dict.errIgLinkExpired),
      `${lang}.errIgLinkExpired must not contain raw engine wording`);
  }
  assert.equal(T.errIgLinkExpired, 'لینک دانلود منقضی شد؛ پست را دوباره بررسی کن تا لینک تازه بگیرد.');
});

test('F2: an Instagram 403 row says the link expired, other rows keep their wording', () => {
  assert.equal(terminalErrorText({ platform: 'instagram' }, CURL_403), T.errIgLinkExpired);
  assert.equal(terminalErrorText({ platform: 'instagram' }, 'HTTP 403'), T.errIgLinkExpired);
  // A 403 on another platform is not Instagram's expired link.
  const yt = terminalErrorText({ platform: 'youtube' }, CURL_403);
  assert.ok(!yt.includes('منقضی'), 'a YouTube 403 must not borrow the Instagram wording');
  // 6.2.28: no raw engine sentence stays the queue row's answer -
  // a YouTube 403 gets the plain failure text, no curl/403 jargon.
  assert.equal(yt, T.downloadFailed, 'a YouTube 403 shows the plain failure text');
  assert.ok(!/curl|403/.test(yt), 'no raw curl/403 wording remains');
  // An Instagram failure that is not a 403 keeps its own text.
  assert.ok(!/منقضی/.test(terminalErrorText({ platform: 'instagram' }, 'socket hang up')));
});

test('F2: the queue never retries an Instagram 403, whatever the route', () => {
  const ig = { id: 'ig1', status: 'downloading', platform: 'instagram' };
  assert.equal(Q.isRetryableFailure(CURL_403, ig), false);
  assert.equal(Q.retryPlanFor(ig, Q.isRetryableFailure(CURL_403, ig)).retry, false);
  // The same 403 on another platform still retries (route flip / resume).
  const yt = { id: 'yt1', status: 'downloading', platform: 'youtube' };
  assert.equal(Q.isRetryableFailure(CURL_403, yt), true);
  assert.equal(Q.retryPlanFor(yt, Q.isRetryableFailure(CURL_403, yt)).retry, true);
});

'use strict';
/**
 * Round 14, item 3 tests (v6.1.14): an info fetch ends inside a
 * time budget with a plain error instead of hanging.
 *
 * The hang had two ladders stacked: yt.info()'s own route ladder
 * (up to four routes, each a ~90 s rotation race) inside main.js's
 * withRouteFallback (a second full attempt on the other route) -
 * up to ~12 minutes of "fetching info" with no error at all, and
 * a TikTok fetch was still spinning past 2:53. Now the whole
 * fetch ends inside INFO_TIMEOUT_MS (60 s since round 19, item
 * 10; was 180 s) with 'info-timeout': each route gets the time left as its budget, the main process
 * spends no second budget on the other route, and the detail page
 * does not probe the other endpoint after a timeout. Cancelling
 * the check is untouched (the renderer only abandons its own
 * wait; the engine call was already bounded).
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { YtdlpService, INFO_TIMEOUT_MS } = require('../src/yt');
const i18n = require('../src/i18n');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const app = read('renderer/app.js');
const main = read('main.js');
const ytSrc = read('src/yt.js');

const TIKTOK = 'https://www.tiktok.com/@someone/video/1234567890123456789';

function makeSvc() {
  return new YtdlpService('/nonexistent-vendor-dir');
}

test('r14 item 3: the budget is 60 s, exported for the tests and the report', () => {
  // Round 19, item 10: was 180 s - a fetch that finds nothing
  // in 90 s is already lost (slowest successful cold fetch in
  // the round-19 hunt: 38.3 s), and 180 s left the page frozen
  // on one line for a minute and a half past that.
  assert.equal(INFO_TIMEOUT_MS, 60000);
});

test('r14 item 3: a past deadline stops the ladder before any attempt', async () => {
  const svc = makeSvc();
  let calls = 0;
  await assert.rejects(
    svc._withTunnelFallback(async () => { calls += 1; return 'x'; }, '', false, TIKTOK, Date.now() - 1),
    (e) => e.message === 'info-timeout');
  assert.equal(calls, 0, 'no route is even tried once the budget is gone');
});

test('r14 item 3: without a deadline the ladder keeps its old behaviour', async () => {
  const svc = makeSvc();
  const v = await svc._withTunnelFallback(async () => 'ok', '', false, TIKTOK);
  assert.equal(v, 'ok');
});

test('r14 item 3: each attempt receives the time left, and the ladder stops when it runs out', async () => {
  const svc = makeSvc();
  svc._getTunnelProxy = async () => 'socks5h://127.0.0.1:1080';
  const budgets = [];
  const slowFail = async (_p, left) => {
    budgets.push(left);
    await new Promise((r) => setTimeout(r, 120));
    throw new Error('Connection timed out');
  };
  await assert.rejects(
    svc._withTunnelFallback(slowFail, '', false, TIKTOK, Date.now() + 100),
    (e) => e.message === 'info-timeout');
  // The first attempt ran (its budget was ~100 ms); the second
  // never started, because the first already spent the budget.
  assert.equal(budgets.length, 1, 'one attempt, then the timeout');
  assert.ok(budgets[0] > 0 && budgets[0] <= 100, 'the attempt got the time left');
});

test('r14 item 3: info() surfaces info-timeout through the real ladder', async () => {
  const svc = makeSvc();
  svc._exec = async () => { throw new Error('Connection timed out'); };
  // A clock the hook jumps past the budget: the first route fails
  // retryable at once, and the tunnel step then finds the budget
  // already spent instead of burning a second route.
  const realNow = Date.now;
  let fakeNow = realNow();
  Date.now = () => fakeNow;
  let n = 0;
  svc._getTunnelProxy = async () => { fakeNow += 200000; n += 1; return `socks5h://127.0.0.1:${1080 + n}`; };
  try {
    await assert.rejects(svc.info(TIKTOK, ''), (e) => e.message === 'info-timeout');
  } finally {
    Date.now = realNow;
  }
});

test('r14 item 3: playlist() surfaces info-timeout the same way', async () => {
  const svc = makeSvc();
  svc._exec = async () => { throw new Error('Connection timed out'); };
  const realNow = Date.now;
  let fakeNow = realNow();
  Date.now = () => fakeNow;
  svc._getTunnelProxy = async () => { fakeNow += 200000; return 'socks5h://127.0.0.1:1080'; };
  try {
    await assert.rejects(svc.playlist(TIKTOK, ''), (e) => e.message === 'info-timeout');
  } finally {
    Date.now = realNow;
  }
});

test('r14 item 3: info() and playlist() hand their deadline to the ladder', () => {
  assert.ok(ytSrc.includes('const deadline = Date.now() + INFO_TIMEOUT_MS;'),
    'the deadline is set from the budget');
  assert.ok(ytSrc.includes('this._withTunnelFallback(runRotation, proxy, isYouTubeHost(url), url, deadline)'),
    'info passes its deadline');
  assert.ok(ytSrc.includes('}, proxy, isYouTubeHost(url), url, deadline);'),
    'playlist passes its deadline');
});

test('r14 item 3: infoTimeout exists in every language and differs from fetchFailed', () => {
  for (const lang of i18n.langs) {
    const dict = i18n.getI18n(lang);
    assert.equal(typeof dict.infoTimeout, 'string', `${lang}.infoTimeout missing`);
    assert.ok(dict.infoTimeout.trim().length > 0, `${lang}.infoTimeout empty`);
    assert.notEqual(dict.infoTimeout, dict.fetchFailed, `${lang}: timeout text must differ from fetch-failed`);
  }
  assert.equal(i18n.getI18n('fa').infoTimeout, 'دریافت اطلاعات بیش از حد طول کشید. اتصال را بررسی کنید و دوباره تلاش کنید.');
  assert.equal(i18n.getI18n('en').infoTimeout, 'Fetching info took too long. Check your connection and try again.');
});

test('r14 item 3: the renderer shows the timeout instead of probing on or blaming the link', () => {
  assert.ok(app.includes("if (/info-timeout/.test(m)) return T.infoTimeout || m;"),
    'friendlyError maps the timeout to its own message');
  // Round 15, item 1: a cancelled probe is terminal the same
  // way, so the literal now carries info-cancelled as well.
  assert.ok(app.includes('aparat-channel-not-found|no-media-found|info-timeout|info-cancelled|Sign in to confirm'),
    'a timed-out info probe is terminal, the playlist probe does not run after it');
  assert.ok(app.includes("if (e && /info-timeout|info-cancelled/.test(String(e.message || e))) throw e; return null;"),
    'a timed-out playlist probe is terminal too');
  // Round 16, item 1a generalized the branch: it shows the kept
  // error through friendlyError for every error (friendlyError
  // maps info-timeout to the timeout text), and the bare
  // fetch-failed stays only when no error was kept.
  // Round 23, N27: the kept error now goes through timeoutText,
  // which falls back to friendlyError for every error except a
  // direct-route timeout (there it names the route and the fix).
  assert.ok(app.includes('status.textContent = lastInfoErr\n        ? timeoutText(lastInfoErr) : T.fetchFailed;'),
    'an empty result after a timeout shows the timeout text, not bare fetch-failed');
});

test('r14 item 3: the main process spends no second budget after a timeout', () => {
  // Round 15, item 1: a cancelled check ends the wait the same
  // way, so the literal now carries info-cancelled as well.
  assert.ok(main.includes("if (/info-timeout|info-cancelled/.test(String(e && e.message || ''))) throw e;"),
    'withRouteFallback stops on info-timeout instead of retrying the other route');
});

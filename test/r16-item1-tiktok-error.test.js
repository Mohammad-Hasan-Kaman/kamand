'use strict';
/**
 * Round 16, item 1 tests (v6.1.16): the TikTok fetch failure
 * stops hiding what actually failed, and the ladder stops
 * standing still on it.
 *
 * Two app bugs sat in front of the environmental question:
 * (1a) both detail probes swallowed their errors, so the
 * status line showed only the bare "fetch failed" - a TikTok
 * 403, a removed video and a dead route all read the same;
 * (1b) the 180 s info budget did not bound the tunnel
 * bring-up between routes, so a slow tunnel start could push
 * the call past the budget without ever producing the bright
 * info-timeout message.
 *
 * Round 17, item 1d: the TikTok-only 403 rule (1j) is REMOVED,
 * not kept. Its hypothesis was wrong: the live check on
 * 2026-12-08 showed the app getting a 451, not a 403, on the
 * tunnel egress, while the same video worked direct (5.0 s)
 * and through the 10808 tunnel proxy (4.1 s). No egress has
 * ever answered a TikTok 403, so the rule only burned the
 * whole ladder on a genuinely private video. The tests that
 * pinned the rule are replaced below by tests pinning its
 * absence: a TikTok 403 is terminal again, and the 451 rule
 * is the egress refusal that retries.
 *
 * Round 17, item 1c: the raw message shown for an unknown
 * error is capped at 500 chars, not 160, and the Electron IPC
 * prefix ("Error invoking remote method 'yt:info': ") is
 * stripped first, so the extractor's own words are no longer
 * cut mid-word.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  YtdlpService, isSoftWall, isRetryable, isInfoRetryable,
} = require('../src/yt');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const app = read('renderer/app.js');
const ytSrc = read('src/yt.js');

const TIKTOK = 'https://www.tiktok.com/@someone/video/1234567890123456789';
const TIKTOK_403 = 'ERROR: [TikTok] 1234567890123456789: HTTP Error 403: Forbidden';

test('r16 item 1a: an empty info result shows the kept error, not the bare fetch-failed', () => {
  // Round 23, N27: the kept error now goes through timeoutText,
  // which falls back to friendlyError for every error except a
  // direct-route timeout (there it names the route and the fix).
  assert.ok(app.includes('status.textContent = lastInfoErr\n        ? timeoutText(lastInfoErr) : T.fetchFailed;'),
    'the empty-info branch shows the kept info error through friendlyError');
  assert.ok(!app.includes("? friendlyError(lastInfoErr && lastInfoErr.message, url) : T.fetchFailed;"),
    'no regex-gated branch leaves other errors on the bare line');
  // 6.2.28 (57f8b33): the raw extractor sentence never stays
  // the answer - an unknown error collapses to the plain line.
  assert.ok(app.includes('return T.fetchFailed;'),
    'friendlyError falls back to the plain fetch-failed line');
  assert.ok(!app.includes("T.fetchFailed + ' — ' + m.slice(0, 500)"),
    'the raw message is no longer appended for unknown errors');
  // Round 17, item 1c: the IPC prefix is stripped before any
  // matching or cutting, so it cannot eat the message budget.
  assert.ok(app.includes("replace(/^Error invoking remote method '[^']+':\\s*/, '')"),
    'friendlyError strips the Electron invoke prefix first');
});

test('r16 item 1b: a never-settling tunnel hook ends the ladder inside the deadline', async () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: '' });
  // The tunnel bring-up never settles; the first route fails
  // with a retryable error, so the ladder reaches the hook.
  svc._getTunnelProxy = () => new Promise(() => { /* never settles */ });
  const t0 = Date.now();
  await assert.rejects(
    svc._withTunnelFallback(async () => { throw new Error('HTTP Error 451'); }, '', false, TIKTOK, Date.now() + 800),
    (e) => e.message === 'info-timeout',
  );
  const took = Date.now() - t0;
  assert.ok(took < 10000, `the ladder ended in ${took} ms, not after the hook's unbounded wait`);
});

test('r16 item 1b: without a deadline the hook is awaited as before', async () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: '' });
  svc._getTunnelProxy = async () => {
    await new Promise((r) => setTimeout(r, 300));
    return 'socks5h://127.0.0.1:1080';
  };
  const out = await svc._withTunnelFallback(async (p) => {
    if (!p) throw new Error('HTTP Error 451');
    return `ok:${p}`;
  }, '', false, TIKTOK);
  assert.equal(out, 'ok:socks5h://127.0.0.1:1080', 'the slow hook still serves its route');
});

test('r17 item 1d: the TikTok 403 rule is gone - a 403 is terminal, the 451 still retries', () => {
  assert.equal(isSoftWall(TIKTOK_403, false), false, 'a TikTok 403 is no longer a soft wall');
  assert.equal(isSoftWall(TIKTOK_403, true), false, 'the YouTube gate does not cover it either');
  assert.equal(isRetryable(TIKTOK_403, false), false, 'a TikTok 403 does not retry');
  assert.equal(isInfoRetryable(TIKTOK_403, false), false, 'a TikTok 403 does not retry on info either');
  assert.equal(isSoftWall('ERROR: [TikTok] 1: HTTP Error 451: Unavailable For Legal Reasons', false), true,
    'the observed egress refusal, the 451, still retries');
  assert.equal(isRetryable('ERROR: [TikTok] 1: HTTP Error 451: Unavailable For Legal Reasons', false), true);
  assert.ok(!ytSrc.includes('isTikTokHost'), 'the host gate died with the rule it gated');
  assert.ok(ytSrc.includes('Round 17, item 1d'), 'the removal carries its reason in the code');
});

test('r17 item 1d: the ladder stops on a TikTok 403 instead of burning the routes', async () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: '' });
  svc._getTunnelProxy = async () => 'socks5h://127.0.0.1:1080';
  await assert.rejects(
    svc._withTunnelFallback(async (p) => {
      if (!p) throw new Error(TIKTOK_403);
      return `ok:${p}`;
    }, '', false, TIKTOK),
    (e) => /HTTP Error 403/.test(e.message),
    'a TikTok 403 ends the call on the first route, like any other terminal extractor error',
  );
});

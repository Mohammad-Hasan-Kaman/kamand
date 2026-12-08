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
 * info-timeout message. (1j) the ladder treated a plain TikTok
 * HTTP 403 as terminal - the same egress problem as the 451
 * that round 6 already made retryable - so it stopped after
 * the first route instead of trying the next one.
 *
 * NOTE (honest): item 1j is an engineered guess, not a
 * confirmed diagnosis - the raw extractor error text has not
 * been seen yet (item 1a now surfaces it), so phase 3 must
 * confirm the 403 before this rule is trusted. A truly
 * private TikTok video now burns the whole ladder (bounded
 * by the 180 s info budget) instead of failing at once.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  YtdlpService, isSoftWall, isRetryable, isInfoRetryable, isTikTokHost,
} = require('../src/yt');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const app = read('renderer/app.js');
const ytSrc = read('src/yt.js');

const TIKTOK = 'https://www.tiktok.com/@someone/video/1234567890123456789';
const YOUTUBE = 'https://www.youtube.com/watch?v=jNQXAC9IVRw';
const TIKTOK_403 = 'ERROR: [TikTok] 1234567890123456789: HTTP Error 403: Forbidden';

test('r16 item 1a: an empty info result shows the kept error, not the bare fetch-failed', () => {
  assert.ok(app.includes('status.textContent = lastInfoErr\n        ? friendlyError(lastInfoErr.message, url) : T.fetchFailed;'),
    'the empty-info branch shows the kept info error through friendlyError');
  assert.ok(!app.includes("? friendlyError(lastInfoErr && lastInfoErr.message, url) : T.fetchFailed;"),
    'no regex-gated branch leaves other errors on the bare line');
  assert.ok(app.includes("return T.fetchFailed + ' — ' + m.slice(0, 160);"),
    'friendlyError still appends the raw message (capped at 160 chars) for unknown errors');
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

test('r16 item 1j: a TikTok 403 is retryable, a 403 elsewhere is not', () => {
  assert.equal(isTikTokHost(TIKTOK), true, 'tiktok.com is a TikTok host');
  assert.equal(isTikTokHost('https://www.tiktok.com/@x/video/1'), true);
  assert.equal(isTikTokHost(YOUTUBE), false, 'youtube.com is not');
  assert.equal(isTikTokHost('https://example.com/v/1'), false);
  assert.equal(isSoftWall(TIKTOK_403, false, true), true, 'TikTok 403 is a soft wall');
  assert.equal(isSoftWall(TIKTOK_403, false, false), false, 'the same 403 without the host gate is not');
  assert.equal(isSoftWall(TIKTOK_403, true, false), false, 'the YouTube gate does not cover it either');
  assert.equal(isSoftWall('ERROR: [TikTok] 1: HTTP Error 404: Not Found', false, true), false,
    'only the 403 code counts, not every TikTok error');
  assert.equal(isRetryable(TIKTOK_403, false, true), true);
  assert.equal(isRetryable(TIKTOK_403, false, false), false);
  assert.equal(isInfoRetryable(TIKTOK_403, false, true), true);
  assert.equal(isInfoRetryable(TIKTOK_403, false, false), false);
  assert.ok(ytSrc.includes('isTikTokHost'), 'the host helper exists');
});

test('r16 item 1j: the ladder tries the next route on a TikTok 403 and stops on a foreign 403', async () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: '' });
  svc._getTunnelProxy = async () => 'socks5h://127.0.0.1:1080';
  const out = await svc._withTunnelFallback(async (p) => {
    if (!p) throw new Error(TIKTOK_403);
    return `ok:${p}`;
  }, '', false, TIKTOK);
  assert.equal(out, 'ok:socks5h://127.0.0.1:1080', 'the tunnel route is tried after the TikTok 403');
  await assert.rejects(
    svc._withTunnelFallback(async (p) => {
      if (!p) throw new Error('ERROR: [generic] 1: HTTP Error 403: Forbidden');
      return `ok:${p}`;
    }, '', true, YOUTUBE),
    (e) => /HTTP Error 403/.test(e.message),
    'a non-TikTok 403 still ends the call on the first route',
  );
});

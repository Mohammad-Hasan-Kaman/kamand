'use strict';
/**
 * Round 25, B3 tests (v6.1.27): a diagnosed TikTok 451 must not
 * turn into a generic info-timeout when the fresh tunnel draw
 * eats the 60 s budget.
 *
 * The ladder already kept the first failure in firstErr, but
 * every budget-exhaustion throw inside _withTunnelFallback
 * (attempt, raceHook entry, checkLeft) raised a plain
 * 'info-timeout' and threw it away - so when the fresh tunnel
 * bring-up (2.5-4.5 min forced start against a 60 s budget)
 * spent the time left, the user saw "fetching info took too
 * long / check your connection" instead of the TikTok blocked
 * message, even though the cause was known from the first
 * route. The fix re-throws the recorded 451 at those three
 * sites - but only when it was diagnosed on a proxied route
 * (the tunnel, or the user's own proxy). A 451 on the direct
 * route with the tunnel still untried keeps the timeout
 * (round 16, item 1b: the tunnel might have worked, and the
 * ladder simply ran out of time before it could be tried).
 * Any other first error keeps the old timeout too, so the
 * round 14/15 guarantees for transport and exec-timeout
 * failures are untouched (pinned by the last three tests
 * here, and by the r14/r15/r16 files, which still pass
 * unmodified).
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { YtdlpService } = require('../src/yt');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const ytSrc = read('src/yt.js');

const TIKTOK = 'https://www.tiktok.com/@someone/video/1234567890123456789';
const ERR451 = 'ERROR: [TikTok] 1234567890123456789: HTTP Error 451: Unavailable For Legal Reasons';

/** Run fn with Date.now pinned to a controllable fake clock. */
async function withFakeClock(fn) {
  const realNow = Date.now;
  let fakeNow = realNow();
  Date.now = () => fakeNow;
  const jump = (ms) => { fakeNow += ms; };
  try {
    return await fn({ get now() { return fakeNow; }, jump });
  } finally {
    Date.now = realNow;
  }
}

test('r25 B3: a 451 survives a budget spent inside the tunnel hook (checkLeft)', async () => {
  await withFakeClock(async (clock) => {
    const svc = new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: '' });
    let tunnelCalls = 0;
    let freshCalls = 0;
    svc._getTunnelProxy = async (fresh) => {
      if (fresh) { freshCalls += 1; return 'socks5h://127.0.0.1:1819'; }
      tunnelCalls += 1;
      // The slow fresh-tunnel draw, in miniature: the hook eats
      // the whole budget before handing back a proxy.
      clock.jump(200000);
      return 'socks5h://127.0.0.1:1819';
    };
    await assert.rejects(
      svc._withTunnelFallback(async () => { throw new Error(ERR451); },
        'socks5h://127.0.0.1:1819', false, TIKTOK, clock.now + 100),
      (e) => /HTTP Error 451/.test(e.message),
      'the known 451 is re-thrown, not replaced by info-timeout');
    assert.equal(tunnelCalls, 1, 'the tunnel step ran once');
    assert.equal(freshCalls, 0, 'no fresh draw is burned after the cause is known');
  });
});

test('r25 B3: a 451 survives a budget already spent before the hook runs (raceHook entry)', async () => {
  await withFakeClock(async (clock) => {
    const svc = new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: '' });
    let hookCalls = 0;
    svc._getTunnelProxy = async () => { hookCalls += 1; return 'socks5h://127.0.0.1:1819'; };
    await assert.rejects(
      svc._withTunnelFallback(async () => {
        // The first route itself burns the budget, then 451s.
        clock.jump(200000);
        throw new Error(ERR451);
      }, 'socks5h://127.0.0.1:1819', false, TIKTOK, clock.now + 100),
      (e) => /HTTP Error 451/.test(e.message),
      'the 451 is re-thrown even when the hook is never reached');
    assert.equal(hookCalls, 0, 'the spent budget means the hook never runs');
  });
});

test('r25 B3: a 451 survives a budget spent between the hook and the next attempt', async () => {
  // A clock that advances on every read: the hook leaves 10 ms,
  // checkLeft passes, and the next attempt entry finds nothing
  // left - the third budget-exhaustion site.
  const realNow = Date.now;
  let fakeNow = realNow();
  Date.now = () => { fakeNow += 30; return fakeNow; };
  try {
    const svc = new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: '' });
    svc._getTunnelProxy = async () => 'socks5h://127.0.0.1:1819';
    let attempts = 0;
    const deadline = Date.now() + 100;
    await assert.rejects(
      svc._withTunnelFallback(async () => {
        attempts += 1;
        throw new Error(ERR451);
      }, 'socks5h://127.0.0.1:1819', false, TIKTOK, deadline),
      (e) => /HTTP Error 451/.test(e.message),
      'the 451 is re-thrown from the attempt entry too');
    assert.equal(attempts, 1, 'the second route is never started on a spent budget');
  } finally {
    Date.now = realNow;
  }
});

test('r25 B3: info() surfaces the 451, not info-timeout, when the tunnel step eats the budget', async () => {
  await withFakeClock(async (clock) => {
    const svc = new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: '' });
    svc._exec = async () => { throw new Error(ERR451); };
    svc._getTunnelProxy = async () => {
      clock.jump(200000);
      return 'socks5h://127.0.0.1:1819';
    };
    await assert.rejects(
      // Pinned tunnel proxy, as the renderer sends in auto mode
      // with the tunnel up - the first route is the tunnel, so
      // the 451 is diagnosed on a proxied route.
      svc.info(TIKTOK, 'socks5h://127.0.0.1:1819'),
      (e) => /HTTP Error 451/.test(e.message),
      'the real info path reports the block, so the renderer maps it to errTikTokBlocked');
  });
});

test('r25 B3: boundary - a 451 on the direct route still becomes info-timeout', async () => {
  // Round 16, item 1b: the first route is direct and the tunnel
  // hook eats the budget, so the tunnel was never tried - the
  // timeout is the honest answer, and the 451 is not claimed
  // as the cause.
  await withFakeClock(async (clock) => {
    const svc = new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: '' });
    svc._getTunnelProxy = async () => {
      clock.jump(200000);
      return 'socks5h://127.0.0.1:1819';
    };
    await assert.rejects(
      svc._withTunnelFallback(async () => { throw new Error(ERR451); },
        '', false, TIKTOK, clock.now + 100),
      (e) => e.message === 'info-timeout',
      'a direct-route 451 with an untried tunnel keeps the timeout');
  });
});

test('r25 B3: scope guard - a transport first error still becomes info-timeout', async () => {
  await withFakeClock(async (clock) => {
    const svc = new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: '' });
    svc._getTunnelProxy = async () => {
      clock.jump(200000);
      return 'socks5h://127.0.0.1:1819';
    };
    await assert.rejects(
      svc._withTunnelFallback(async () => { throw new Error('Connection timed out'); },
        'socks5h://127.0.0.1:1819', false, TIKTOK, clock.now + 100),
      (e) => e.message === 'info-timeout',
      'only the 451 is preserved; a transport failure keeps the timeout');
  });
});

test('r25 B3: scope guard - an exec-timeout first error still becomes info-timeout', async () => {
  await withFakeClock(async (clock) => {
    const svc = new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: '' });
    svc._getTunnelProxy = async () => {
      clock.jump(200000);
      return 'socks5h://127.0.0.1:1819';
    };
    await assert.rejects(
      svc._withTunnelFallback(async () => { throw new Error('exec-timeout'); },
        'socks5h://127.0.0.1:1819', false, TIKTOK, clock.now + 100),
      (e) => e.message === 'info-timeout',
      'the round 15 exec-timeout conversion is untouched');
  });
});

test('r25 B3: the three budget sites share one helper and the tail conversion stays', () => {
  const body = ytSrc.slice(ytSrc.indexOf('async _withTunnelFallback'), ytSrc.indexOf('async directUrl'));
  assert.equal((body.match(/throw spentError\(\)/g) || []).length, 3,
    'attempt, raceHook entry and checkLeft all throw the shared helper');
  assert.ok(body.includes("if (deadline && firstErr && firstErr.message === 'exec-timeout') throw new Error('info-timeout');"),
    'the ladder tail still converts exec-timeout to info-timeout');
  // The preserved cause widened with the country-exit ladder: a
  // 451 or any egress rejection diagnosed on a proxied route.
  assert.ok(body.includes("if (firstErr && firstErrProxy && (/HTTP Error 451\\b/i.test(String(firstErr.message || ''))")
    && body.includes('|| isEgressRejection(firstErr.message, url))) return firstErr;'),
    'only a 451/egress rejection diagnosed on a proxied route is preserved');
  assert.ok(body.includes("if (!firstErr) { firstErr = e; firstErrProxy = p || ''; }"),
    'the ladder records which route produced the first error');
});

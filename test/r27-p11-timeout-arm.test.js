'use strict';
/**
 * Round 27, P1-1 tests (v6.1.30): the timeout arm.
 *
 * A timeout carries no HTTP answer, so it can never set
 * sawEgressRejection - and the Psiphon leg above only runs on a
 * refusal. On a host the egress hangs instead of refusing with
 * 451 (TikTok: it answers 451 on some egresses and hangs on
 * others), every route timed out and the ladder reported
 * info-timeout without ever trying the alternate egress. The
 * arm tries Psiphon once in the remaining budget when every
 * route timed out AND the host has an egress-block history -
 * a refusal seen in this session, or a known egress-refusing
 * host (TikTok, documented 451). A timeout anywhere else keeps
 * the old behaviour, and Psiphon still never runs first.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { YtdlpService, isKnownEgressRefusedHost, isTimeoutFailure } = require('../src/yt');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const ytSrc = read('src/yt.js');

const TIKTOK = 'https://www.tiktok.com/@someone/video/1234567890123456789';
const EXAMPLE = 'https://example.com/watch?v=abc123';
const TUNNEL = 'socks5h://127.0.0.1:1819';
const PSIPHON = 'socks5h://127.0.0.1:1899';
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

function makeSvc() {
  const svc = new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: '' });
  svc._getTunnelProxy = async (fresh) => (fresh ? '' : TUNNEL);
  return svc;
}

test('r27 P1-1: a TikTok timeout earns one Psiphon attempt, and it succeeds', async () => {
  await withFakeClock(async (clock) => {
    const svc = makeSvc();
    let psiphonCalls = 0;
    svc._getPsiphonProxy = async () => { psiphonCalls += 1; return PSIPHON; };
    const out = await svc._withTunnelFallback(async (p) => {
      if (p === PSIPHON) return 'ok-via-psiphon';
      throw new Error('exec-timeout');
    }, TUNNEL, false, TIKTOK, clock.now + 60000);
    assert.equal(out, 'ok-via-psiphon', 'the call succeeds through the alternate egress');
    assert.equal(psiphonCalls, 1, 'Psiphon is drawn exactly once');
  });
});

test('r27 P1-1: a timeout on a host without egress history keeps info-timeout', async () => {
  await withFakeClock(async (clock) => {
    const svc = makeSvc();
    let psiphonCalls = 0;
    svc._getPsiphonProxy = async () => { psiphonCalls += 1; return PSIPHON; };
    await assert.rejects(
      svc._withTunnelFallback(async () => { throw new Error('exec-timeout'); },
        TUNNEL, false, EXAMPLE, clock.now + 60000),
      (e) => e.message === 'info-timeout',
      'no history, no alternate egress - the timeout is the honest answer');
    assert.equal(psiphonCalls, 0, 'Psiphon is never drawn for a host without history');
  });
});

test('r27 P1-1: a refusal seen in this session earns the arm on the same host', async () => {
  await withFakeClock(async (clock) => {
    const svc = makeSvc();
    let psiphonCalls = 0;
    svc._getPsiphonProxy = async () => { psiphonCalls += 1; return PSIPHON; };
    // First call: the host refuses with 451 on the pinned route.
    await assert.rejects(
      svc._withTunnelFallback(async (p) => {
        if (p === PSIPHON) throw new Error(ERR451);
        throw new Error(ERR451);
      }, TUNNEL, false, EXAMPLE, clock.now + 60000),
      (e) => /HTTP Error 451/.test(e.message),
      'the first call surfaces the refusal');
    assert.equal(psiphonCalls, 1, 'the first call took the refusal leg');
    // Second call: the same host times out instead - the session
    // history earns the arm, and Psiphon serves it.
    const out = await svc._withTunnelFallback(async (p) => {
      if (p === PSIPHON) return 'ok-via-psiphon';
      throw new Error('exec-timeout');
    }, TUNNEL, false, EXAMPLE, clock.now + 60000);
    assert.equal(out, 'ok-via-psiphon', 'the remembered refusal earns the alternate egress');
    assert.equal(psiphonCalls, 2, 'Psiphon is drawn once per call');
  });
});

test('r27 P1-1: a Psiphon attempt that also times out still reports info-timeout, once', async () => {
  await withFakeClock(async (clock) => {
    const svc = makeSvc();
    let psiphonCalls = 0;
    svc._getPsiphonProxy = async () => { psiphonCalls += 1; return PSIPHON; };
    await assert.rejects(
      svc._withTunnelFallback(async () => { throw new Error('exec-timeout'); },
        TUNNEL, false, TIKTOK, clock.now + 60000),
      (e) => e.message === 'info-timeout',
      'the timeout stands when the alternate egress times out too');
    assert.equal(psiphonCalls, 1, 'the arm draws Psiphon exactly once');
  });
});

test('r27 P1-1: the arm never runs after the refusal leg already tried Psiphon', async () => {
  await withFakeClock(async (clock) => {
    const svc = makeSvc();
    let psiphonCalls = 0;
    svc._getPsiphonProxy = async () => { psiphonCalls += 1; return PSIPHON; };
    await assert.rejects(
      svc._withTunnelFallback(async (p) => {
        if (p === PSIPHON) throw new Error('exec-timeout');
        throw new Error(ERR451);
      }, TUNNEL, false, TIKTOK, clock.now + 60000),
      (e) => /HTTP Error 451/.test(e.message),
      'the diagnosed 451 surfaces (B3), not the timeout');
    assert.equal(psiphonCalls, 1, 'Psiphon is drawn once - by the leg, never again by the arm');
  });
});

test('r27 P1-1: helpers and the close-handler arm', () => {
  assert.equal(isKnownEgressRefusedHost(TIKTOK), true, 'TikTok is a known egress-refusing host');
  assert.equal(isKnownEgressRefusedHost('https://www.tiktok.com/@x/video/1'), true, 'www. prefix included');
  assert.equal(isKnownEgressRefusedHost('https://example.com/watch'), false, 'other hosts are not seeded');
  assert.equal(isKnownEgressRefusedHost('https://www.reddit.com/r/x/'), false, 'Reddit is not seeded - its signal is a fast 403');
  assert.equal(isTimeoutFailure('exec-timeout'), true);
  assert.equal(isTimeoutFailure('info-timeout'), true);
  assert.equal(isTimeoutFailure('download stalled (no progress for 90 s) - tunnel reconnecting'), true);
  assert.equal(isTimeoutFailure('Connection timed out'), true);
  assert.equal(isTimeoutFailure('HTTP Error 451: Unavailable For Legal Reasons'), false);
  assert.equal(isTimeoutFailure(''), false);
  assert.ok(ytSrc.includes("const timeoutRej = !egressRej && isTimeoutFailure(lastError) && this._hasEgressBlockHistory(job.url);"),
    'the close handler computes the timeout arm');
  assert.ok(ytSrc.includes('if (!psiphonTried && (egressRej || timeoutRej) && this._getPsiphonProxy) {'),
    'the close handler earns the alternate egress on a timeout with history');
});

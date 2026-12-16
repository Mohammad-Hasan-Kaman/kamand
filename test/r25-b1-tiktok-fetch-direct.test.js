'use strict';
/**
 * Round 25, B1 tests: the TikTok fetch in 'auto' mode with the
 * tunnel up never tried the direct route.
 *
 * The renderer pins the live tunnel proxy (routeArgFor -> the
 * tunnel snapshot), so main's yt:info takes the pinned branch
 * and withRouteFallback never runs - and the ladder inside
 * yt.info (_withTunnelFallback) had no direct leg at all:
 * tunnel -> system proxy (VPN) -> one fresh tunnel draw.
 * When the tunnel egress answers TikTok with HTTP 451 and the
 * user has no VPN, the fetch failed even though the same video
 * works direct (live check 2026-12-08: direct 5.0 s).
 *
 * The fix adds the direct leg to the ladder, between the system
 * proxy and the fresh draw (a rebuild takes minutes; one direct
 * extraction is cheap), gated by the allowDirectFallback hook
 * main wires from the connection mode: allowed in every mode
 * except 'tunnel', where the mode is the user's explicit choice
 * (round 17, item 1b - the ladder there still never falls back
 * to direct). The Psiphon chain is untouched: this leg is the
 * bare direct route only, no proxy of any kind.
 *
 * No real binary or network is used: the ladder is driven
 * directly with a fake attempt function, like the v6.1.3/v6.1.6
 * ladder tests.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { YtdlpService } = require('../src/yt');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const main = read('main.js');
const ytSrc = read('src/yt.js');

const TIKTOK = 'https://www.tiktok.com/@someone/video/1234567890123456789';
const TUNNEL_PROXY = 'socks5h://127.0.0.1:1819';
const FRESH_PROXY = 'socks5h://127.0.0.1:1820';
const SYSTEM_PROXY = 'http://127.0.0.1:10808';
const ERR_451 = 'ERROR: HTTP Error 451';

/** A service with the ladder hooks wired the way main wires them. */
function svcWith({ allowDirect, system } = {}) {
  const svc = new YtdlpService('/nonexistent-vendor-dir', {
    jsRuntime: '',
    // Main's wiring: allowed in every mode except 'tunnel'.
    allowDirectFallback: allowDirect,
  });
  svc._getTunnelProxy = async (fresh) => (fresh ? FRESH_PROXY : TUNNEL_PROXY);
  svc._getSystemProxy = async () => (system || '');
  return svc;
}

test('r25 B1: a 451 on the pinned tunnel falls back to direct, before any fresh draw', async () => {
  const svc = svcWith({ allowDirect: async () => true, system: '' });
  let freshCalls = 0;
  svc._getTunnelProxy = async (fresh) => {
    if (fresh) { freshCalls += 1; return FRESH_PROXY; }
    return TUNNEL_PROXY;
  };
  const seen = [];
  const out = await svc._withTunnelFallback(async (p) => {
    seen.push(p);
    if (p) throw new Error(ERR_451);
    return `ok:${p === '' ? 'direct' : p}`;
  }, TUNNEL_PROXY, false, TIKTOK);
  assert.equal(out, 'ok:direct', 'the direct leg serves the call');
  assert.deepEqual(seen, [TUNNEL_PROXY, ''], 'tunnel first, then direct - nothing else');
  assert.equal(freshCalls, 0, 'no fresh tunnel draw is paid for once direct works');
});

test('r25 B1: order is tunnel, system proxy, direct, fresh draw', async () => {
  const svc = svcWith({ allowDirect: () => true, system: SYSTEM_PROXY });
  let freshCalls = 0;
  svc._getTunnelProxy = async (fresh) => {
    if (fresh) { freshCalls += 1; return FRESH_PROXY; }
    return TUNNEL_PROXY;
  };
  const seen = [];
  const out = await svc._withTunnelFallback(async (p) => {
    seen.push(p);
    if (p !== FRESH_PROXY) throw new Error(ERR_451);
    return `ok:${p}`;
  }, TUNNEL_PROXY, false, TIKTOK);
  assert.equal(out, `ok:${FRESH_PROXY}`, 'the fresh draw is still the last resort');
  assert.deepEqual(seen, [TUNNEL_PROXY, SYSTEM_PROXY, '', FRESH_PROXY],
    'the system proxy keeps its place before direct, the fresh draw after it');
  assert.equal(freshCalls, 1, 'exactly one fresh draw, after direct also failed');
});

test('r25 B1: in tunnel mode the direct leg never runs (round 17, item 1b)', async () => {
  // Main's getSystemProxy returns '' in tunnel mode too, so the
  // ladder there is tunnel -> fresh draw, exactly as before.
  const svc = svcWith({ allowDirect: () => false, system: '' });
  const seen = [];
  const out = await svc._withTunnelFallback(async (p) => {
    seen.push(p);
    if (p !== FRESH_PROXY) throw new Error(ERR_451);
    return `ok:${p}`;
  }, TUNNEL_PROXY, false, TIKTOK);
  assert.equal(out, `ok:${FRESH_PROXY}`);
  assert.deepEqual(seen, [TUNNEL_PROXY, FRESH_PROXY],
    'no direct attempt in tunnel mode');
});

test('r25 B1: unwired hook keeps the old ladder (no direct leg)', async () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: '' });
  svc._getTunnelProxy = async (fresh) => (fresh ? FRESH_PROXY : TUNNEL_PROXY);
  const seen = [];
  const out = await svc._withTunnelFallback(async (p) => {
    seen.push(p);
    if (p !== FRESH_PROXY) throw new Error(ERR_451);
    return `ok:${p}`;
  }, TUNNEL_PROXY, false, TIKTOK);
  assert.equal(out, `ok:${FRESH_PROXY}`);
  assert.deepEqual(seen, [TUNNEL_PROXY, FRESH_PROXY],
    'without the hook the ladder is the old tunnel-only one, then the fresh draw');
});

test('r25 B1: a call that starts direct does not try direct twice', async () => {
  const svc = svcWith({ allowDirect: () => true, system: '' });
  const seen = [];
  const out = await svc._withTunnelFallback(async (p) => {
    seen.push(p);
    if (p !== FRESH_PROXY) throw new Error(ERR_451);
    return `ok:${p}`;
  }, '', false, TIKTOK);
  assert.equal(out, `ok:${FRESH_PROXY}`);
  assert.deepEqual(seen, ['', TUNNEL_PROXY, FRESH_PROXY],
    'the direct route runs once, as the first leg');
});

test('r25 B1: a non-retryable error still ends the call at once, direct untried', async () => {
  const svc = svcWith({ allowDirect: () => true, system: '' });
  const seen = [];
  await assert.rejects(
    () => svc._withTunnelFallback(async (p) => {
      seen.push(p);
      throw new Error('ERROR: HTTP Error 403');
    }, TUNNEL_PROXY, false, TIKTOK),
    (e) => /HTTP Error 403/.test(e.message),
  );
  assert.deepEqual(seen, [TUNNEL_PROXY], 'a 403 is terminal - no route is burned on it');
});

test('r25 B1: a throwing hook is treated as not-allowed, the ladder continues', async () => {
  const svc = svcWith({ allowDirect: () => { throw new Error('boom'); }, system: '' });
  const seen = [];
  const out = await svc._withTunnelFallback(async (p) => {
    seen.push(p);
    if (p !== FRESH_PROXY) throw new Error(ERR_451);
    return `ok:${p}`;
  }, TUNNEL_PROXY, false, TIKTOK);
  assert.equal(out, `ok:${FRESH_PROXY}`);
  assert.deepEqual(seen, [TUNNEL_PROXY, FRESH_PROXY],
    'the hook failure skips the direct leg instead of failing the call');
});

test('r25 B1: main wires allowDirectFallback from the connection mode', () => {
  // Round 27: the hook also answers false while separated from
  // the system VPN - separation must not leak through the direct
  // leg, exactly as the getSystemProxy hook returns '' there.
  assert.ok(main.includes("allowDirectFallback: () => state.get('tunnelMode', 'auto') !== 'tunnel' && !separatedFromSystem(),"),
    'main allows the direct leg in every mode except tunnel, and never while separated');
  assert.ok(ytSrc.includes('this._allowDirectFallback = '),
    'the service stores the hook from its constructor options');
  assert.ok(ytSrc.includes("if (this._allowDirectFallback && !tried.has('')) {"),
    'the direct leg is gated on the hook and on not having tried direct yet');
  // The direct leg is the bare direct route only: it attempts
  // '' (no proxy of any kind), not a Psiphon or tunnel proxy.
  const leg = ytSrc.slice(ytSrc.indexOf('The direct route (round 25, B1)'), ytSrc.indexOf('// The country exit'));
  // 6.2.1: after an egress refusal the direct leg is a bounded
  // 30 s probe, so it cannot eat the country-exit/Psiphon budget.
  assert.ok(leg.includes("r = await attempt('', sawEgressRejection ? 30000 : undefined);"),
    'the direct leg attempts the bare direct route, bounded after an egress refusal');
});

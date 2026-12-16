'use strict';
/**
 * Round 17, item 1 tests (v6.1.17): the TikTok fetch failure,
 * end to end.
 *
 * (1a) An info fetch fired while the tunnel is still coming up
 * failed at once in 'tunnel' mode: routeOrder() is [] while the
 * tunnel is down, so withRouteFallback threw 'request failed'
 * without spawning yt-dlp once - the same too-early failure
 * the search retry fixed in the renderer (round 16, item 4).
 * The main process now waits up to 30 s for an in-flight
 * bring-up to settle before resolving the route again, in both
 * yt:info and yt:playlist. Only a tunnel that is down with
 * nothing in flight fails at once, as before.
 *
 * (1b) The fresh tunnel draw never actually tried its new
 * egress: the rebuild rebinds the same local port (1819), so
 * the drawn URL equalled an already-tried route and the tried
 * set discarded it - the ladder paid for a rebuild and then
 * threw the draw away. The 451 on the old egress looked like
 * a dead end, and the draw only ever worked when the old
 * process died slowly enough to hand out a new port. The
 * info/playlist ladder and the download ladder now attempt the
 * fresh draw even when its URL matches a tried route, and
 * main's fresh path verifies the egress really changed (exit
 * IP before vs after the rebuild, one extra rebuild when it
 * did not). The WARP identity is never archived: that could
 * trade a tunnel that fails one host for no tunnel at all. In
 * 'tunnel' mode the ladder still never falls back to direct:
 * the mode is the user's explicit choice, and direct working
 * for TikTok on this occasion does not guarantee it.
 *
 * (1c) The raw error text is no longer cut mid-word: the
 * Electron IPC prefix is stripped first and the cap is 500
 * chars, not 160.
 *
 * LIVE CHECK (phase 3): paste a valid TikTok URL in 'tunnel'
 * mode while the tunnel is still coming up (first seconds
 * after launch) - the fetch must wait and then succeed or
 * fail on a real error, never 'request failed' with zero
 * spawns. For the fresh draw: a TikTok 451 on the tunnel
 * egress must trigger a rebuild whose exit IP differs from
 * the one before it, and the fetch must then be attempted on
 * the new egress.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { YtdlpService } = require('../src/yt');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const app = read('renderer/app.js');
const main = read('main.js');
const ytSrc = read('src/yt.js');

const TIKTOK = 'https://www.tiktok.com/@someone/video/1234567890123456789';

/** Extract one top-level `function name(...) {...}` from source
 *  text and return it as a live function, run against the given
 *  globals. Brace-counts while skipping strings and comments, so
 *  the extracted code is the shipped code, not a copy of it. */
function extractFunction(src, name, globals) {
  let start = src.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${name} exists in the shipped source`);
  // Keep the `async` prefix when the function has one: slicing
  // from `function` alone would drop it and break every await.
  if (src.slice(Math.max(0, start - 6), start) === 'async ') start -= 6;
  const open = src.indexOf('{', start);
  let i = open;
  let depth = 0;
  let quote = null;
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  for (; i < src.length; i++) {
    const c = src[i];
    const next = src[i + 1];
    if (lineComment) { if (c === '\n') lineComment = false; continue; }
    if (blockComment) { if (c === '*' && next === '/') { blockComment = false; i++; } continue; }
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (c === '\\') { escaped = true; continue; }
      if (c === quote) quote = null;
      continue;
    }
    if (c === '/' && next === '/') { lineComment = true; continue; }
    if (c === '/' && next === '*') { blockComment = true; continue; }
    if (c === "'" || c === '"' || c === '`') { quote = c; continue; }
    if (c === '{') depth++;
    if (c === '}') { depth--; if (depth === 0) break; }
  }
  assert.ok(depth === 0, `${name} has balanced braces`);
  const code = src.slice(start, i + 1);
  // Timers come from this realm: a fresh vm context has none.
  const ctx = vm.createContext({ ...globals, setTimeout, clearTimeout, setInterval, clearInterval, Date });
  vm.runInContext(`${code};globalThis.__fn = ${name};`, ctx);
  return ctx.__fn;
}

test('r17 item 1a: info and playlist wait for an in-flight tunnel bring-up before failing', () => {
  assert.ok(main.includes('async function waitForTunnelUp(capMs = 30000) {'),
    'the tunnel-up waiter exists with a 30 s cap');
  assert.ok(main.includes("if (tunnel && tunnel.usingTunnel && tunnel.port) return true;"),
    'the waiter resolves true when the tunnel is up');
  assert.ok(main.includes('if (!tunnel || !tunnel.ensureRunning) return false;'),
    'the waiter ends at once when no bring-up is running');
  const infoH = main.slice(main.indexOf("ipcMain.handle('yt:info'"));
  assert.ok(infoH.includes("if (!proxy && tunnel && routeOrder().length === 0 && tunnel.ensureRunning) {"),
    'yt:info waits only when the route list is empty and a bring-up is in flight');
  assert.ok(infoH.includes('await waitForTunnelUp(30000);'),
    'yt:info waits up to 30 s');
  const plH = main.slice(main.indexOf("ipcMain.handle('yt:playlist'"));
  assert.ok(plH.includes("if (!proxy && tunnel && routeOrder().length === 0 && tunnel.ensureRunning) {"),
    'yt:playlist waits the same way');
  assert.ok(plH.includes('await waitForTunnelUp(30000);'),
    'yt:playlist waits up to 30 s');
  // A pinned route never waits: the wait is inside the
  // unpinned handlers only, gated on !proxy.
  assert.ok(!infoH.slice(0, infoH.indexOf('await waitForTunnelUp')).includes('withProxy(proxy)'),
    'the wait runs before any pinned-route branch is taken');
});

test('r17 item 1a: waitForTunnelUp settles true, false-at-once, and false-on-timeout', async () => {
  // Tunnel comes up mid-wait: the waiter sees the shared object change.
  const tunnelUp = { usingTunnel: false, port: 0, ensureRunning: true };
  const waitUp = extractFunction(main, 'waitForTunnelUp', { tunnel: tunnelUp });
  setTimeout(() => { tunnelUp.usingTunnel = true; tunnelUp.port = 1819; tunnelUp.ensureRunning = false; }, 100);
  assert.equal(await waitUp(30000), true, 'a bring-up that finishes resolves true');
  // Nothing in flight and the tunnel down: no wait at all.
  const tunnelDown = { usingTunnel: false, port: 0, ensureRunning: false };
  const waitDown = extractFunction(main, 'waitForTunnelUp', { tunnel: tunnelDown });
  const t0 = Date.now();
  assert.equal(await waitDown(30000), false, 'a settled-down tunnel resolves false');
  assert.ok(Date.now() - t0 < 1000, 'it resolves at once instead of burning the cap');
  // Bring-up running but never settling: false when the cap runs out.
  const tunnelStuck = { usingTunnel: false, port: 0, ensureRunning: true };
  const waitStuck = extractFunction(main, 'waitForTunnelUp', { tunnel: tunnelStuck });
  assert.equal(await waitStuck(100), false, 'a never-settling bring-up resolves false on the cap');
});

test('r17 item 1b: the ladder attempts the fresh draw even when its URL equals a tried route', async () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: '' });
  const proxy = 'socks5h://127.0.0.1:1819';
  let freshCalls = 0;
  let attempts = 0;
  svc._getTunnelProxy = async (fresh) => {
    if (fresh) { freshCalls += 1; return proxy; }
    return proxy;
  };
  const out = await svc._withTunnelFallback(async (p) => {
    attempts += 1;
    // First attempt (the tunnel route) fails with the observed
    // egress refusal; the fresh draw behind the same URL works.
    if (attempts === 1) throw new Error('HTTP Error 451');
    return `ok:${p}#${attempts}`;
  }, proxy, false, TIKTOK);
  assert.equal(freshCalls, 1, 'exactly one fresh draw was asked for');
  assert.equal(attempts, 2, 'the fresh draw was attempted, not discarded as already-tried');
  assert.equal(out, `ok:${proxy}#2`, 'the fresh draw behind the same port serves the call');
});

test('r17 item 1b: the fresh draw still runs only once per call', async () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: '' });
  let freshCalls = 0;
  svc._getTunnelProxy = async (fresh) => {
    if (fresh) { freshCalls += 1; return 'socks5h://127.0.0.1:1819'; }
    return 'socks5h://127.0.0.1:1819';
  };
  await assert.rejects(
    svc._withTunnelFallback(async () => { throw new Error('HTTP Error 451'); }, '', false, TIKTOK),
    (e) => /HTTP Error 451/.test(e.message),
  );
  assert.equal(freshCalls, 1, 'one fresh draw, then the first error is rethrown');
});

test('r17 item 1b: the download ladder no longer discards a fresh draw on the same URL', () => {
  assert.ok(!ytSrc.includes('if (!fp || fp === routeProxy) { failJob(); return; }'),
    'the download fresh-draw check no longer rejects a same-URL draw');
  assert.ok(ytSrc.includes('if (!fp) { failJob(); return; }'),
    'only an empty fresh draw fails the download job now');
});

test('r17 item 1b: main verifies the fresh draw changed the egress, with one extra rebuild', () => {
  assert.ok(main.includes('const prevExit = tunnel.exitIp || null;'),
    'the exit IP is read before the fresh stop');
  assert.ok(main.includes('tunnel.exitIp = null;'),
    'the stale exit IP is cleared so it cannot read as "same"');
  assert.ok(main.includes('tunnel.exitIp === prevExit'),
    'the rebuilt tunnel is compared against the old egress');
  assert.ok(main.includes('ok = await bringUp();'),
    'one extra rebuild runs when the egress did not change');
  assert.ok(main.includes('The identity itself is never archived'),
    'the no-identity-rotation decision is written in the code');
  assert.ok(!/getTunnelProxy[\s\S]{0,2000}_archiveIdentity/.test(main),
    'the fresh path never archives the WARP identity');
});

test('r17 item 1c: friendlyError strips the IPC prefix; unknown errors stay plain (6.2.28)', () => {
  const T = {
    fetchFailed: 'FETCH FAILED',
    blockedMsg: '', igAccountNeeded: '', playPaid: '', playNotFound: '',
    playNotSupported: '', playServiceDown: '', ghNotFound: '', noMediaFound: '',
    infoTimeout: 'TIMEOUT', fetchCancelled: '', githubRateLimited: '',
    igAudioMissing: '', streamMatchFailed: '', botCheckHint: '',
    loginNeededHint: '', redditLoginNeeded: '', vimeoLoginNeeded: '',
    aparatChannelNotFound: '',
    // Round 19, item 9: the TikTok 451 maps to a human string now.
    errTikTokBlocked: 'TIKTOK BLOCKED',
  };
  const friendlyError = extractFunction(app, 'friendlyError', { T, accountOpts: () => null });
  const raw451 = 'ERROR: [TikTok] 1234567890123456789: HTTP Error 451: Unavailable For Legal Reasons';
  const out = friendlyError(`Error invoking remote method 'yt:info': ${raw451}`, TIKTOK);
  assert.ok(!out.includes('Error invoking remote method'), 'the IPC prefix is gone');
  // Round 19, item 9 (updated): a TikTok 451 no longer survives
  // whole after "FETCH FAILED —" - it maps to the human
  // blocked-route wording instead; the raw text is never the main
  // message any more. The 500-char fallback below still covers
  // errors nobody mapped.
  assert.equal(out, 'TIKTOK BLOCKED', 'the TikTok 451 maps to the human wording');
  assert.ok(!out.includes('451'), 'no raw HTTP code remains in the mapped message');
  // 6.2.28: an unmapped raw message is never shown at all -
  // the plain line is the whole answer, however long the raw is.
  const long = `Error invoking remote method 'yt:info': ${'x'.repeat(600)}`;
  assert.equal(friendlyError(long, TIKTOK), 'FETCH FAILED',
    'unknown errors collapse to the plain line, no raw text leaks');
  // The timeout mapping still works with the prefix on.
  assert.equal(friendlyError("Error invoking remote method 'yt:info': info-timeout", TIKTOK), 'TIMEOUT',
    'info-timeout maps to its own text even with the IPC prefix');
});

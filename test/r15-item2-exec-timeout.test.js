'use strict';
/**
 * Round 15, item 2 tests (v6.1.15): a real info timeout surfaces
 * the bright info-timeout message.
 *
 * Root cause (round 14's live test: TikTok errored at ~90-95 s
 * with the generic "fetch failed", never the bright timeout and
 * never at ~180 s): the 90 s kill is Node-side, not a yt-dlp
 * line. execFile's timeout kills the child and reports only
 * "Command failed: <full command line>" with killed=true - no
 * "timed out" wording anywhere - so no pattern in
 * isTransportError / isInfoRetryable matched it. The route
 * ladder therefore treated the first route's timeout kill as a
 * terminal error and stopped after ONE route at ~90 s, and the
 * error was not 'info-timeout', so the main process spent a
 * second yt.info call whose ladder failed fast on the remaining
 * routes, and the renderer swallowed the final error as generic
 * fetchFailed. The 180 s budget never got spent because the
 * ladder exited on the first timeout kill.
 *
 * The fix names the kill at its source (_exec rejects a timeout
 * kill as 'exec-timeout'), makes it retryable so the ladder
 * tries the next route inside the budget, and maps a ladder
 * exhausted on timeouts to 'info-timeout' - the fetch did time
 * out on every route it tried. An abort (cancelInfo) stays a
 * separate 'info-cancelled', never a timeout.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { YtdlpService, INFO_TIMEOUT_MS, isInfoRetryable, isTransportError } = require('../src/yt');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const ytSrc = read('src/yt.js');

const TIKTOK = 'https://www.tiktok.com/@someone/video/1234567890123456789';

function makeSvc() {
  return new YtdlpService('/nonexistent-vendor-dir');
}

// A stand-in yt-dlp that hangs past any short timeout.
function installHangingFake(vendorDir) {
  const dir = path.join(vendorDir, 'yt-dlp');
  fs.mkdirSync(dir, { recursive: true });
  const fake = path.join(dir, 'yt-dlp.exe');
  fs.writeFileSync(fake, '#!/bin/sh\nsleep 30\n', { mode: 0o755 });
  return fake;
}

test('r15 item 2: the 90 s kill is a timeout, not "Command failed"', async () => {
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r15-timeout-'));
  try {
    installHangingFake(vendor);
    const svc = new YtdlpService(vendor, { jsRuntime: '' });
    const t0 = Date.now();
    await assert.rejects(svc._exec(['--version'], 300),
      (e) => e.message === 'exec-timeout');
    assert.ok(Date.now() - t0 < 10000, 'the kill lands at the timeout, not at the sleep');
  } finally { fs.rmSync(vendor, { recursive: true, force: true }); }
});

test('r15 item 2: the old kill message matches no retryable pattern (the hole)', () => {
  // "Command failed:" is also what a plain non-zero exit says,
  // so the message alone can never prove a timeout - the fix
  // keys on err.killed inside _exec instead (see the test above).
  assert.equal(isInfoRetryable('Command failed: /usr/bin/yt-dlp --dump-single-json https://example.com/x', false),
    false, 'the old wording is not retryable, which is why the ladder stopped after one route');
  assert.equal(isTransportError('Command failed: /usr/bin/yt-dlp --version', false), false);
  assert.equal(isInfoRetryable('exec-timeout', false), true,
    'the named timeout is retryable, so the ladder tries the next route');
  assert.equal(isTransportError('exec-timeout'), true);
});

test('r15 item 2: a timeout on one route no longer ends the ladder', async () => {
  const svc = makeSvc();
  svc._getTunnelProxy = async () => 'socks5h://127.0.0.1:1080';
  const tried = [];
  const v = await svc._withTunnelFallback(async (p) => {
    tried.push(p || 'direct');
    if (tried.length === 1) throw new Error('exec-timeout');
    return 'ok-via-tunnel';
  }, '', false, TIKTOK);
  assert.equal(v, 'ok-via-tunnel');
  assert.deepEqual(tried, ['direct', 'socks5h://127.0.0.1:1080'],
    'the ladder moved to the next route after the timeout instead of dying at ~90 s');
});

test('r15 item 2: info() surfaces info-timeout when every route times out', async () => {
  const svc = makeSvc();
  svc._exec = async () => { throw new Error('exec-timeout'); };
  let n = 0;
  svc._getTunnelProxy = async () => { n += 1; return `socks5h://127.0.0.1:${1080 + n}`; };
  await assert.rejects(svc.info(TIKTOK, ''), (e) => e.message === 'info-timeout');
  assert.ok(n >= 1, 'the ladder tried a further route before giving up');
});

test('r15 item 2: playlist() surfaces info-timeout the same way', async () => {
  const svc = makeSvc();
  svc._exec = async () => { throw new Error('exec-timeout'); };
  let n = 0;
  svc._getTunnelProxy = async () => { n += 1; return `socks5h://127.0.0.1:${1080 + n}`; };
  await assert.rejects(svc.playlist(TIKTOK, ''), (e) => e.message === 'info-timeout');
});

test('r15 item 2: without a deadline the raw timeout is kept (search/directUrl)', async () => {
  const svc = makeSvc();
  await assert.rejects(
    svc._withTunnelFallback(async () => { throw new Error('exec-timeout'); }, '', false, TIKTOK),
    (e) => e.message === 'exec-timeout');
});

test('r15 item 2: a cancel during the ladder is info-cancelled, never a timeout', async () => {
  const svc = makeSvc();
  // The rotation hangs on a never-settling _exec; cancelInfo
  // aborts it, and the ladder must not translate that into a
  // timeout or try another route.
  svc._exec = (_args, _timeout, signal) => new Promise((_resolve, reject) => {
    if (signal) signal.addEventListener('abort', () => reject(new Error('info-cancelled')));
  });
  const p = svc.info(TIKTOK, '');
  setTimeout(() => svc.cancelInfo(), 100);
  await assert.rejects(p, (e) => e.message === 'info-cancelled');
});

test('r15 item 2: the budget is 60 s and the mapping lives in the ladder', () => {
  // Round 19, item 10: was 180 s - see r14-item3 above.
  assert.equal(INFO_TIMEOUT_MS, 60000);
  assert.ok(ytSrc.includes("if (err && err.killed) return reject(new Error('exec-timeout'));"),
    '_exec names a timeout kill as exec-timeout');
  assert.ok(ytSrc.includes("|| /^exec-timeout$/.test(m);"),
    'the timeout is retryable');
  assert.ok(ytSrc.includes("if (deadline && firstErr && firstErr.message === 'exec-timeout') throw new Error('info-timeout');"),
    'a ladder exhausted on timeouts reports info-timeout');
});

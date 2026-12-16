'use strict';
/**
 * Round 16, item 7 tests (v6.1.16): cancelling a detail check
 * reaches the Pinterest/X resolver fetches too.
 *
 * cancelInfo used to abort only the rotation and playlist
 * controllers. The resolver phase in info() runs after the
 * ladder, and _fetchPinPage / _fetchJsonCurl took no signal,
 * so a cancel mid-resolver waited out the curl timeouts
 * (up to 25 s per fetch, two X ladders on top) while the
 * renderer already said "cancelled". The resolver now has
 * its own controller in _infoCtls, its signal rides to the
 * curl fetches, an abort rejects with info-cancelled (never
 * resolve-null, which the caller would read as "not found"),
 * and the resolver catches rethrow it.
 *
 * REMAINING GAP (documented in src/yt.js): tunnel bring-up
 * inside _getTunnelProxy (up to 300 s in main) has no abort,
 * so a cancel during that phase still waits it out. Closing
 * it needs an abort at the hook level, outside this fix.
 *
 * The hanging server below is local (127.0.0.1, never
 * responds), so no external network is involved.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const { YtdlpService } = require('../src/yt');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const ytSrc = read('src/yt.js');

const PIN = 'https://www.pinterest.com/pin/1234567890123456789/';

// A local server that accepts the connection and never
// answers: curl sits on it until --max-time or an abort.
async function hangingServer() {
  const server = http.createServer(() => { /* never respond */ });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, url: `http://127.0.0.1:${server.address().port}/pin` };
}

function installFailingFake(vendorDir) {
  const dir = path.join(vendorDir, 'yt-dlp');
  fs.mkdirSync(dir, { recursive: true });
  const fake = path.join(dir, 'yt-dlp.exe');
  fs.writeFileSync(fake, '#!/bin/sh\n'
    + "printf 'ERROR: [Pinterest] 1234567890123456789: No video formats found!\\n' >&2\n"
    + 'exit 1\n', { mode: 0o755 });
  return fake;
}

test('r16 item 7: _fetchPinPage with an aborted signal rejects info-cancelled', async () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: '' });
  const ctl = new AbortController();
  ctl.abort();
  await assert.rejects(
    svc._fetchPinPage('https://www.pinterest.com/pin/1/', '', ctl.signal),
    (e) => e.message === 'info-cancelled',
    'an already-aborted signal rejects at once, never resolve-null',
  );
});

test('r16 item 7: _fetchPinPage aborts a hanging fetch at once', async () => {
  const { server, url } = await hangingServer();
  try {
    const svc = new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: '' });
    const ctl = new AbortController();
    const t0 = Date.now();
    const p = svc._fetchPinPage(url, '', ctl.signal);
    setTimeout(() => ctl.abort(), 200);
    await assert.rejects(p, (e) => e.message === 'info-cancelled');
    assert.ok(Date.now() - t0 < 10000,
      `the hanging pin fetch ended in ${Date.now() - t0} ms, not after its 20 s curl cap`);
  } finally { server.close(); }
});

test('r16 item 7: _fetchJsonCurl aborts a hanging fetch at once', async () => {
  const { server, url } = await hangingServer();
  try {
    const svc = new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: '' });
    const ctl = new AbortController();
    const t0 = Date.now();
    const p = svc._fetchJsonCurl(url, '', ctl.signal);
    setTimeout(() => ctl.abort(), 200);
    await assert.rejects(p, (e) => e.message === 'info-cancelled');
    assert.ok(Date.now() - t0 < 10000,
      `the hanging JSON fetch ended in ${Date.now() - t0} ms`);
  } finally { server.close(); }
});

test('r16 item 7: cancelInfo ends an info() stuck in the Pinterest resolver at once', async () => {
  const { server, url } = await hangingServer();
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r16-resolver-'));
  try {
    installFailingFake(vendor);
    const svc = new YtdlpService(vendor, { jsRuntime: '' });
    // The resolver fetches the pin page; point that fetch at
    // the local hanging server while keeping the real abort
    // wiring (the prototype method, the passed signal).
    const origFetch = YtdlpService.prototype._fetchPinPage;
    svc._fetchPinPage = (u, proxy, signal) => origFetch.call(svc, url, proxy, signal);
    const t0 = Date.now();
    const p = svc.info(PIN, '');
    setTimeout(() => svc.cancelInfo(), 200);
    await assert.rejects(p, (e) => e.message === 'info-cancelled');
    assert.ok(Date.now() - t0 < 10000,
      `the resolver cancel ended the check in ${Date.now() - t0} ms, not after the curl timeouts`);
  } finally {
    server.close();
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});

test('r16 item 7: the resolver controller is registered and its catches rethrow the cancel', () => {
  assert.ok(ytSrc.includes('const resolverCtl = new AbortController();'),
    'info() builds a controller for the resolver phase');
  assert.ok(ytSrc.includes('this._infoCtls.add(resolverCtl);'),
    'the resolver controller is registered where cancelInfo looks');
  assert.ok(ytSrc.includes('p.finally(() => this._infoCtls.delete(resolverCtl)).catch(() => {});'),
    'the controller leaves the registry when the check settles');
  assert.ok(ytSrc.includes('const resolved = await this._pinterestInfo(url, proxy, resolverSignal);'),
    'the Pinterest resolver receives the signal');
  assert.ok(ytSrc.includes('const resolved = await this._xInfo(url, proxy, resolverSignal);'),
    'the X resolver receives the signal');
  assert.ok(ytSrc.includes('_fetchPinPage(url, proxy, signal, maxTimeMs, cookiesFile) {'),
    '_fetchPinPage takes the signal (round 22 budget, then the LinkedIn cookies file)');
  assert.ok(ytSrc.includes('_fetchJsonCurl(url, proxy, signal, headers) {'),
    '_fetchJsonCurl takes the signal');
  assert.ok(ytSrc.includes("if (e && e.message === 'info-cancelled') throw e;"),
    'a resolver catch rethrows the cancel instead of swallowing it');
  assert.ok(ytSrc.includes('REMAINING GAP (documented): tunnel bring-up inside'),
    'the un-abortable tunnel bring-up gap is documented in code');
});

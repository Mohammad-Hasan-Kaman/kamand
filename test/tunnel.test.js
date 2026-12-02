'use strict';
/**
 * Cold-start race (v4.1.0): route resolution in main reads the
 * tunnel's live state at call time. A fetch fired in the first
 * moments after launch - while the launch-time ensure() is still
 * settling - used to read usingTunnel=false and go out direct,
 * because ensure() returned at once while a run was in flight
 * and the info-family handlers never awaited it anyway (unlike
 * yt:download). These tests pin both halves of the fix:
 * ensure() hands back the in-flight run's promise, and the
 * yt:info / yt:playlist / yt:search / yt:getUrl handlers await
 * settleRoute() before resolving their route.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const TunnelManager = require('../src/tunnel');

function deferred() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
}

/** A manager whose network edges are stubbed: detectIp is held
 * open by the test, and a needed tunnel "connects" via adopt. */
function stubbedManager(detect) {
  const t = new TunnelManager('/nonexistent-vendor');
  t.detectIp = () => detect.promise;
  t.findBinary = () => '/bin/true';
  t.adoptExisting = async () => {
    t.usingTunnel = true;
    t.port = 1819;
    return true;
  };
  t._fetchExitIp = async () => {};
  return t;
}

test('ensure(): a call during an in-flight run returns the same promise and waits for the settle', async () => {
  const detect = deferred();
  const t = stubbedManager(detect);
  const p1 = t.ensure();
  assert.equal(t.ensureRunning, true, 'the first call starts a run');
  assert.equal(t.usingTunnel, false, 'route is not settled yet');
  const p2 = t.ensure();
  assert.equal(p2, p1, 'the in-flight run is shared, not re-entered or skipped');
  let settled = false;
  p2.then(() => { settled = true; });
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(settled, false, 'awaiting ensure() must wait for the settle itself');
  detect.resolve({ ip: '203.0.113.7', country: 'IR' });
  await p2;
  assert.equal(settled, true);
  assert.equal(t.ensureRunning, false);
  assert.equal(t.usingTunnel, true, 'the settled route is the tunnel');
  assert.equal(t.proxyUrl(), 'socks5h://127.0.0.1:1819');
});

test('ensure(): after a run settles, the next call starts a fresh run', async () => {
  const detects = [deferred(), deferred()];
  let calls = 0;
  const t = new TunnelManager('/nonexistent-vendor');
  t.detectIp = () => detects[calls++].promise;
  const p1 = t.ensure();
  detects[0].resolve(null); // offline path: settles at once
  await p1;
  assert.equal(t.ensureRunning, false);
  const p2 = t.ensure();
  assert.notEqual(p2, p1, 'a settled run is not replayed');
  assert.equal(calls, 2, 'the second call really re-runs detection');
  detects[1].resolve(null);
  await p2;
  assert.equal(t.ensureRunning, false);
});

test('ensure(): direct-mode and offline settles still resolve (no hang)', async () => {
  const detect = deferred();
  const t = new TunnelManager('/nonexistent-vendor');
  t.detectIp = () => detect.promise;
  const p = t.ensure();
  detect.resolve(null);
  await p; // would hang the suite if the promise never settled
  assert.equal(t.isActive, false);
  assert.equal(t.usingTunnel, false);
});

/* ------------------------------------------------ source guards */

const tunnelSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'tunnel.js'), 'utf8');
const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');

test('tunnel.js: ensure() returns the in-flight promise while a run is active', () => {
  const at = tunnelSrc.indexOf('ensure(force) {');
  assert.notEqual(at, -1, 'ensure() not found');
  const head = tunnelSrc.slice(at, at + 400);
  assert.match(head, /if \(this\.ensureRunning\) return this\._ensurePromise/,
    'a mid-run call must hand back the in-flight promise');
  assert.match(head, /this\._ensurePromise = this\._ensureRun\(!!force\)/,
    'a fresh call must store the run it starts');
});

function mainFnBody(signature) {
  const start = mainSrc.indexOf(signature);
  assert.notEqual(start, -1, `${signature} not found in main.js`);
  return mainSrc.slice(start, mainSrc.indexOf('\n}', start));
}

function handlerBody(name) {
  const start = mainSrc.indexOf(`ipcMain.handle('${name}'`);
  assert.notEqual(start, -1, `${name} handler not found in main.js`);
  const next = mainSrc.indexOf('ipcMain.handle(', start + 10);
  return mainSrc.slice(start, next === -1 ? undefined : next);
}

test('main.js: settleRoute mirrors yt:download (unpinned route only, ensure awaited, bounded in v4.8)', () => {
  const body = mainFnBody('async function settleRoute(proxy)');
  assert.match(body, /if \(!proxy && tunnel\)/, 'only an unpinned route waits');
  assert.match(body, /await Promise\.race\(\[\s*\n?\s*tunnel\.ensure\(\)/, 'the settle is awaited (raced, not fire-and-forget)');
  assert.match(body, /setTimeout\(r, 2500\)/, 'the wait is bounded at 2.5 s so a rebuild cannot freeze every fetch (v4.8)');
});

for (const [name, routeCall] of [
  ['yt:search', 'yt.search('],
  ['yt:playlist', 'yt.playlist('],
  ['yt:getUrl', 'yt.directUrl('],
]) {
  test(`main.js: ${name} settles the route before resolving it`, () => {
    const body = handlerBody(name);
    const settleAt = body.indexOf('await settleRoute(proxy);');
    assert.notEqual(settleAt, -1, `${name} must await settleRoute`);
    assert.ok(body.indexOf(routeCall, settleAt) > settleAt,
      `${name} must resolve its route only after the settle`);
  });
}

test('main.js: yt:info settles the route before the Instagram API call', () => {
  const body = handlerBody('yt:info');
  const settleAt = body.indexOf('await settleRoute(proxy);');
  assert.notEqual(settleAt, -1, 'yt:info must await settleRoute');
  assert.ok(body.indexOf('igInfo(url', settleAt) > settleAt,
    'the IG api/v1 call (which reads the tunnel state itself) runs after the settle');
  assert.ok(body.indexOf('withRouteFallback', settleAt) > settleAt,
    'the stock extractor fallback also resolves after the settle');
});

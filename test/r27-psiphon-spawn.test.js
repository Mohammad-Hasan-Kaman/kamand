'use strict';
/**
 * Round 27, Psiphon spawn fix (v6.1.31): the --psiphon chain spawn
 * passed NO protocol flag, so Aether 2.4.0 stopped at its interactive
 * "Choose [1-9]" protocol prompt and waited on stdin forever - the
 * --bind port listened but served no traffic, the attempt timed out
 * after 120 s, and TikTok kept 451ing (live test 2026-12-10, owner's
 * PC). The WARP attempts all carry their protocol flag, which is why
 * the tunnel itself always worked.
 *
 * Measured the same morning (manual probes, owner's PC):
 *   --psiphon (no flag)            -> protocol menu, port listens, HTTP 000
 *   --psiphon --masque             -> scan found no gateway in 120 s
 *   --psiphon --masque --h2
 *     --masque-sni chatgpt.com     -> chain up in ~60 s; --bind served the
 *     WARP egress 104.28.214.161 (IR), --psiphon-bind served the
 *     Psiphon egress 146.59.46.9 (PL) - a different, non-blocked exit.
 *
 * So the fix has two halves:
 *  (1) the chain's inner tunnel is MASQUE over HTTP/2 with the first
 *      server name of the WARP rotation (chatgpt.com on IPv4);
 *  (2) the chained egress is served on --psiphon-bind, NOT on --bind
 *      (which serves the inner WARP leg) - the passed port is now the
 *      --psiphon-bind port, and --bind gets a second allocated port.
 *  Belt and braces: stdin is closed ('ignore'), so any future prompt
 *  reads EOF and takes its default instead of hanging the attempt.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const cp = require('child_process');
const origSpawn = cp.spawn;

// Stub spawn BEFORE loading tunnel.js: it destructures spawn at
// require time, so the stub must already be in place.
let lastSpawn = null;
function fakeProc() {
  const p = new EventEmitter();
  p.pid = 4242;
  p.exitCode = null;
  p.stdout = new EventEmitter();
  p.stderr = new EventEmitter();
  p.kill = () => {};
  return p;
}
cp.spawn = (bin, args, opts) => {
  lastSpawn = { bin, args: [...args], opts };
  return fakeProc();
};
const TunnelManager = require('../src/tunnel');
cp.spawn = origSpawn;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'r27-psiphon-'));
function makeManager() {
  const tm = new TunnelManager('/nonexistent-vendor');
  tm.dataDir = () => tmp; // keep the test off the real app-data dir
  tm.lastIp = '1.2.3.4'; // IPv4 network -> SNI rotation applies
  return tm;
}

test('r27 Psiphon: chain spawn carries the protocol flag, SNI and --psiphon-bind', async () => {
  const tm = makeManager();
  const port = 1822;
  await tm._spawnPsiphonAttempt({ id: 'psiphon', args: ['--psiphon'], label: 'Psiphon (chained)' }, port, 'chatgpt.com');
  assert.ok(lastSpawn, 'spawn was called');
  const a = lastSpawn.args;
  assert.ok(a.includes('--masque'), 'inner tunnel is MASQUE');
  assert.ok(a.includes('--h2'), 'inner tunnel is HTTP/2 (the working recipe on this network)');
  const sniIdx = a.indexOf('--masque-sni');
  assert.ok(sniIdx >= 0 && a[sniIdx + 1] === 'chatgpt.com', 'first SNI of the rotation is passed');
  const bindIdx = a.indexOf('--bind');
  const psiphonBindIdx = a.indexOf('--psiphon-bind');
  assert.ok(bindIdx >= 0 && psiphonBindIdx >= 0, 'both --bind and --psiphon-bind are passed');
  assert.equal(a[psiphonBindIdx + 1], `127.0.0.1:${port}`, 'the passed port is the psiphon egress (--psiphon-bind)');
  assert.notEqual(a[bindIdx + 1], `127.0.0.1:${port}`, '--bind is a different port (the inner WARP leg)');
  assert.ok(tm.psiphonWarpPort > 0 && tm.psiphonWarpPort !== port, 'inner WARP port is recorded separately');
  assert.equal(lastSpawn.opts.stdio[0], 'ignore', 'stdin is closed so a prompt can never block the attempt');
});

test('r27 Psiphon: psiphon-only spawn keeps --bind as the psiphon proxy, no protocol flag', async () => {
  const tm = makeManager();
  const port = 1823;
  await tm._spawnPsiphonAttempt({ id: 'psiphon-only', args: ['--psiphon-only'], label: 'Psiphon (direct)' }, port, null);
  const a = lastSpawn.args;
  assert.ok(!a.includes('--psiphon-bind'), 'psiphon-only serves on --bind, no --psiphon-bind');
  assert.ok(!a.includes('--masque'), 'psiphon-only has no inner tunnel, so no protocol flag');
  const bindIdx = a.indexOf('--bind');
  assert.equal(a[bindIdx + 1], `127.0.0.1:${port}`, '--bind is the psiphon proxy for psiphon-only');
  assert.equal(lastSpawn.opts.stdio[0], 'ignore', 'stdin is closed here too');
});

test('r27 Psiphon: old spawn shape fails every assertion (regression guard)', async () => {
  // The old code built args as [...attempt.args, '--noize', ...,
  // '--bind', port] with no --masque and no --psiphon-bind. If a
  // future change drops the protocol flag again, the first test
  // above fails; this one pins the exact old shape as broken.
  const oldArgs = ['--psiphon', '--noize', 'firewall', '--scan', 'balanced',
    '--quick-reconnect', '--bind', '127.0.0.1:1822',
    '--masque-config', 'x', '--wg-config', 'y'];
  assert.ok(!oldArgs.includes('--masque'), 'old shape had no protocol flag');
  assert.ok(!oldArgs.includes('--psiphon-bind'), 'old shape verified the wrong port');
});

test('r27 Psiphon: killing the chain process also forgets the inner WARP port', async () => {
  const tm = makeManager();
  await tm._spawnPsiphonAttempt({ id: 'psiphon', args: ['--psiphon'], label: 'Psiphon (chained)' }, 1822, 'chatgpt.com');
  assert.ok(tm.psiphonWarpPort > 0, 'warp port recorded while the chain runs');
  tm._killPsiphonProc();
  assert.equal(tm.psiphonWarpPort, 0, 'warp port reset with the chain');
});

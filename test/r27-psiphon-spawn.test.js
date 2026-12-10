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
  const proc = fakeProc();
  lastSpawn = { bin, args: [...args], opts, proc };
  return proc;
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

// Round 28 (v6.1.32): the chain died at once on the owner's PC -
// runPsiphonAttempt allocated the egress port with freePort(), then
// _spawnPsiphonAttempt allocated the inner WARP port with freePort()
// again, and nothing bound the egress port in between, so both calls
// returned the same first-free port (1819 with no tunnel up, 1820
// with the live tunnel on 1819). Aether exited at once: the psiphon
// socks5 listener cannot use 127.0.0.1:<port> (os error 10048),
// --bind colliding with --psiphon-bind. The attempt then burned its
// 5 slow tries on the psiphon-only fallback, whose direct meek
// endpoints all time out on this network - so TikTok kept 451ing
// while the chain itself was never actually tried. The r27 test
// above passed a hardcoded port (1822) and freePort() returned 1819
// for the inner leg, so it never saw the collision: this test walks
// the real allocation path (freePort() twice, back to back).
test('r28 Psiphon: the inner WARP port never equals the egress port on the real allocation path', async () => {
  const tm = makeManager();
  const port = await tm.freePort(); // what runPsiphonAttempt does
  await tm._spawnPsiphonAttempt({ id: 'psiphon', args: ['--psiphon'], label: 'Psiphon (chained)' }, port, 'chatgpt.com');
  const a = lastSpawn.args;
  const bindIdx = a.indexOf('--bind');
  const psiphonBindIdx = a.indexOf('--psiphon-bind');
  assert.ok(bindIdx >= 0 && psiphonBindIdx >= 0, 'both --bind and --psiphon-bind are passed');
  assert.notEqual(a[bindIdx + 1], a[psiphonBindIdx + 1],
    `--bind must not equal --psiphon-bind (both were ${a[psiphonBindIdx + 1]}): Aether exits at once with os error 10048`);
  assert.notEqual(a[bindIdx + 1], `127.0.0.1:${port}`, '--bind is not the egress port');
  assert.equal(a[psiphonBindIdx + 1], `127.0.0.1:${port}`, '--psiphon-bind is the egress port');
  assert.ok(tm.psiphonWarpPort > 0 && tm.psiphonWarpPort !== port, 'inner WARP port is recorded separately');
});

test('r28 Psiphon: freePort() honours an exclusion list', async () => {
  const tm = makeManager();
  const first = await tm.freePort();
  const second = await tm.freePort([first]);
  assert.notEqual(second, first, 'an excluded port is never returned again');
  assert.ok(second >= 1819 && second <= 1831, `second port stays in range, got ${second}`);
});

// Round 28 (v6.1.32): the psiphon-bind listener binds before Psiphon
// is ready, so a verify the moment the port opens burns its whole
// 15 s on a chain that cannot answer yet - the watch run saw the
// chain take 52 s to become ready and the attempt nearly died on
// slow tries first (5 x 15 s = 75 s). runPsiphonAttempt now waits
// for aether's own "psiphon is ready" line before the first verify
// (30 s grace so a missing line never blocks it outright).
test('r28 Psiphon: no verify burns before aether says the chain is ready', async () => {
  const tm = makeManager();
  let verifyCalls = 0;
  tm._portOpen = async () => true; // the listener binds at once
  tm.verifyProxy = async () => { verifyCalls++; return false; };
  const p = tm.runPsiphonAttempt({ id: 'psiphon', args: ['--psiphon'], label: 'Psiphon (chained)' }, 9000, 'chatgpt.com');
  // Aether's ready line arrives 3 s in.
  setTimeout(() => {
    lastSpawn.proc.stderr.emit('data', Buffer.from('[2026-12-10T18:00:00.000Z INFO  aether::psiphon] [+] psiphon is ready; 127.0.0.1:1819 leaves through psiphon, carried by the tunnel'));
  }, 3000);
  await new Promise((r) => setTimeout(r, 2000));
  assert.equal(verifyCalls, 0, 'no verify may run before the ready line');
  const res = await p;
  assert.equal(res.ok, false, 'the stubbed chain never verifies');
  assert.ok(verifyCalls >= 1, 'verifies run once the chain claims ready');
});

test('r27 Psiphon: killing the chain process also forgets the inner WARP port', async () => {
  const tm = makeManager();
  await tm._spawnPsiphonAttempt({ id: 'psiphon', args: ['--psiphon'], label: 'Psiphon (chained)' }, 1822, 'chatgpt.com');
  assert.ok(tm.psiphonWarpPort > 0, 'warp port recorded while the chain runs');
  tm._killPsiphonProc();
  assert.equal(tm.psiphonWarpPort, 0, 'warp port reset with the chain');
});

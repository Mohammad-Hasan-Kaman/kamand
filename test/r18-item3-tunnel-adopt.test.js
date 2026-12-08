'use strict';
/**
 * Round 18, item 3 tests (v6.1.18): the tunnel adopt scan
 * stops burning the bring-up budget on a stale listener.
 *
 * What the round-17 human test saw: after a direct -> tunnel
 * toggle, the tunnel sat in 'checking' for over 34 s while
 * the search waiter gave up at 30 s - then came up in <=2 s
 * on the immediate repeat. The toggle leaves a stale Aether
 * behind: stop() never kills an adopted process (it is not
 * ours to manage), so the old listener still answers TCP
 * while its WARP session passes no traffic - and the old
 * adopt scan verified each such port with the full 30 s
 * proxy budget, port after port, before any fresh attempt
 * even started. The scan now has one total budget (default
 * 15 s) and each port gets at most 10 s of it; a healthy
 * route verifies on its first try in ~1-4 s (v6.1.4
 * measurement), so 10 s still leaves 2.5-10x margin.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const TunnelManager = require('../src/tunnel');

function manager() {
  return new TunnelManager('/nonexistent-vendor');
}

test('r18 item 3: a healthy listener still adopts at once', async () => {
  const t = manager();
  t._portInUse = async () => true;
  t.verifyProxy = async () => true;
  t._fetchExitIp = async () => {};
  assert.equal(await t.adoptExisting(), true, 'a working listener adopts');
  assert.equal(t.usingTunnel, true, 'the route is the tunnel');
  assert.equal(t.port, 1819, 'the first listening port is adopted');
  assert.equal(t.protocolLabel, 'existing tunnel');
});

test('r18 item 3: no single port gets more than 10 s of verify budget', async () => {
  const t = manager();
  const budgets = [];
  t._portInUse = async () => true;
  t.verifyProxy = async (_proxy, timeoutMs) => { budgets.push(timeoutMs); return false; };
  assert.equal(await t.adoptExisting(), false, 'thirteen dead listeners adopt nothing');
  assert.equal(budgets.length, 13, 'every port in range is still tried');
  assert.ok(budgets.every((b) => b <= 10000), 'no port gets more than the 10 s cap');
  assert.equal(budgets[0], 10000, 'the first port gets the full 10 s');
});

test('r18 item 3: the total adopt budget ends the scan instead of walking every port', async () => {
  const t = manager();
  let calls = 0;
  t._portInUse = async () => true;
  // A listener that burns 400 ms per verify and never passes.
  t.verifyProxy = async () => {
    calls += 1;
    await new Promise((r) => setTimeout(r, 400));
    return false;
  };
  const t0 = Date.now();
  // A 300 ms budget: the first verify already outlives it, so
  // the scan must stop after that one port.
  assert.equal(await t.adoptExisting(300), false, 'nothing adopts');
  assert.equal(calls, 1, 'the scan stops after the first dead port instead of walking all thirteen');
  assert.ok(Date.now() - t0 < 2000, 'the scan ends with the budget, not with the port list');
});

test('r18 item 3: a dead listener is logged with its elapsed time', async () => {
  const t = manager();
  const logs = [];
  t.on('log', (m) => logs.push(m));
  t._portInUse = async (port) => port === 1819;
  t.verifyProxy = async () => false;
  assert.equal(await t.adoptExisting(), false);
  assert.ok(logs.some((m) => /Port 1819 answers but passes no traffic \(\d+ ms\)/.test(m)),
    'the failed port leaves a timed trace for the next stall');
});

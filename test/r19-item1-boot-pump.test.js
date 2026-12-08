'use strict';
// Round 19, item 1: the boot pump must wait for the tunnel to
// settle before starting restored jobs. The boot used to pump
// while proxy was still '', so in tunnel mode every restored
// job spawned with route '' and failed at once with
// tunnel-unavailable - one zombie failed row per launch
// (round 18 human test: 6 rows = 6 launches).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const routes = require('../src/routes');
const { shouldHoldBootPump, BOOT_PUMP_TUNNEL_WAIT_MS } = routes;

const appSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8');

test('item 1: the boot pump holds only while the tunnel is still settling', () => {
  // Tunnel mode, no proxy yet, still checking, a queued job waiting: hold.
  assert.equal(shouldHoldBootPump('tunnel', '', 'checking', true), true);
  // The tunnel is up (proxy set): pump at once.
  assert.equal(shouldHoldBootPump('tunnel', 'http://127.0.0.1:1819', 'tunnel', true), false);
  // The tunnel settled into its up state even before the proxy
  // variable caught up: pump at once.
  assert.equal(shouldHoldBootPump('tunnel', '', 'tunnel', true), false);
  // The tunnel settled into a failure ('error'/'offline'): pump
  // anyway, so the jobs fail honestly with retry buttons instead
  // of waiting forever on a tunnel that will never come up.
  assert.equal(shouldHoldBootPump('tunnel', '', 'error', true), false);
  assert.equal(shouldHoldBootPump('tunnel', '', 'offline', true), false);
  // A mode that never uses the tunnel pumps at once: in 'auto'
  // an unsettled tunnel falls back to direct (main.js
  // withProxy), it does not throw tunnel-unavailable.
  assert.equal(shouldHoldBootPump('auto', '', 'checking', true), false);
  assert.equal(shouldHoldBootPump('direct', '', 'checking', true), false);
  // No queued job: nothing to hold for.
  assert.equal(shouldHoldBootPump('tunnel', '', 'checking', false), false);
});

test('item 1: the fallback wait is bounded and covers the worst observed settle', () => {
  // Round 17 saw a tunnel take more than 34 s to settle after
  // a mode toggle; the bound must cover that with room.
  assert.ok(BOOT_PUMP_TUNNEL_WAIT_MS >= 40000, `bound is ${BOOT_PUMP_TUNNEL_WAIT_MS} ms`);
  assert.ok(BOOT_PUMP_TUNNEL_WAIT_MS <= 60000, `bound is ${BOOT_PUMP_TUNNEL_WAIT_MS} ms`);
});

test('item 1: the boot call site holds the pump and falls back bounded', () => {
  assert.ok(appSrc.includes('shouldHoldBootPump(cfg.connMode, proxy, net.state,'),
    'the boot pump must ask shouldHoldBootPump before pumping');
  assert.ok(appSrc.includes('setTimeout(() => pump(), R.BOOT_PUMP_TUNNEL_WAIT_MS)'),
    'the held boot pump must re-pump after a bounded wait');
});

test('item 1: the tunnel-up handler still pumps when the tunnel comes up', () => {
  // The held boot pump is only picked up because the
  // tunnel-status handler pumps on tunnel-up; if that call
  // ever disappears, held jobs wait out the full bound.
  const m = /onTunnelStatus[\s\S]{0,400}?if \(s && s\.usingTunnel\) pump\(\);/.exec(appSrc);
  assert.ok(m, 'onTunnelStatus must pump when the tunnel comes up');
});

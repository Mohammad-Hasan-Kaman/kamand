'use strict';
/**
 * Round 25, VPN separation: the two-mode setting (v6.1.39).
 *
 * Modes (exact owner labels): 'separate' = 'جداسازی از اتصال سیستم'
 * (always separate), 'off' = 'خاموش' (never separate; the app uses
 * the system connection as before). The third mode 'auto'
 * ('تشخیص خودکار', separate only when a system VPN is on) was
 * retired in v6.1.39: a stored 'auto' migrates to 'separate' -
 * that is what auto already did with the owner's system VPN on -
 * and anything unknown falls back to 'separate', the new default.
 *
 * The tunnel tests fake the network (detectIp) and the VPN
 * (detectSystemVpn) and pin the decision matrix: in 'separate'
 * the app's own tunnel must come up even for a non-blocked
 * egress country - and in 'off' it must not, unless the old
 * country rule (a blocked egress) calls for it.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const state = require('../src/state');
const TunnelManager = require('../src/tunnel');
const { normalizeMode, isSeparated, MODES } = require('../src/vpnSeparation');

const DE = { ip: '203.0.113.7', country: 'DE' }; // non-blocked egress
const IR = { ip: '5.6.7.8', country: 'IR' };
const VPN_ON = { on: true, adapters: [{ name: 'Tailscale Tunnel', kind: 'tailscale', up: true }], checkedAt: 1, source: 'net-adapter' };
const VPN_OFF = { on: false, adapters: [], checkedAt: 1, source: 'net-adapter' };

test('modes: the two stored values, nothing else', () => {
  assert.deepEqual(MODES, ['separate', 'off']);
  assert.equal(normalizeMode('separate'), 'separate');
  assert.equal(normalizeMode('off'), 'off');
  // The retired 'auto' migrates to 'separate'.
  assert.equal(normalizeMode('auto'), 'separate');
  for (const bad of [undefined, null, '', 'on', 'ON', 'bogus', 1, {}]) {
    assert.equal(normalizeMode(bad), 'separate', `bogus value ${JSON.stringify(bad)} must fall back to separate`);
  }
});

test('isSeparated: separate always, off never', () => {
  assert.deepEqual(isSeparated('separate', VPN_ON), { separated: true, reason: 'always' });
  assert.deepEqual(isSeparated('separate', VPN_OFF), { separated: true, reason: 'always' });
  assert.deepEqual(isSeparated('separate', null), { separated: true, reason: 'always' });
  assert.deepEqual(isSeparated('off', VPN_ON), { separated: false, reason: 'off' });
  assert.deepEqual(isSeparated('off', VPN_OFF), { separated: false, reason: 'off' });
  // A stored 'auto' (or anything bogus) behaves as 'separate'.
  assert.deepEqual(isSeparated('auto', VPN_OFF), { separated: true, reason: 'always' });
  assert.deepEqual(isSeparated('bogus', VPN_ON), { separated: true, reason: 'always' });
});

/** A manager whose network and VPN edges are stubbed. */
function stubbedManager(detectIp, sysVpn) {
  const t = new TunnelManager('/nonexistent-vendor', {
    detectSystemVpn: async () => sysVpn,
  });
  t.detectIp = async () => detectIp;
  t.findBinary = () => '/bin/true';
  t.adoptExisting = async () => {
    t.usingTunnel = true;
    t.port = 1819;
    return true;
  };
  t._fetchExitIp = async () => {};
  return t;
}

const fs = require('node:fs');

function persistState() {
  fs.writeFileSync(state.file(), JSON.stringify(state.data(), null, 2), 'utf8');
}

/** Run fn with the stored modes set, restoring the real store after. */
async function withMode(mode, fn) {
  const d = state.data();
  const hadMode = Object.prototype.hasOwnProperty.call(d, 'vpnSeparation');
  const prevMode = d.vpnSeparation;
  const hadTunnel = Object.prototype.hasOwnProperty.call(d, 'tunnelMode');
  const prevTunnel = d.tunnelMode;
  state.set('vpnSeparation', mode);
  state.set('tunnelMode', 'auto');
  try {
    await fn();
  } finally {
    if (hadMode) d.vpnSeparation = prevMode; else delete d.vpnSeparation;
    if (hadTunnel) d.tunnelMode = prevTunnel; else delete d.tunnelMode;
    persistState();
  }
}

test('ensure, separate + VPN on + non-blocked egress: own tunnel comes up, separated', async () => {
  await withMode('separate', async () => {
    const t = stubbedManager(DE, VPN_ON);
    let last = null;
    t.on('status', (s) => { last = s; });
    await t.ensure();
    assert.equal(t.usingTunnel, true, 'separated: the VPN egress country must not stand the own tunnel down');
    assert.equal(t.isSeparated(), true);
    assert.equal(t.separationReason, 'always');
    assert.equal(last.separated, true);
    assert.equal(last.systemVpn.on, true);
    assert.deepEqual(last.systemVpn.adapters, ['Tailscale Tunnel']);
    assert.equal(last.vpnSeparation, 'separate');
  });
});

test('ensure, separate + VPN off + non-blocked egress: own tunnel comes up', async () => {
  await withMode('separate', async () => {
    const t = stubbedManager(DE, VPN_OFF);
    await t.ensure();
    assert.equal(t.usingTunnel, true);
    assert.equal(t.isSeparated(), true);
    assert.equal(t.separationReason, 'always');
  });
});

test('ensure, stored auto migrates to separate: VPN off + non-blocked egress still separates', async () => {
  await withMode('auto', async () => {
    const t = stubbedManager(DE, VPN_OFF);
    await t.ensure();
    assert.equal(t.separationMode(), 'separate');
    assert.equal(t.usingTunnel, true, 'a stored auto must behave as separate');
    assert.equal(t.isSeparated(), true);
    assert.equal(t.separationReason, 'always');
  });
});

test('ensure, separate + VPN off + IR: tunnel comes up', async () => {
  await withMode('separate', async () => {
    const t = stubbedManager(IR, VPN_OFF);
    await t.ensure();
    assert.equal(t.usingTunnel, true);
  });
});

test('ensure, off + VPN on + non-blocked egress: direct - the app uses the system connection', async () => {
  await withMode('off', async () => {
    const t = stubbedManager(DE, VPN_ON);
    await t.ensure();
    assert.equal(t.usingTunnel, false, 'off must restore the old behaviour');
    assert.equal(t.isSeparated(), false);
    assert.equal(t.separationReason, 'off');
  });
});

test('ensure, off + VPN off + IR: tunnel comes up on the old country rule', async () => {
  await withMode('off', async () => {
    const t = stubbedManager(IR, VPN_OFF);
    await t.ensure();
    assert.equal(t.usingTunnel, true, 'off still respects the blocked-country rule');
    assert.equal(t.isSeparated(), false);
    assert.equal(t.separationReason, 'off');
  });
});

test('ensure, bogus stored value normalizes to separate', async () => {
  await withMode('bogus', async () => {
    const t = stubbedManager(DE, VPN_ON);
    await t.ensure();
    assert.equal(t.usingTunnel, true, 'bogus behaves as separate, and the VPN is on');
    assert.equal(t.separationMode(), 'separate');
  });
});

test('ensure, separate + VPN probe throws: still separates', async () => {
  await withMode('separate', async () => {
    const t = new TunnelManager('/nonexistent-vendor', {
      detectSystemVpn: async () => { throw new Error('probe failed'); },
    });
    t.detectIp = async () => DE;
    t.findBinary = () => '/bin/true';
    t.adoptExisting = async () => { t.usingTunnel = true; t.port = 1819; return true; };
    t._fetchExitIp = async () => {};
    await t.ensure();
    assert.equal(t.usingTunnel, true, 'separate does not depend on the VPN snapshot');
    assert.equal(t.isSeparated(), true);
  });
});

test('refresh, separate + VPN on: a live own tunnel is kept up when the country turns non-blocked', async () => {
  await withMode('separate', async () => {
    const t = stubbedManager(DE, VPN_ON);
    t.usingTunnel = true;
    t.port = 1819;
    t.lastIp = DE.ip;
    t.lastCountry = DE.country;
    t.isActive = true;
    await t.refresh();
    assert.equal(t.usingTunnel, true, 'separated: refresh must not stand the own tunnel down');
    assert.equal(t.isSeparated(), true);
  });
});

test('refresh, off + VPN on: the tunnel stands down on a non-blocked egress', async () => {
  await withMode('off', async () => {
    const t = stubbedManager(DE, VPN_ON);
    t.usingTunnel = true;
    t.port = 1819;
    t.lastIp = DE.ip;
    t.lastCountry = DE.country;
    t.isActive = true;
    await t.refresh();
    assert.equal(t.usingTunnel, false, 'off: the old rule stands the tunnel down again');
    assert.equal(t.isSeparated(), false);
  });
});

'use strict';
/**
 * v6.1.40: the "VPN separation" setting is gone - the owner found
 * the two settings sections confusing. Separation is derived from
 * the connection mode (tunnelMode) instead:
 *
 *   'tunnel'  always separated - the app's own connection only.
 *   'direct'  never separated - the user's own connection; no
 *             tunnel is involved, so separation is meaningless.
 *   'auto'    separated exactly while the app's own tunnel is
 *             actually up; direct while it is down.
 *
 * A stored `vpnSeparation` value is ignored from here on, and the
 * tunnel no longer probes the system VPN to decide. The tunnel
 * tests fake the network (detectIp) and pin the decision matrix.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const state = require('../src/state');
const TunnelManager = require('../src/tunnel');

const DE = { ip: '203.0.113.7', country: 'DE' }; // non-blocked egress
const IR = { ip: '5.6.7.8', country: 'IR' };

/** A manager whose network edge is stubbed. */
function stubbedManager(detectIp) {
  const t = new TunnelManager('/nonexistent-vendor');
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

function persistState() {
  fs.writeFileSync(state.file(), JSON.stringify(state.data(), null, 2), 'utf8');
}

/** Run fn with the connection mode set (and an optional stale stored separation value), restoring the real store after. */
async function withMode(tunnelMode, fn, staleSeparation) {
  const d = state.data();
  const hadTunnel = Object.prototype.hasOwnProperty.call(d, 'tunnelMode');
  const prevTunnel = d.tunnelMode;
  const hadSep = Object.prototype.hasOwnProperty.call(d, 'vpnSeparation');
  const prevSep = d.vpnSeparation;
  state.set('tunnelMode', tunnelMode);
  if (staleSeparation !== undefined) state.set('vpnSeparation', staleSeparation);
  try {
    await fn();
  } finally {
    if (hadTunnel) d.tunnelMode = prevTunnel; else delete d.tunnelMode;
    if (hadSep) d.vpnSeparation = prevSep; else delete d.vpnSeparation;
    persistState();
  }
}

test('separation follows the connection mode, not a setting', async () => {
  await withMode('tunnel', async () => {
    const t = stubbedManager(DE);
    t.refreshSeparation();
    assert.equal(t.isSeparated(), true);
    assert.equal(t.separationReason, 'tunnel-mode');
  });
  await withMode('direct', async () => {
    const t = stubbedManager(IR);
    t.usingTunnel = true; // even a live tunnel does not separate in direct mode
    t.refreshSeparation();
    assert.equal(t.isSeparated(), false);
    assert.equal(t.separationReason, 'direct');
  });
  await withMode('auto', async () => {
    const down = stubbedManager(DE);
    down.refreshSeparation();
    assert.equal(down.isSeparated(), false, 'auto + tunnel down: not separated');
    const up = stubbedManager(DE);
    up.usingTunnel = true;
    up.refreshSeparation();
    assert.equal(up.isSeparated(), true, 'auto + tunnel up: separated');
    assert.equal(up.separationReason, 'tunnel-in-use');
  });
});

test('a stored vpnSeparation value is ignored', async () => {
  await withMode('tunnel', async () => {
    const t = stubbedManager(DE);
    t.refreshSeparation();
    assert.equal(t.isSeparated(), true, 'stale off must not unseparate tunnel mode');
  }, 'off');
  await withMode('direct', async () => {
    const t = stubbedManager(IR);
    t.refreshSeparation();
    assert.equal(t.isSeparated(), false, 'stale separate must not separate direct mode');
  }, 'separate');
});

test('ensure, tunnel mode + non-blocked egress: own tunnel comes up, separated', async () => {
  await withMode('tunnel', async () => {
    const t = stubbedManager(DE);
    let last = null;
    t.on('status', (s) => { last = s; });
    await t.ensure();
    assert.equal(t.usingTunnel, true);
    assert.equal(t.isSeparated(), true);
    assert.equal(t.separationReason, 'tunnel-mode');
    assert.equal(last.separated, true);
    assert.equal('vpnSeparation' in last, false, 'the retired setting is gone from status');
    assert.equal('systemVpn' in last, false, 'the system VPN snapshot is gone from status');
  });
});

test('ensure, direct mode + blocked egress: no tunnel, not separated', async () => {
  await withMode('direct', async () => {
    const t = stubbedManager(IR);
    await t.ensure();
    assert.equal(t.usingTunnel, false, 'direct mode never starts the tunnel');
    assert.equal(t.isSeparated(), false);
    assert.equal(t.separationReason, 'direct');
  });
});

test('ensure, auto + blocked egress: tunnel comes up on the country rule, separated while in use', async () => {
  await withMode('auto', async () => {
    const t = stubbedManager(IR);
    await t.ensure();
    assert.equal(t.usingTunnel, true);
    assert.equal(t.isSeparated(), true);
    assert.equal(t.separationReason, 'tunnel-in-use');
  });
});

test('ensure, auto + non-blocked egress: stays direct, not separated', async () => {
  await withMode('auto', async () => {
    const t = stubbedManager(DE);
    await t.ensure();
    assert.equal(t.usingTunnel, false);
    assert.equal(t.isSeparated(), false);
  });
});

test('refresh, auto + live tunnel + country turns non-blocked: tunnel stays up', async () => {
  await withMode('auto', async () => {
    const t = stubbedManager(DE);
    t.usingTunnel = true;
    t.port = 1819;
    t.lastIp = IR.ip;
    t.lastCountry = IR.country;
    t.isActive = true;
    // The change path verifies the proxy and re-reads the exit IP:
    // stub both edges so the test stays a decision test.
    t.verifyProxy = async () => true;
    t._fetchExitIp = async () => {};
    await t.refresh();
    assert.equal(t.usingTunnel, true, 'separated while in use: refresh must not stand the own tunnel down');
    assert.equal(t.isSeparated(), true);
  });
});

test('refresh, auto + tunnel down + non-blocked egress: stays down', async () => {
  await withMode('auto', async () => {
    const t = stubbedManager(DE);
    t.usingTunnel = false;
    t.lastIp = DE.ip;
    t.lastCountry = DE.country;
    t.isActive = true;
    await t.refresh();
    assert.equal(t.usingTunnel, false);
    assert.equal(t.isSeparated(), false);
  });
});

test('refresh, direct mode stands a live tunnel down', async () => {
  await withMode('direct', async () => {
    const t = stubbedManager(IR);
    t.usingTunnel = true;
    t.port = 1819;
    t.lastIp = IR.ip;
    t.lastCountry = IR.country;
    t.isActive = true;
    await t.refresh();
    assert.equal(t.usingTunnel, false, 'direct mode means the user own connection');
    assert.equal(t.isSeparated(), false);
  });
});

'use strict';
/**
 * Round 25, VPN separation: system-VPN detection.
 *
 * The detector is read-only (Get-NetAdapter lists adapters); it
 * never touches a VPN process. These tests pin the parsing, the
 * classification (round 24 recorded only 'Tailscale Tunnel' Up,
 * no WireGuard/OpenVPN/Cisco/TAP adapter), and the failure
 * behaviour - a broken probe must report "no VPN", never throw.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  parseAdapterLines,
  classifyAdapter,
  classifyAdapters,
  detectSystemVpn,
  clearSystemVpnCache,
} = require('../src/systemVpn');

const TAILSCALE_UP = 'Tailscale Tunnel|Up|Tailscale Tunnel\r\nWi-Fi|Up|Intel(R) Wi-Fi 6 AX201\r\nEthernet|Disconnected|Realtek PCIe GbE\r\n';
const TAILSCALE_DOWN = 'Tailscale Tunnel|Disconnected|Tailscale Tunnel\r\nWi-Fi|Up|Intel(R) Wi-Fi 6 AX201\r\n';

function fakeRun(output, err) {
  let calls = 0;
  const run = (_file, _args, _opts, cb) => {
    calls++;
    setImmediate(() => (err ? cb(err) : cb(null, output)));
  };
  return { run, calls: () => calls };
}

test('parse: pipe-delimited adapter lines, blank lines skipped', () => {
  const list = parseAdapterLines(TAILSCALE_UP);
  assert.equal(list.length, 3);
  assert.deepEqual(list[0], { name: 'Tailscale Tunnel', status: 'Up', description: 'Tailscale Tunnel' });
  assert.equal(list[1].name, 'Wi-Fi');
});

test('classify: Tailscale / WireGuard / OpenVPN TAP / Cisco are VPN adapters; Wi-Fi is not', () => {
  assert.equal(classifyAdapter({ name: 'Tailscale Tunnel', description: 'Tailscale Tunnel' }), 'tailscale');
  assert.equal(classifyAdapter({ name: 'WireGuard Tunnel', description: '' }), 'wireguard');
  assert.equal(classifyAdapter({ name: 'Ethernet', description: 'TAP-Windows Adapter V9' }), 'openvpn');
  assert.equal(classifyAdapter({ name: 'Cisco AnyConnect', description: '' }), 'cisco');
  assert.equal(classifyAdapter({ name: 'Wi-Fi', description: 'Intel(R) Wi-Fi 6' }), null);
  assert.equal(classifyAdapter({ name: 'Ethernet', description: 'Realtek PCIe GbE' }), null);
});

test('classifyAdapters: on only when a VPN adapter is Up (round 24: Tailscale Tunnel Up)', () => {
  const up = classifyAdapters(parseAdapterLines(TAILSCALE_UP));
  assert.equal(up.on, true);
  assert.deepEqual(up.adapters.map((a) => a.name), ['Tailscale Tunnel']);
  assert.equal(up.adapters[0].kind, 'tailscale');
  assert.equal(up.source, 'net-adapter');
  const down = classifyAdapters(parseAdapterLines(TAILSCALE_DOWN));
  assert.equal(down.on, false, 'an installed-but-down VPN routes nothing');
  assert.equal(down.adapters.length, 1, 'the adapter is still reported, just not Up');
  const none = classifyAdapters(parseAdapterLines('Wi-Fi|Up|Intel(R) Wi-Fi 6\r\n'));
  assert.equal(none.on, false);
  assert.deepEqual(none.adapters, []);
});

test('detect: win32 + Tailscale Up reports on, via powershell', async () => {
  clearSystemVpnCache();
  const f = fakeRun(TAILSCALE_UP);
  const snap = await detectSystemVpn({ platform: 'win32', run: f.run, noCache: true });
  assert.equal(snap.on, true);
  assert.equal(snap.source, 'net-adapter');
  assert.equal(f.calls(), 1);
});

test('detect: win32 + Tailscale down reports off', async () => {
  clearSystemVpnCache();
  const f = fakeRun(TAILSCALE_DOWN);
  const snap = await detectSystemVpn({ platform: 'win32', run: f.run, noCache: true });
  assert.equal(snap.on, false);
});

test('detect: non-Windows never runs the probe', async () => {
  clearSystemVpnCache();
  const f = fakeRun(TAILSCALE_UP);
  const snap = await detectSystemVpn({ platform: 'linux', run: f.run, noCache: true });
  assert.equal(snap.on, false);
  assert.equal(snap.source, 'unsupported-platform');
  assert.equal(f.calls(), 0, 'no powershell on the dev VM');
});

test('detect: a failed probe reports off, never throws', async () => {
  clearSystemVpnCache();
  const f = fakeRun('', new Error('powershell missing'));
  const snap = await detectSystemVpn({ platform: 'win32', run: f.run, noCache: true });
  assert.equal(snap.on, false);
  assert.equal(snap.source, 'probe-failed');
});

test('detect: the 30 s cache shares one probe', async () => {
  clearSystemVpnCache();
  const f = fakeRun(TAILSCALE_UP);
  const a = await detectSystemVpn({ platform: 'win32', run: f.run });
  const b = await detectSystemVpn({ platform: 'win32', run: f.run });
  assert.equal(a, b, 'second call within the window reuses the snapshot');
  assert.equal(f.calls(), 1);
  clearSystemVpnCache();
  await detectSystemVpn({ platform: 'win32', run: f.run });
  assert.equal(f.calls(), 2, 'after clearing the cache the probe runs again');
});

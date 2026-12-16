'use strict';
/**
 * Round 11 (v6.1.11): the MASQUE default server name
 * (www.cloudflare.com) is blocked on IPv4, so MASQUE handshakes
 * must start at chatgpt.com and rotate over the other names that
 * still pass. IPv6 is untouched (any name works there).
 *
 * These tests pin the selection, the --masque-sni flag wiring, and
 * the rotation inside the ensure() ladder. They run in plain node
 * with the network edges stubbed, following test/v614.test.js.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const TunnelManager = require('../src/tunnel');

const EXPECTED_V4 = [
  'chatgpt.com',
  'grok.com', // second since 6.2.9 (ab54ce0)
  'scopus.com',
  'sourceforge.net',
  'speedtest.net',
  'npmjs.com',
  'tandfonline.com',
  'speedtest.org',
  'qaraati.ir',
  'iranva.ir',
  'yahoo.com',
];

test('r11 sni: the IPv4 list is exactly the healthy names, chatgpt.com first', () => {
  assert.deepEqual(TunnelManager.masqueSniList(), EXPECTED_V4);
  assert.ok(!TunnelManager.masqueSniList().includes('www.cloudflare.com'),
    'the blocked default name must not be in the list');
  for (const name of TunnelManager.masqueSniList()) {
    assert.match(name, /^[a-z0-9.-]+\.[a-z]{2,}$/, `${name} must be a plain domain name`);
  }
});

test('r11 sni: IPv4 tries chatgpt.com first, then two fallbacks', () => {
  assert.deepEqual(TunnelManager.masqueSnisFor('203.0.113.7'),
    ['chatgpt.com', 'grok.com', 'scopus.com']);
});

test('r11 sni: IPv6 tries once with the Aether default (null, no flag)', () => {
  assert.deepEqual(TunnelManager.masqueSnisFor('2001:db8::1'), [null]);
  assert.deepEqual(TunnelManager.masqueSnisFor('fd00::1'), [null]);
});

test('r11 sni: an unknown address is treated as IPv4', () => {
  assert.deepEqual(TunnelManager.masqueSnisFor(null),
    ['chatgpt.com', 'grok.com', 'scopus.com']);
  assert.deepEqual(TunnelManager.masqueSnisFor(undefined),
    ['chatgpt.com', 'grok.com', 'scopus.com']);
});

function argsManager() {
  const t = new TunnelManager('/nonexistent-vendor');
  t.port = 1819;
  t.dataDir = () => '/tmp/r11-test-data';
  return t;
}

const H2 = { id: 'masque-h2', args: ['--masque', '--h2'], label: 'MASQUE · HTTP/2', masque: true };
const H3 = { id: 'masque-h3', args: ['--masque'], label: 'MASQUE · HTTP/3', masque: true };
const WG = { id: 'wg', args: ['--wg'], label: 'WireGuard' };
const GOOL = { id: 'gool', args: ['--gool'], label: 'WireGuard over MASQUE', masque: true };

test('r11 sni: buildArgs puts --masque-sni after the protocol flags for MASQUE attempts', () => {
  const t = argsManager();
  const args = t.buildArgs(H2, undefined, 'chatgpt.com');
  assert.ok(args.includes('--masque'), 'protocol flag present');
  assert.ok(args.includes('--masque-sni'), 'sni flag present');
  assert.equal(args[args.indexOf('--masque-sni') + 1], 'chatgpt.com');
  assert.ok(args.indexOf('--masque-sni') > args.indexOf('--h2'),
    '--masque-sni comes after the protocol flags');
  assert.ok(args.includes('--masque-config'), 'config flag still present');
});

test('r11 sni: buildArgs passes the flag for gool, never for plain WireGuard', () => {
  const t = argsManager();
  const gool = t.buildArgs(GOOL, undefined, 'chatgpt.com');
  assert.ok(gool.includes('--masque-sni'));
  assert.equal(gool[gool.indexOf('--masque-sni') + 1], 'chatgpt.com');
  const wg = t.buildArgs(WG, undefined, 'chatgpt.com');
  assert.ok(!wg.includes('--masque-sni'), 'WireGuard has no MASQUE handshake to name');
  assert.ok(!wg.includes('chatgpt.com'));
});

test('r11 sni: buildArgs passes no flag when the name is null (IPv6 default)', () => {
  const t = argsManager();
  const args = t.buildArgs(H3, undefined, null);
  assert.ok(!args.includes('--masque-sni'), 'null means the Aether default, untouched');
});

/* ------------------------------------------- runAttempt threading ---- */

function spawnStub() {
  const t = new TunnelManager('/nonexistent-vendor');
  t.freePort = async () => 1819;
  t._portOpen = async () => true;
  t._killProc = () => {};
  t.verifyProxy = async () => true;
  const seen = [];
  t._spawnAttempt = (attempt, extra, sni) => {
    seen.push(sni);
    return { exitCode: null };
  };
  return { t, seen };
}

test('r11 sni: runAttempt hands the name to the spawned Aether process', async () => {
  const { t, seen } = spawnStub();
  const r = await t.runAttempt(H2, 120000, 'chatgpt.com');
  assert.equal(r.ok, true);
  assert.deepEqual(seen, ['chatgpt.com']);
  assert.equal(t.usingTunnel, true);
  assert.equal(t.protocolLabel, 'MASQUE · HTTP/2');
});

/* ------------------------------------------------ ladder rotation ---- */

function ladderManager(ip, runAttempt) {
  const t = new TunnelManager('/nonexistent-vendor');
  t.detectIp = async () => ({ ip, country: 'IR' });
  t.findBinary = () => '/bin/true';
  t.adoptExisting = async () => false;
  t._fetchExitIp = async () => {};
  t.runAttempt = runAttempt;
  return t;
}

test('r11 sni: ensure() rotates names on IPv4 until one connects', async () => {
  const seen = [];
  const logs = [];
  const t = ladderManager('203.0.113.7', async (attempt, _ms, sni) => {
    seen.push([attempt.id, sni]);
    if (seen.length === 1) return { ok: false, error: 'timeout' };
    t.usingTunnel = true;
    t.port = 1819;
    t.protocolLabel = attempt.label;
    t.recipeKey = attempt.id;
    return { ok: true, proc: {}, attempt };
  });
  t.on('log', (m) => logs.push(m));
  await t.ensure();
  // h3 leads the ladder since 6.2.7 (0814ae2, "h3 first").
  assert.deepEqual(seen, [
    ['masque-h3', 'chatgpt.com'],
    ['masque-h3', 'grok.com'],
  ], 'the second name is tried only after the first fails');
  assert.equal(t.usingTunnel, true);
  assert.equal(t.recipeKey, 'masque-h3');
  assert.ok(logs.some((m) => m.includes('grok.com')), 'the rotation is logged');
});

test('r11 sni: ensure() on IPv6 tries once with no name flag', async () => {
  const seen = [];
  const t = ladderManager('2001:db8::1', async (attempt, _ms, sni) => {
    seen.push([attempt.id, sni]);
    t.usingTunnel = true;
    t.port = 1819;
    return { ok: true, proc: {}, attempt };
  });
  await t.ensure();
  assert.deepEqual(seen, [['masque-h3', null]]);
});

test('r11 sni: a dead network tries 3 names per MASQUE attempt, then gives up', async () => {
  const seen = [];
  const t = ladderManager('203.0.113.7', async (attempt, _ms, sni) => {
    seen.push([attempt.id, sni]);
    return { ok: false, error: 'timeout' };
  });
  await t.ensure();
  // Protocol order since 6.2.7: h3, gool, wg, h2 last.
  assert.deepEqual(seen, [
    ['masque-h3', 'chatgpt.com'],
    ['masque-h3', 'grok.com'],
    ['masque-h3', 'scopus.com'],
    ['gool', 'chatgpt.com'],
    ['gool', 'grok.com'],
    ['gool', 'scopus.com'],
    ['wg', null],
    ['masque-h2', 'chatgpt.com'],
    ['masque-h2', 'grok.com'],
    ['masque-h2', 'scopus.com'],
  ], 'rotation is bounded at 3 names per MASQUE attempt, in protocol order');
  assert.equal(t.usingTunnel, false);
});

/* ------------------------------------------------- source guards ----- */

const tunnelSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'tunnel.js'), 'utf8');

test('r11 sni: the MASQUE attempts are flagged and the flag is wired (source)', () => {
  assert.ok(tunnelSrc.includes("'--masque-sni'"), 'the Aether flag must be passed');
  assert.ok(tunnelSrc.includes('chatgpt.com'), 'the first name must be in the source');
  for (const id of ['masque-h2', 'masque-h3', 'gool']) {
    const at = tunnelSrc.indexOf(`id: '${id}'`);
    assert.notEqual(at, -1, `${id} not found`);
    assert.ok(tunnelSrc.slice(at, at + 120).includes('masque: true'),
      `${id} must be flagged as a MASQUE attempt`);
  }
  assert.ok(tunnelSrc.includes('masqueSnisFor(this.lastIp)'),
    'the ladder must pick names from the detected address family');
  assert.ok(tunnelSrc.includes('MASQUE_SNI_TRIES = 3'), 'the per-attempt cap must be a named constant');
});

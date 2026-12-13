'use strict';
/**
 * 6.2.0 country-exit ladder step (owner's order, 2026-12-12):
 * normal routes first, then a country exit (Aether 2.5.0 gool
 * GB, then h3 DE - measured cold starts 41 s vs 147 s on the
 * owner's PC), and only then the Psiphon chain. Only when a
 * platform refused the normal egress (or timed out on an
 * egress-sensitive host), never always-on, and the connection
 * modes keep their meanings ('direct' never starts it).
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const TunnelManager = require('../src/tunnel');
const { YtdlpService } = require('../src/yt');

const TIKTOK = 'https://www.tiktok.com/@someone/video/1234567890123456789';
const TUNNEL = 'socks5h://127.0.0.1:1819';
const COUNTRY = 'socks5h://127.0.0.1:1825';
const PSIPHON = 'socks5h://127.0.0.1:1899';
const ERR451 = 'ERROR: [TikTok] 1234567890123456789: HTTP Error 451: Unavailable For Legal Reasons';

test('country attempts: gool GB before h3 DE, with the 2.5.0 flags', () => {
  const attempts = TunnelManager.countryAttempts();
  assert.equal(attempts.length, 2);
  assert.equal(attempts[0].id, 'gool-gb');
  assert.deepEqual(attempts[0].args, ['--gool', '--nat64', 'GB', '-4']);
  assert.equal(attempts[0].country, 'GB');
  assert.equal(attempts[1].id, 'h3-de');
  assert.deepEqual(attempts[1].args, ['--masque', '--h3', '--handshake-via', 'DE', '-4']);
  assert.equal(attempts[1].country, 'DE');
});

test('ensureCountryExit is coalesced and a live exit is reused', async () => {
  const tm = new TunnelManager('/nonexistent-vendor-dir');
  let runs = 0;
  tm._ensureCountryRun = async () => {
    runs += 1;
    tm._countryReady = true;
    tm.countryPort = 1825;
    return tm.countryProxyUrl();
  };
  tm.verifyProxy = async () => true;
  const [a, b] = await Promise.all([tm.ensureCountryExit(), tm.ensureCountryExit()]);
  assert.equal(a, COUNTRY);
  assert.equal(b, COUNTRY);
  assert.equal(runs, 1, 'concurrent callers share one bring-up');
  assert.equal(await tm.ensureCountryExit(), COUNTRY, 'a live exit is reused, never respawned');
  assert.equal(runs, 1);
});

test('ensureCountryExit returns empty without the Aether binary', async () => {
  const tm = new TunnelManager('/nonexistent-vendor-dir');
  tm.findBinary = () => null;
  assert.equal(await tm.ensureCountryExit(), '');
});

function makeSvc(order) {
  const svc = new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: '' });
  svc._getTunnelProxy = async (fresh) => (fresh ? '' : TUNNEL);
  svc._getCountryProxy = async () => { order.push('country'); return COUNTRY; };
  svc._getPsiphonProxy = async () => { order.push('psiphon'); return PSIPHON; };
  return svc;
}

test('info ladder: egress refusal earns the country exit before Psiphon', async () => {
  const order = [];
  const svc = makeSvc(order);
  const out = await svc._withTunnelFallback(async (p) => {
    if (p === COUNTRY) return 'ok-via-country';
    throw new Error(ERR451);
  }, TUNNEL, false, TIKTOK, Date.now() + 60000);
  assert.equal(out, 'ok-via-country');
  assert.deepEqual(order, ['country'], 'Psiphon is never drawn when the country exit serves');
});

test('info ladder: country exit failing hands over to Psiphon, in that order', async () => {
  const order = [];
  const svc = makeSvc(order);
  const out = await svc._withTunnelFallback(async (p) => {
    if (p === PSIPHON) return 'ok-via-psiphon';
    throw new Error(ERR451);
  }, TUNNEL, false, TIKTOK, Date.now() + 60000);
  assert.equal(out, 'ok-via-psiphon');
  assert.deepEqual(order, ['country', 'psiphon'], 'country first, chain second');
});

test('info ladder: no egress refusal, no country exit, no Psiphon', async () => {
  const order = [];
  const svc = makeSvc(order);
  const out = await svc._withTunnelFallback(async () => 'ok-normal',
    TUNNEL, false, TIKTOK, Date.now() + 60000);
  assert.equal(out, 'ok-normal');
  assert.deepEqual(order, [], 'healthy routes never spawn either fallback');
});

test('info ladder: timeout on an egress-sensitive host earns country before Psiphon', async () => {
  const order = [];
  const svc = makeSvc(order);
  const out = await svc._withTunnelFallback(async (p) => {
    if (p === COUNTRY) return 'ok-via-country';
    throw new Error('exec-timeout');
  }, TUNNEL, false, TIKTOK, Date.now() + 60000);
  assert.equal(out, 'ok-via-country');
  assert.deepEqual(order, ['country']);
});

test('rumble bare 403 is an egress refusal earning the country step', () => {
  const ytSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'yt.js'), 'utf8');
  assert.match(ytSrc, /host === 'rumble\.com'/);
});

test('wiring: main hook obeys direct mode; download ladder order is country then Psiphon', () => {
  const main = read('main.js');
  assert.ok(main.includes('getCountryProxy: async () => {'), 'the hook is wired');
  const hook = main.slice(main.indexOf('getCountryProxy: async () => {'));
  assert.ok(hook.slice(0, hook.indexOf('return tunnel.ensureCountryExit()'))
    .includes("=== 'direct'"), 'direct mode never starts the country exit');
  assert.ok(hook.includes("return tunnel.ensureCountryExit().catch(() => '');"));
  const yt = read('src/yt.js');
  assert.ok(yt.includes('this._getCountryProxy = hooks.getCountryProxy || null;'));
  const countryStep = yt.indexOf('const tryCountryOrPsiphon = () => {');
  const psiphonStep = yt.indexOf('const tryPsiphonOrFresh = () => {');
  assert.ok(countryStep > 0 && psiphonStep > 0, 'both download steps exist');
  const step = yt.slice(countryStep, countryStep + 700);
  assert.ok(step.includes('if (!countryTried && (egressRej || timeoutRej) && this._getCountryProxy) {'),
    'the country step earns the same signal as the chain');
  assert.ok(step.includes('tryPsiphonOrFresh()'), 'a failed country step hands over to Psiphon');
  const systemStep = yt.slice(yt.indexOf('const trySystemOrFresh = () => {'));
  assert.ok(systemStep.slice(0, 1200).includes('tryCountryOrPsiphon()'),
    'the system leg hands to the country step, not straight to Psiphon');
});

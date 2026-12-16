'use strict';
/**
 * Round 25, Psiphon egress fallback (v6.1.28): the tunnel's second
 * egress. A platform that refuses the normal WARP egress (TikTok
 * 451, Reddit 403) earns the Psiphon chain - spawned on demand, a
 * fallback, never a default. Healthy platforms never spawn it.
 *
 * (1) isEgressRejection classifies the refusal: 451 anywhere,
 *     Reddit 403, a 403 with a location marker - but never a TikTok
 *     403 (round 17, item 1d stands) or a YouTube media 403.
 * (2) The info ladder tries WARP first, then the user's own
 *     connection, then Psiphon, then one fresh WARP draw - and the
 *     Psiphon leg runs at most once per call, only on a refusal.
 * (3) The Reddit manifest fetch rides the ladder (T2): a 403 on
 *     the first egress no longer ends the fetch, and a refusal no
 *     route could serve is reported as its own code.
 * (4) The TunnelManager spawns the chain lazily and coalesced,
 *     never adopts its own alternate-egress port as the tunnel,
 *     and kills only the process it spawned.
 * (5) Packaging ships the Psiphon core (pt/) and its license
 *     texts; the renderer maps the Reddit refusal to a human
 *     message in all seven languages.
 *
 * LIVE CHECK (phase 3, after the owner's 6.1.27 test ends): with
 * the owner's VPN OFF and the app in auto mode, paste a TikTok
 * video link and a v.redd.it link - both must fetch (the WARP
 * egress 451/403s, the Psiphon leg serves them). YouTube,
 * Pinterest, Aparat and X must still fetch on the first route.
 * Record the VPN status (off) and the Psiphon exit IP from the
 * tunnel status in the proof. A first fetch may still time out
 * while the chain warms up - the second fetch rides it.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const {
  YtdlpService, isEgressRejection, isInfoRetryable,
} = require('../src/yt');
const TunnelManager = require('../src/tunnel');
const { getI18n } = require('../src/i18n');
const { checkVendor, REQUIRED, REQUIRED_TEXT, REQUIRED_LOCAL } = require('../scripts/check-vendor');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const main = read('main.js');
const app = read('renderer/app.js');
const ytSrc = read('src/yt.js');
const tunnelSrc = read('src/tunnel.js');
const fetchBinaries = read('scripts/fetch-binaries.js');

const TIKTOK = 'https://www.tiktok.com/@someone/video/1234567890123456789';
const REDDIT_MPD = 'https://v.redd.it/abc1234';
const REDDIT_POST = 'https://www.reddit.com/r/videos/comments/abc1234/title/';
const YOUTUBE = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
const WARP = 'socks5h://127.0.0.1:1819';
const PSIPHON = 'socks5h://127.0.0.1:1820';
const SYSTEM = 'http://127.0.0.1:8080';

const TIKTOK_403 = 'ERROR: [TikTok] 1234567890123456789: HTTP Error 403: Forbidden';
const REDDIT_403 = 'ERROR: [Reddit] abc1234: HTTP Error 403: Forbidden';
const YT_MEDIA_403 = 'ERROR: unable to download video data: HTTP Error 403';
const MPD_XML = '<MPD mediaPresentationDuration="PT12.5S"><Period>'
  + '<AdaptationSet><Representation height="720" mimeType="video/mp4" bandwidth="1000000"/>'
  + '<Representation height="480" mimeType="video/mp4" bandwidth="600000"/>'
  + '</AdaptationSet></Period></MPD>';

/** Extract one top-level function from source text (r17 pattern). */
function extractFunction(src, name, globals) {
  let start = src.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${name} exists in the shipped source`);
  if (src.slice(Math.max(0, start - 6), start) === 'async ') start -= 6;
  const open = src.indexOf('{', start);
  let i = open;
  let depth = 0;
  let quote = null;
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  for (; i < src.length; i++) {
    const c = src[i];
    const next = src[i + 1];
    if (lineComment) { if (c === '\n') lineComment = false; continue; }
    if (blockComment) { if (c === '*' && next === '/') { blockComment = false; i++; } continue; }
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (c === '\\') { escaped = true; continue; }
      if (c === quote) quote = null;
      continue;
    }
    if (c === '/' && next === '/') { lineComment = true; continue; }
    if (c === '/' && next === '*') { blockComment = true; continue; }
    if (c === "'" || c === '"' || c === '`') { quote = c; continue; }
    if (c === '{') depth++;
    if (c === '}') { depth--; if (depth === 0) break; }
  }
  assert.ok(depth === 0, `${name} has balanced braces`);
  const code = src.slice(start, i + 1);
  const ctx = vm.createContext({ ...globals, setTimeout, clearTimeout, Date });
  vm.runInContext(`${code};globalThis.__fn = ${name};`, ctx);
  return ctx.__fn;
}

/* ------------------------------------------- (1) the classifier */

test('r25 (1): 451 is an egress refusal on any host', () => {
  assert.equal(isEgressRejection('HTTP Error 451', TIKTOK), true);
  assert.equal(isEgressRejection('ERROR: [TikTok] 1: HTTP Error 451: Unavailable For Legal Reasons', TIKTOK), true);
  assert.equal(isEgressRejection('HTTP Error 451', undefined), true, 'no URL needed for 451');
});

test('r25 (1): a TikTok 403 is NOT an egress refusal (round 17 stands)', () => {
  assert.equal(isEgressRejection(TIKTOK_403, TIKTOK), false);
  assert.equal(isEgressRejection(TIKTOK_403, undefined), false);
  assert.equal(isInfoRetryable(TIKTOK_403, false), false, 'the round-16 pin: no retry, two-arg call');
  assert.equal(isInfoRetryable(TIKTOK_403, false, TIKTOK), false, 'no retry with the URL either');
});

test('r25 (1): a Reddit 403 IS an egress refusal', () => {
  assert.equal(isEgressRejection(REDDIT_403, REDDIT_MPD), true);
  assert.equal(isEgressRejection('HTTP Error 403', REDDIT_POST), true);
  assert.equal(isEgressRejection('HTTP Error 403', 'https://old.reddit.com/r/x/comments/1/'), true);
  assert.equal(isInfoRetryable('HTTP Error 403', false, REDDIT_MPD), true);
});

test('r25 (1): a YouTube media 403 and a bare 403 elsewhere are not', () => {
  assert.equal(isEgressRejection(YT_MEDIA_403, YOUTUBE), false);
  assert.equal(isEgressRejection('HTTP Error 403: Forbidden', YOUTUBE), false);
  assert.equal(isEgressRejection('HTTP Error 403: Forbidden', undefined), false);
});

test('r25 (1): a 403 with a location marker is, on any host', () => {
  assert.equal(isEgressRejection('HTTP Error 403: not available in your country', YOUTUBE), true);
  assert.equal(isEgressRejection('HTTP Error 403: Unavailable For Legal Reasons', YOUTUBE), true);
});

/* ------------------------------------------- (2) the info ladder */

function ladderService(hooks) {
  const svc = new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: '' });
  svc._getTunnelProxy = hooks.tunnel || null;
  svc._getSystemProxy = hooks.system || null;
  svc._getPsiphonProxy = hooks.psiphon || null;
  return svc;
}

test('r25 (2): a TikTok 451 on WARP falls back to Psiphon, in order', async () => {
  const svc = ladderService({
    tunnel: async (fresh) => WARP,
    system: async () => SYSTEM,
    psiphon: async () => PSIPHON,
  });
  const tried = [];
  let freshCalls = 0;
  svc._getTunnelProxy = async (fresh) => { if (fresh) freshCalls += 1; return WARP; };
  const out = await svc._withTunnelFallback(async (p) => {
    tried.push(p);
    if (p === PSIPHON) return `ok:${p}`;
    throw new Error('HTTP Error 451');
  }, WARP, false, TIKTOK);
  assert.deepEqual(tried, [WARP, SYSTEM, PSIPHON], 'WARP, then the user connection, then Psiphon');
  assert.equal(freshCalls, 0, 'no fresh WARP draw once Psiphon serves the call');
  assert.equal(out, `ok:${PSIPHON}`);
});

test('r25 (2): the Psiphon leg never fires for a bot wall or a transport break', async () => {
  for (const err of ['Sign in to confirm you\'re not a bot', 'Connection timed out']) {
    let psiphonCalls = 0;
    let freshCalls = 0;
    const svc = ladderService({
      tunnel: async (fresh) => { if (fresh) freshCalls += 1; return WARP; },
      system: async () => '',
      psiphon: async () => { psiphonCalls += 1; return PSIPHON; },
    });
    await assert.rejects(
      svc._withTunnelFallback(async () => { throw new Error(err); }, WARP, true, YOUTUBE),
      (e) => e.message === err,
    );
    assert.equal(psiphonCalls, 0, `no Psiphon spawn for: ${err}`);
    assert.equal(freshCalls, 1, 'the old fresh draw still runs');
  }
});

test('r25 (2): the Psiphon leg runs at most once per call, then the first error returns', async () => {
  let psiphonCalls = 0;
  let freshCalls = 0;
  const svc = ladderService({
    tunnel: async (fresh) => { if (fresh) freshCalls += 1; return WARP; },
    system: async () => '',
    psiphon: async () => { psiphonCalls += 1; return PSIPHON; },
  });
  await assert.rejects(
    svc._withTunnelFallback(async () => { throw new Error('HTTP Error 451'); }, WARP, false, TIKTOK),
    (e) => /HTTP Error 451/.test(e.message),
  );
  assert.equal(psiphonCalls, 1, 'one Psiphon attempt, then the ladder ends');
  assert.equal(freshCalls, 1, 'the fresh draw still gets its turn after Psiphon');
});

test('r25 (2): the Psiphon leg is reached with the VPN off (no system proxy)', async () => {
  let psiphonCalls = 0;
  const svc = ladderService({
    tunnel: async () => WARP,
    system: async () => '', // no VPN configured / VPN off
    psiphon: async () => { psiphonCalls += 1; return PSIPHON; },
  });
  const out = await svc._withTunnelFallback(async (p) => {
    if (p === PSIPHON) return 'ok-via-psiphon';
    throw new Error('HTTP Error 451');
  }, WARP, false, TIKTOK);
  assert.equal(psiphonCalls, 1, 'the ladder does not depend on the system proxy');
  assert.equal(out, 'ok-via-psiphon');
});

test('r25 (2): an empty Psiphon draw moves the ladder on to the fresh draw', async () => {
  let freshCalls = 0;
  const svc = ladderService({
    tunnel: async (fresh) => { if (fresh) freshCalls += 1; return WARP; },
    system: async () => '',
    psiphon: async () => '', // chain could not start
  });
  const out = await svc._withTunnelFallback(async (p) => {
    if (p === WARP && freshCalls === 1) return 'ok-fresh';
    throw new Error('HTTP Error 451');
  }, WARP, false, TIKTOK);
  assert.equal(freshCalls, 1);
  assert.equal(out, 'ok-fresh');
});

test('r25 (2): a healthy first route never spawns Psiphon', async () => {
  let psiphonCalls = 0;
  const svc = ladderService({
    tunnel: async () => WARP,
    system: async () => '',
    psiphon: async () => { psiphonCalls += 1; return PSIPHON; },
  });
  const out = await svc._withTunnelFallback(async (p) => `ok:${p}`, WARP, false, YOUTUBE);
  assert.equal(out, `ok:${WARP}`);
  assert.equal(psiphonCalls, 0, 'YouTube on WARP pays no Psiphon spawn');
});

/* ------------------------------------------- (3) the Reddit manifest */

test('r25 (3): a 403 manifest on WARP is served by Psiphon', async () => {
  const svc = ladderService({
    tunnel: async () => WARP,
    system: async () => '',
    psiphon: async () => PSIPHON,
  });
  svc._fetchTextStatus = async (url, proxy) => {
    if (proxy === PSIPHON) return { status: 200, body: MPD_XML };
    return { status: 403, body: '<html>Blocked</html>' };
  };
  const resolved = await svc._redditMpdLadder(REDDIT_MPD, WARP, Date.now() + 45000);
  assert.equal(resolved.resolvedFrom, 'reddit-mpd');
  assert.equal(resolved.bestHeight, 720);
  assert.deepEqual(resolved.qualities.map((q) => q.height), [720, 480]);
});

test('r25 (3): _redditMpdInfo tells 403, transport and missing apart', async () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: '' });
  svc._fetchTextStatus = async () => ({ status: 403, body: '' });
  await assert.rejects(svc._redditMpdInfo(REDDIT_MPD, WARP), /HTTP Error 403/);
  svc._fetchTextStatus = async () => null;
  await assert.rejects(svc._redditMpdInfo(REDDIT_MPD, WARP), /Connection timed out/);
  svc._fetchTextStatus = async () => ({ status: 404, body: '' });
  assert.equal(await svc._redditMpdInfo(REDDIT_MPD, WARP), null, 'a missing manifest falls through');
  svc._fetchTextStatus = async () => ({ status: 200, body: '<html>not a manifest</html>' });
  assert.equal(await svc._redditMpdInfo(REDDIT_MPD, WARP), null, 'an unparsable page falls through');
});

test('r25 (3): a 403 no route could serve is reported as its own code, not a login error', async () => {
  const svc = ladderService({
    tunnel: async () => '',
    system: async () => '',
    psiphon: async () => '',
  });
  svc._fetchTextStatus = async () => ({ status: 403, body: '' });
  await assert.rejects(
    svc.info(REDDIT_MPD, WARP, null),
    (e) => e.message === 'reddit-egress-blocked (HTTP 403)',
    'the fetch ends on the refusal, not on the stock extractor login error',
  );
});

test('r25 (3): a missing manifest still falls through to the stock extractor', async () => {
  const svc = ladderService({
    tunnel: async () => '',
    system: async () => '',
    psiphon: async () => '',
  });
  svc._fetchTextStatus = async () => ({ status: 404, body: '' });
  // The stock extractor has no binary in this VM, so it fails on the
  // spawn - the point is that it IS reached (not the manifest code).
  await assert.rejects(
    svc.info(REDDIT_MPD, WARP, null),
    (e) => !/reddit-egress-blocked|reddit manifest unavailable/.test(e.message),
    'a 404 does not end on the manifest path',
  );
});

/* ------------------------------------------- (4) the TunnelManager */

function fakeVendorWithPt() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-pt-'));
  fs.mkdirSync(path.join(dir, 'pt'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'aether.exe'), Buffer.from('MZ'));
  fs.writeFileSync(path.join(dir, 'pt', 'psiphon-tunnel-core.exe'), Buffer.from('MZ'));
  return dir;
}

test('r25 (4): ensurePsiphon is coalesced - concurrent callers share one spawn', async (t) => {
  const dir = fakeVendorWithPt();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const tm = new TunnelManager('/nonexistent-vendor');
  tm.findBinary = () => path.join(dir, 'aether.exe');
  tm._fetchPsiphonExitIp = async () => {};
  let spawns = 0;
  tm.runPsiphonAttempt = async () => {
    spawns += 1;
    await new Promise((r) => setTimeout(r, 50));
    tm.psiphonPort = 1820;
    return { ok: true, proc: null, attempt: { id: 'psiphon' } };
  };
  const [a, b] = await Promise.all([tm.ensurePsiphon(), tm.ensurePsiphon()]);
  assert.equal(spawns, 1, 'one spawn for two concurrent callers');
  assert.equal(a, 'socks5h://127.0.0.1:1820');
  assert.equal(b, a);
  assert.equal(await tm.ensurePsiphon(), a, 'a live chain is reused, never respawned');
});

test('r25 (4): ensurePsiphon returns empty without the Psiphon core or the binary', async (t) => {
  const tm = new TunnelManager('/nonexistent-vendor');
  tm.findBinary = () => null;
  assert.equal(await tm.ensurePsiphon(), '', 'no binary, no chain');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-nopt-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'aether.exe'), Buffer.from('MZ'));
  const t2 = new TunnelManager('/nonexistent-vendor');
  t2.findBinary = () => path.join(dir, 'aether.exe');
  assert.equal(await t2.ensurePsiphon(), '', 'no pt/ folder, no chain');
  assert.equal(t2.psiphonProxyUrl(), '');
});

test('r25 (4): stop() kills only the spawned Psiphon process', async () => {
  // On Windows the owned process tree dies by taskkill /PID /T
  // (6.2.20 guardian round), not by a SIGTERM to the handle, so
  // prove it with real children: the owned one dies, an
  // unrelated one keeps running.
  const { spawn } = require('node:child_process');
  const idle = () => spawn(process.execPath,
    ['-e', 'setInterval(() => {}, 1000)'], { windowsHide: true });
  const owned = idle();
  const bystander = idle();
  try {
    const t = new TunnelManager('/nonexistent-vendor');
    t.psiphonProc = owned;
    t.psiphonPort = 1820;
    t._psiphonReady = true;
    const exited = new Promise((r) => owned.on('exit', r));
    t.stop();
    await Promise.race([exited,
      new Promise((_, rej) => setTimeout(() => rej(new Error('owned process still alive')), 10000))]);
    assert.equal(bystander.exitCode, null, 'only the owned pid is killed');
    assert.equal(t.psiphonProc, null);
    assert.equal(t.psiphonPort, 0);
    assert.equal(t._psiphonReady, false);
    assert.equal(t.psiphonProxyUrl(), '');
  } finally {
    try { owned.kill(); } catch (_) {}
    try { bystander.kill(); } catch (_) {}
  }
});

test('r25 (4): adoptExisting never adopts the manager\'s own Psiphon port', async () => {
  const t = new TunnelManager('/nonexistent-vendor');
  t.psiphonPort = 1820;
  const seen = [];
  const verified = [];
  t._portInUse = async (port) => { seen.push(port); return port === 1820; };
  t.verifyProxy = async () => { verified.push(1); return true; };
  assert.equal(await t.adoptExisting(15000), false, 'nothing adoptable once the Psiphon port is skipped');
  assert.ok(!seen.includes(1820), 'the Psiphon port is never probed for adoption');
  assert.equal(verified.length, 0, 'no listener is verified as the tunnel');
});

test('r25 (4): the Psiphon attempts chain Psiphon in the tunnel, never reverse', () => {
  // 6.2.6: the attempts carry the explicit -4 transport flag, so
  // Aether 2.5.0 never stops at an interactive prompt.
  assert.ok(tunnelSrc.includes("{ id: 'psiphon', args: ['--psiphon', '-4'], label: 'Psiphon in tunnel' }"));
  assert.ok(tunnelSrc.includes("{ id: 'psiphon-only', args: ['--psiphon-only', '-4'], label: 'Psiphon' }"));
  assert.ok(!/args: \['--psiphon-reverse'\]/.test(tunnelSrc), 'reverse keeps the WARP egress and helps nothing');
  const startup = /const ATTEMPTS = \[[\s\S]*?\];/.exec(tunnelSrc);
  assert.ok(startup && !startup[0].includes('--psiphon'), 'Psiphon is not in the startup ladder');
  // Round 27: the adopt skip also covers the chain's inner WARP leg
  // port (its --bind), so a second instance never adopts either
  // half of the live Psiphon chain as 'the tunnel'.
  assert.ok(tunnelSrc.includes('if (port === this.psiphonPort || port === this.psiphonWarpPort) continue;'), 'adopt skips the Psiphon port');
  assert.ok(tunnelSrc.includes('this.psiphonWarpPort = 0;'), 'the inner WARP port is tracked and reset');
  assert.ok(tunnelSrc.includes('this._killPsiphonProc();'), 'stop kills the chain too');
});

/* ------------------------------------------- (5) wiring + packaging */

test('r25 (5): main wires getPsiphonProxy - refused in direct, allowed in tunnel mode', () => {
  assert.ok(main.includes('getPsiphonProxy: async () => {'), 'the hook is wired');
  const hook = main.slice(main.indexOf('getPsiphonProxy: async () => {'));
  assert.ok(hook.includes("if (state.get('tunnelMode', 'auto') === 'direct') return '';"),
    'direct mode never starts the chain');
  assert.ok(!hook.slice(0, hook.indexOf('return tunnel.ensurePsiphon()')).includes("=== 'tunnel'"),
    'tunnel mode is not refused: the chain IS the app\'s own connection');
  assert.ok(hook.includes('return tunnel.ensurePsiphon().catch(() => \'\');'), 'the hook returns the chain URL');
  assert.ok(ytSrc.includes('this._getPsiphonProxy = hooks.getPsiphonProxy || null;'), 'the engine stores the hook');
});

test('r25 (5): the download ladder earns Psiphon only on an egress refusal, once per job', () => {
  assert.ok(ytSrc.includes('let psiphonTried = false;'), 'one Psiphon step per job');
  assert.ok(ytSrc.includes('let sawEgressRejection = false;'), 'the refusal is remembered across runs');
  // Round 27, P1-1: the stderr line also remembers the host, so a
  // later timeout on the same host earns the arm.
  assert.ok(ytSrc.includes('if (isEgressRejection(line, job.url)) { sawEgressRejection = true; this._noteEgressBlocked(job.url); }'),
    'stderr lines feed the refusal flag');
  assert.ok(ytSrc.includes('const tryPsiphonOrFresh = () => {'), 'the step exists');
  const step = ytSrc.slice(ytSrc.indexOf('const tryPsiphonOrFresh = () => {'));
  // Round 27, P1-1: the gate also opens for a timeout on a host
  // with egress-block history - still never for a bare timeout.
  assert.ok(step.slice(0, 400).includes('if (!psiphonTried && (egressRej || timeoutRej) && this._getPsiphonProxy) {'),
    'the step is gated on the refusal (or a timeout with history) and on once-per-job');
  assert.ok(ytSrc.includes("? 'reddit-egress-blocked (HTTP 403)'"), 'a refused Reddit download reports its own code');
});

test('r25 (5): fetch-binaries ships pt/ + LICENSES from the official Aether zip', () => {
  assert.ok(fetchBinaries.includes("'pt/psiphon-tunnel-core.exe'"), 'the Psiphon core is extracted');
  assert.ok(fetchBinaries.includes("'LICENSES/psiphon-tunnel-core-LICENSE.txt'"), 'its license text ships');
  assert.ok(fetchBinaries.includes("'LICENSES/psiphon-tunnel-core-THIRD-PARTY-NOTICES.txt'"), 'its third-party notices ship');
  assert.ok(fetchBinaries.includes('Aether zip has no ${rel} - Psiphon chain cannot ship'),
    'a zip without the chain fails loudly instead of shipping half a fallback');
  assert.ok(!fetchBinaries.includes('lyrebird.exe'), 'the Tor-only transport is not shipped');
});

test('r25 (5): the vendor guard requires the Psiphon core and its license texts', async (t) => {
  assert.ok(REQUIRED.some(([rel]) => rel === 'aether/pt/psiphon-tunnel-core.exe'), 'the core is required');
  assert.ok(REQUIRED_TEXT.some(([rel]) => rel === 'aether/LICENSES/psiphon-tunnel-core-LICENSE.txt'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-vendor-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [rel, min] of REQUIRED) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    const buf = Buffer.alloc(min + 16, 0);
    buf[0] = 0x4d; buf[1] = 0x5a;
    fs.writeFileSync(full, buf);
  }
  const before = checkVendor(dir);
  assert.ok(before.some((p) => p.includes('psiphon-tunnel-core-LICENSE.txt') && p.includes('missing')),
    'a vendor without the license texts fails the guard');
  for (const [rel, min] of REQUIRED_TEXT) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, Buffer.alloc(min + 16, 'x'));
  }
  // Round 27 (unpinned merge): the guard also requires the manifest
  // fetch-binaries.js writes, with the real hash of each fake file.
  const crypto = require('crypto');
  const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
  // 6.1.45: the guard also verifies the bundled Psiphon server
  // list (signed, compressed, entry floor) and its stamp, and
  // 6.2.20 added the locally built guardian to REQUIRED_LOCAL.
  // Build a complete fixture: our own signing key (the guard
  // takes it injectably), a signed list over the size floor, a
  // usable stamp, and an MZ guardian.
  assert.ok(REQUIRED_LOCAL.some(([rel]) => rel === 'guardian/kamand-guardian.exe'),
    'the guardian is required');
  for (const [rel, min] of REQUIRED_LOCAL) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    const buf = Buffer.alloc(min + 16, 0);
    buf[0] = 0x4d; buf[1] = 0x5a;
    fs.writeFileSync(full, buf);
  }
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pubB64 = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  const entries = Array.from({ length: 60 },
    () => crypto.randomBytes(1000).toString('hex')).join('\n');
  const signature = crypto.sign('sha256', Buffer.from(entries, 'utf8'),
    { key: privateKey, padding: crypto.constants.RSA_PKCS1_PADDING }).toString('base64');
  const packed = require('node:zlib').deflateSync(Buffer.from(JSON.stringify({
    data: entries,
    signature,
    signingPublicKeyDigest: crypto.createHash('sha256').update(pubB64, 'ascii').digest('base64'),
  }), 'utf8'));
  assert.ok(packed.length >= 50000, 'the packed list clears the size floor');
  fs.writeFileSync(path.join(dir, 'psiphon_servers.dat'), packed);
  fs.writeFileSync(path.join(dir, 'psiphon_servers.stamp'), '1760000000\n');
  const manifest = {
    appVersion: '6.1.29',
    generatedBy: 'scripts/fetch-binaries.js',
    fetchedAt: '2026-12-09T00:00:00.000Z',
    engines: [...REQUIRED, ...REQUIRED_TEXT].map(([rel]) => ({
      name: rel.split('/')[0],
      repo: 'x/y',
      tag: 'v0',
      asset: 'x.zip',
      url: 'https://example.invalid/x.zip',
      files: [{ path: rel, sha256: sha(fs.readFileSync(path.join(dir, rel))) }],
    })),
  };
  fs.writeFileSync(path.join(dir, 'vendor-manifest.json'), JSON.stringify(manifest));
  assert.deepEqual(checkVendor(dir, { psiphonSigningKey: pubB64 }), [], 'a complete vendor passes');
});

test('r25 (5): the renderer maps the Reddit refusal to a human message in every language', () => {
  for (const lang of ['fa', 'en', 'de', 'ar', 'es', 'ru', 'zh']) {
    const s = getI18n(lang);
    assert.equal(typeof s.errRedditBlocked, 'string', `errRedditBlocked exists in ${lang}`);
    assert.ok(s.errRedditBlocked.length > 20, `the ${lang} message is a real sentence, not a stub`);
  }
  const T = { errRedditBlocked: 'REDDIT BLOCKED', fetchFailed: 'FETCH FAILED', accountOpts: () => null };
  const friendlyError = extractFunction(app, 'friendlyError', { T, accountOpts: () => null });
  assert.equal(friendlyError('reddit-egress-blocked (HTTP 403)', REDDIT_MPD), 'REDDIT BLOCKED');
  const terminalErrorText = extractFunction(app, 'terminalErrorText', { T });
  assert.equal(terminalErrorText({ platform: 'reddit' }, 'reddit-egress-blocked (HTTP 403)'), 'REDDIT BLOCKED');
  assert.ok(app.includes("if (/reddit-egress-blocked/.test(m)) return T.errRedditBlocked || m;"));
  assert.ok(app.includes("if (/reddit-egress-blocked/.test(em)) return T.errRedditBlocked || em.slice(0, 240);"));
});

'use strict';
/**
 * Unit tests for the v6.1.6 system-proxy route (TikTok):
 *  - routes.systemProxyForResolveProxy() (src/routes.js)
 *  - YtdlpService._withTunnelFallback() system step (src/yt.js)
 *  - download() route ladder: tunnel -> system proxy -> fresh (src/yt.js)
 *  - the main.js getSystemProxy hook wiring (source guard)
 *
 * No real binary or network is used: _exec is stubbed for the
 * info tests, and download() runs against a fake yt-dlp shell
 * script that times out on direct and on the tunnel proxy but
 * answers on the system proxy. (Like the other fake-binary
 * download tests, the download test below cannot run on Windows
 * - the shell script named yt-dlp.exe fails there with spawn
 * UNKNOWN - and joins the known pre-existing Windows-only
 * failures; it passes on the VM.)
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { YtdlpService } = require('../src/yt');
const { systemProxyForResolveProxy } = require('../src/routes');

const TUNNEL_PROXY = 'socks5h://127.0.0.1:1822';
const FRESH_PROXY = 'socks5h://127.0.0.1:1823';
const SYSTEM_PROXY = 'socks5h://127.0.0.1:10808';
const TIKTOK = 'https://www.tiktok.com/@daneanthonycd/video/7610531417658871070';
const TIMEOUT = 'ERROR: Connection timed out';

function svcWithHooks({ tunnel, system } = {}) {
  const svc = new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: '' });
  svc._getTunnelProxy = typeof tunnel === 'function' ? tunnel : async () => (tunnel || '');
  svc._getSystemProxy = typeof system === 'function' ? system : async () => (system || '');
  return svc;
}

/* --------------------------------------- systemProxyForResolveProxy */

test('systemProxyForResolveProxy: PROXY/SOCKS/HTTPS/DIRECT and lists', () => {
  assert.equal(systemProxyForResolveProxy('PROXY 127.0.0.1:10808'), 'http://127.0.0.1:10808');
  assert.equal(systemProxyForResolveProxy('SOCKS5 127.0.0.1:10808'), 'socks5h://127.0.0.1:10808');
  assert.equal(systemProxyForResolveProxy('SOCKS 127.0.0.1:10808'), 'socks5h://127.0.0.1:10808');
  assert.equal(systemProxyForResolveProxy('HTTPS 127.0.0.1:10808'), 'https://127.0.0.1:10808');
  assert.equal(systemProxyForResolveProxy('DIRECT'), '');
  assert.equal(systemProxyForResolveProxy(''), '');
  assert.equal(systemProxyForResolveProxy(null), '');
  assert.equal(systemProxyForResolveProxy(undefined), '');
  assert.equal(systemProxyForResolveProxy('PROXY 127.0.0.1:10808; DIRECT'), 'http://127.0.0.1:10808');
  assert.equal(systemProxyForResolveProxy('PROXY 127.0.0.1:10808; SOCKS5 127.0.0.1:10809'), 'http://127.0.0.1:10808');
  assert.equal(systemProxyForResolveProxy('proxy 127.0.0.1:10808'), 'http://127.0.0.1:10808');
  assert.equal(systemProxyForResolveProxy('garbage'), '');
  assert.equal(systemProxyForResolveProxy('PROXY noport'), '');
  assert.equal(systemProxyForResolveProxy('PROXY'), '');
});

/* --------------------------------------------- _withTunnelFallback */

test('_withTunnelFallback: direct and tunnel time out, the system proxy answers', async () => {
  const svc = svcWithHooks({
    tunnel: async (fresh) => (fresh ? FRESH_PROXY : TUNNEL_PROXY),
    system: async () => SYSTEM_PROXY,
  });
  const seen = [];
  const out = await svc._withTunnelFallback(async (p) => {
    seen.push(p);
    if (p !== SYSTEM_PROXY) throw new Error(TIMEOUT);
    return `ok:${p}`;
  }, '', false, TIKTOK);
  assert.equal(out, `ok:${SYSTEM_PROXY}`);
  assert.deepEqual(seen, ['', TUNNEL_PROXY, SYSTEM_PROXY]);
});

test('_withTunnelFallback: direct and tunnel fail with an SSL error, the system proxy answers (round 8, bug sweep)', async () => {
  const svc = svcWithHooks({
    tunnel: async (fresh) => (fresh ? FRESH_PROXY : TUNNEL_PROXY),
    system: async () => SYSTEM_PROXY,
  });
  const SSL_ERR = "ERROR: [soundcloud] deadmau5/strobe-club-edit: Unable to download JSON metadata: [SSL: CERTIFICATE_VERIFY_FAILED] certificate verify failed: self-signed certificate in certificate chain (_ssl.c:1085)";
  const seen = [];
  const out = await svc._withTunnelFallback(async (p) => {
    seen.push(p);
    if (p !== SYSTEM_PROXY) throw new Error(SSL_ERR);
    return `ok:${p}`;
  }, '', false, 'https://soundcloud.com/deadmau5/strobe-club-edit');
  assert.equal(out, `ok:${SYSTEM_PROXY}`);
  assert.deepEqual(seen, ['', TUNNEL_PROXY, SYSTEM_PROXY]);
});

test('_withTunnelFallback: the system step is skipped when no URL is passed', async () => {
  let systemCalls = 0;
  const svc = svcWithHooks({
    tunnel: async () => '',
    system: async () => { systemCalls++; return SYSTEM_PROXY; },
  });
  await assert.rejects(
    () => svc._withTunnelFallback(async () => { throw new Error(TIMEOUT); }, '', false),
    (e) => e.message === TIMEOUT);
  assert.equal(systemCalls, 0, 'without a destination the system proxy must not be resolved');
});

test('_withTunnelFallback: no system hook -> the old tunnel-only ladder, then the fresh draw', async () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: '' });
  svc._getTunnelProxy = async (fresh) => (fresh ? FRESH_PROXY : TUNNEL_PROXY);
  const seen = [];
  const out = await svc._withTunnelFallback(async (p) => {
    seen.push(p);
    if (p !== FRESH_PROXY) throw new Error(TIMEOUT);
    return `ok:${p}`;
  }, '', false, TIKTOK);
  assert.equal(out, `ok:${FRESH_PROXY}`);
  assert.deepEqual(seen, ['', TUNNEL_PROXY, FRESH_PROXY]);
});

test('_withTunnelFallback: a non-retryable error on the system step wins, no fresh draw', async () => {
  let freshCalls = 0;
  const svc = svcWithHooks({
    tunnel: async (fresh) => { if (fresh) freshCalls++; return fresh ? FRESH_PROXY : TUNNEL_PROXY; },
    system: async () => SYSTEM_PROXY,
  });
  await assert.rejects(
    () => svc._withTunnelFallback(async (p) => {
      if (!p) throw new Error(TIMEOUT);
      if (p === TUNNEL_PROXY) throw new Error(TIMEOUT);
      throw new Error('video unavailable');
    }, '', false, TIKTOK),
    /video unavailable/);
  assert.equal(freshCalls, 0, 'a terminal answer on the system route must not restart the tunnel');
});

test('_withTunnelFallback: a system proxy equal to a tried route is skipped', async () => {
  let systemCalls = 0;
  const svc = svcWithHooks({
    tunnel: async (fresh) => (fresh ? FRESH_PROXY : TUNNEL_PROXY),
    system: async () => { systemCalls++; return SYSTEM_PROXY; },
  });
  const seen = [];
  const out = await svc._withTunnelFallback(async (p) => {
    seen.push(p);
    if (p !== FRESH_PROXY) throw new Error(TIMEOUT);
    return `ok:${p}`;
  }, SYSTEM_PROXY, false, TIKTOK);
  assert.equal(out, `ok:${FRESH_PROXY}`);
  assert.deepEqual(seen, [SYSTEM_PROXY, TUNNEL_PROXY, FRESH_PROXY]);
  assert.equal(systemCalls, 1, 'the hook is asked once, but its answer is already tried');
});

test('_withTunnelFallback: the system step runs before the fresh draw', async () => {
  // The order matters for wall-clock: a live system proxy answers
  // in seconds, a fresh tunnel draw costs a restart plus another
  // timeout. The fresh draw must still run when the system route
  // fails too.
  const svc = svcWithHooks({
    tunnel: async (fresh) => (fresh ? FRESH_PROXY : TUNNEL_PROXY),
    system: async () => SYSTEM_PROXY,
  });
  const seen = [];
  const out = await svc._withTunnelFallback(async (p) => {
    seen.push(p);
    if (p !== FRESH_PROXY) throw new Error(TIMEOUT);
    return `ok:${p}`;
  }, '', false, TIKTOK);
  assert.equal(out, `ok:${FRESH_PROXY}`);
  assert.deepEqual(seen, ['', TUNNEL_PROXY, SYSTEM_PROXY, FRESH_PROXY]);
});

test('_spawnEnv: a system-proxy spawn never carries NO_PROXY=*', () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: '' });
  const env = svc._spawnEnv(SYSTEM_PROXY);
  assert.notEqual(env.NO_PROXY, '*', 'the system route must not bypass its own proxy');
  assert.notEqual(env.no_proxy, '*');
  assert.equal(env.PYTHONIOENCODING, 'utf-8');
});

/* ------------------------------------------- retryable classification */

test('isSoftWall: HTTP 451 counts - the egress is geo-blocked, not the video', () => {
  // Verified on the PC 2026-12-04: TikTok answers 451 on the
  // tunnel egress while the system proxy serves the same video.
  // Before, the ladder stopped at the 451 and the working route
  // was never tried.
  const { isSoftWall, isRetryable } = require('../src/yt');
  const blocked = 'ERROR: [TikTok] 7679573579222076702: Unable to download webpage: HTTP Error 451: Unavailable For Legal Reasons';
  assert.equal(isSoftWall(blocked), true);
  assert.equal(isSoftWall(blocked, true), true);
  assert.equal(isSoftWall(blocked, false), true);
  assert.equal(isRetryable(blocked), true);
  assert.equal(isRetryable(blocked, true), true);
  assert.equal(isRetryable(blocked, false), true);
  assert.equal(isSoftWall('ERROR: unable to download video data: HTTP Error 403: Forbidden'), true);
  assert.equal(isSoftWall('ERROR: unable to download video data: HTTP Error 404: Not Found'), false);
});

test('isTransportError: urllib timeout wording counts', () => {
  // Verified on the PC 2026-12-04: the YouTube API page fails
  // with "Connection to www.youtube.com timed out.
  // (connect timeout=15.0)" - the same dead route as curl's
  // "Connection timed out after N milliseconds", but in words
  // the old patterns missed, so the ladder stopped before
  // trying the tunnel.
  const { isTransportError, isRetryable } = require('../src/yt');
  const u = "ERROR: [youtube] jNQXAC9IVRw: Unable to download API page: (<HTTPSConnection(host='www.youtube.com', port=443)>, 'Connection to www.youtube.com timed out. (connect timeout=15.0)')";
  assert.equal(isTransportError(u), true);
  assert.equal(isRetryable(u), true);
  assert.equal(isTransportError('ERROR: Connection timed out after 20010 milliseconds'), true);
  assert.equal(isTransportError('ERROR: [youtube] x: Video unavailable'), false);
  assert.equal(isTransportError(''), false);
});

test('_withTunnelFallback: a 451 on the tunnel continues to the system proxy', async () => {
  const svc = svcWithHooks({
    tunnel: async (fresh) => (fresh ? FRESH_PROXY : TUNNEL_PROXY),
    system: async () => SYSTEM_PROXY,
  });
  const seen = [];
  const out = await svc._withTunnelFallback(async (p) => {
    seen.push(p);
    if (!p) throw new Error(TIMEOUT);
    if (p === TUNNEL_PROXY) throw new Error('ERROR: [TikTok] x: Unable to download webpage: HTTP Error 451: Unavailable For Legal Reasons');
    return `ok:${p}`;
  }, '', false, TIKTOK);
  assert.equal(out, `ok:${SYSTEM_PROXY}`);
  assert.deepEqual(seen, ['', TUNNEL_PROXY, SYSTEM_PROXY]);
});

/* ------------------------------------------- info() via system proxy */

const TIKTOK_JSON = JSON.stringify({
  _type: 'video',
  id: '7610531417658871070',
  title: 'Quite possibly the best video',
  duration: 25,
  uploader: 'daneanthonycd',
  webpage_url: TIKTOK,
  formats: [{
    format_id: '0', ext: 'mp4', vcodec: 'h264', acodec: 'aac',
    height: 1080, width: 1920, filesize: 5425630, tbr: 1500,
    url: 'https://example.com/t.mp4',
  }],
});

test('info(): a TikTok timeout on direct and tunnel resolves on the system proxy', async () => {
  const svc = svcWithHooks({
    tunnel: async () => TUNNEL_PROXY,
    system: async () => SYSTEM_PROXY,
  });
  const seen = [];
  svc._exec = async (args) => {
    const i = args.indexOf('--proxy');
    const p = i >= 0 ? args[i + 1] : '';
    seen.push(p);
    if (p !== SYSTEM_PROXY) throw new Error(TIMEOUT);
    return TIKTOK_JSON;
  };
  const info = await svc.info(TIKTOK, '', {});
  assert.equal(info.type, 'video');
  assert.equal(info.title, 'Quite possibly the best video');
  assert.deepEqual(seen, ['', TUNNEL_PROXY, SYSTEM_PROXY]);
});

/* ------------------------------------------------- download() ladder */

function fakeVendorDir({ systemPort = 10808 } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-fakebin-'));
  const log = path.join(dir, 'calls.log');
  fs.writeFileSync(log, '');
  // Fake yt-dlp: every call without the system proxy times out
  // (the direct route is dead and the tunnel egress times out
  // for TikTok, exactly the owner's PC); on the system proxy it
  // resolves the -o template, lands a 260 KB file and prints the
  // progress lines a real run would.
  const script = `#!/bin/sh
LOG="${log}"
echo "$@" >> "$LOG"
HAS_SYSTEM=0
OUT=""
PREV=""
for a in "$@"; do
  if [ "$PREV" = "--proxy" ]; then
    case "$a" in socks5h://127.0.0.1:${systemPort}) HAS_SYSTEM=1 ;; esac
  fi
  if [ "$PREV" = "-o" ]; then OUT="$a"; fi
  PREV="$a"
done
if [ "$HAS_SYSTEM" = "0" ]; then
  echo "ERROR: Connection timed out" >&2
  exit 1
fi
DEST=$(echo "$OUT" | sed 's/%(title)s/TikTok video/g; s/%(id)s/7610531417658871070/g; s/%(ext)s/mp4/g')
mkdir -p "$(dirname "$DEST")"
head -c 260000 /dev/zero > "$DEST"
echo "[download] Destination: $DEST"
echo "[download] 100.0% of 252.18KiB at 100.00KiB/s ETA 00:00"
exit 0
`;
  fs.writeFileSync(path.join(dir, 'yt-dlp.exe'), script, { mode: 0o755 });
  return { dir, log };
}

function runDownload(svc, job) {
  return new Promise((resolve, reject) => {
    const events = [];
    const onEvent = (e) => {
      events.push(e);
      if (e.type === 'done' || e.type === 'error') {
        svc.removeListener('event', onEvent);
        resolve(events);
      }
    };
    svc.on('event', onEvent);
    try {
      svc.download(job, '');
    } catch (err) {
      svc.removeListener('event', onEvent);
      reject(err);
    }
    setTimeout(() => reject(new Error(`download timed out; events: ${JSON.stringify(events)}`)), 30000);
  });
}

test('download(): a TikTok job times out on direct and tunnel, then lands on the system proxy', async () => {
  const { dir, log } = fakeVendorDir();
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-dl-'));
  const hookCalls = [];
  const svc = new YtdlpService(dir, {
    jsRuntime: '',
    getTunnelProxy: async (fresh) => { hookCalls.push(!!fresh); return fresh ? FRESH_PROXY : TUNNEL_PROXY; },
    getSystemProxy: async () => SYSTEM_PROXY,
  });
  const job = {
    kind: 'video', url: TIKTOK, title: 'TikTok video', formatId: 'best',
    subsMode: 'disabled', thumbMode: 'none', outDir,
  };
  const events = await runDownload(svc, job);
  const done = events.find((e) => e.type === 'done');
  assert.ok(done, `expected a done event, got: ${JSON.stringify(events.map((e) => e.type))}`);
  const landed = path.join(outDir, 'TikTok video [7610531417658871070]', 'TikTok video [7610531417658871070].mp4');
  assert.ok(fs.existsSync(landed), 'the file must land on disk');
  assert.ok(fs.statSync(landed).size >= 260000 - 1024, 'the landed file must be whole');
  const calls = fs.readFileSync(log, 'utf8');
  assert.match(calls, /--proxy socks5h:\/\/127\.0\.0\.1:10808/, 'the winning run must ride the system proxy');
  const routeEvs = events.filter((e) => e.type === 'route');
  assert.ok(routeEvs.length >= 2, `expected a tunnel move and a system move, got: ${JSON.stringify(routeEvs)}`);
  assert.equal(routeEvs[0].routeIsTunnel, true, 'the first move is onto the tunnel');
  const lastRoute = routeEvs[routeEvs.length - 1];
  assert.equal(lastRoute.routeIsTunnel, false, 'the system proxy is the user\'s own connection, not the tunnel');
  assert.deepEqual(hookCalls, [false], 'the fresh draw must not run once the system route answers');
});

test('download(): no system proxy and no tunnel -> the job fails with the timeout', async () => {
  const { dir } = fakeVendorDir();
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-dl-'));
  const svc = new YtdlpService(dir, {
    jsRuntime: '',
    getTunnelProxy: async () => '',
    getSystemProxy: async () => '',
  });
  const job = {
    kind: 'video', url: TIKTOK, title: 'TikTok video', formatId: 'best',
    subsMode: 'disabled', thumbMode: 'none', outDir,
  };
  const events = await runDownload(svc, job);
  const err = events.find((e) => e.type === 'error');
  assert.ok(err, `expected an error event, got: ${JSON.stringify(events.map((e) => e.type))}`);
  assert.match(err.message, /timed out/i, 'the error must be the timeout');
});

/* ------------------------------------------------------- main.js wiring */

test('main.js: the YtdlpService is constructed with a getSystemProxy hook', () => {
  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const at = mainSrc.indexOf('getSystemProxy:');
  assert.notEqual(at, -1, 'main.js must wire a getSystemProxy hook');
  const block = mainSrc.slice(at, at + 900);
  assert.match(block, /tunnelMode.*tunnel/, 'the hook must refuse in tunnel mode');
  assert.match(block, /systemProxyFor\(url\)/, 'the hook must resolve the OS proxy for the URL');
  assert.match(block, /systemProxyAlive\(proxy, url\)/, 'the hook must probe the proxy live');
  assert.match(mainSrc, /async function systemProxyFor\(url\)/, 'systemProxyFor() must exist');
  assert.match(mainSrc, /function systemProxyAlive\(proxy, url\)/, 'systemProxyAlive() must exist');
  assert.match(mainSrc, /async function resolveSystemProxy\(url\)/, 'resolveSystemProxy() must exist');
  assert.match(mainSrc, /systemProxyForResolveProxy/, 'the parser must come from src/routes');
});

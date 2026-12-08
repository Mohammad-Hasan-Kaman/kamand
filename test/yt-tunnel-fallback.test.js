'use strict';
/**
 * Unit tests for the v6.1.3 YouTube bot-wall tunnel fallback:
 *  - TunnelManager.ensureForced() (src/tunnel.js)
 *  - YtdlpService._withTunnelFallback() + its wiring into
 *    info()/playlist()/directUrl()/download() (src/yt.js)
 *  - the --js-runtimes arg when a JS runtime was detected (src/yt.js)
 *  - the main.js hook wiring (source guard)
 *
 * No real binary or network is used: _exec is stubbed for the
 * info/playlist/directUrl tests, and download() runs against a fake
 * yt-dlp shell script that bot-walls every direct YouTube call and
 * answers normally when --proxy carries the tunnel proxy.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { YtdlpService, isBotWall } = require('../src/yt');
const TunnelManager = require('../src/tunnel');

const YT = 'https://www.youtube.com/watch?v=jNQXAC9IVRw';
const TUNNEL_PROXY = 'socks5h://127.0.0.1:1822';
const BOT_WALL = "ERROR: [youtube] jNQXAC9IVRw: Sign in to confirm you're not a bot";

function deferred() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
}

/** A manager whose network edges are stubbed (same shape as tunnel.test.js). */
function stubbedManager(detect) {
  const t = new TunnelManager('/nonexistent-vendor');
  t.detectIp = () => detect.promise;
  t.findBinary = () => '/bin/true';
  t.adoptExisting = async () => {
    t.usingTunnel = true;
    t.port = 1819;
    return true;
  };
  t._fetchExitIp = async () => {};
  return t;
}

/* --------------------------------------------- TunnelManager.ensureForced */

test('ensureForced(): starts the tunnel on a non-blocked country where ensure() would not', async () => {
  const detect = deferred();
  const t = stubbedManager(detect);
  const p = t.ensureForced();
  detect.resolve({ ip: '8.8.8.8', country: 'US' });
  assert.equal(await p, true, 'the forced start must report the tunnel up');
  assert.equal(t.usingTunnel, true);
  assert.equal(t.proxyUrl(), 'socks5h://127.0.0.1:1819');
});

test('ensureForced(): refuses outright in direct mode', async () => {
  const t = stubbedManager(deferred());
  const state = require('../src/state');
  const prev = state.get('tunnelMode', 'auto');
  state.set('tunnelMode', 'direct');
  try {
    assert.equal(await t.ensureForced(), false);
    assert.equal(t.usingTunnel, false, 'no tunnel may start in direct mode');
  } finally {
    state.set('tunnelMode', prev);
  }
});

test('ensureForced(): the refresh monitor keeps a forced tunnel alive', async () => {
  const detect = deferred();
  const t = stubbedManager(detect);
  const p = t.ensureForced();
  detect.resolve({ ip: '8.8.8.8', country: 'US' });
  await p;
  // _refreshRun on a non-blocked country would kill an unforced
  // tunnel; the forced flag must count as "needed".
  let killed = false;
  t._killProc = () => { killed = true; };
  await t._refreshRun();
  assert.equal(killed, false, 'the refresh must not kill a forced tunnel');
  assert.equal(t.usingTunnel, true);
});

/* ------------------------------------------------- _withTunnelFallback */

function svcWithHook(hook) {
  const svc = new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: '' });
  svc._getTunnelProxy = hook;
  return svc;
}

test('_withTunnelFallback: a direct success never asks for the tunnel', async () => {
  let hookCalls = 0;
  const svc = svcWithHook(async () => { hookCalls++; return TUNNEL_PROXY; });
  const out = await svc._withTunnelFallback(async (p) => `ok:${p || 'direct'}`, '');
  assert.equal(out, 'ok:direct');
  assert.equal(hookCalls, 0);
});

test('_withTunnelFallback: a bot wall retries once through the tunnel proxy', async () => {
  const svc = svcWithHook(async () => TUNNEL_PROXY);
  const seen = [];
  const out = await svc._withTunnelFallback(async (p) => {
    seen.push(p);
    if (!p) throw new Error(BOT_WALL);
    return `ok:${p}`;
  }, '');
  assert.equal(out, `ok:${TUNNEL_PROXY}`);
  assert.deepEqual(seen, ['', TUNNEL_PROXY]);
});

test('_withTunnelFallback: no tunnel available -> the original bot-wall error', async () => {
  const svc = svcWithHook(async () => '');
  await assert.rejects(
    () => svc._withTunnelFallback(async () => { throw new Error(BOT_WALL); }, ''),
    (e) => isBotWall(e.message));
});

test('_withTunnelFallback: hook returning the same proxy for a fresh draw -> one more attempt, no loop', async () => {
  // Round 17, item 1b changed this contract: a fresh draw
  // rebuilds the tunnel behind the same local port, so the
  // hook's same-URL answer for the fresh step is a new egress,
  // not the same route - it earns its one attempt instead of
  // being discarded as already-tried. The no-loop guarantee is
  // now "exactly one fresh attempt per call", not "never retry
  // a seen URL": the call below still ends on the original
  // error once the fresh attempt fails too.
  const svc = svcWithHook(async () => TUNNEL_PROXY);
  let calls = 0;
  await assert.rejects(
    () => svc._withTunnelFallback(async (p) => {
      calls++;
      throw new Error(BOT_WALL);
    }, TUNNEL_PROXY),
    (e) => isBotWall(e.message));
  assert.equal(calls, 2, 'the initial attempt plus the one fresh-draw attempt');
});

test('_withTunnelFallback: a non-bot-wall tunnel error wins over the original', async () => {
  const svc = svcWithHook(async () => TUNNEL_PROXY);
  await assert.rejects(
    () => svc._withTunnelFallback(async (p) => {
      if (!p) throw new Error(BOT_WALL);
      throw new Error('tunnel: connection refused');
    }, ''),
    /connection refused/);
});

test('_withTunnelFallback: a bot wall on the tunnel too -> the original error', async () => {
  const svc = svcWithHook(async () => TUNNEL_PROXY);
  await assert.rejects(
    () => svc._withTunnelFallback(async () => { throw new Error(BOT_WALL); }, ''),
    (e) => e.message === BOT_WALL);
});

test('_withTunnelFallback: a non-bot-wall failure never retries', async () => {
  let hookCalls = 0;
  const svc = svcWithHook(async () => { hookCalls++; return TUNNEL_PROXY; });
  await assert.rejects(
    () => svc._withTunnelFallback(async () => { throw new Error('video unavailable'); }, ''),
    /video unavailable/);
  assert.equal(hookCalls, 0);
});

test('_withTunnelFallback: a throwing hook -> the original bot-wall error', async () => {
  const svc = svcWithHook(async () => { throw new Error('tunnel start failed'); });
  await assert.rejects(
    () => svc._withTunnelFallback(async () => { throw new Error(BOT_WALL); }, ''),
    (e) => e.message === BOT_WALL);
});

test('_withTunnelFallback: a bot wall on the tunnel too -> one fresh connection, then success', async () => {
  const svc = svcWithHook(async (fresh) => (fresh ? 'socks5h://127.0.0.1:1823' : TUNNEL_PROXY));
  const seen = [];
  const out = await svc._withTunnelFallback(async (p) => {
    seen.push(p);
    if (p !== 'socks5h://127.0.0.1:1823') throw new Error(BOT_WALL);
    return `ok:${p}`;
  }, '');
  assert.equal(out, 'ok:socks5h://127.0.0.1:1823');
  assert.deepEqual(seen, ['', TUNNEL_PROXY, 'socks5h://127.0.0.1:1823']);
});

test('_withTunnelFallback: a fresh restart that cannot come up -> the original error', async () => {
  const svc = svcWithHook(async (fresh) => (fresh ? '' : TUNNEL_PROXY));
  await assert.rejects(
    () => svc._withTunnelFallback(async () => { throw new Error(BOT_WALL); }, ''),
    (e) => e.message === BOT_WALL);
});

test('_withTunnelFallback: a bot wall on the fresh connection too -> the original error', async () => {
  const svc = svcWithHook(async (fresh) => (fresh ? 'socks5h://127.0.0.1:1823' : TUNNEL_PROXY));
  await assert.rejects(
    () => svc._withTunnelFallback(async () => { throw new Error(BOT_WALL); }, ''),
    (e) => e.message === BOT_WALL);
});

test('_withTunnelFallback: a non-bot-wall tunnel error still wins (no fresh restart)', async () => {
  let hookCalls = 0;
  const svc = svcWithHook(async (fresh) => { hookCalls++; return fresh ? 'socks5h://127.0.0.1:1823' : TUNNEL_PROXY; });
  await assert.rejects(
    () => svc._withTunnelFallback(async (p) => {
      if (!p) throw new Error(BOT_WALL);
      throw new Error('tunnel: connection refused');
    }, ''),
    /connection refused/);
  assert.equal(hookCalls, 1, 'the fresh restart must not run for a non-bot-wall error');
});

test('_withTunnelFallback: no hook wired -> the original error', async () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: '' });
  await assert.rejects(
    () => svc._withTunnelFallback(async () => { throw new Error(BOT_WALL); }, ''),
    (e) => e.message === BOT_WALL);
});

/* ------------------------------------------- info / playlist / directUrl */

const VIDEO_JSON = JSON.stringify({
  _type: 'video',
  id: 'jNQXAC9IVRw',
  title: 'Me at the zoo',
  duration: 19,
  uploader: 'jawed',
  webpage_url: YT,
  formats: [{
    format_id: '18', ext: 'mp4', vcodec: 'avc1', acodec: 'mp4a',
    height: 360, width: 640, filesize: 1000, tbr: 500,
    url: 'https://example.com/v.mp4',
  }],
});

test('info(): a bot-walled direct extraction retries through the tunnel', async () => {
  const svc = svcWithHook(async () => TUNNEL_PROXY);
  const seen = [];
  svc._exec = async (args) => {
    const i = args.indexOf('--proxy');
    seen.push(i >= 0 ? args[i + 1] : '');
    if (i < 0) throw new Error(BOT_WALL);
    return VIDEO_JSON;
  };
  const info = await svc.info(YT, '', {});
  assert.equal(info.type, 'video');
  assert.equal(info.title, 'Me at the zoo');
  // The direct rotation runs first (every client at once), then
  // the tunnel rotation; the tunnel attempts only start after the
  // direct route failed.
  const firstTunnel = seen.indexOf(TUNNEL_PROXY);
  assert.ok(firstTunnel > 0, 'the direct route must be tried first');
  assert.ok(seen.slice(0, firstTunnel).every((p) => p === ''), 'every attempt before the tunnel is direct');
  assert.ok(seen.includes(TUNNEL_PROXY), 'an attempt rides the tunnel');
});

test('playlist(): a bot wall retries through the tunnel', async () => {
  const svc = svcWithHook(async () => TUNNEL_PROXY);
  const seen = [];
  svc._exec = async (args) => {
    const i = args.indexOf('--proxy');
    seen.push(i >= 0 ? args[i + 1] : '');
    if (i < 0) throw new Error(BOT_WALL);
    return JSON.stringify({
      _type: 'playlist', title: 'List', webpage_url: YT,
      entries: [{ id: 'jNQXAC9IVRw', title: 'Me at the zoo', duration: 19 }],
    });
  };
  const pl = await svc.playlist(YT, '', {});
  assert.equal(pl.type, 'playlist');
  assert.equal(pl.entries.length, 1);
  assert.deepEqual(seen, ['', TUNNEL_PROXY]);
});

test('directUrl(): a bot wall retries through the tunnel', async () => {
  const svc = svcWithHook(async () => TUNNEL_PROXY);
  const seen = [];
  svc._exec = async (args) => {
    const i = args.indexOf('--proxy');
    seen.push(i >= 0 ? args[i + 1] : '');
    if (i < 0) throw new Error(BOT_WALL);
    return 'https://example.com/stream.mp4\n';
  };
  const url = await svc.directUrl(YT, '', {});
  assert.equal(url, 'https://example.com/stream.mp4');
  assert.deepEqual(seen, ['', TUNNEL_PROXY]);
});

/* --------------------------------------------------------- JS runtime */

test('js runtime: --js-runtimes node is passed when Node 22+ is the runtime', () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: 'node' });
  const common = svc._commonArgs('', ['--dump-single-json', YT], {});
  assert.ok(common.includes('--js-runtimes'), 'common args must carry the runtime');
  assert.equal(common[common.indexOf('--js-runtimes') + 1], 'node');
  const dl = svc._downloadArgs(
    { kind: 'video', url: YT, formatId: 'best', subsMode: 'separate', thumbMode: 'separate', outDir: '/tmp/dl' },
    '', false, YT, null);
  assert.ok(dl.includes('--js-runtimes'), 'download args must carry the runtime');
});

test('js runtime: no --js-runtimes when no runtime was detected (or Deno is present)', () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: '' });
  assert.ok(!svc._commonArgs('', [], {}).includes('--js-runtimes'));
  const dl = svc._downloadArgs(
    { kind: 'video', url: YT, formatId: 'best', subsMode: 'separate', thumbMode: 'separate', outDir: '/tmp/dl' },
    '', false, YT, null);
  assert.ok(!dl.includes('--js-runtimes'));
});

/* ------------------------------------------- download() tunnel retry */

function fakeVendorDir({ acceptPort = 1822, media403Default = false, media403All = false, pageReloadClients = '', transportErrorClients = '', noFormatsClients = '', maskedWall = false, terminalNotAvailable = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-fakebin-'));
  const log = path.join(dir, 'calls.log');
  fs.writeFileSync(log, '');
  // Fake yt-dlp: bot-walls every direct YouTube call; on the tunnel
  // proxy it resolves the -o template, lands a 260 KB file and
  // prints the progress lines a real run would. Only the proxy on
  // acceptPort is clean - the other tunnel proxy is walled too, so
  // a fresh-restart test can wall the first tunnel proxy (1822) and
  // let the fresh one (1823) through. With media403Default, the
  // tunnel's default-client run fails with the media 403 instead,
  // and only a rotated client (tv/ios/web_safari) lands the file.
  // With media403All, every tunnel run fails with the media 403.
  // With pageReloadClients (e.g. "default tv"), those clients fail
  // with YouTube's "page needs to be reloaded" instead, and the
  // next rotated client lands the file. With transportErrorClients
  // (e.g. "default"), those clients fail with the requests EOFError
  // instead - a mid-response connection cut that the next client
  // must survive. With noFormatsClients (e.g. "default"), those
  // clients fail with YouTube's "No video formats found!" instead.
  // With maskedWall, a direct run prints wall lines first (a media
  // 403, then the bot wall) and exits with the mask "Requested
  // format is not available" as its LAST line - the run-C shape:
  // the wall happened mid-download but the terminal line hides it.
  // With terminalNotAvailable, a direct run prints ONLY that same
  // last line (a genuinely-gone video): no wall anywhere, so the
  // tunnel must never be brought up for it.
  const script = `#!/bin/sh
LOG="${log}"
echo "$@" >> "$LOG"
echo "NO_PROXY=\${NO_PROXY:-UNSET}" >> "$LOG"
HAS_TUNNEL=0
OUT=""
PREV=""
CLIENT=""
for a in "$@"; do
  if [ "$PREV" = "--proxy" ]; then
    case "$a" in socks5h://127.0.0.1:${acceptPort}) HAS_TUNNEL=1 ;; esac
  fi
  if [ "$PREV" = "-o" ]; then OUT="$a"; fi
  case "$a" in youtube:player_client=*) CLIENT="$a" ;; esac
  PREV="$a"
done
if [ "$HAS_TUNNEL" = "0" ]; then
${maskedWall ? `  echo "ERROR: unable to download video data: HTTP Error 403: Forbidden" >&2
  echo "ERROR: [youtube] jNQXAC9IVRw: Sign in to confirm you're not a bot" >&2
  echo "ERROR: [youtube] jNQXAC9IVRw: Requested format is not available" >&2
  exit 1` : terminalNotAvailable ? `  echo "ERROR: [youtube] jNQXAC9IVRw: Requested format is not available" >&2
  exit 1` : `  echo "ERROR: [youtube] jNQXAC9IVRw: Sign in to confirm you're not a bot" >&2
  exit 1`}
fi
CNAME="default"
case "$CLIENT" in youtube:player_client=*) CNAME="\${CLIENT#youtube:player_client=}" ;; esac
case " ${pageReloadClients} " in *" $CNAME "*) echo "ERROR: [youtube] jNQXAC9IVRw: The page needs to be reloaded." >&2; exit 1 ;; esac
case " ${transportErrorClients} " in *" $CNAME "*) echo "ERROR: [requests] Unexpected error: EOFError: 4 bytes missing; please report this issue on https://github.com/yt-dlp/yt-dlp/issues" >&2; exit 1 ;; esac
case " ${noFormatsClients} " in *" $CNAME "*) echo "ERROR: [youtube] jNQXAC9IVRw: No video formats found!; please report this issue on https://github.com/yt-dlp/yt-dlp/issues" >&2; exit 1 ;; esac
${media403All ? `echo "ERROR: unable to download video data: HTTP Error 403: Forbidden" >&2
  exit 1
` : ''}${media403Default ? `if [ -z "$CLIENT" ]; then
  echo "ERROR: unable to download video data: HTTP Error 403: Forbidden" >&2
  exit 1
fi` : ''}
DEST=$(echo "$OUT" | sed 's/%(title)s/Me at the zoo/g; s/%(id)s/jNQXAC9IVRw/g; s/%(ext)s/webm/g')
mkdir -p "$(dirname "$DEST")"
head -c 260000 /dev/zero > "$DEST"
echo "[download] Destination: $DEST"
echo "[download] 100.0% of 252.18KiB at 100.00KiB/s ETA 00:00"
exit 0
`;
  fs.writeFileSync(path.join(dir, 'yt-dlp.exe'), script, { mode: 0o755 });
  return { dir, log };
}

function runDownload(svc, job, outDir) {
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

test('download(): a bot-walled job retries through the tunnel and lands the file', async () => {
  const { dir, log } = fakeVendorDir();
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-dl-'));
  const svc = new YtdlpService(dir, { jsRuntime: '', getTunnelProxy: async () => TUNNEL_PROXY });
  const job = {
    kind: 'video', url: YT, title: 'Me at the zoo', formatId: 'best',
    subsMode: 'disabled', thumbMode: 'none', outDir,
  };
  const events = await runDownload(svc, job, outDir);
  const done = events.find((e) => e.type === 'done');
  assert.ok(done, `expected a done event, got: ${JSON.stringify(events.map((e) => e.type))}`);
  const landed = path.join(outDir, 'Me at the zoo [jNQXAC9IVRw]', 'Me at the zoo [jNQXAC9IVRw].webm');
  assert.ok(fs.existsSync(landed), 'the file must land on disk');
  assert.ok(fs.statSync(landed).size >= 260000 - 1024, 'the landed file must be whole');
  const calls = fs.readFileSync(log, 'utf8');
  assert.match(calls, /--proxy socks5h:\/\/127\.0\.0\.1:1822/, 'at least one run must ride the tunnel proxy');
});

test('download(): a walled tunnel egress restarts the tunnel once and lands the file', async () => {
  const { dir, log } = fakeVendorDir({ acceptPort: 1823 }); // only the fresh proxy is clean
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-dl-'));
  const hookCalls = [];
  const svc = new YtdlpService(dir, {
    jsRuntime: '',
    getTunnelProxy: async (fresh) => {
      hookCalls.push(!!fresh);
      return fresh ? 'socks5h://127.0.0.1:1823' : TUNNEL_PROXY; // 1822 first (walled), 1823 on restart
    },
  });
  const job = {
    kind: 'video', url: YT, title: 'Me at the zoo', formatId: 'best',
    subsMode: 'disabled', thumbMode: 'none', outDir,
  };
  const events = await runDownload(svc, job, outDir);
  const done = events.find((e) => e.type === 'done');
  assert.ok(done, `expected a done event, got: ${JSON.stringify(events.map((e) => e.type))}`);
  assert.deepEqual(hookCalls, [false, true], 'the hook must be asked once plain, then once for a fresh connection');
  const landed = path.join(outDir, 'Me at the zoo [jNQXAC9IVRw]', 'Me at the zoo [jNQXAC9IVRw].webm');
  assert.ok(fs.existsSync(landed), 'the file must land on disk');
  const calls = fs.readFileSync(log, 'utf8');
  assert.match(calls, /--proxy socks5h:\/\/127\.0\.0\.1:1823/, 'the fresh proxy must carry the winning run');
});

test('download(): a wall seen mid-run still triggers the tunnel fallback even when the last line masks it', async () => {
  // Run C (PC 2026-12-02): the 1080p download showed the wall
  // repeatedly mid-run (media 403, "Sign in to confirm you're not
  // a bot") but its LAST line was "Requested format is not
  // available" - and the ladder read only that line, so no tunnel
  // fallback ever happened. The job must remember the wall.
  const { dir, log } = fakeVendorDir({ maskedWall: true });
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-dl-'));
  let hookCalls = 0;
  const svc = new YtdlpService(dir, {
    jsRuntime: '',
    getTunnelProxy: async () => { hookCalls++; return TUNNEL_PROXY; },
  });
  const job = {
    kind: 'video', url: YT, title: 'Me at the zoo', formatId: 'best',
    subsMode: 'disabled', thumbMode: 'none', outDir,
  };
  const events = await runDownload(svc, job, outDir);
  const done = events.find((e) => e.type === 'done');
  assert.ok(done, `expected a done event, got: ${JSON.stringify(events.map((e) => e.type))}`);
  assert.ok(hookCalls >= 1, 'the tunnel hook must be asked after a mid-run wall');
  const landed = path.join(outDir, 'Me at the zoo [jNQXAC9IVRw]', 'Me at the zoo [jNQXAC9IVRw].webm');
  assert.ok(fs.existsSync(landed), 'the file must land on disk');
  const calls = fs.readFileSync(log, 'utf8');
  assert.match(calls, /--proxy socks5h:\/\/127\.0\.0\.1:1822/, 'the winning run must ride the tunnel proxy');
});

test('download(): "Requested format is not available" with no wall never asks for the tunnel', async () => {
  // The mirror image: a genuinely-gone video fails with the same
  // last line but shows no wall anywhere in the run. It must
  // surface as an error at once - no tunnel bring-up, no retry.
  const { dir } = fakeVendorDir({ terminalNotAvailable: true });
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-dl-'));
  let hookCalls = 0;
  const svc = new YtdlpService(dir, {
    jsRuntime: '',
    getTunnelProxy: async () => { hookCalls++; return TUNNEL_PROXY; },
  });
  const job = {
    kind: 'video', url: YT, title: 'Me at the zoo', formatId: 'best',
    subsMode: 'disabled', thumbMode: 'none', outDir,
  };
  const events = await runDownload(svc, job, outDir);
  const err = events.find((e) => e.type === 'error');
  assert.ok(err, `expected an error event, got: ${JSON.stringify(events.map((e) => e.type))}`);
  assert.match(err.message, /Requested format is not available/);
  assert.equal(hookCalls, 0, 'the tunnel must not be brought up for a genuinely-gone video');
});

test('_spawnEnv: a direct spawn neutralises the system proxy, a tunnel spawn inherits the environment', () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: '' });
  const direct = svc._spawnEnv('');
  assert.equal(direct.NO_PROXY, '*', 'direct spawns must bypass any proxy');
  assert.equal(direct.no_proxy, '*');
  assert.equal(svc._spawnEnv(null).NO_PROXY, '*', 'null counts as direct');
  // A tunnel spawn gets an explicit copy of the ambient environment
  // (the same values inheritance would give) - it must never carry
  // NO_PROXY='*', or it would bypass the explicit --proxy as well.
  const tunnel = svc._spawnEnv(TUNNEL_PROXY);
  assert.notEqual(tunnel.NO_PROXY, '*', 'tunnel spawns must not bypass the proxy');
  assert.notEqual(tunnel.no_proxy, '*');
  assert.equal(tunnel.NO_PROXY, process.env.NO_PROXY, 'tunnel spawns inherit the ambient environment');
});

test('_spawnEnv: every yt-dlp spawn forces UTF-8 stdio (v6.1.3 fix)', () => {
  // yt-dlp.exe on Windows prints non-ASCII in the console codepage;
  // without this a title like "I've" came back with its U+2019 as
  // U+FFFD and the parsed Destination path matched no file on disk
  // (TikTok/SoundCloud, 2026-12-02). Both routes need it: the
  // tunnel run inherits the environment, so the var must ride
  // there too.
  const svc = new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: '' });
  assert.equal(svc._spawnEnv('').PYTHONIOENCODING, 'utf-8');
  assert.equal(svc._spawnEnv(null).PYTHONIOENCODING, 'utf-8');
  assert.equal(svc._spawnEnv(TUNNEL_PROXY).PYTHONIOENCODING, 'utf-8');
});

test('download(): direct runs carry NO_PROXY=*, tunnel runs do not', async () => {
  const { dir, log } = fakeVendorDir();
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-dl-'));
  const svc = new YtdlpService(dir, { jsRuntime: '', getTunnelProxy: async () => TUNNEL_PROXY });
  const job = {
    kind: 'video', url: YT, title: 'Me at the zoo', formatId: 'best',
    subsMode: 'disabled', thumbMode: 'none', outDir,
  };
  const events = await runDownload(svc, job, outDir);
  assert.ok(events.find((e) => e.type === 'done'), 'the download must land');
  const calls = fs.readFileSync(log, 'utf8').split('\n');
  const noProxyLines = calls.filter((l) => l.startsWith('NO_PROXY='));
  assert.ok(noProxyLines.length >= 2, 'every yt-dlp invocation must log its NO_PROXY');
  // The tunnel run inherits the ambient environment (this VM's own
  // NO_PROXY list, which does not cover YouTube) - what matters is
  // that the code never sets '*' on it: '*' would bypass the proxy.
  assert.notEqual(noProxyLines[noProxyLines.length - 1], 'NO_PROXY=*', 'the tunnel run must not carry NO_PROXY=*');
  assert.ok(noProxyLines.slice(0, -1).every((l) => l === 'NO_PROXY=*'), 'every direct run must neutralise the system proxy');
});

test('download(): an Aparat job without directMap resolves the ladder and downloads the direct file', async () => {
  // The engine is the choke point (v6.1.3 fix, 2026-12-02): a job
  // that reaches it without the resolved map - queue restore, a
  // headless caller - must not fall back to yt-dlp's broken
  // Aparat extractor. The resolver is stubbed here (no network
  // in the suite); the real resolver is covered by
  // test/aparat.test.js and the live check.
  const { dir, log } = fakeVendorDir();
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-dl-'));
  const svc = new YtdlpService(dir, { jsRuntime: '', getTunnelProxy: async () => TUNNEL_PROXY });
  svc._aparatInfo = async () => ({
    directMap: { 720: 'https://cdn.example/v-720.mp4' },
    title: 'Test Aparat Video', duration: 60,
  });
  const job = {
    kind: 'video', url: 'https://www.aparat.com/v/j96oqjv', title: 'Test Aparat Video',
    formatId: 'best', subsMode: 'disabled', thumbMode: 'none', outDir,
  };
  const events = await runDownload(svc, job, outDir);
  assert.ok(events.find((e) => e.type === 'done'), `expected done, got: ${JSON.stringify(events.map((e) => e.type))}`);
  const calls = fs.readFileSync(log, 'utf8');
  assert.ok(calls.includes('https://cdn.example/v-720.mp4'), 'the run must fetch the resolved direct URL, not the page');
});

test('isMedia403: matches the YouTube media-download 403, nothing else', () => {
  const { isMedia403 } = require('../src/yt');
  assert.equal(isMedia403('ERROR: unable to download video data: HTTP Error 403: Forbidden'), true);
  assert.equal(isMedia403('ERROR: unable to download audio data: HTTP Error 403: Forbidden'), true);
  assert.equal(isMedia403("ERROR: [youtube] x: Sign in to confirm you're not a bot"), false);
  assert.equal(isMedia403('ERROR: unable to download video data: HTTP Error 404: Not Found'), false);
  assert.equal(isMedia403('video unavailable'), false);
  assert.equal(isMedia403(''), false);
});

test('isSoftWall: the bot wall, the media 403 and the page-reload error all count; terminal errors do not', () => {
  const { isSoftWall } = require('../src/yt');
  assert.equal(isSoftWall("ERROR: [youtube] x: Sign in to confirm you're not a bot"), true);
  assert.equal(isSoftWall('ERROR: unable to download video data: HTTP Error 403: Forbidden'), true);
  assert.equal(isSoftWall('ERROR: [youtube] x: The page needs to be reloaded.'), true);
  assert.equal(isSoftWall('ERROR: [youtube] x: Video unavailable'), false);
  assert.equal(isSoftWall('ERROR: [youtube] x: Private video'), false);
  assert.equal(isSoftWall('download stalled (no progress for 3 min) - tunnel reconnecting'), false);
  assert.equal(isSoftWall(''), false);
});

test('info(): a "page needs to be reloaded" rotates to the next client', async () => {
  const svc = svcWithHook(async () => TUNNEL_PROXY);
  svc._exec = async (args) => {
    const ea = args.indexOf('--extractor-args');
    const client = ea >= 0 ? args[ea + 1] : '';
    if (!/player_client=ios/.test(client)) {
      throw new Error('ERROR: [youtube] jNQXAC9IVRw: The page needs to be reloaded.');
    }
    return VIDEO_JSON;
  };
  const info = await svc.info(YT, '', {});
  assert.equal(info.type, 'video');
  assert.equal(info.title, 'Me at the zoo');
});

test('isSoftWall: "No video formats found!" counts only for YouTube, never for other hosts', () => {
  const { isSoftWall, isRetryable } = require('../src/yt');
  const noFormats = 'ERROR: [youtube] x: No video formats found!';
  assert.equal(isSoftWall(noFormats, true), true, 'on YouTube it is the wall in another form');
  assert.equal(isSoftWall(noFormats, false), false, 'elsewhere it is the Pinterest image-pin signal');
  assert.equal(isSoftWall(noFormats), false, 'and the default is the conservative one');
  assert.equal(isRetryable(noFormats, true), true);
  assert.equal(isRetryable(noFormats, false), false);
});

test('_withTunnelFallback: a non-YouTube "No video formats found!" never asks for the tunnel', async () => {
  let hookCalls = 0;
  const svc = svcWithHook(async () => { hookCalls++; return TUNNEL_PROXY; });
  await assert.rejects(
    () => svc._withTunnelFallback(async () => { throw new Error('ERROR: [youtube] x: No video formats found!'); }, '', false),
    /No video formats found/);
  assert.equal(hookCalls, 0, 'the tunnel must not be brought up for a Pinterest image pin');
});

test('_withTunnelFallback: a YouTube "No video formats found!" retries through the tunnel', async () => {
  const svc = svcWithHook(async () => TUNNEL_PROXY);
  const seen = [];
  const out = await svc._withTunnelFallback(async (p) => {
    seen.push(p);
    if (!p) throw new Error('ERROR: [youtube] x: No video formats found!');
    return `ok:${p}`;
  }, '', true);
  assert.equal(out, `ok:${TUNNEL_PROXY}`);
  assert.deepEqual(seen, ['', TUNNEL_PROXY]);
});

test('info(): a YouTube "No video formats found!" rotates to the next client', async () => {
  const svc = svcWithHook(async () => TUNNEL_PROXY);
  svc._exec = async (args) => {
    const ea = args.indexOf('--extractor-args');
    const client = ea >= 0 ? args[ea + 1] : '';
    if (!/player_client=tv/.test(client)) {
      throw new Error('ERROR: [youtube] jNQXAC9IVRw: No video formats found!');
    }
    return VIDEO_JSON;
  };
  const info = await svc.info(YT, '', {});
  assert.equal(info.type, 'video');
  assert.equal(info.title, 'Me at the zoo');
});

test('isSoftWall: "Video unavailable" counts only for YouTube, never for other hosts', () => {
  // Runs E/F on the PC (2026-12-02): the same public video flipped
  // between "Video unavailable" and working across two tunnel
  // connections minutes apart - the wall in another form. A
  // genuinely removed video fails with the same words, so the
  // match stays YouTube-only.
  const { isSoftWall, isRetryable } = require('../src/yt');
  const gone = 'ERROR: [youtube] x: Video unavailable. This content isn\'t available.';
  assert.equal(isSoftWall(gone, true), true, 'on YouTube it is the wall in another form');
  assert.equal(isSoftWall(gone, false), false, 'elsewhere it is the terminal answer');
  assert.equal(isSoftWall(gone), false, 'and the default is the conservative one');
  assert.equal(isRetryable(gone, true), true);
  assert.equal(isRetryable(gone, false), false);
});

test('_withTunnelFallback: a YouTube "Video unavailable" retries through the tunnel', async () => {
  const svc = svcWithHook(async () => TUNNEL_PROXY);
  const seen = [];
  const out = await svc._withTunnelFallback(async (p) => {
    seen.push(p);
    if (!p) throw new Error('ERROR: [youtube] x: Video unavailable. This content isn\'t available.');
    return `ok:${p}`;
  }, '', true);
  assert.equal(out, `ok:${TUNNEL_PROXY}`);
  assert.deepEqual(seen, ['', TUNNEL_PROXY]);
});

test('info(): a YouTube "Video unavailable" rotates to the next client', async () => {
  const svc = svcWithHook(async () => TUNNEL_PROXY);
  svc._exec = async (args) => {
    const ea = args.indexOf('--extractor-args');
    const client = ea >= 0 ? args[ea + 1] : '';
    if (!/player_client=tv/.test(client)) {
      throw new Error('ERROR: [youtube] jNQXAC9IVRw: Video unavailable. This content isn\'t available.');
    }
    return VIDEO_JSON;
  };
  const info = await svc.info(YT, '', {});
  assert.equal(info.type, 'video');
  assert.equal(info.title, 'Me at the zoo');
});

/* ------------------------------------------- _verifyYtOutput margins */

function mergedFixture({ mergedBytes, parts }) {
  // A merged file of mergedBytes plus parts (each { totalKb, dest })
  // as one yt-dlp run reported them. No ffprobe is bundled on the
  // VM, so the probe step is skipped and the size check decides.
  // KiB-scale fixtures: the ratios are what the verdict reads,
  // and /tmp is a 512M tmpfs that the suite has filled before.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-verify-'));
  const merged = path.join(dir, 'merged.mp4');
  fs.writeFileSync(merged, Buffer.alloc(mergedBytes));
  return {
    dir,
    v: {
      job: { kind: 'video' },
      outDir: dir,
      mergedPath: merged,
      parts: parts.map((p) => ({ totalKb: p.totalKb, downKb: p.totalKb })),
      partDests: parts.map((p) => p.dest),
      sawAlready: false,
    },
  };
}

test('_verifyYtOutput: a merged file at 84% of the reported totals passes (run-D regression)', async () => {
  // Run D (PC 2026-12-02): the complete 155 MB merge was rejected
  // because the DASH manifest's reported totals overshot the real
  // bytes by ~18% - 155 MB against ~184 MB reported. The size
  // check is a gross-incompleteness guard, not a manifest audit.
  const svc = new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: '' });
  const { v } = mergedFixture({
    mergedBytes: 155 * 1024,
    parts: [
      { totalKb: 150, dest: 'video.mp4' },
      { totalKb: 34, dest: 'audio.m4a' },
    ],
  });
  const verdict = await svc._verifyYtOutput(v);
  assert.equal(verdict.ok, true, `expected ok, got: ${JSON.stringify(verdict)}`);
});

test('_verifyYtOutput: a merged file at half the reported totals still fails', async () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: '' });
  const { v } = mergedFixture({
    mergedBytes: 92 * 1024,
    parts: [
      { totalKb: 150, dest: 'video.mp4' },
      { totalKb: 34, dest: 'audio.m4a' },
    ],
  });
  const verdict = await svc._verifyYtOutput(v);
  assert.equal(verdict.ok, false);
  assert.match(verdict.message, /much smaller than its parts/);
});

test('_verifyYtOutput: a part reported twice under one destination counts once', async () => {
  // yt-dlp re-prints a Destination line when it restarts a file
  // inside one run; the same bytes must not count twice toward
  // the expected total, or a complete merge fails the check.
  const svc = new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: '' });
  const { v } = mergedFixture({
    mergedBytes: 130 * 1024,
    parts: [
      { totalKb: 100, dest: 'video.mp4' },
      { totalKb: 100, dest: 'video.mp4' },
      { totalKb: 30, dest: 'audio.m4a' },
    ],
  });
  const verdict = await svc._verifyYtOutput(v);
  assert.equal(verdict.ok, true, `expected ok, got: ${JSON.stringify(verdict)}`);
});

test('download(): a "No video formats found!" on the tunnel default run rotates clients and lands the file', async () => {
  const { dir } = fakeVendorDir({ noFormatsClients: 'default' });
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-dl-'));
  const svc = new YtdlpService(dir, { jsRuntime: '', getTunnelProxy: async () => TUNNEL_PROXY });
  const job = {
    kind: 'video', url: YT, title: 'Me at the zoo', formatId: 'best',
    subsMode: 'disabled', thumbMode: 'none', outDir,
  };
  const events = await runDownload(svc, job, outDir);
  const done = events.find((e) => e.type === 'done');
  assert.ok(done, `expected a done event, got: ${JSON.stringify(events.map((e) => e.type))}`);
  const landed = path.join(outDir, 'Me at the zoo [jNQXAC9IVRw]', 'Me at the zoo [jNQXAC9IVRw].webm');
  assert.ok(fs.existsSync(landed), 'the file must land on disk');
});

test('isTransportError / isRetryable: transport glitches are retryable; terminal errors are not', () => {
  const { isTransportError, isRetryable } = require('../src/yt');
  assert.equal(isTransportError('ERROR: [requests] Unexpected error: EOFError: 4 bytes missing'), true);
  assert.equal(isTransportError('ERROR: Connection reset by peer'), true);
  assert.equal(isTransportError('ERROR: [youtube] x: Video unavailable'), false);
  assert.equal(isTransportError(''), false);
  assert.equal(isRetryable('ERROR: [requests] Unexpected error: EOFError: 4 bytes missing'), true);
  assert.equal(isRetryable("ERROR: [youtube] x: Sign in to confirm you're not a bot"), true);
  assert.equal(isRetryable('ERROR: [youtube] x: Video unavailable'), false);
  assert.equal(isRetryable('download stalled (no progress for 3 min) - tunnel reconnecting'), false);
});

test('info(): a transport glitch on the default client rotates to the next client', async () => {
  const svc = svcWithHook(async () => TUNNEL_PROXY);
  svc._exec = async (args) => {
    const ea = args.indexOf('--extractor-args');
    const client = ea >= 0 ? args[ea + 1] : '';
    if (!/player_client=tv/.test(client)) {
      throw new Error('ERROR: [requests] Unexpected error: EOFError: 4 bytes missing');
    }
    return VIDEO_JSON;
  };
  const info = await svc.info(YT, '', {});
  assert.equal(info.type, 'video');
  assert.equal(info.title, 'Me at the zoo');
});

test('download(): a transport glitch on the tunnel default run rotates clients and lands the file', async () => {
  const { dir } = fakeVendorDir({ transportErrorClients: 'default' });
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-dl-'));
  const svc = new YtdlpService(dir, { jsRuntime: '', getTunnelProxy: async () => TUNNEL_PROXY });
  const job = {
    kind: 'video', url: YT, title: 'Me at the zoo', formatId: 'best',
    subsMode: 'disabled', thumbMode: 'none', outDir,
  };
  const events = await runDownload(svc, job, outDir);
  const done = events.find((e) => e.type === 'done');
  assert.ok(done, `expected a done event, got: ${JSON.stringify(events.map((e) => e.type))}`);
  const landed = path.join(outDir, 'Me at the zoo [jNQXAC9IVRw]', 'Me at the zoo [jNQXAC9IVRw].webm');
  assert.ok(fs.existsSync(landed), 'the file must land on disk');
});

test('download(): a "page needs to be reloaded" on default and tv rotates to ios and lands the file', async () => {
  const { dir } = fakeVendorDir({ pageReloadClients: 'default tv' });
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-dl-'));
  const svc = new YtdlpService(dir, { jsRuntime: '', getTunnelProxy: async () => TUNNEL_PROXY });
  const job = {
    kind: 'video', url: YT, title: 'Me at the zoo', formatId: 'best',
    subsMode: 'disabled', thumbMode: 'none', outDir,
  };
  const events = await runDownload(svc, job, outDir);
  const done = events.find((e) => e.type === 'done');
  assert.ok(done, `expected a done event, got: ${JSON.stringify(events.map((e) => e.type))}`);
  const landed = path.join(outDir, 'Me at the zoo [jNQXAC9IVRw]', 'Me at the zoo [jNQXAC9IVRw].webm');
  assert.ok(fs.existsSync(landed), 'the file must land on disk');
});

test('download(): a media 403 on the tunnel default run rotates clients and lands the file', async () => {
  const { dir, log } = fakeVendorDir({ media403Default: true });
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-dl-'));
  const svc = new YtdlpService(dir, { jsRuntime: '', getTunnelProxy: async () => TUNNEL_PROXY });
  const job = {
    kind: 'video', url: YT, title: 'Me at the zoo', formatId: 'best',
    subsMode: 'disabled', thumbMode: 'none', outDir,
  };
  const events = await runDownload(svc, job, outDir);
  const done = events.find((e) => e.type === 'done');
  assert.ok(done, `expected a done event, got: ${JSON.stringify(events.map((e) => e.type))}`);
  const landed = path.join(outDir, 'Me at the zoo [jNQXAC9IVRw]', 'Me at the zoo [jNQXAC9IVRw].webm');
  assert.ok(fs.existsSync(landed), 'the file must land on disk');
  const calls = fs.readFileSync(log, 'utf8');
  assert.match(calls, /youtube:player_client=tv/, 'the winning run must be a rotated client');
});

test('download(): a media 403 on every client -> the job fails with the 403, no hang', async () => {
  const { dir } = fakeVendorDir({ media403All: true });
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-dl-'));
  const svc = new YtdlpService(dir, {
    jsRuntime: '',
    getTunnelProxy: async (fresh) => (fresh ? '' : TUNNEL_PROXY),
  });
  const job = {
    kind: 'video', url: YT, title: 'Me at the zoo', formatId: 'best',
    subsMode: 'disabled', thumbMode: 'none', outDir,
  };
  const events = await runDownload(svc, job, outDir);
  const err = events.find((e) => e.type === 'error');
  assert.ok(err, `expected an error event, got: ${JSON.stringify(events.map((e) => e.type))}`);
  assert.match(err.message, /HTTP Error 403/, 'the error must be the media 403');
});

test('download(): no tunnel available -> the job fails with the bot-wall error', async () => {
  const { dir } = fakeVendorDir();
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-dl-'));
  const svc = new YtdlpService(dir, { jsRuntime: '', getTunnelProxy: async () => '' });
  const job = {
    kind: 'video', url: YT, title: 'Me at the zoo', formatId: 'best',
    subsMode: 'disabled', thumbMode: 'none', outDir,
  };
  const events = await runDownload(svc, job, outDir);
  const err = events.find((e) => e.type === 'error');
  assert.ok(err, `expected an error event, got: ${JSON.stringify(events.map((e) => e.type))}`);
  assert.match(err.message, /not a bot/i, 'the error must be the bot-wall message');
});

/* ------------------------------------------------------- main.js wiring */

test('main.js: the YtdlpService is constructed with a getTunnelProxy hook that brings the tunnel up', () => {
  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const at = mainSrc.indexOf('getTunnelProxy:');
  assert.notEqual(at, -1, 'main.js must wire a getTunnelProxy hook');
  // Round 17: the fresh branch grew (egress verification with
  // one extra rebuild), so the window must cover the whole hook.
  const block = mainSrc.slice(at, at + 2800);
  assert.match(block, /tunnel\.ensureForced\(\)/, 'the hook must bring the tunnel up on demand');
  assert.match(block, /tunnelMode.*direct/, 'the hook must refuse in direct mode');
  assert.match(block, /tunnel\.proxyUrl\(\)/, 'the hook must hand back the live proxy');
  assert.match(block, /if \(fresh\)/, 'the hook must restart the tunnel when asked for a fresh connection');
  assert.match(block, /tunnel\.stop\(\)/, 'a fresh connection stops the old tunnel first');
});

test('tunnel.js: ensureForced exists and skips the country/mode gate', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'tunnel.js'), 'utf8');
  const at = src.indexOf('async ensureForced()');
  assert.notEqual(at, -1, 'ensureForced() not found');
  const body = src.slice(at, at + 900);
  assert.match(body, /this\._forced = true/, 'a forced start must mark itself');
  assert.match(body, /await this\.ensure\(true\)/, 'the forced start must carry the force flag');
});

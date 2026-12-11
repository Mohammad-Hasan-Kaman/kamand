'use strict';
/**
 * 6.1.43 (round 30): Psiphon-first for needsPsiphon hosts.
 *
 * Evidence (probed live 2026-12-11, kemend-6143/stream-rumble):
 * - Engine level: Streamable downloads in 11-14 s on fresh DE/NL
 *   Psiphon chains (3,985,036 bytes, twice); direct TCP-times-out.
 * - In the app the same Adebayor job cycled to retry 34: every
 *   attempt starts on the WARP proxy, which these hosts 403 as a
 *   class, so the first run is always a refusal before the ladder
 *   earns the alternate egress - and a fetch that starts while the
 *   chain is dead can hang 120 s before the respawn lands.
 * - Health check on 6.1.42: Mixcloud/Audius/Bandcamp all DONE with
 *   real re-downloads at the exact 6.1.42 byte counts.
 *
 * The fix: a needsPsiphon host resolves the alternate egress FIRST
 * (verified live by ensurePsiphon, respawned when dead) and starts
 * on it - in the info ladder (_withTunnelFallback) and at the top
 * of a download run(). The other routes stay as fallback, and the
 * chain is never spawned twice for one call.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { YtdlpService } = require('../src/yt');

const WARP = 'socks5h://127.0.0.1:1819';
const PP = 'socks5h://127.0.0.1:1820';
const STREAMABLE = 'https://streamable.com/qc4p4';
const YOUTUBE = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
const E403 = 'ERROR: HTTP Error 403: Forbidden';

function ladderSvc(hook) {
  let calls = 0;
  const svc = new YtdlpService('/nonexistent-vendor-dir', {
    jsRuntime: '',
    getPsiphonProxy: async () => { calls++; return hook(); },
    allowDirectFallback: async () => false,
  });
  return { svc, calls: () => calls };
}

// --- info ladder -------------------------------------------------------
test('psiphon-first info: a Streamable fetch tries the Psiphon chain first', async () => {
  const { svc, calls } = ladderSvc(() => PP);
  const attempts = [];
  const fn = async (p) => {
    attempts.push(p);
    if (p === PP) return 'ok-pp';
    throw new Error(E403);
  };
  const v = await svc._withTunnelFallback(fn, WARP, false, STREAMABLE, Date.now() + 60000);
  assert.equal(v, 'ok-pp');
  assert.deepEqual(attempts, [PP], 'the WARP route is never tried when Psiphon answers');
  assert.equal(calls(), 1, 'the chain is resolved once per call');
});

test('psiphon-first info: a failing Psiphon attempt falls through to the caller route, once', async () => {
  const { svc, calls } = ladderSvc(() => PP);
  const attempts = [];
  const fn = async (p) => {
    attempts.push(p);
    throw new Error(E403);
  };
  await assert.rejects(
    svc._withTunnelFallback(fn, WARP, false, STREAMABLE, Date.now() + 60000),
    (e) => e.message === E403);
  assert.deepEqual(attempts, [PP, WARP], 'Psiphon first, then the caller route, no repeat leg');
  assert.equal(calls(), 1, 'the later Psiphon leg does not re-resolve the chain');
});

test('psiphon-first info: a healthy host never spawns the chain', async () => {
  const { svc, calls } = ladderSvc(() => PP);
  const attempts = [];
  const fn = async (p) => {
    attempts.push(p);
    return 'ok-warp';
  };
  const v = await svc._withTunnelFallback(fn, WARP, false, YOUTUBE, Date.now() + 60000);
  assert.equal(v, 'ok-warp');
  assert.deepEqual(attempts, [WARP]);
  assert.equal(calls(), 0, 'no Psiphon resolution for a host that does not need it');
});

test('psiphon-first info: an unavailable chain falls through to the caller route', async () => {
  const { svc, calls } = ladderSvc(() => '');
  const attempts = [];
  const fn = async (p) => {
    attempts.push(p);
    throw new Error(E403);
  };
  await assert.rejects(
    svc._withTunnelFallback(fn, WARP, false, STREAMABLE, Date.now() + 60000),
    (e) => e.message === E403);
  assert.deepEqual(attempts, [WARP]);
  assert.equal(calls(), 1);
});

// --- download start ----------------------------------------------------
function seedDownloaded(outDir, title, sourceId) {
  const folder = path.join(outDir, `${title} [${sourceId}]`);
  fs.mkdirSync(folder, { recursive: true });
  const media = path.join(folder, `${title} [${sourceId}].mp4`);
  fs.writeFileSync(media, Buffer.alloc(23040, 0));
  const thumb = path.join(folder, `${title} [${sourceId}].webp`);
  fs.writeFileSync(thumb, Buffer.alloc(23040, 0));
  return { folder, media, thumb };
}

function installFakeYtDlp(vendorDir, stdoutLines, argsFile) {
  const dir = path.join(vendorDir, 'yt-dlp');
  fs.mkdirSync(dir, { recursive: true });
  const fake = path.join(dir, 'yt-dlp.exe');
  const script = '#!/bin/sh\n'
    + `echo "$@" >> ${JSON.stringify(argsFile)}\n`
    + stdoutLines.map((l) => `printf '%s\\n' ${JSON.stringify(l)}`).join('\n')
    + '\nexit 0\n';
  fs.writeFileSync(fake, script, { mode: 0o755 });
  return fake;
}

function waitForTerminal(svc, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('no terminal event within timeout')), timeoutMs);
    const onEv = (e) => {
      if (!e) return;
      if (e.type === 'done' || e.type === 'error') {
        clearTimeout(timer);
        svc.off('event', onEv);
        resolve(e);
      }
    };
    svc.on('event', onEv);
  });
}

function makeJob(outDir, url, title, sourceId) {
  return {
    id: `r6143-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    url, title, kind: 'video',
    formatId: 'best', outDir, subsMode: 'disabled', thumbMode: 'separate',
    sourceId,
  };
}

test('psiphon-first download: a Streamable job spawns its first run on the Psiphon chain', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r6143-sr-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r6143-vendor-'));
  try {
    const { media, thumb } = seedDownloaded(outDir, 'Test Video', 'qc4p4');
    const argsFile = path.join(outDir, 'argv.txt');
    installFakeYtDlp(vendor, [
      `[download] Destination: ${media}`,
      `[download] ${media} has already been downloaded`,
      `[download] Destination: ${thumb}`,
      '[download] 100% of  22.50KiB at    1.00MiB/s ETA 00:00',
    ], argsFile);
    let calls = 0;
    const svc = new YtdlpService(vendor, {
      jsRuntime: '',
      getPsiphonProxy: async () => { calls++; return PP; },
    });
    const doneP = waitForTerminal(svc);
    svc.download(makeJob(outDir, STREAMABLE, 'Test Video', 'qc4p4'), WARP);
    const ev = await doneP;
    assert.equal(ev.type, 'done', 'the seeded run finishes');
    assert.ok(calls >= 1, 'the chain was resolved before the first run');
    const argv = fs.readFileSync(argsFile, 'utf8');
    const firstLine = argv.split('\n')[0];
    assert.ok(firstLine.includes('--proxy') && firstLine.includes(PP),
      `first spawn must ride the Psiphon chain, got: ${firstLine}`);
    assert.ok(!firstLine.includes(WARP),
      `first spawn must not start on the 403-blocked WARP egress: ${firstLine}`);
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});

test('psiphon-first download: a YouTube job never resolves the chain', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r6143-yt-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r6143-vendor-'));
  try {
    const { media, thumb } = seedDownloaded(outDir, 'Me at the zoo', 'jNQXAC9IVRw');
    const argsFile = path.join(outDir, 'argv.txt');
    installFakeYtDlp(vendor, [
      `[download] Destination: ${media}`,
      `[download] ${media} has already been downloaded`,
      `[download] Destination: ${thumb}`,
      '[download] 100% of  22.50KiB at    1.00MiB/s ETA 00:00',
    ], argsFile);
    let calls = 0;
    const svc = new YtdlpService(vendor, {
      jsRuntime: '',
      getPsiphonProxy: async () => { calls++; return PP; },
    });
    const doneP = waitForTerminal(svc);
    svc.download(makeJob(outDir, YOUTUBE, 'Me at the zoo', 'jNQXAC9IVRw'), WARP);
    const ev = await doneP;
    assert.equal(ev.type, 'done');
    assert.equal(calls, 0, 'no chain resolution for a healthy host');
    const firstLine = fs.readFileSync(argsFile, 'utf8').split('\n')[0];
    assert.ok(firstLine.includes(WARP), `YouTube keeps the caller route: ${firstLine}`);
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});

test('psiphon-first download: an unavailable chain keeps the caller route', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r6143-no-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r6143-vendor-'));
  try {
    const { media, thumb } = seedDownloaded(outDir, 'Test Video', 'qc4p4');
    const argsFile = path.join(outDir, 'argv.txt');
    installFakeYtDlp(vendor, [
      `[download] Destination: ${media}`,
      `[download] ${media} has already been downloaded`,
      `[download] Destination: ${thumb}`,
      '[download] 100% of  22.50KiB at    1.00MiB/s ETA 00:00',
    ], argsFile);
    const svc = new YtdlpService(vendor, {
      jsRuntime: '',
      getPsiphonProxy: async () => '',
    });
    const doneP = waitForTerminal(svc);
    svc.download(makeJob(outDir, STREAMABLE, 'Test Video', 'qc4p4'), WARP);
    const ev = await doneP;
    assert.equal(ev.type, 'done');
    const firstLine = fs.readFileSync(argsFile, 'utf8').split('\n')[0];
    assert.ok(firstLine.includes(WARP),
      `no chain, no switch - the caller route stands: ${firstLine}`);
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});

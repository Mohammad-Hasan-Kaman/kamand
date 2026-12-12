'use strict';
/**
 * 6.2.1: the ladder is uniform, no Psiphon-first exception
 * (owner's order, 2026-12-12 21:15 - the exception was a bug).
 *
 * Streamable, Mixcloud and Audius used to start on the Psiphon
 * chain (round 30, 6.1.43) because they 403 the normal egress
 * as a class. The owner's logic has no exception: normal route
 * first, then the Aether 2.5.0 country exit, and only then
 * Psiphon - for every platform. The host list survives only as
 * an egress-refusal classification (a bare 403 there earns the
 * rest of the ladder), renamed refusesNormalEgress.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { YtdlpService } = require('../src/yt');
const { refusesNormalEgress } = require('../src/routes');

const WARP = 'socks5h://127.0.0.1:1819';
const COUNTRY = 'socks5h://127.0.0.1:1825';
const PP = 'socks5h://127.0.0.1:1820';
const STREAMABLE = 'https://streamable.com/qc4p4';
const MIXCLOUD = 'https://www.mixcloud.com/someone/some-mix/';
const AUDIUS = 'https://audius.co/someone/some-track';
const E403 = 'ERROR: HTTP Error 403: Forbidden';

function ladderSvc(order) {
  return new YtdlpService('/nonexistent-vendor-dir', {
    jsRuntime: '',
    getCountryProxy: async () => { order.push('country'); return COUNTRY; },
    getPsiphonProxy: async () => { order.push('psiphon'); return PP; },
    allowDirectFallback: async () => false,
  });
}

for (const [name, url] of [['Streamable', STREAMABLE], ['Mixcloud', MIXCLOUD], ['Audius', AUDIUS]]) {
  test(`uniform ladder: ${name} starts on the normal route, country exit second`, async () => {
    const order = [];
    const svc = ladderSvc(order);
    const attempts = [];
    const v = await svc._withTunnelFallback(async (p) => {
      attempts.push(p);
      if (p === COUNTRY) return 'ok-country';
      throw new Error(E403);
    }, WARP, false, url, Date.now() + 60000);
    assert.equal(v, 'ok-country');
    assert.deepEqual(attempts, [WARP, COUNTRY],
      'normal route first, then the country exit - Psiphon never drawn');
    assert.deepEqual(order, ['country']);
  });

  test(`uniform ladder: ${name} reaches Psiphon only after the country exit`, async () => {
    const order = [];
    const svc = ladderSvc(order);
    const attempts = [];
    const v = await svc._withTunnelFallback(async (p) => {
      attempts.push(p);
      if (p === PP) return 'ok-psiphon';
      throw new Error(E403);
    }, WARP, false, url, Date.now() + 60000);
    assert.equal(v, 'ok-psiphon');
    assert.deepEqual(attempts, [WARP, COUNTRY, PP],
      'normal, country, Psiphon - in that order, no exception');
    assert.deepEqual(order, ['country', 'psiphon']);
  });
}

test('uniform ladder: a healthy Streamable fetch spawns no fallback', async () => {
  const order = [];
  const svc = ladderSvc(order);
  const v = await svc._withTunnelFallback(async () => 'ok-normal',
    WARP, false, STREAMABLE, Date.now() + 60000);
  assert.equal(v, 'ok-normal');
  assert.deepEqual(order, [], 'neither alternate egress is resolved');
});

test('uniform ladder: the alternate-egress steps get bring-up time', async () => {
  // The normal budget is nearly spent when the country step is
  // reached; the step must still run (deadline stretches), or a
  // host refusing the normal egress could never be served.
  const order = [];
  const svc = ladderSvc(order);
  const v = await svc._withTunnelFallback(async (p) => {
    if (p === COUNTRY) return 'ok-country';
    throw new Error(E403);
  }, WARP, false, STREAMABLE, Date.now() + 50);
  assert.equal(v, 'ok-country');
});

test('classification only: refusesNormalEgress names the three hosts', () => {
  for (const u of [STREAMABLE, MIXCLOUD, AUDIUS, 'https://cdn.streamable.com/x']) {
    assert.equal(refusesNormalEgress(u), true, u);
  }
  for (const u of ['https://www.youtube.com/watch?v=x', 'https://rumble.com/v1', '']) {
    assert.equal(refusesNormalEgress(u), false, u);
  }
});

test('no exception remains in the source', () => {
  for (const rel of ['src/yt.js', 'src/routes.js', 'main.js']) {
    const src = fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
    assert.ok(!/needsPsiphon|PSIPHON_HOSTS|Psiphon-first/.test(src),
      `${rel} still carries the exception`);
  }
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

test('uniform ladder download: a Streamable job starts on the caller route', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r621-sr-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r621-vendor-'));
  try {
    const { media, thumb } = seedDownloaded(outDir, 'Test Video', 'qc4p4');
    const argsFile = path.join(outDir, 'argv.txt');
    installFakeYtDlp(vendor, [
      `[download] Destination: ${media}`,
      `[download] ${media} has already been downloaded`,
      `[download] Destination: ${thumb}`,
      '[download] 100% of  22.50KiB at    1.00MiB/s ETA 00:00',
    ], argsFile);
    let psiphonCalls = 0;
    let countryCalls = 0;
    const svc = new YtdlpService(vendor, {
      jsRuntime: '',
      getCountryProxy: async () => { countryCalls++; return COUNTRY; },
      getPsiphonProxy: async () => { psiphonCalls++; return PP; },
    });
    const doneP = waitForTerminal(svc);
    svc.download({
      id: `r621-${Date.now()}`, url: STREAMABLE, title: 'Test Video', kind: 'video',
      formatId: 'best', outDir, subsMode: 'disabled', thumbMode: 'separate',
      sourceId: 'qc4p4',
    }, WARP);
    const ev = await doneP;
    assert.equal(ev.type, 'done', 'the seeded run finishes');
    assert.equal(psiphonCalls, 0, 'the chain is never resolved before the first run');
    assert.equal(countryCalls, 0, 'the country exit is never resolved before the first run');
    const firstLine = fs.readFileSync(argsFile, 'utf8').split('\n')[0];
    assert.ok(firstLine.includes(WARP),
      `first spawn rides the normal route like every platform, got: ${firstLine}`);
    assert.ok(!firstLine.includes(PP), 'first spawn must not start on Psiphon');
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});

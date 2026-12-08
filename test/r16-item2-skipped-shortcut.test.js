'use strict';
/**
 * Round 16, item 2 tests (v6.1.16): a re-download of a file
 * already on disk at the asked quality spawns no yt-dlp at
 * all - the on-disk file is verified with the same checks as
 * a finished run, and the subtitle step runs only when its
 * .srt is missing.
 *
 * The old path always ran one full yt-dlp run (network
 * extraction + merge + verify) plus a subtitle pass - the
 * same 6.6 to 8.4 s - for a file that was already there.
 * The shortcut runs only for video, only when the probe
 * found the file, no overwrite is owed, no lower-quality
 * variant applies, and the thumbnail rule holds (a separate
 * sidecar must already be there, or the shortcut is barred
 * so a fresh download does not land thumb-less). A rejected
 * verdict falls through to the old path.
 *
 * The probe is stubbed: the real ffprobe is not bundled on
 * the VM, so _probeMedia would resolve null and the shortcut
 * could never trigger here. The stub answers the same shape
 * the real probe returns.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { YtdlpService } = require('../src/yt');

const WATCH = 'https://www.youtube.com/watch?v=jNQXAC9IVRw';
const VID = 'jNQXAC9IVRw';

function seedDownloaded(outDir, { thumb = true, srt = false, subLang = 'fa' } = {}) {
  const folder = path.join(outDir, `Me at the zoo [${VID}]`);
  fs.mkdirSync(folder, { recursive: true });
  const media = path.join(folder, `Me at the zoo [${VID}].mp4`);
  fs.writeFileSync(media, Buffer.alloc(23040, 0));
  let thumbPath = '';
  if (thumb) {
    thumbPath = path.join(folder, `Me at the zoo [${VID}].webp`);
    fs.writeFileSync(thumbPath, Buffer.alloc(23040, 0));
  }
  let srtPath = '';
  if (srt) {
    srtPath = path.join(folder, `Me at the zoo [${VID}].${subLang}.srt`);
    fs.writeFileSync(srtPath, '1\n00:00:00,000 --> 00:00:01,000\nhello\n');
  }
  return { folder, media, thumb: thumbPath, srt: srtPath };
}

// A stand-in yt-dlp: appends one line per spawn to countFile,
// records the last argv, prints the canned stdout lines,
// exits 0.
function installCountingFake(vendorDir, stdoutLines, countFile, argsFile) {
  const dir = path.join(vendorDir, 'yt-dlp');
  fs.mkdirSync(dir, { recursive: true });
  const fake = path.join(dir, 'yt-dlp.exe');
  const script = '#!/bin/sh\n'
    + `echo x >> ${JSON.stringify(countFile)}\n`
    + `echo "$@" > ${JSON.stringify(argsFile)}\n`
    + stdoutLines.map((l) => `printf '%s\\n' ${JSON.stringify(l)}`).join('\n')
    + '\nexit 0\n';
  fs.writeFileSync(fake, script, { mode: 0o755 });
  return fake;
}

function spawnCount(countFile) {
  try { return fs.readFileSync(countFile, 'utf8').trim().split('\n').filter(Boolean).length; }
  catch (_) { return 0; }
}

function collectEvents(svc) {
  const events = [];
  svc.on('event', (e) => { if (e) events.push(e); });
  return events;
}

function waitForTerminal(events, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    const iv = setInterval(() => {
      const done = events.find((e) => e.type === 'done' || e.type === 'error');
      if (done) { clearInterval(iv); resolve(done); return; }
      if (Date.now() - t0 > timeoutMs) {
        clearInterval(iv);
        reject(new Error(`no terminal event within ${timeoutMs} ms (got: ${events.map((e) => e.type).join(',')})`));
      }
    }, 50);
  });
}

function makeJob(outDir, extra = {}) {
  return {
    id: `r16-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    url: WATCH, title: 'Me at the zoo', kind: 'video',
    formatId: 'best', outDir, subsMode: 'disabled', thumbMode: 'separate',
    sourceId: VID, requestedHeight: 360, duration: 19, ...extra,
  };
}

function makeSvc(vendor, probe) {
  const svc = new YtdlpService(vendor, { jsRuntime: '' });
  svc._probeMedia = async () => ({ ...probe });
  return svc;
}

test('r16 item 2: complete file + thumbnail + subtitle spawns nothing and reports skipped', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r16-skip-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r16-vendor-'));
  try {
    const { media } = seedDownloaded(outDir, { thumb: true, srt: true });
    const countFile = path.join(outDir, 'spawns.txt');
    const argsFile = path.join(outDir, 'argv.txt');
    installCountingFake(vendor, [], countFile, argsFile);
    const svc = makeSvc(vendor, { streams: 1, duration: 19, hasVideo: true, hasAudio: true, height: 360 });
    const events = collectEvents(svc);
    const t0 = Date.now();
    const id = await svc.download(makeJob(outDir, { subsMode: 'separate', subLang: 'fa', subLangs: ['fa'] }));
    assert.equal(spawnCount(countFile), 0, 'no yt-dlp spawn at all');
    const done = events.find((e) => e.type === 'done');
    assert.ok(done, 'a done event was sent');
    assert.equal(done.skipped, true, 'the shortcut reports skipped');
    assert.equal(done.dir, path.dirname(media), 'the done dir is the file folder');
    assert.ok(Date.now() - t0 < 10000, `the shortcut verdict took ${Date.now() - t0} ms`);
    assert.ok(!svc._ctls.has(id), 'the job controller is released like the close handler does');
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});

test('r16 item 2: a missing sidecar thumbnail bars the shortcut', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r16-skip-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r16-vendor-'));
  try {
    const { media, thumb } = seedDownloaded(outDir, { thumb: false });
    const thumbPath = path.join(outDir, `Me at the zoo [${VID}]`, `Me at the zoo [${VID}].webp`);
    const countFile = path.join(outDir, 'spawns.txt');
    const argsFile = path.join(outDir, 'argv.txt');
    installCountingFake(vendor, [
      `[download] Destination: ${media}`,
      `[download] ${media} has already been downloaded`,
      `[download] Destination: ${thumbPath}`,
      '[download] 100% of  22.50KiB at    1.00MiB/s ETA 00:00',
    ], countFile, argsFile);
    const svc = makeSvc(vendor, { streams: 1, duration: 19, hasVideo: true, hasAudio: true, height: 360 });
    const events = collectEvents(svc);
    svc.download(makeJob(outDir));
    const term = await waitForTerminal(events);
    assert.ok(spawnCount(countFile) >= 1, 'the old path spawned yt-dlp');
    assert.equal(term.type, 'done', 'the old path still finishes the job');
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});

test('r16 item 2: a short on-disk file fails the verdict and falls through to the old path', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r16-skip-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r16-vendor-'));
  try {
    const { media } = seedDownloaded(outDir, { thumb: true });
    const countFile = path.join(outDir, 'spawns.txt');
    const argsFile = path.join(outDir, 'argv.txt');
    installCountingFake(vendor, [
      `[download] Destination: ${media}`,
      `[download] ${media} has already been downloaded`,
    ], countFile, argsFile);
    // The file probes at 5 s against a 19 s job: below the
    // 0.85 duration threshold, so the verdict rejects.
    const svc = makeSvc(vendor, { streams: 1, duration: 5, hasVideo: true, hasAudio: true, height: 360 });
    const events = collectEvents(svc);
    svc.download(makeJob(outDir));
    const term = await waitForTerminal(events);
    assert.ok(spawnCount(countFile) >= 1, 'the rejected verdict fell through to a real run');
    assert.ok(term.type === 'done' || term.type === 'error',
      'the old path reaches a terminal event');
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});

test('r16 item 2: a missing subtitle runs only the subtitle pass', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r16-skip-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r16-vendor-'));
  try {
    seedDownloaded(outDir, { thumb: true, srt: false });
    const countFile = path.join(outDir, 'spawns.txt');
    const argsFile = path.join(outDir, 'argv.txt');
    installCountingFake(vendor, [], countFile, argsFile);
    const svc = makeSvc(vendor, { streams: 1, duration: 19, hasVideo: true, hasAudio: true, height: 360 });
    const events = collectEvents(svc);
    await svc.download(makeJob(outDir, { subsMode: 'separate', subLang: 'fa', subLangs: ['fa'] }));
    assert.equal(spawnCount(countFile), 1, 'exactly one spawn: the subtitle pass, no media run');
    const argv = fs.readFileSync(argsFile, 'utf8');
    assert.ok(argv.includes('--skip-download'), 'the one spawn is the subtitle pass');
    assert.ok(argv.includes('--sub-langs'), 'the subtitle pass carries the language');
    const done = events.find((e) => e.type === 'done');
    assert.ok(done, 'a done event was sent after the subtitle pass');
    assert.equal(done.skipped, true, 'the shortcut still reports skipped');
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});

test('r16 item 2: the shortcut lives in download() with the thumbnail and quality guards', () => {
  const ytSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'yt.js'), 'utf8').replace(/\r\n/g, '\n');
  assert.ok(ytSrc.includes("job.kind === 'video' && preProbe && qualityVariant === 0"),
    'the shortcut guards on video + probe + no-variant (round 22: no force-overwrite exists anymore)');
  assert.ok(ytSrc.includes("(thumbMode !== 'separate' || skipThumbnail)"),
    'the thumbnail rule bars the shortcut when a separate sidecar is missing');
  assert.ok(ytSrc.includes('alreadyPath: existing, sawAlready: true'),
    'the verifier runs on the on-disk file with the same shape as a finished run');
  assert.ok(ytSrc.includes('const srtMissing = subArgs.length > 0'),
    'the subtitle step runs only when its .srt is missing');
});

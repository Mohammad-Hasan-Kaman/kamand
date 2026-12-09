'use strict';
/**
 * Round 12, item 2 tests (v6.1.12): re-downloading the same video
 * at a HIGHER quality silently kept the old file. The output
 * template names the file by title + [id] with no quality in it,
 * so yt-dlp saw the old file at the destination, printed "has
 * already been downloaded" and moved 0 bytes - and the verifier
 * trusted the found file, because it IS complete, just the wrong
 * quality.
 *
 * The fix was forced overwrite, only when the file already on disk
 * probed LOWER than the quality this job asked for. A quality tag
 * in the filename was considered and rejected then: it would rename
 * EVERY download (audio and image jobs have no height to tag),
 * break the round-10 one-folder-per-content naming contract, and
 * split one video into several files across qualities.
 *
 * Round 22, N11 superseded that fix: the upgrade path only knew
 * how to overwrite, and the round-18 preserve move bailed whenever
 * a variant of that quality already existed - so the round-21 human
 * test watched a 2160p download destroy the 1080p base in place.
 * A re-download at a DIFFERENT quality (higher OR lower) now lands
 * as its own tagged file instead of overwriting anything, and the
 * tests below assert the unified _qualityVariantForDownload
 * decision instead of the removed _needsForceOverwrite check.
 *
 * The requested height rides the job as `requestedHeight` - a
 * field of its own, because `maxHeight` also steers the format
 * selector and gates the relaxed-format retry (_usesDefaultFormat),
 * so a display fact must not change what gets downloaded. The
 * playlist height cap still feeds the check through maxHeight.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const { YtdlpService } = require('../src/yt');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const app = read('renderer/app.js');

function makeSvc() {
  return new YtdlpService('/nonexistent-vendor-dir');
}

// A downloads dir holding one earlier download: the content
// folder the outtmpl produces, with the landed media file in it.
function seedDownloaded(outDir, vid, height) {
  const folder = path.join(outDir, `Me at the zoo [${vid}]`);
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, `Me at the zoo [${vid}].mp4`);
  fs.writeFileSync(file, Buffer.alloc(1024, 0));
  return { folder, file };
}

function svcWithProbe(heightOrNull) {
  const svc = makeSvc();
  svc._probeMedia = async () => (heightOrNull === null ? null
    : { streams: 1, duration: 19, hasVideo: true, hasAudio: true, height: heightOrNull });
  return svc;
}

const WATCH = 'https://www.youtube.com/watch?v=jNQXAC9IVRw';

test('r12 item 2: existing 144p file + request for best (240p) downloads a tagged variant, never an overwrite', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r12-redl-'));
  try {
    seedDownloaded(outDir, 'jNQXAC9IVRw', 144);
    const svc = svcWithProbe(144);
    // The E-test case: first download was 144p, the re-download
    // picked "best" = 240p for this video. Round 22, N11: the
    // upgrade lands as its own [240p] file; the 144p file is
    // never overwritten.
    assert.equal(await svc._qualityVariantForDownload(
      { kind: 'video', url: WATCH, requestedHeight: 240 }, outDir), 240);
  } finally { fs.rmSync(outDir, { recursive: true, force: true }); }
});

test('r12 item 2: same quality re-download still skips (no wasted bytes)', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r12-redl-'));
  try {
    seedDownloaded(outDir, 'jNQXAC9IVRw', 144);
    const svc = svcWithProbe(144);
    assert.equal(await svc._qualityVariantForDownload(
      { kind: 'video', url: WATCH, requestedHeight: 144 }, outDir), 0);
  } finally { fs.rmSync(outDir, { recursive: true, force: true }); }
});

test('r12 item 2: asking for a LOWER quality downloads a tagged variant and keeps the better file on disk', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r12-redl-'));
  try {
    seedDownloaded(outDir, 'jNQXAC9IVRw', 1080);
    const svc = svcWithProbe(1080);
    assert.equal(await svc._qualityVariantForDownload(
      { kind: 'video', url: WATCH, requestedHeight: 720 }, outDir), 720);
  } finally { fs.rmSync(outDir, { recursive: true, force: true }); }
});

test('r12 item 2: playlist height cap (maxHeight) feeds the check when requestedHeight is absent', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r12-redl-'));
  try {
    seedDownloaded(outDir, 'jNQXAC9IVRw', 720);
    const svc = svcWithProbe(720);
    assert.equal(await svc._qualityVariantForDownload(
      { kind: 'video', url: WATCH, maxHeight: 1080 }, outDir), 1080);
    assert.equal(await svc._qualityVariantForDownload(
      { kind: 'video', url: WATCH, maxHeight: 720 }, outDir), 0);
  } finally { fs.rmSync(outDir, { recursive: true, force: true }); }
});

test('r12 item 2: no height asked, no file on disk, or no probe - the old behaviour', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r12-redl-'));
  try {
    seedDownloaded(outDir, 'jNQXAC9IVRw', 144);
    const svc = svcWithProbe(144);
    assert.equal(await svc._qualityVariantForDownload(
      { kind: 'video', url: WATCH }, outDir), 0, 'no height asked');
    assert.equal(await svc._qualityVariantForDownload(
      { kind: 'audio', url: WATCH, requestedHeight: 240 }, outDir), 0, 'audio has no height');
    assert.equal(await svc._qualityVariantForDownload(
      { kind: 'video', url: WATCH, requestedHeight: 240 },
      path.join(outDir, 'empty')), 0, 'no file on disk');
    const noProbe = svcWithProbe(null);
    assert.equal(await noProbe._qualityVariantForDownload(
      { kind: 'video', url: WATCH, requestedHeight: 240 }, outDir), 0, 'probe unavailable');
    const noVideoStream = svcWithProbe(0);
    assert.equal(await noVideoStream._qualityVariantForDownload(
      { kind: 'video', url: WATCH, requestedHeight: 240 }, outDir), 0, 'file has no video stream');
  } finally { fs.rmSync(outDir, { recursive: true, force: true }); }
});

test('r12 item 2: the video id resolves from sourceId and from YouTube URLs', () => {
  const svc = makeSvc();
  assert.equal(svc._youTubeIdFromUrl(WATCH), 'jNQXAC9IVRw');
  assert.equal(svc._youTubeIdFromUrl('https://youtu.be/jNQXAC9IVRw'), 'jNQXAC9IVRw');
  assert.equal(svc._youTubeIdFromUrl('https://www.youtube.com/shorts/jNQXAC9IVRw'), 'jNQXAC9IVRw');
  assert.equal(svc._youTubeIdFromUrl('https://www.youtube.com/embed/jNQXAC9IVRw'), 'jNQXAC9IVRw');
  assert.equal(svc._youTubeIdFromUrl('https://www.pinterest.com/pin/498140408800084351/'), '');
  assert.equal(svc._youTubeIdFromUrl(''), '');
});

test('r12 item 2: sourceId identifies the on-disk file when the URL carries no id', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r12-redl-'));
  try {
    seedDownloaded(outDir, '498140408800084351', 720);
    const svc = svcWithProbe(720);
    assert.equal(await svc._qualityVariantForDownload(
      { kind: 'video', url: 'https://www.pinterest.com/pin/498140408800084351/', sourceId: '498140408800084351', requestedHeight: 1080 },
      outDir), 1080);
  } finally { fs.rmSync(outDir, { recursive: true, force: true }); }
});

test('r12 item 2: --force-overwrites is passed only when the caller asks for it (round 22: downloadYt never does)', () => {
  const svc = makeSvc();
  const job = {
    url: WATCH, title: 'Me at the zoo', kind: 'video',
    formatId: 'best', outDir: path.join('C:', 'dl', 'YouTube'),
  };
  const forced = svc._downloadArgs(job, '', false, null, null, false, false, true);
  assert.ok(forced.includes('--force-overwrites'), 'flag present when forced');
  assert.ok(forced.indexOf('--force-overwrites') > forced.indexOf('--continue'),
    'flag rides the main run, next to --continue');
  const plain = svc._downloadArgs(job, '', false, null, null);
  assert.ok(!plain.includes('--force-overwrites'), 'no flag without the check');
  const explicitFalse = svc._downloadArgs(job, '', false, null, null, false, false, false);
  assert.ok(!explicitFalse.includes('--force-overwrites'), 'no flag on explicit false');
});

test('r12 item 2: the output template is unchanged - no quality tag in the filename', () => {
  const svc = makeSvc();
  const job = {
    url: WATCH, title: 'Me at the zoo', kind: 'video',
    formatId: 'best', outDir: path.join('C:', 'dl', 'YouTube'),
  };
  const args = svc._downloadArgs(job, '', false, null, null);
  const i = args.indexOf('-o');
  assert.ok(i >= 0, 'an -o template is present');
  assert.equal(args[i + 1],
    path.join(job.outDir, '%(title)s [%(id)s]', '%(title)s [%(id)s].%(ext)s'));
});

test('r12 item 2: _probeMedia reports the video height of a real file', (t) => {
  // A 1-second 256x144 fixture, probed through the real ffprobe
  // (a shim vendor dir pointing at the system binary).
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r12-probe-'));
  const vendor = path.join(dir, 'vendor', 'ffmpeg');
  fs.mkdirSync(vendor, { recursive: true });
  const fixture = path.join(dir, '144p.mp4');
  try {
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i',
      'testsrc=size=256x144:rate=1:duration=1', '-c:v', 'libx264',
      '-pix_fmt', 'yuv420p', fixture], { timeout: 30000 });
  } catch (_) {
    fs.rmSync(dir, { recursive: true, force: true });
    t.skip('ffmpeg could not generate the 144p fixture on this machine');
    return;
  }
  try {
    if (process.platform === 'win32') {
      // _probeMedia looks for ffprobe.exe on Windows, so the POSIX
      // symlink below would leave the shim without one and the
      // probe would resolve null. Copy the repo's own vendored
      // ffprobe.exe in (system ffprobe as fallback); no usable
      // binary -> skip, as on POSIX.
      const repoProbe = path.join(__dirname, '..', 'vendor', 'ffmpeg', 'ffprobe.exe');
      if (fs.existsSync(repoProbe)) {
        fs.copyFileSync(repoProbe, path.join(vendor, 'ffprobe.exe'));
      } else {
        const found = execFileSync('where', ['ffprobe'], { encoding: 'utf8' })
          .split(/\r?\n/).map((s) => s.trim()).find(Boolean);
        if (!found) throw new Error('no ffprobe on this machine');
        fs.copyFileSync(found, path.join(vendor, 'ffprobe.exe'));
      }
    } else {
      fs.symlinkSync('/usr/bin/ffprobe', path.join(vendor, 'ffprobe'));
    }
    // ffmpegDir() only answers when ffmpeg.exe sits beside it.
    fs.writeFileSync(path.join(vendor, 'ffmpeg.exe'), '');
  } catch (_) {
    fs.rmSync(dir, { recursive: true, force: true });
    t.skip('no system ffprobe to probe with');
    return;
  }
  const svc = new YtdlpService(path.join(dir, 'vendor'));
  return svc._probeMedia(fixture).then((probe) => {
    assert.ok(probe, 'the probe ran');
    assert.equal(probe.height, 144, 'the tallest video stream is 144 high');
    assert.ok(probe.duration > 0, 'the fixture has a duration');
    assert.equal(probe.hasVideo, true);
  }).finally(() => fs.rmSync(dir, { recursive: true, force: true }));
});

test('r12 item 2: the renderer carries the picked height into the job', () => {
  // Detail-page picker: 'best' carries the top height, an
  // explicit pick carries its own row's height. Round 17, item
  // 2: chosen also carries the row's size, for the download
  // total's ceiling (sizeCap) - the height pins below are
  // unchanged, only the object literal grew one field. Round 25,
  // YT-SKIP-2: it grew three more (fps, hdr, codec) - the height
  // pins still hold, only the literal is longer.
  assert.ok(app.includes("let chosen = { formatId: 'best', label: bestLabel, height: topHeight, size: 0, fps: 0, hdr: null, codec: '' };"),
    'best starts with the top height');
  assert.ok(app.includes('chosen = { formatId, label, height, size, fps, hdr, codec };'), 'a click stores the row height');
  assert.ok(app.includes("mkQ('best', bestLabel, 0, false, topHeight, false, 0, null, '');"), 'best row height is topHeight');
  assert.ok(app.includes('requestedHeight: chosen.height || undefined'),
    'the download enqueue passes the picked height');
  // Pin card: the same for the video row's quality select.
  assert.ok(app.includes('requestedHeight: pHeight || undefined'),
    'the pin card passes the picked height');
  // The job stores it, and the queue pump passes it to the engine.
  assert.ok(app.includes('requestedHeight: input.requestedHeight || 0'),
    'enqueue stores requestedHeight on the job');
  assert.ok(app.includes('requestedHeight: j.requestedHeight || undefined'),
    'the pump passes requestedHeight to the engine');
  // ...and it must NOT leak into the format selector: maxHeight
  // is still the only height the engine's selector reads.
  assert.ok(!app.includes('maxHeight: chosen.height'),
    'the picker never sets maxHeight (that would change the selector)');
});

'use strict';
/**
 * Round 25, YT-SKIP-2 tests: the skip decision compared heights
 * only, so a 1080p30 file on disk answered a "1080p 60" request
 * with "already downloaded" - while the button label shows fps and
 * HDR as part of the quality. The fix: the probe returns the
 * tallest video stream's fps, codec family and HDR-ness, the
 * quality row carries its codec, the picker stamps fps/HDR/codec
 * on the job, and _qualityVariantForDownload compares the full
 * signature - height AND fps AND HDR AND codec - before it may
 * skip. Unknown on either side keeps the old height-only skip:
 * 'best', playlist rows and pre-fix jobs ask height only.
 *
 * No network, no yt-dlp binary: the decision is exercised with a
 * stubbed probe, and the real probe is exercised on ffmpeg
 * fixtures through the system ffprobe (same shim as r12 item 2).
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
const ytSrc = read('src/yt.js');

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

function svcWithProbe(probe) {
  const svc = makeSvc();
  svc._probeMedia = async () => (probe === null ? null : { ...probe });
  return svc;
}

const WATCH = 'https://www.youtube.com/watch?v=jNQXAC9IVRw';
const VID = 'jNQXAC9IVRw';

// The hunt's scenario, verbatim: a 1080p30 file is on disk (an
// earlier fetch capped at 30 fps) and the picker now offers
// "1080p 60". The old decision skipped on equal height.
test('YT-SKIP-2: 1080p30 on disk + 1080p60 asked downloads a tagged variant, never a skip', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r25-skip2-'));
  try {
    seedDownloaded(outDir, VID, 1080);
    const svc = svcWithProbe({ streams: 1, duration: 19, hasVideo: true, hasAudio: true, height: 1080, fps: 30, codec: 'h264', hdr: false });
    assert.equal(await svc._qualityVariantForDownload(
      { kind: 'video', url: WATCH, requestedHeight: 1080, requestedFps: 60, requestedHdr: false, requestedCodec: 'h264' }, outDir), 1080);
  } finally { fs.rmSync(outDir, { recursive: true, force: true }); }
});

test('YT-SKIP-2: the same 1080p60 on disk still skips (no wasted bytes)', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r25-skip2-'));
  try {
    seedDownloaded(outDir, VID, 1080);
    const svc = svcWithProbe({ streams: 1, duration: 19, hasVideo: true, hasAudio: true, height: 1080, fps: 60, codec: 'h264', hdr: false });
    assert.equal(await svc._qualityVariantForDownload(
      { kind: 'video', url: WATCH, requestedHeight: 1080, requestedFps: 60, requestedHdr: false, requestedCodec: 'h264' }, outDir), 0);
  } finally { fs.rmSync(outDir, { recursive: true, force: true }); }
});

test('YT-SKIP-2: HDR against SDR at the same height and fps is a different quality', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r25-skip2-'));
  try {
    seedDownloaded(outDir, VID, 1080);
    const sdr = svcWithProbe({ streams: 1, duration: 19, hasVideo: true, hasAudio: true, height: 1080, fps: 60, codec: 'vp9', hdr: false });
    assert.equal(await sdr._qualityVariantForDownload(
      { kind: 'video', url: WATCH, requestedHeight: 1080, requestedFps: 60, requestedHdr: true, requestedCodec: 'vp9' }, outDir), 1080,
      'SDR file must not answer an HDR request');
    const hdr = svcWithProbe({ streams: 1, duration: 19, hasVideo: true, hasAudio: true, height: 1080, fps: 60, codec: 'vp9', hdr: true });
    assert.equal(await hdr._qualityVariantForDownload(
      { kind: 'video', url: WATCH, requestedHeight: 1080, requestedFps: 60, requestedHdr: false, requestedCodec: 'vp9' }, outDir), 1080,
      'HDR file must not answer an SDR request');
    assert.equal(await hdr._qualityVariantForDownload(
      { kind: 'video', url: WATCH, requestedHeight: 1080, requestedFps: 60, requestedHdr: true, requestedCodec: 'vp9' }, outDir), 0,
      'same HDR signature still skips');
  } finally { fs.rmSync(outDir, { recursive: true, force: true }); }
});

test('YT-SKIP-2: a different winning codec at the same height and fps is a different quality', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r25-skip2-'));
  try {
    seedDownloaded(outDir, VID, 1080);
    const svc = svcWithProbe({ streams: 1, duration: 19, hasVideo: true, hasAudio: true, height: 1080, fps: 60, codec: 'vp9', hdr: false });
    assert.equal(await svc._qualityVariantForDownload(
      { kind: 'video', url: WATCH, requestedHeight: 1080, requestedFps: 60, requestedHdr: false, requestedCodec: 'av1' }, outDir), 1080,
      'a VP9 file must not answer an AV1 row');
    assert.equal(await svc._qualityVariantForDownload(
      { kind: 'video', url: WATCH, requestedHeight: 1080, requestedFps: 60, requestedHdr: false, requestedCodec: 'vp9' }, outDir), 0,
      'the same codec still skips');
    // yt-dlp spells the family 'av01.0.08M.08', ffprobe 'av1' -
    // both fold to the same family, so the skip still fires.
    assert.equal(await svc._qualityVariantForDownload(
      { kind: 'video', url: WATCH, requestedHeight: 1080, requestedFps: 60, requestedHdr: false, requestedCodec: 'vp09.00.51.08' }, outDir), 0,
      'vp09 row matches a vp9 probe');
  } finally { fs.rmSync(outDir, { recursive: true, force: true }); }
});

test('YT-SKIP-2: unknown on either side keeps the old height-only skip', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r25-skip2-'));
  try {
    seedDownloaded(outDir, VID, 1080);
    const svc = svcWithProbe({ streams: 1, duration: 19, hasVideo: true, hasAudio: true, height: 1080, fps: 60, codec: 'h264', hdr: false });
    assert.equal(await svc._qualityVariantForDownload(
      { kind: 'video', url: WATCH, requestedHeight: 1080 }, outDir), 0,
      'a pre-fix job (no fps/HDR/codec) skips on height alone');
    assert.equal(await svc._qualityVariantForDownload(
      { kind: 'video', url: WATCH, requestedHeight: 1080, requestedFps: 60, requestedHdr: false, requestedCodec: 'h264', maxHeight: 1080 }, outDir), 0);
    // An old stub probe carries no fps/HDR/codec fields at all.
    const oldProbe = svcWithProbe({ streams: 1, duration: 19, hasVideo: true, hasAudio: true, height: 1080 });
    assert.equal(await oldProbe._qualityVariantForDownload(
      { kind: 'video', url: WATCH, requestedHeight: 1080, requestedFps: 60, requestedHdr: true, requestedCodec: 'av1' }, outDir), 0,
      'an unreadable probe never forces a download');
    // A probe that could not read HDR (null) never forces one.
    const noHdr = svcWithProbe({ streams: 1, duration: 19, hasVideo: true, hasAudio: true, height: 1080, fps: 60, codec: 'h264', hdr: null });
    assert.equal(await noHdr._qualityVariantForDownload(
      { kind: 'video', url: WATCH, requestedHeight: 1080, requestedFps: 60, requestedHdr: true, requestedCodec: 'h264' }, outDir), 0);
  } finally { fs.rmSync(outDir, { recursive: true, force: true }); }
});

test('YT-SKIP-2: 29.97 fps is 30 fps (rounding), and a height difference still decides first', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r25-skip2-'));
  try {
    seedDownloaded(outDir, VID, 1080);
    const svc = svcWithProbe({ streams: 1, duration: 19, hasVideo: true, hasAudio: true, height: 1080, fps: 29.97, codec: 'h264', hdr: false });
    assert.equal(await svc._qualityVariantForDownload(
      { kind: 'video', url: WATCH, requestedHeight: 1080, requestedFps: 30, requestedHdr: false, requestedCodec: 'h264' }, outDir), 0,
      '29.97 rounds to 30');
    assert.equal(await svc._qualityVariantForDownload(
      { kind: 'video', url: WATCH, requestedHeight: 720, requestedFps: 30, requestedHdr: false, requestedCodec: 'h264' }, outDir), 720,
      'a lower height still downloads a variant');
  } finally { fs.rmSync(outDir, { recursive: true, force: true }); }
});

test('YT-SKIP-2: a [1080p] tag holding 60 fps must not answer a 30 fps request - the base file decides instead', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r25-skip2-'));
  try {
    const { folder } = seedDownloaded(outDir, VID, 1080);
    const tagged = path.join(folder, `Me at the zoo [${VID}] [1080p].mp4`);
    fs.writeFileSync(tagged, Buffer.alloc(2048, 0));
    const svc = makeSvc();
    // The tagged file is the 60 fps variant, the base is 30 fps.
    svc._probeMedia = async (f) => (String(f).includes('[1080p]')
      ? { streams: 1, duration: 19, hasVideo: true, hasAudio: true, height: 1080, fps: 60, codec: 'h264', hdr: false }
      : { streams: 1, duration: 19, hasVideo: true, hasAudio: true, height: 1080, fps: 30, codec: 'h264', hdr: false });
    const job30 = { kind: 'video', url: WATCH, sourceId: VID, requestedHeight: 1080, requestedFps: 30, requestedHdr: false, requestedCodec: 'h264' };
    const found30 = await svc._existingMediaProbe(job30, outDir);
    assert.ok(found30, 'a file answers the 30 fps request');
    assert.equal(found30.existing, path.join(folder, `Me at the zoo [${VID}].mp4`),
      'the 30 fps request reads the base file, not the 60 fps tag');
    assert.equal(await svc._qualityVariantForDownload(job30, outDir, found30), 0,
      'so the 30 fps re-download still skips');
    const job60 = { ...job30, requestedFps: 60 };
    const found60 = await svc._existingMediaProbe(job60, outDir);
    assert.ok(found60, 'a file answers the 60 fps request');
    assert.equal(found60.existing, tagged, 'the 60 fps request reads the tagged file');
    assert.equal(await svc._qualityVariantForDownload(job60, outDir, found60), 0,
      'so the 60 fps re-download still skips');
  } finally { fs.rmSync(outDir, { recursive: true, force: true }); }
});

test('YT-SKIP-2: the quality rows carry fps, HDR and codec', () => {
  const shape = new YtdlpService('/nonexistent-vendor-dir')._videoShape({
    id: 'dQw4w9WgXcQ',
    title: 'Rick Astley - Never Gonna Give You Up (Official Video) (4K Remaster)',
    uploader: 'Rick Astley', duration: 213, view_count: 1845192098,
    like_count: 19534156, upload_date: '20091025',
    description: 'The official video.',
    thumbnail: 'https://i.ytimg.com/vi_webp/dQw4w9WgXcQ/maxresdefault.webp',
    formats: [
      { format_id: '137', vcodec: 'avc1.640028', acodec: 'none', height: 1080, width: 1920, ext: 'mp4', fps: 30, filesize: 1000 },
      { format_id: '298', vcodec: 'avc1.64002a', acodec: 'none', height: 720, width: 1280, ext: 'mp4', fps: 60, filesize: 1000 },
      { format_id: '315', vcodec: 'vp09.00.51.08', acodec: 'none', height: 2160, width: 3840, ext: 'webm', fps: 60, filesize: 1000 },
      { format_id: '334', vcodec: 'vp09.00.51.08', acodec: 'none', height: 1440, width: 2560, ext: 'webm', fps: 60, dynamic_range: 'HDR10', filesize: 1000 },
    ],
  }, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  const byHeight = (h) => shape.qualities.find((q) => q.height === h);
  const q1080 = shape.qualities.filter((q) => q.height === 1080);
  assert.equal(q1080.length, 1, 'one row per height, as before');
  assert.equal(byHeight(1080).fps, 30);
  assert.equal(byHeight(1080).codec, 'h264');
  assert.equal(byHeight(1080).hdr, false);
  assert.equal(byHeight(720).fps, 60);
  assert.equal(byHeight(720).codec, 'h264');
  assert.equal(byHeight(2160).fps, 60);
  assert.equal(byHeight(2160).codec, 'vp9');
  assert.equal(byHeight(2160).hdr, false);
  assert.equal(byHeight(1440).fps, 60);
  assert.equal(byHeight(1440).codec, 'vp9');
  assert.equal(byHeight(1440).hdr, true, 'dynamic_range HDR10 reads as HDR');
});

test('YT-SKIP-2: the renderer carries the picked row fps/HDR/codec into the job', () => {
  assert.ok(app.includes("let chosen = { formatId: 'best', label: bestLabel, height: topHeight, size: 0, fps: 0, hdr: null, codec: '' };"),
    'best starts with unknown fps/HDR/codec');
  assert.ok(app.includes('chosen = { formatId, label, height, size, fps, hdr, codec };'),
    'a click stores the row fps/HDR/codec');
  assert.ok(app.includes('mkQ(') && app.includes('q.fps || 0, q.hdr || false, q.codec ||'),
    'quality rows pass fps/HDR/codec to the picker');
  assert.ok(app.includes("mkQ('best', bestLabel, 0, false, topHeight, false, 0, null, '');"),
    'best carries no fps/HDR/codec');
  assert.ok(app.includes('requestedFps: chosen.fps || undefined, requestedHdr: chosen.hdr ?? undefined, requestedCodec: chosen.codec || undefined'),
    'the download enqueue passes the picked fps/HDR/codec');
  assert.ok(app.includes('requestedFps: input.requestedFps || 0'),
    'enqueue stores requestedFps on the job');
  assert.ok(app.includes('requestedCodec: input.requestedCodec ||'),
    'enqueue stores requestedCodec on the job');
  assert.ok(app.includes('requestedFps: j.requestedFps || undefined'),
    'the pump passes requestedFps to the engine');
  assert.ok(app.includes('requestedHdr: j.requestedHdr ?? undefined'),
    'the pump passes requestedHdr to the engine');
  assert.ok(app.includes('requestedCodec: j.requestedCodec || undefined'),
    'the pump passes requestedCodec to the engine');
  assert.ok(app.includes('requestedFps: (pPicked && pPicked.fps) || undefined'),
    'the pin card passes the picked fps');
  assert.ok(app.includes('requestedCodec: (pPicked && pPicked.codec) || undefined'),
    'the pin card passes the picked codec');
  // ...and none of it leaks into the format selector: maxHeight
  // is still the only height the engine's selector reads.
  assert.ok(!app.includes('maxHeight: chosen.height'),
    'the picker never sets maxHeight (that would change the selector)');
  assert.ok(ytSrc.includes('codec: codecFamily(f.vcodec)'),
    'the shape stamps the row codec');
});

// A real probe: ffmpeg fixtures through the system ffprobe (the
// r12 item 2 vendor shim). One 60 fps SDR file, one HDR-flagged
// file (PQ transfer) - the probe must read fps 60 and codec h264
// off both, and tell HDR from SDR.
test('YT-SKIP-2: _probeMedia reads fps, codec and HDR off real files', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r25-skip2-probe-'));
  const vendor = path.join(dir, 'vendor', 'ffmpeg');
  fs.mkdirSync(vendor, { recursive: true });
  const sdr = path.join(dir, '1080p30.mp4');
  const hdr = path.join(dir, '1080p60hdr.mp4');
  try {
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i',
      'testsrc=size=320x180:rate=30:duration=1', '-c:v', 'libx264',
      '-pix_fmt', 'yuv420p', '-x264-params', 'colormatrix=bt709:transfer=bt709:colorprim=bt709', sdr], { timeout: 30000 });
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i',
      'testsrc=size=320x180:rate=60:duration=1', '-c:v', 'libx264',
      '-pix_fmt', 'yuv420p10le', '-x264-params', 'colormatrix=bt2020nc:transfer=smpte2084:colorprim=bt2020', hdr], { timeout: 30000 });
  } catch (_) {
    fs.rmSync(dir, { recursive: true, force: true });
    t.skip('ffmpeg could not generate the fixtures on this machine');
    return;
  }
  try {
    if (process.platform === 'win32') {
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
    fs.writeFileSync(path.join(vendor, 'ffmpeg.exe'), '');
  } catch (_) {
    fs.rmSync(dir, { recursive: true, force: true });
    t.skip('no system ffprobe to probe with');
    return;
  }
  const svc = new YtdlpService(path.join(dir, 'vendor'));
  return Promise.all([svc._probeMedia(sdr), svc._probeMedia(hdr)]).then(([pSdr, pHdr]) => {
    assert.ok(pSdr, 'the SDR probe ran');
    assert.equal(pSdr.height, 180);
    assert.equal(pSdr.fps, 30, 'SDR fixture probes at 30 fps');
    assert.equal(pSdr.codec, 'h264');
    assert.equal(pSdr.hdr, false, 'SDR fixture is not HDR');
    assert.ok(pHdr, 'the HDR probe ran');
    assert.equal(pHdr.height, 180);
    assert.equal(pHdr.fps, 60, 'HDR fixture probes at 60 fps');
    assert.equal(pHdr.codec, 'h264');
    assert.equal(pHdr.hdr, true, 'PQ transfer reads as HDR');
  }).finally(() => fs.rmSync(dir, { recursive: true, force: true }));
});

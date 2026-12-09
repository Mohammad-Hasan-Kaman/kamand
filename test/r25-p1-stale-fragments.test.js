'use strict';
/**
 * Round 25, P1 (hunt-engine-progress.md): stale HLS fragments from a
 * dead attempt must not condemn a complete ffmpeg-retry download in
 * _verifyYtOutput. The native HLS attempt leaves its
 * .part-FragN.part files behind; the ffmpeg retry rewrites the whole
 * stream from scratch and never touches them, so the old blanket
 * check ("any fragment sibling fails") failed a complete file - and
 * the queue retried a download it already had.
 *
 * The fragments only condemn the file when they hold materially
 * more bytes than the file does, i.e. content the file lacks. A
 * complete re-download carries (nearly) the same bytes as the
 * fragments it duplicates (pin 498: 19.36 MB of fragments beside
 * an 18.45 MB file, ratio 1.05); a 2 s stub beside the full
 * stream's fragments is outweighed several-fold, and that stub
 * guard (v6.1.7, r7a) must keep failing.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');

const { YtdlpService } = require('../src/yt');

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { windowsHide: true, timeout: 60000 }, (err, stdout, stderr) => {
      if (err) return reject(new Error(String(stderr || err.message || err).slice(0, 200)));
      resolve(stdout);
    });
  });
}

test('verifyYtOutput: stale fragments beside a complete file verify ok; fragments outweighing the file still fail', async (t) => {
  if (!fs.existsSync('/usr/bin/ffmpeg') || !fs.existsSync('/usr/bin/ffprobe')) {
    t.skip('no system ffmpeg/ffprobe');
    return;
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r25-p1-'));
  // Vendor shim so _probeMedia really probes (r22 pattern):
  // ffmpegDir() only recognises a dir holding ffmpeg.exe, and
  // _probeMedia then runs ffprobe from that same dir.
  const vendor = path.join(dir, 'vendor');
  const shim = path.join(vendor, 'ffmpeg');
  fs.mkdirSync(shim, { recursive: true });
  try {
    fs.symlinkSync('/usr/bin/ffmpeg', path.join(shim, 'ffmpeg'));
    fs.symlinkSync('/usr/bin/ffprobe', path.join(shim, 'ffprobe'));
  } catch (_) {
    t.skip('no system ffmpeg/ffprobe to shim');
    return;
  }
  fs.writeFileSync(path.join(shim, 'ffmpeg.exe'), '');
  const svc = new YtdlpService(vendor);
  try {
    const folder = path.join(dir, 'dl');
    fs.mkdirSync(folder, { recursive: true });
    const dest = path.join(folder, 'video.mp4');
    await run('/usr/bin/ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=2:size=128x128:rate=10', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', dest]);
    const size = fs.statSync(dest).size;
    assert.ok(size > 0, 'the fixture is a real non-empty file');
    const v = () => ({
      job: { kind: 'video', duration: 0 }, outDir: folder, lastDest: dest,
      mergedPath: '', alreadyPath: '', sawAlready: false, parts: [], partDests: [],
    });
    const frag = (n, bytes) => fs.writeFileSync(
      path.join(folder, `video.fV_HLSV4-1254.mp4.part-Frag${n}.part`), Buffer.alloc(bytes));
    const clearFrags = () => {
      for (const n of fs.readdirSync(folder)) {
        if (/\.part-Frag\d+\.part$/.test(n)) fs.rmSync(path.join(folder, n));
      }
    };

    // 1. The P1 repro shape: two stale fragments, together smaller
    // than the landed file - the hunt's own shape (a 22,313-byte
    // mp4 + 2 stale fragments failed before the fix).
    frag(1, 1024);
    frag(2, 1024);
    const stale = await svc._verifyYtOutput(v());
    assert.equal(stale.ok, true, 'stale fragments from a dead attempt must not fail a complete file');
    assert.equal(stale.size, size);

    // 2. Fragments at ~1.2x the file are still duplicates within
    // tolerance (pin 498 ran at ratio 1.05) - they hold about the
    // file's own bytes, not missing content.
    clearFrags();
    frag(1, Math.floor(size * 0.6));
    frag(2, Math.floor(size * 0.6));
    assert.equal((await svc._verifyYtOutput(v())).ok, true,
      'fragments holding about the file\'s own bytes are duplicates, not missing content');

    // 3. The stub guard (v6.1.7): fragments outweighing the file
    // several-fold hold content the file lacks, so the file fails.
    clearFrags();
    frag(1, size);
    frag(2, size);
    const stub = await svc._verifyYtOutput(v());
    assert.equal(stub.ok, false, 'a stub beside the full stream\'s fragments must still fail');
    assert.match(stub.message, /fragments remain unmerged/);

    // 4. Control: no fragments at all verifies.
    clearFrags();
    assert.equal((await svc._verifyYtOutput(v())).ok, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

'use strict';
/**
 * r7a HLS stub tests (round 7, item 39): a 2-second stub must never
 * report "done". The ffmpeg-HLS retry stalls after ~2 s on a slow
 * proxy and exits clean; the verifier must notice the leftover
 * fragments and hand the job to the recovery instead of accepting
 * the stub - even when the job carries no known duration.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');

const { YtdlpService } = require('../src/yt');

const vendor = path.join(__dirname, '..', 'vendor');
const ffmpeg = path.join(vendor, 'ffmpeg', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
const hasFfmpeg = fs.existsSync(ffmpeg);
const svc = new YtdlpService(vendor);

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { windowsHide: true, timeout: 60000 }, (err, stdout, stderr) => {
      if (err) return reject(new Error(String(stderr || err.message || err).slice(0, 200)));
      resolve(stdout);
    });
  });
}

test('groupHlsFragments: groups by fragment set, sorted by number', () => {
  const groups = svc._groupHlsFragments([
    'a.fV-1025.mp4.part-Frag3.part', 'a.fV-1025.mp4.part-Frag1.part',
    'a.fV-1025.mp4.part-Frag2.part', 'b.fA-audio.mp4.part-Frag1.part',
    'a.fV-1025.mp4.part-Frag10.part', 'notes.txt', 'a.fV-1025.mp4',
  ]);
  assert.equal(groups.size, 2);
  assert.deepEqual(groups.get('a.fV-1025.mp4').map((f) => f.n), [1, 2, 3, 10]);
  assert.deepEqual(groups.get('b.fA-audio.mp4').map((f) => f.n), [1]);
});

test('verifyYtOutput: leftover HLS fragments fail verification even with no known duration', { skip: !hasFfmpeg }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r7a-hls-'));
  try {
    const dest = path.join(dir, 'video.mp4');
    await run(ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=2:size=128x128:rate=10', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', dest]);
    // A leftover fragment part next to the landed file: the merge
    // did not consume the stream, so the stub must not verify.
    // Round 25, P1: the fragment only condemns the file when it
    // outweighs it (a stub beside the full stream's fragments) -
    // a small stale leftover beside a complete file verifies - so
    // the leftover here is twice the landed file, the stub shape.
    const landedSize = fs.statSync(dest).size;
    fs.writeFileSync(path.join(dir, 'video.fV-1025.mp4.part-Frag2.part'), Buffer.alloc(landedSize * 2));
    const bad = await svc._verifyYtOutput({
      job: { kind: 'video', duration: 0 }, outDir: dir, lastDest: dest,
      mergedPath: '', alreadyPath: '', sawAlready: false, parts: [], partDests: [],
    });
    assert.equal(bad.ok, false);
    assert.match(bad.message, /fragments remain unmerged/);
    // Same file, fragments gone: the clean-merge case verifies.
    fs.rmSync(path.join(dir, 'video.fV-1025.mp4.part-Frag2.part'));
    const good = await svc._verifyYtOutput({
      job: { kind: 'video', duration: 0 }, outDir: dir, lastDest: dest,
      mergedPath: '', alreadyPath: '', sawAlready: false, parts: [], partDests: [],
    });
    assert.equal(good.ok, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

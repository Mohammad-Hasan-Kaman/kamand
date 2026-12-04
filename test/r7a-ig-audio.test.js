'use strict';
/**
 * r7a IG audio tests (round 7, item 3): the bundled ffprobe reads
 * a video file's streams, and the post-verify step warns instead of
 * silently completing when a video file has no audio track and no
 * page URL to repair it from. The repair itself (with a page URL)
 * is covered by the live PC verification, not here.
 * Needs the bundled ffmpeg/ffprobe under vendor/; skipped when
 * they are absent (a dev checkout without vendor/).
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

test('probeMedia: a silent mp4 has video but no audio; an audible one has both', { skip: !hasFfmpeg }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r7a-probe-'));
  try {
    const silent = path.join(dir, 'silent.mp4');
    const audible = path.join(dir, 'audible.mp4');
    await run(ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=1:size=128x128:rate=10', '-an', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', silent]);
    await run(ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=1:size=128x128:rate=10', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', audible]);
    const s = await svc._probeMedia(silent);
    const a = await svc._probeMedia(audible);
    assert.equal(s.hasVideo, true);
    assert.equal(s.hasAudio, false);
    assert.equal(a.hasVideo, true);
    assert.equal(a.hasAudio, true);
    assert.ok(s.duration > 0 && s.duration < 5);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('finishFileDownload: a silent video without a page URL warns and still completes', { skip: !hasFfmpeg }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r7a-finish-'));
  try {
    const dest = path.join(dir, 'silent.mp4');
    await run(ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=1:size=128x128:rate=10', '-an', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', dest]);
    const events = [];
    const send = (e) => events.push(e);
    await svc._finishFileDownload(dest, { title: 't' }, '', send, dir);
    assert.deepEqual(events.map((e) => e.type), ['warning', 'done']);
    assert.equal(events[0].message, 'ig-audio-missing');
    assert.equal(fs.existsSync(dest), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('finishFileDownload: a non-video file and an audible video complete without probing', { skip: !hasFfmpeg }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r7a-finish2-'));
  try {
    const txt = path.join(dir, 'notes.txt');
    fs.writeFileSync(txt, 'hello');
    const events = [];
    await svc._finishFileDownload(txt, { title: 't' }, '', (e) => events.push(e), dir);
    assert.deepEqual(events.map((e) => e.type), ['done']);
    const audible = path.join(dir, 'audible.mp4');
    await run(ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=1:size=128x128:rate=10', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', audible]);
    const events2 = [];
    await svc._finishFileDownload(audible, { title: 't' }, '', (e) => events2.push(e), dir);
    assert.deepEqual(events2.map((e) => e.type), ['done']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

'use strict';
/**
 * Round 10, item 3 tests: a download that finished must not sit
 * frozen at "downloading" while the file is finalised. The engine
 * now emits a 'merging' event when the silent-audio repair starts
 * (the repair re-downloads for up to 300 s with no progress
 * events), so the row shows "building the final file" instead of
 * a frozen "downloading" next to a finished file on disk.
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

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { windowsHide: true, timeout: 60000 }, (err, stdout, stderr) => {
      if (err) return reject(new Error(String(stderr || err.message || err).slice(0, 200)));
      resolve(stdout);
    });
  });
}

test('finishFileDownload: silent video with a page URL emits merging before done', { skip: !hasFfmpeg }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r10-finish-'));
  try {
    const dest = path.join(dir, 'silent.mp4');
    await run(ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=1:size=128x128:rate=10', '-an', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', dest]);
    const svc = new YtdlpService(vendor);
    // Stub the repair itself (network): the event order is what matters.
    svc._repairSilentFile = async () => true;
    const events = [];
    await svc._finishFileDownload(dest, { title: 't', sourceUrl: 'https://example.com/v/1' }, '', (e) => events.push(e), dir);
    const types = events.map((e) => e.type);
    assert.ok(types.includes('merging'), `expected a merging event, got: ${types.join(',')}`);
    assert.equal(types[types.length - 1], 'done');
    assert.ok(types.indexOf('merging') < types.indexOf('done'), 'merging must come before done');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

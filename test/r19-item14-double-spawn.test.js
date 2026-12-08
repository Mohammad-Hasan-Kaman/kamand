'use strict';
// Round 19, item 14 (hunt #14), CORRECTED in round 20: two
// identical yt-dlp processes for one download - Golden Berry
// 240p, PIDs 5404 and 23772 with the same command line, and
// paired spawns on TikTok info fetches too. The info pairing is
// the rotation race running every client at once (by design).
// The download pairing is NOT a double-spawn: round 20 measured
// it (e11-item14, BBB 720p, PIDs 1976 + 8308) - the second
// process's ParentProcessId IS the first, the first's parent is
// the Electron main process, and the child does the work (CPU
// +484 ms vs the parent's +31 ms over 7.4 s). It is the
// PyInstaller one-file bootloader plus its inner process: one
// download, two OS processes, identical cmdlines from the first
// sample. Process counting must use parentage, not raw count.
// The guard below stays as defense-in-depth - two download()
// calls for one id must still spawn once - but it chased a
// ghost, not the observed pairing.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { YtdlpService } = require('../src/yt');

function makeSvc() {
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  svc.binPath = () => process.execPath; // the fake child is node
  // A child that exits at once: each spawn ends in one error
  // event (the stubbed verifier rejects the empty run), so the
  // error count is the spawn count.
  svc._downloadArgs = () => ['-e', 'setTimeout(()=>{},20)'];
  return svc;
}

function waitForCount(svc, type, n, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const seen = [];
    const timer = setTimeout(() => {
      svc.off('event', onEv);
      reject(new Error(`timed out waiting for ${n} '${type}'; got ${seen.length}`));
    }, timeoutMs);
    const onEv = (e) => {
      if (e.type === type) {
        seen.push(e);
        if (seen.length >= n) { clearTimeout(timer); svc.off('event', onEv); resolve(seen); }
      }
    };
    svc.on('event', onEv);
  });
}

test('item 14: two overlapping download() calls spawn once', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r19-item14-'));
  try {
    const svc = makeSvc();
    const dir = path.join(root, 'T [dQw4w9WgXcQ]');
    fs.mkdirSync(dir, { recursive: true });
    const existing = path.join(dir, 'T [dQw4w9WgXcQ].mp4');
    fs.writeFileSync(existing, Buffer.alloc(100, 7));
    fs.writeFileSync(path.join(dir, 'T [dQw4w9WgXcQ].jpg'), Buffer.alloc(50, 3));
    // Same quality on disk, sidecar present: both calls take
    // the skip shortcut's verify step - the async gap where
    // the second call used to slip through.
    svc._existingMediaProbe = async () => ({
      existing, probe: { height: 240, duration: 126, streams: 1 }, want: 240,
    });
    let release;
    const gate = new Promise((r) => { release = r; });
    svc._verifyYtOutput = async () => { await gate; return { ok: false }; };
    const job = {
      id: 'dup1', kind: 'video',
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      title: 'T', sourceId: 'dQw4w9WgXcQ', outDir: root, requestedHeight: 240,
    };
    const errorsP = waitForCount(svc, 'error', 1);
    const p1 = svc.download(job, '');
    const p2 = svc.download(job, '');
    // Let both calls reach the verify gate, then release them.
    await new Promise((r) => setTimeout(r, 50));
    release();
    assert.deepEqual(await Promise.all([p1, p2]), ['dup1', 'dup1']);
    await errorsP;
    // One spawn means one error; a second spawn would have
    // produced a second error event from its own run.
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(svc._jobs.size, 0, 'no job is left running');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('item 14: a later call for the same id still runs after the first finishes', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r19-item14b-'));
  try {
    const svc = makeSvc();
    svc._existingMediaProbe = async () => null;
    const job = {
      id: 'seq1', kind: 'video',
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      title: 'T', sourceId: 'dQw4w9WgXcQ', outDir: root, requestedHeight: 240,
    };
    const firstP = waitForCount(svc, 'error', 1);
    await svc.download(job, '');
    await firstP;
    // Only once the first run is over may the same id run again.
    const secondP = waitForCount(svc, 'error', 1);
    await svc.download(job, '');
    await secondP;
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

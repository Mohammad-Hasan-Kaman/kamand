'use strict';
/**
 * Round 25, E2 tests: a verification failure that never gets
 * better must not delete the user's file and download it again
 * forever.
 *
 * The loop before the fix: the skip shortcut verified the
 * on-disk file, rejected it, DELETED it and fell through to a
 * full re-download; the fresh download failed verification
 * again (same metadata mismatch, e.g. a stale job.duration);
 * the queue saw a retryable message and re-queued without a
 * cap; the next attempt deleted the fresh file and downloaded
 * it again - one full download + one delete per cycle, until
 * the user cancelled by hand.
 *
 * After the fix: the first fresh-download verification failure
 * is still an ordinary retryable error (the 2 GB resume rule
 * is untouched - a cut download keeps its one re-download),
 * but the engine remembers the job (_verifyFailedFresh). The
 * next attempt's verdict keeps the file on disk
 * (preserveAlready), marks the message '(repeated verification
 * failure)', and the row fails at once: the queue treats the
 * marked message as hard, and the skip shortcut never falls
 * through to another run.
 *
 * The probe is stubbed (the real ffprobe is not bundled on the
 * VM) and yt-dlp is a stand-in shell script that recreates the
 * media file and prints a Destination + 100% progress line, so
 * the run counts as a fresh download. Same harness shape as
 * test/r16-item2-skipped-shortcut.test.js.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { YtdlpService } = require('../src/yt');
const Q = require('../src/queue');

const WATCH = 'https://www.youtube.com/watch?v=jNQXAC9IVRw';
const VID = 'jNQXAC9IVRw';
const SHORT_MSG = 'incomplete download: the file plays much shorter than the source';
const MARKER = '(repeated verification failure)';

function seedDownloaded(outDir) {
  const folder = path.join(outDir, `Me at the zoo [${VID}]`);
  fs.mkdirSync(folder, { recursive: true });
  const media = path.join(folder, `Me at the zoo [${VID}].mp4`);
  fs.writeFileSync(media, Buffer.alloc(23040, 0));
  const thumb = path.join(folder, `Me at the zoo [${VID}].webp`);
  fs.writeFileSync(thumb, Buffer.alloc(23040, 0));
  return { folder, media, thumb };
}

// A stand-in yt-dlp: counts the spawn, recreates the media
// file (as a real download would), prints the Destination and
// one 100% progress line for it, exits 0.
function installRecreatingFake(vendorDir, media, countFile) {
  const dir = path.join(vendorDir, 'yt-dlp');
  fs.mkdirSync(dir, { recursive: true });
  const fake = path.join(dir, 'yt-dlp.exe');
  const script = '#!/bin/sh\n'
    + `echo x >> ${JSON.stringify(countFile)}\n`
    + `head -c 23040 /dev/zero > ${JSON.stringify(media)}\n`
    + `printf '%s\\n' ${JSON.stringify(`[download] Destination: ${media}`)}\n`
    + `printf '%s\\n' '[download] 100% of  22.50KiB at    1.00MiB/s ETA 00:00'\n`
    + 'exit 0\n';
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

function waitForError(events, fromIndex, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    const iv = setInterval(() => {
      const err = events.slice(fromIndex).find((e) => e.type === 'error');
      if (err) { clearInterval(iv); resolve(err); return; }
      if (Date.now() - t0 > timeoutMs) {
        clearInterval(iv);
        reject(new Error(`no error event within ${timeoutMs} ms (got: ${events.slice(fromIndex).map((e) => e.type).join(',')})`));
      }
    }, 50);
  });
}

function makeJob(outDir) {
  return {
    id: `r25e2-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    url: WATCH, title: 'Me at the zoo', kind: 'video',
    formatId: 'best', outDir, subsMode: 'disabled', thumbMode: 'separate',
    sourceId: VID, requestedHeight: 360, duration: 19,
  };
}

function makeSvc(vendor) {
  const svc = new YtdlpService(vendor, { jsRuntime: '' });
  // The file probes at 5 s against a 19 s job: below the 0.85
  // duration threshold, so every verdict rejects - the stale
  // job.duration shape from the hunt's repro.
  svc._probeMedia = async () => ({ streams: 1, duration: 5, hasVideo: true, hasAudio: true, height: 360 });
  return svc;
}

test('r25 E2: a repeated verify failure ends the loop - one fresh download, then a terminal error, file kept, no second spawn', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r25e2-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r25e2-vendor-'));
  try {
    const { media } = seedDownloaded(outDir);
    const countFile = path.join(outDir, 'spawns.txt');
    installRecreatingFake(vendor, media, countFile);
    const svc = makeSvc(vendor);
    const events = collectEvents(svc);
    const job = makeJob(outDir);

    // Attempt 1: the skip verdict rejects the old file, the
    // verifier deletes it (first failure - the corrupt-old-file
    // path is unchanged), the run freshly downloads it, and
    // the run verdict rejects the fresh file too.
    svc.download(job);
    const err1 = await waitForError(events, 0);
    assert.equal(err1.message, SHORT_MSG, 'first failure is the plain verify message');
    assert.ok(!err1.message.includes(MARKER), 'first failure carries no repeat marker');
    assert.equal(spawnCount(countFile), 1, 'exactly one yt-dlp spawn: the fresh re-download');
    assert.ok(fs.existsSync(media), 'the fresh download left its file on disk');
    assert.equal(fs.statSync(media).size, 23040, 'the fresh file is whole');

    // Attempt 2 (same job id, as the queue re-queues it): the
    // skip verdict rejects the fresh file again - this time the
    // file must survive and no spawn may happen.
    const from = events.length;
    svc.download(job);
    const err2 = await waitForError(events, from);
    assert.equal(err2.message, `${SHORT_MSG} ${MARKER}`, 'second failure is marked as a repeat');
    assert.equal(spawnCount(countFile), 1, 'no second spawn: the repeat never re-downloads');
    assert.ok(fs.existsSync(media), 'the repeat keeps the file instead of deleting it');
    assert.equal(fs.statSync(media).size, 23040, 'the kept file is untouched');
    assert.ok(!svc._verifyFailedFresh.has(job.id), 'the repeat marker is spent after the terminal error');

    // The queue side: the marked message is hard, so the row
    // fails at once instead of re-queuing.
    assert.equal(Q.isRetryableFailure(err2.message), false, 'marked message is not retryable');
    assert.equal(Q.retryPlanFor({ retryCount: 1 }, Q.isRetryableFailure(err2.message)).retry, false,
      'no retry plan for the marked message');
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});

test('r25 E2: _verifyYtOutput with preserveAlready keeps the file and marks the message; without it the old delete stands', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r25e2-verify-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r25e2-vendor-'));
  try {
    const { media } = seedDownloaded(outDir);
    const svc = makeSvc(vendor);
    const base = {
      job: { kind: 'video', duration: 19 }, outDir,
      alreadyPath: media, sawAlready: true, lastDest: media,
      parts: [], partDests: [],
    };
    const kept = await svc._verifyYtOutput({ ...base, preserveAlready: true });
    assert.equal(kept.ok, false, 'short file still rejects under preserveAlready');
    assert.equal(kept.message, `${SHORT_MSG} ${MARKER}`, 'message is marked');
    assert.ok(fs.existsSync(media), 'preserveAlready keeps the file');
    assert.equal(fs.statSync(media).size, 23040, 'kept file is untouched');

    const deleted = await svc._verifyYtOutput({ ...base });
    assert.equal(deleted.ok, false, 'short file still rejects without preserveAlready');
    assert.equal(deleted.message, SHORT_MSG, 'message is unmarked on the first failure');
    assert.ok(!fs.existsSync(media), 'first failure still deletes the corrupt already-file');
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});

test('r25 E2: the queue still retries a first verify failure (the 2 GB resume rule is untouched)', () => {
  assert.equal(Q.isRetryableFailure(SHORT_MSG), true, 'plain verify message stays retryable');
  assert.equal(Q.isRetryableFailure('incomplete download: the file on disk is much smaller than the download reported'), true,
    'plain size-mismatch message stays retryable');
  assert.equal(Q.isRetryableFailure('the downloaded file could not be read back as media'), true,
    'plain unreadable-media message stays retryable');
  const plan = Q.retryPlanFor({ retryCount: 0 }, Q.isRetryableFailure(SHORT_MSG));
  assert.equal(plan.retry, true, 'first verify failure still gets a retry plan');
  assert.equal(Q.isRetryableFailure(`${SHORT_MSG} ${MARKER}`), false, 'only the marked repeat is hard');
});

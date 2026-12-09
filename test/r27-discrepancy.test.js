'use strict';
/**
 * Round 27 tests (v6.1.30): the skipped row reports the file the
 * run skipped on, not the probe's file.
 *
 * Pin 498's row read 23.7 MB while the file in its own folder is
 * 18.4 MiB (19,342,439 B): the pre-run probe matches globally
 * (round 22, N10 - the largest exact-tag file across all folders
 * with this id), so it named a ~24.8 MB copy in another folder,
 * and the done size was taken from that probe file even though
 * yt-dlp itself skipped on the run folder's file. The done size
 * now comes from alreadyPath (the file yt-dlp found already
 * downloaded), with the probe only as the fallback.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const { YtdlpService } = require('../src/yt');

const VID = '498140408800084351';
const WANT = 1152;
// The pin-498 numbers, scaled to the test: the run folder's file
// (the one yt-dlp skips on) and the other folder's larger copy
// (the one the global probe names).
const RUN_FILE_BYTES = 19342439;
const OTHER_FILE_BYTES = 24850000;

function installFakeYtDlp(vendorDir, lines) {
  const dir = path.join(vendorDir, 'yt-dlp');
  fs.mkdirSync(dir, { recursive: true });
  const fake = path.join(dir, 'yt-dlp.exe');
  const script = '#!/bin/sh\n'
    + lines.map((l) => `printf '%s\\n' ${JSON.stringify(l)}`).join('\n')
    + 'exit 0\n';
  fs.writeFileSync(fake, script, { mode: 0o755 });
  return fake;
}

function collectEvents(svc, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const events = [];
    const timer = setTimeout(() => reject(new Error(`no done event within timeout; got: ${JSON.stringify(events.map((e) => e.type))}`)), timeoutMs);
    const onEv = (e) => {
      if (!e) return;
      events.push(e);
      if (e.type === 'done') { clearTimeout(timer); svc.off('event', onEv); resolve(events); }
      if (e.type === 'error') { clearTimeout(timer); svc.off('event', onEv); reject(new Error(`unexpected error event: ${e.message}; events: ${JSON.stringify(events)}`)); }
    };
    svc.on('event', onEv);
  });
}

test('r27 discrepancy: a skip reports the run folder file, not the probe file', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r27disc-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r27disc-vendor-'));
  try {
    // Two folders for one video id: the run folder's file and a
    // larger copy in another folder (the N7 pin shift shape).
    const runFolder = path.join(outDir, `Pin Title [${VID}]`);
    const otherFolder = path.join(outDir, `Pin Title 2 [${VID}]`);
    fs.mkdirSync(runFolder, { recursive: true });
    fs.mkdirSync(otherFolder, { recursive: true });
    const runFile = path.join(runFolder, `Pin Title [${VID}] [${WANT}p].mp4`);
    const otherFile = path.join(otherFolder, `Pin Title 2 [${VID}] [${WANT}p].mp4`);
    execFileSync('truncate', ['-s', String(RUN_FILE_BYTES), runFile]);
    execFileSync('truncate', ['-s', String(OTHER_FILE_BYTES), otherFile]);
    // The fake yt-dlp skips on the run folder's file, as the real
    // one did for pin 498.
    installFakeYtDlp(vendor, [`[download] ${runFile} has already been downloaded`]);
    const svc = new YtdlpService(vendor, { jsRuntime: '' });
    // The probe names the other folder's file (the global pick);
    // the media probe says it is the asked quality.
    svc._existingMediaProbe = async () => ({ existing: otherFile, probe: { height: WANT }, want: WANT });
    svc._probeMedia = async () => ({ height: WANT, streams: [{ codec_type: 'video' }], duration: 10 });
    const eventsP = collectEvents(svc);
    // thumbMode 'separate' with no thumbnail on disk keeps the
    // skip shortcut from firing, so the run takes the normal
    // path (spawn, already-downloaded line, skippedRun).
    svc.download({
      id: `r27disc-${Date.now()}`, url: 'https://www.pinterest.com/pin/498140408800084351/',
      title: 'Pin Title', kind: 'video', formatId: '1152', outDir,
      subsMode: 'disabled', thumbMode: 'separate', sourceId: VID,
      requestedHeight: WANT, duration: 0,
    });
    const events = await eventsP;
    const done = events.find((e) => e.type === 'done');
    assert.ok(done, `no done event: ${JSON.stringify(events)}`);
    assert.equal(done.skipped, true, 'the run skipped on the file already on disk');
    assert.equal(done.size, RUN_FILE_BYTES,
      `the row must report the run folder file (${RUN_FILE_BYTES}), not the probe file (${OTHER_FILE_BYTES}): ${JSON.stringify(done)}`);
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});

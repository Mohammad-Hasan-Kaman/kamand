'use strict';
/**
 * Round 14, item 2 tests (v6.1.14): a re-download at a LOWER quality
 * than the file already on disk lands in a distinct file instead of
 * fetching nothing.
 *
 * Round 12 settled the upward case (force-overwrite when the disk
 * file probes lower) and left this one skipping with 0 bytes. The
 * skip is the law - the good 1080p file must never be destroyed
 * for a 144p request - but not the answer: the user asked for a
 * smaller file and got nothing. The fix tags only this case with
 * the asked quality (`Title [id] [144p].mp4`, same folder), so the
 * better file is never touched and the normal filename keeps the
 * round-12 one-video-one-file naming. The round-12 law is
 * re-guarded here end to end: same quality still skips.
 *
 * Round 18, item 1 changed the upward case itself: the owner's
 * coexistence decision says a lower-quality file is never deleted
 * when a higher quality is asked for, and the base file was the
 * hole in it - the only 144p copy died when 1080p was asked for
 * (round 17, human test). The old base was moved aside to its
 * own variant name before the run, so the upgrade landed in the
 * plain base name with no --force-overwrites flag at all.
 *
 * Round 22, N11 superseded both mechanisms with one unified
 * decision (_qualityVariantForDownload): a re-download at a
 * DIFFERENT quality - higher OR lower - lands as its own tagged
 * file, and the file on disk is never touched. The preserve move
 * is gone because nothing is ever overwritten anymore; the
 * higher-quality test below is updated for that reason, and only
 * that reason: the run still really downloads, it just lands as
 * [1080p] instead of taking the plain base name.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { YtdlpService } = require('../src/yt');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');

const WATCH = 'https://www.youtube.com/watch?v=jNQXAC9IVRw';
const VID = 'jNQXAC9IVRw';

function makeSvc() {
  return new YtdlpService('/nonexistent-vendor-dir');
}

// One earlier download: the content folder the outtmpl produces,
// with the landed media file in it.
function seedDownloaded(outDir, vid) {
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

test('r14 item 2: existing 1080p + request for 144p names the variant height', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r14-lowq-'));
  try {
    seedDownloaded(outDir, VID);
    const svc = svcWithProbe(1080);
    assert.equal(await svc._qualityVariantForDownload(
      { kind: 'video', url: WATCH, requestedHeight: 144 }, outDir), 144);
  } finally { fs.rmSync(outDir, { recursive: true, force: true }); }
});

test('r14 item 2: same quality, higher request, or no height - no variant', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r14-lowq-'));
  try {
    seedDownloaded(outDir, VID);
    const svc = svcWithProbe(1080);
    assert.equal(await svc._qualityVariantForDownload(
      { kind: 'video', url: WATCH, requestedHeight: 1080 }, outDir), 0, 'same quality');
    assert.equal(await svc._qualityVariantForDownload(
      { kind: 'video', url: WATCH, requestedHeight: 2160 }, outDir), 2160,
      'round 22: a higher request is a variant too, never an overwrite');
    assert.equal(await svc._qualityVariantForDownload(
      { kind: 'video', url: WATCH }, outDir), 0, 'no height asked');
    assert.equal(await svc._qualityVariantForDownload(
      { kind: 'audio', url: WATCH, requestedHeight: 144 }, outDir), 0, 'audio has no height');
    const noProbe = svcWithProbe(null);
    assert.equal(await noProbe._qualityVariantForDownload(
      { kind: 'video', url: WATCH, requestedHeight: 144 }, outDir), 0, 'probe unavailable');
    const noVideoStream = svcWithProbe(0);
    assert.equal(await noVideoStream._qualityVariantForDownload(
      { kind: 'video', url: WATCH, requestedHeight: 144 }, outDir), 0, 'file has no video stream');
    assert.equal(await svc._qualityVariantForDownload(
      { kind: 'video', url: WATCH, requestedHeight: 144 },
      path.join(outDir, 'empty')), 0, 'no file on disk');
  } finally { fs.rmSync(outDir, { recursive: true, force: true }); }
});

test('r14 item 2: the playlist height cap feeds the variant check too', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r14-lowq-'));
  try {
    seedDownloaded(outDir, VID);
    const svc = svcWithProbe(1080);
    assert.equal(await svc._qualityVariantForDownload(
      { kind: 'video', url: WATCH, maxHeight: 720 }, outDir), 720);
    assert.equal(await svc._qualityVariantForDownload(
      { kind: 'video', url: WATCH, maxHeight: 1080 }, outDir), 0, 'cap equals the file');
  } finally { fs.rmSync(outDir, { recursive: true, force: true }); }
});

test('r14 item 2: _downloadArgs tags only the variant run', () => {
  const svc = makeSvc();
  const job = {
    url: WATCH, title: 'Me at the zoo', kind: 'video',
    formatId: 'best', outDir: path.join('C:', 'dl', 'YouTube'),
  };
  const variant = svc._downloadArgs(job, '', false, null, null, false, false, false, false, 144);
  const i = variant.indexOf('-o');
  assert.ok(i >= 0, 'an -o template is present');
  assert.equal(variant[i + 1],
    path.join(job.outDir, '%(title)s [%(id)s]', '%(title)s [%(id)s] [144p].%(ext)s'));
  assert.ok(!variant.includes('--force-overwrites'), 'a downgrade never force-overwrites');
  const plain = svc._downloadArgs(job, '', false, null, null);
  const j = plain.indexOf('-o');
  assert.equal(plain[j + 1],
    path.join(job.outDir, '%(title)s [%(id)s]', '%(title)s [%(id)s].%(ext)s'),
    'the normal download keeps the plain template');
});

// --- end-to-end runs against a stand-in yt-dlp (same harness as
// the round-13 skip tests): the canned stdout carries the seeded
// paths, so the verifier judges real files on disk.

function installFakeYtDlp(vendorDir, stdoutLines, argsFile, writeFile, writeSize) {
  const dir = path.join(vendorDir, 'yt-dlp');
  fs.mkdirSync(dir, { recursive: true });
  const fake = path.join(dir, 'yt-dlp.exe');
  const script = '#!/bin/sh\n'
    + `echo "$@" >> ${JSON.stringify(argsFile)}\n`
    + stdoutLines.map((l) => `printf '%s\\n' ${JSON.stringify(l)}`).join('\n')
    + (writeFile ? `\ntruncate -s ${writeSize} ${JSON.stringify(writeFile)}\n` : '')
    + '\nexit 0\n';
  fs.writeFileSync(fake, script, { mode: 0o755 });
  return fake;
}

function waitForDone(svc, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('no done event within timeout')), timeoutMs);
    const onEv = (e) => {
      if (!e) return;
      if (e.type === 'done') { clearTimeout(timer); svc.off('event', onEv); resolve(e); }
      if (e.type === 'error') { clearTimeout(timer); svc.off('event', onEv); reject(new Error(`unexpected error event: ${e.message}`)); }
    };
    svc.on('event', onEv);
  });
}

function makeJob(outDir, extra = {}) {
  return {
    id: `r14-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    url: WATCH, title: 'Me at the zoo', kind: 'video',
    formatId: 'best', outDir, subsMode: 'disabled', thumbMode: 'separate',
    sourceId: VID, ...extra,
  };
}

// The main run's argv is the fake's first line (subsMode disabled,
// so no subtitle pass follows it).
function mainArgv(argsFile) {
  return fs.readFileSync(argsFile, 'utf8').split('\n')[0];
}

test('r14 item 2: a 144p request over a 1080p file downloads the [144p] file', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r14-lowq-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r14-vendor-'));
  try {
    const { folder, file } = seedDownloaded(outDir, VID);
    // The variant file, already sized to the run's own report, so
    // the verifier judges a complete file (the stand-in prints
    // progress but writes nothing itself).
    const variant = path.join(folder, `Me at the zoo [${VID}] [144p].mp4`);
    fs.writeFileSync(variant, Buffer.alloc(23040, 0));
    const argsFile = path.join(outDir, 'argv.txt');
    installFakeYtDlp(vendor, [
      `[download] Destination: ${variant}`,
      '[download] 100% of  22.50KiB at    1.00MiB/s ETA 00:00',
    ], argsFile);
    const svc = new YtdlpService(vendor, { jsRuntime: '' });
    svc._probeMedia = async () => ({ streams: 1, duration: 19, hasVideo: true, hasAudio: true, height: 1080 });
    const doneP = waitForDone(svc);
    svc.download(makeJob(outDir, { requestedHeight: 144 }));
    const ev = await doneP;
    assert.equal(ev.skipped, false, 'the variant is a real download, not a skip');
    const argv = mainArgv(argsFile);
    assert.ok(argv.includes('[144p]'), 'the output template carries the variant tag');
    assert.ok(!argv.includes('--force-overwrites'), 'the 1080p file is never overwritten');
    assert.ok(argv.includes('--write-thumbnail'), 'a fresh variant file gets its thumbnail');
    assert.equal(fs.statSync(file).size, 1024, 'the original file is untouched');
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});

test('r14 item 2: same-quality re-download still skips (round-12 law, end to end)', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r14-lowq-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r14-vendor-'));
  try {
    const { file } = seedDownloaded(outDir, VID);
    const argsFile = path.join(outDir, 'argv.txt');
    installFakeYtDlp(vendor, [
      `[download] Destination: ${file}`,
      `[download] ${file} has already been downloaded`,
    ], argsFile);
    const svc = new YtdlpService(vendor, { jsRuntime: '' });
    svc._probeMedia = async () => ({ streams: 1, duration: 19, hasVideo: true, hasAudio: true, height: 1080 });
    const doneP = waitForDone(svc);
    svc.download(makeJob(outDir, { requestedHeight: 1080 }));
    const ev = await doneP;
    assert.equal(ev.skipped, true, '0 bytes move for the same quality');
    const argv = mainArgv(argsFile);
    assert.ok(!argv.includes('[144p]'), 'no variant tag on a skip');
    assert.ok(!argv.includes('--force-overwrites'), 'no overwrite on a skip');
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});

test('r14 item 2: higher-quality re-download still downloads, now as a tagged variant (round-22 law, end to end)', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r14-lowq-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r14-vendor-'));
  try {
    const { folder, file } = seedDownloaded(outDir, VID);
    // The old base, sized to the run's own report - it must stay
    // exactly this size: the upgrade never touches it anymore.
    fs.writeFileSync(file, Buffer.alloc(23040, 0));
    const argsFile = path.join(outDir, 'argv.txt');
    // Round 22: the upgrade targets the [1080p] variant name, so
    // the stand-in prints that destination and writes the fresh
    // file there (it prints progress but writes nothing itself) -
    // the verifier judges a complete file at the destination.
    const variant = path.join(folder, `Me at the zoo [${VID}] [1080p].mp4`);
    installFakeYtDlp(vendor, [
      `[download] Destination: ${variant}`,
      '[download] 100% of  22.50KiB at    1.00MiB/s ETA 00:00',
    ], argsFile, variant, 23040);
    const svc = new YtdlpService(vendor, { jsRuntime: '' });
    svc._probeMedia = async () => ({ streams: 1, duration: 19, hasVideo: true, hasAudio: true, height: 144 });
    const doneP = waitForDone(svc);
    svc.download(makeJob(outDir, { requestedHeight: 1080 }));
    const ev = await doneP;
    assert.equal(ev.skipped, false, 'the higher-quality run really downloads');
    const argv = mainArgv(argsFile);
    assert.ok(!argv.includes('--force-overwrites'),
      'round 22: nothing is ever overwritten, so no force flag is needed');
    assert.ok(argv.includes('[1080p]'), 'the upgrade lands as its own tagged file');
    assert.equal(fs.statSync(file).size, 23040, 'the old 144p base file is untouched');
    assert.equal(fs.statSync(variant).size, 23040, 'the [1080p] file is the fresh download');
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});

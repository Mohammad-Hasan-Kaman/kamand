'use strict';
/**
 * Round 13, item 2 tests (v6.1.13): a skipped re-download must
 * not toast "download finished", and its thumbnail mtime must
 * not move.
 *
 * The engine already knew the run was a skip (the "has already
 * been downloaded" line) but the done event carried no trace of
 * it, so the queue toasted every finish the same. And the
 * thumbnail was rewritten on every run: verified against the
 * vendored yt-dlp, --write-thumbnail deletes the existing
 * thumbnail and writes it again even when the media is skipped
 * (run 2 rewrote the .webp while the .mp4 kept its mtime).
 *
 * The fake-binary tests below run the real download() against a
 * stand-in yt-dlp that prints canned stdout: a skipped run
 * (media already line + a re-fetched thumbnail) must resolve
 * done with skipped:true and must NOT pass --write-thumbnail
 * when the sidecar is already there; a fresh run must resolve
 * skipped:false and must keep the flag.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { YtdlpService } = require('../src/yt');
const i18n = require('../src/i18n');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const app = read('renderer/app.js');

const WATCH = 'https://www.youtube.com/watch?v=jNQXAC9IVRw';
const VID = 'jNQXAC9IVRw';

// A downloads dir holding one earlier download: the content
// folder the outtmpl produces, with the landed media file in it.
function seedDownloaded(outDir, withThumb) {
  const folder = path.join(outDir, `Me at the zoo [${VID}]`);
  fs.mkdirSync(folder, { recursive: true });
  const media = path.join(folder, `Me at the zoo [${VID}].mp4`);
  fs.writeFileSync(media, Buffer.alloc(23040, 0));
  let thumb = '';
  if (withThumb) {
    thumb = path.join(folder, `Me at the zoo [${VID}].webp`);
    fs.writeFileSync(thumb, Buffer.alloc(23040, 0));
  }
  return { folder, media, thumb };
}

// A stand-in yt-dlp: records its argv, prints the canned stdout
// lines, exits 0. The canned lines carry the seeded paths, so
// the verifier judges real files on disk.
function installFakeYtDlp(vendorDir, stdoutLines, argsFile) {
  const dir = path.join(vendorDir, 'yt-dlp');
  fs.mkdirSync(dir, { recursive: true });
  const fake = path.join(dir, 'yt-dlp.exe');
  const script = '#!/bin/sh\n'
    + `echo "$@" > ${JSON.stringify(argsFile)}\n`
    + stdoutLines.map((l) => `printf '%s\\n' ${JSON.stringify(l)}`).join('\n')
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
    id: `r13-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    url: WATCH, title: 'Me at the zoo', kind: 'video',
    formatId: 'best', outDir, subsMode: 'disabled', thumbMode: 'separate',
    sourceId: VID, ...extra,
  };
}

test('r13 item 2: a skipped run reports skipped:true and drops --write-thumbnail', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r13-skip-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r13-vendor-'));
  try {
    const { media, thumb } = seedDownloaded(outDir, true);
    const argsFile = path.join(outDir, 'argv.txt');
    installFakeYtDlp(vendor, [
      `[download] Destination: ${media}`,
      `[download] ${media} has already been downloaded`,
      `[download] Destination: ${thumb}`,
      '[download] 100% of  22.50KiB at    1.00MiB/s ETA 00:00',
    ], argsFile);
    const svc = new YtdlpService(vendor, { jsRuntime: '' });
    const doneP = waitForDone(svc);
    svc.download(makeJob(outDir));
    const ev = await doneP;
    assert.equal(ev.skipped, true, '0 media bytes moved, thumbnail re-fetch alone is not a download');
    const argv = fs.readFileSync(argsFile, 'utf8');
    assert.ok(!argv.includes('--write-thumbnail'),
      'the thumbnail flag is dropped when media + sidecar are already on disk');
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});

test('r13 item 2: a fresh run reports skipped:false and keeps --write-thumbnail', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r13-fresh-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r13-vendor-'));
  try {
    // Media seeded but NO sidecar thumbnail: the flag stays, so
    // the thumbnail is fetched, and the run counts as a download.
    const { media } = seedDownloaded(outDir, false);
    const thumb = path.join(outDir, `Me at the zoo [${VID}]`, `Me at the zoo [${VID}].webp`);
    const argsFile = path.join(outDir, 'argv.txt');
    installFakeYtDlp(vendor, [
      `[download] Destination: ${media}`,
      '[download] 100% of  22.50KiB at    1.00MiB/s ETA 00:00',
      `[download] Destination: ${thumb}`,
      '[download] 100% of  22.50KiB at    1.00MiB/s ETA 00:00',
    ], argsFile);
    const svc = new YtdlpService(vendor, { jsRuntime: '' });
    const doneP = waitForDone(svc);
    svc.download(makeJob(outDir));
    const ev = await doneP;
    assert.equal(ev.skipped, false, 'real media bytes moved');
    const argv = fs.readFileSync(argsFile, 'utf8');
    assert.ok(argv.includes('--write-thumbnail'),
      'a missing sidecar keeps the flag so the thumbnail is fetched');
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});

test('r13 item 2: _downloadArgs drops --write-thumbnail only when told to skip', () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: '' });
  const job = {
    url: WATCH, title: 'Me at the zoo', kind: 'video',
    formatId: 'best', outDir: path.join('C:', 'dl', 'YouTube'),
  };
  const skipped = svc._downloadArgs(job, '', false, null, null, false, false, false, true);
  assert.ok(!skipped.includes('--write-thumbnail'), 'flag absent on skip');
  const plain = svc._downloadArgs(job, '', false, null, null);
  assert.ok(plain.includes('--write-thumbnail'), 'flag present by default');
  const forced = svc._downloadArgs(job, '', false, null, null, false, false, true, true);
  assert.ok(!forced.includes('--write-thumbnail'),
    'the 9th flag still drops it even with --force-overwrites (the caller never sets both)');
});

test('r13 item 2: _thumbnailAlreadyOnDisk answers from the files on disk', async () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: '' });
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r13-thumb-'));
  try {
    const job = { kind: 'video', url: WATCH, sourceId: VID };
    assert.equal(await svc._thumbnailAlreadyOnDisk(job, outDir), false, 'no media on disk');
    const { media } = seedDownloaded(outDir, false);
    assert.equal(await svc._thumbnailAlreadyOnDisk(job, outDir), false,
      'media without a sidecar thumbnail');
    // A sidecar in another extension counts too.
    const folder = path.dirname(media);
    fs.writeFileSync(path.join(folder, `Me at the zoo [${VID}].jpg`), Buffer.alloc(100, 0));
    assert.equal(await svc._thumbnailAlreadyOnDisk(job, outDir), true, 'jpg sidecar counts');
    assert.equal(await svc._thumbnailAlreadyOnDisk({ kind: 'audio', url: WATCH, sourceId: VID }, outDir),
      true, 'audio jobs share the check');
    assert.equal(await svc._thumbnailAlreadyOnDisk({ kind: 'image', url: WATCH, sourceId: VID }, outDir),
      false, 'image jobs never skip the thumbnail flag this way');
    assert.equal(await svc._thumbnailAlreadyOnDisk({ kind: 'video', url: 'https://example.com/x' }, outDir),
      false, 'no id, no check');
  } finally { fs.rmSync(outDir, { recursive: true, force: true }); }
});

test('r13 item 2: the renderer toasts the skip instead of "download finished"', () => {
  assert.ok(app.includes('toast(e.skipped ? T.downloadSkipped : T.downloadDone);'),
    'the done handler picks the toast from the event');
  assert.ok(!app.includes('toast(T.downloadDone);\n    persistQueue(); pump(); updateOverall();'),
    'no unconditional download-finished toast remains on the done path');
});

test('r13 item 2: downloadSkipped exists in every language', () => {
  for (const lang of i18n.langs) {
    const dict = i18n.getI18n(lang);
    assert.equal(typeof dict.downloadSkipped, 'string', `${lang}.downloadSkipped missing`);
    assert.ok(dict.downloadSkipped.trim().length > 0, `${lang}.downloadSkipped empty`);
    assert.notEqual(dict.downloadSkipped, dict.downloadDone, `${lang}: skip text must differ from done text`);
  }
  assert.equal(i18n.getI18n('fa').downloadSkipped, 'این فایل از قبل دانلود شده بود؛ چیزی دوباره دانلود نشد');
  assert.equal(i18n.getI18n('en').downloadSkipped, 'Already downloaded, nothing fetched again');
});

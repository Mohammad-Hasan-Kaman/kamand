'use strict';
/**
 * Round 15, item 3 tests (v6.1.15): a repeat quality-variant
 * re-download must not rewrite its thumbnail.
 *
 * Round 13 dropped --write-thumbnail when the media and its
 * sidecar thumbnail were both already on disk, but the probe
 * (_thumbnailAlreadyOnDisk) matched the thumbnail against the
 * stem of the LARGEST media file in the folder - usually the
 * 1080p file - while a variant's thumbnail wears the variant
 * tag (`Title [id] [144p].webp`), so its stem never matched.
 * A repeat 144p re-download therefore kept --write-thumbnail
 * and rewrote the [144p] thumbnail on every run (its mtime
 * moved across two consecutive skips) even though the media
 * itself skipped. Now the probe matches the variant file
 * itself when the run is a variant, and a variant file not yet
 * on disk still fetches its thumbnail (the round-14 fresh
 * variant behaviour is unchanged).
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { YtdlpService } = require('../src/yt');

const WATCH = 'https://www.youtube.com/watch?v=jNQXAC9IVRw';
const VID = 'jNQXAC9IVRw';
const OLD_TIME = new Date('2020-01-02T03:04:05Z');

function makeSvc() {
  return new YtdlpService('/nonexistent-vendor-dir');
}

// The content folder with the 1080p file (the largest media,
// so _findByVideoId returns it) plus, per test, a variant file
// and/or thumbnails.
function seed(outDir, { withVariant = false, withVariantThumb = false, withBaseThumb = false } = {}) {
  const folder = path.join(outDir, `Me at the zoo [${VID}]`);
  fs.mkdirSync(folder, { recursive: true });
  const base = path.join(folder, `Me at the zoo [${VID}].mp4`);
  fs.writeFileSync(base, Buffer.alloc(23040, 0));
  let variant = '';
  if (withVariant) {
    variant = path.join(folder, `Me at the zoo [${VID}] [144p].mp4`);
    fs.writeFileSync(variant, Buffer.alloc(1024, 0));
  }
  let variantThumb = '';
  if (withVariantThumb) {
    variantThumb = path.join(folder, `Me at the zoo [${VID}] [144p].webp`);
    fs.writeFileSync(variantThumb, Buffer.alloc(512, 0));
    fs.utimesSync(variantThumb, OLD_TIME, OLD_TIME);
  }
  let baseThumb = '';
  if (withBaseThumb) {
    baseThumb = path.join(folder, `Me at the zoo [${VID}].webp`);
    fs.writeFileSync(baseThumb, Buffer.alloc(512, 0));
  }
  return { folder, base, variant, variantThumb, baseThumb };
}

const job = { kind: 'video', url: WATCH, sourceId: VID };

test('r15 item 3: a variant thumbnail matches the variant file, not the 1080p file', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r15-varthumb-'));
  try {
    seed(outDir, { withVariant: true, withVariantThumb: true });
    const svc = makeSvc();
    assert.equal(await svc._thumbnailAlreadyOnDisk(job, outDir, 144), true,
      'variant media + [144p] sidecar: the thumbnail is already there');
  } finally { fs.rmSync(outDir, { recursive: true, force: true }); }
});

test('r15 item 3: a variant run with only the base thumbnail still fetches', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r15-varthumb-'));
  try {
    seed(outDir, { withVariant: true, withBaseThumb: true });
    const svc = makeSvc();
    assert.equal(await svc._thumbnailAlreadyOnDisk(job, outDir, 144), false,
      'the base .webp is not the [144p] sidecar, so the variant thumbnail is still missing');
  } finally { fs.rmSync(outDir, { recursive: true, force: true }); }
});

test('r15 item 3: a fresh variant (no variant file yet) still fetches its thumbnail', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r15-varthumb-'));
  try {
    seed(outDir, { withBaseThumb: true });
    const svc = makeSvc();
    assert.equal(await svc._thumbnailAlreadyOnDisk(job, outDir, 144), false,
      'no [144p] file on disk yet: the first variant run fetches its thumbnail');
  } finally { fs.rmSync(outDir, { recursive: true, force: true }); }
});

test('r15 item 3: the plain path is unchanged', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r15-varthumb-'));
  try {
    seed(outDir, { withBaseThumb: true });
    const svc = makeSvc();
    assert.equal(await svc._thumbnailAlreadyOnDisk(job, outDir), true,
      'base media + base sidecar still counts');
    assert.equal(await svc._thumbnailAlreadyOnDisk(job, outDir, 0), true,
      'qualityVariant 0 is the plain path');
  } finally { fs.rmSync(outDir, { recursive: true, force: true }); }
  const outDir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'r15-varthumb-'));
  try {
    seed(outDir2, {});
    const svc = makeSvc();
    assert.equal(await svc._thumbnailAlreadyOnDisk(job, outDir2), false,
      'no sidecar at all: the thumbnail is fetched');
  } finally { fs.rmSync(outDir2, { recursive: true, force: true }); }
});

// --- end-to-end run against a stand-in yt-dlp (round-13/14 harness).

function installFakeYtDlp(vendorDir, stdoutLines, argsFile) {
  const dir = path.join(vendorDir, 'yt-dlp');
  fs.mkdirSync(dir, { recursive: true });
  const fake = path.join(dir, 'yt-dlp.exe');
  const script = '#!/bin/sh\n'
    + `echo "$@" >> ${JSON.stringify(argsFile)}\n`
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
    id: `r15-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    url: WATCH, title: 'Me at the zoo', kind: 'video',
    formatId: 'best', outDir, subsMode: 'disabled', thumbMode: 'separate',
    sourceId: VID, ...extra,
  };
}

function mainArgv(argsFile) {
  return fs.readFileSync(argsFile, 'utf8').split('\n')[0];
}

test('r15 item 3: a repeat 144p re-download drops --write-thumbnail and leaves the sidecar alone', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r15-varthumb-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r15-vendor-'));
  try {
    const { variant, variantThumb } = seed(outDir, { withVariant: true, withVariantThumb: true });
    const before = fs.statSync(variantThumb).mtimeMs;
    const argsFile = path.join(outDir, 'argv.txt');
    installFakeYtDlp(vendor, [
      `[download] Destination: ${variant}`,
      `[download] ${variant} has already been downloaded`,
    ], argsFile);
    const svc = new YtdlpService(vendor, { jsRuntime: '' });
    svc._probeMedia = async () => ({ streams: 1, duration: 19, hasVideo: true, hasAudio: true, height: 1080 });
    const doneP = waitForDone(svc);
    svc.download(makeJob(outDir, { requestedHeight: 144 }));
    const ev = await doneP;
    assert.equal(ev.skipped, true, 'the variant media skips, as before');
    const argv = mainArgv(argsFile);
    assert.ok(argv.includes('[144p]'), 'the run still targets the variant file');
    assert.ok(!argv.includes('--write-thumbnail'),
      'the variant thumbnail is not rewritten on a skipped repeat run');
    assert.equal(fs.statSync(variantThumb).mtimeMs, before,
      'the [144p] sidecar mtime does not move');
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});

test('r15 item 3: a fresh variant run still fetches its thumbnail', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r15-varthumb-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r15-vendor-'));
  try {
    const { folder } = seed(outDir, { withBaseThumb: true });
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
    assert.equal(ev.skipped, false, 'the first variant run really downloads');
    assert.ok(mainArgv(argsFile).includes('--write-thumbnail'),
      'a fresh variant file gets its thumbnail');
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});

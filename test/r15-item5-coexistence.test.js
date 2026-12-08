'use strict';
/**
 * Round 15, item 5 tests (v6.1.15): quality coexistence, tests
 * only - no behaviour change.
 *
 * The owner's decision (2026-12-08): both versions of one video
 * live side by side; asking for the lower quality never deletes
 * the better file, and asking for the better quality again never
 * deletes the lower file. These tests pin that decision so a
 * later round cannot regress it: a 144p request over a 1080p
 * file lands in its own [144p] file with the 1080p file
 * byte- and mtime-identical, and a 1080p request with both
 * files on disk returns the original file (a skip, not an
 * overwrite) with the [144p] file untouched.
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

function svcWithProbe(height) {
  const svc = makeSvc();
  svc._probeMedia = async () => ({ streams: 1, duration: 19, hasVideo: true, hasAudio: true, height });
  return svc;
}

// Both files on disk, each with a fixed old mtime so any touch
// by the run is visible.
function seedBoth(outDir) {
  const folder = path.join(outDir, `Me at the zoo [${VID}]`);
  fs.mkdirSync(folder, { recursive: true });
  const high = path.join(folder, `Me at the zoo [${VID}].mp4`);
  fs.writeFileSync(high, Buffer.alloc(23040, 0));
  const low = path.join(folder, `Me at the zoo [${VID}] [144p].mp4`);
  fs.writeFileSync(low, Buffer.alloc(1024, 0));
  fs.utimesSync(high, OLD_TIME, OLD_TIME);
  fs.utimesSync(low, OLD_TIME, OLD_TIME);
  return { folder, high, low };
}

function statOf(p) {
  const s = fs.statSync(p);
  return { size: s.size, mtimeMs: s.mtimeMs };
}

test('r15 item 5: with both files present, the checks still point at the right one', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r15-coex-'));
  try {
    seedBoth(outDir);
    const svc = svcWithProbe(1080);
    assert.equal(await svc._qualityVariantForDownload(
      { kind: 'video', url: WATCH, requestedHeight: 144 }, outDir), 144,
      'a 144p ask over the 1080p file is still a variant, even with a [144p] file already there');
    assert.equal(await svc._qualityVariantForDownload(
      { kind: 'video', url: WATCH, requestedHeight: 1080 }, outDir), 0,
      'a 1080p ask over the 1080p file is the same quality, so it skips');
    assert.equal(await svc._qualityVariantForDownload(
      { kind: 'video', url: WATCH, requestedHeight: 144 }, outDir), 144,
      'a 144p ask is a variant, never an overwrite');
  } finally { fs.rmSync(outDir, { recursive: true, force: true }); }
});

// --- end-to-end runs against a stand-in yt-dlp (round-13/14 harness).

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

test('r15 item 5: a 144p request over a 1080p file leaves the 1080p file untouched', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r15-coex-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r15-vendor-'));
  try {
    const folder = path.join(outDir, `Me at the zoo [${VID}]`);
    fs.mkdirSync(folder, { recursive: true });
    const high = path.join(folder, `Me at the zoo [${VID}].mp4`);
    fs.writeFileSync(high, Buffer.alloc(1024, 0));
    fs.utimesSync(high, OLD_TIME, OLD_TIME);
    const before = statOf(high);
    // The variant file, already sized to the run's own report,
    // so the verifier judges a complete file (the stand-in
    // prints progress but writes nothing itself).
    const low = path.join(folder, `Me at the zoo [${VID}] [144p].mp4`);
    fs.writeFileSync(low, Buffer.alloc(23040, 0));
    const argsFile = path.join(outDir, 'argv.txt');
    installFakeYtDlp(vendor, [
      `[download] Destination: ${low}`,
      '[download] 100% of  22.50KiB at    1.00MiB/s ETA 00:00',
    ], argsFile);
    const svc = new YtdlpService(vendor, { jsRuntime: '' });
    svc._probeMedia = async () => ({ streams: 1, duration: 19, hasVideo: true, hasAudio: true, height: 1080 });
    const doneP = waitForDone(svc);
    svc.download(makeJob(outDir, { requestedHeight: 144 }));
    const ev = await doneP;
    assert.equal(ev.skipped, false, 'the variant is a real download, not a skip');
    const argv = mainArgv(argsFile);
    assert.ok(argv.includes('[144p]'), 'the run targets the distinct variant file');
    assert.ok(!argv.includes('--force-overwrites'), 'the better file is never overwritten');
    assert.deepEqual(statOf(high), before, 'the 1080p file is byte- and mtime-identical');
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});

test('r15 item 5: a 1080p request with both files present returns the original, keeps the variant', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r15-coex-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r15-vendor-'));
  try {
    const { high, low } = seedBoth(outDir);
    const beforeHigh = statOf(high);
    const beforeLow = statOf(low);
    const argsFile = path.join(outDir, 'argv.txt');
    installFakeYtDlp(vendor, [
      `[download] Destination: ${high}`,
      `[download] ${high} has already been downloaded`,
    ], argsFile);
    const svc = new YtdlpService(vendor, { jsRuntime: '' });
    svc._probeMedia = async () => ({ streams: 1, duration: 19, hasVideo: true, hasAudio: true, height: 1080 });
    const doneP = waitForDone(svc);
    svc.download(makeJob(outDir, { requestedHeight: 1080 }));
    const ev = await doneP;
    assert.equal(ev.skipped, true, 'the 1080p file is already there: a skip, not a re-fetch');
    const argv = mainArgv(argsFile);
    assert.ok(!argv.includes('[144p]'), 'no variant tag on the plain request');
    assert.ok(!argv.includes('--force-overwrites'), 'no overwrite when the good file is already there');
    assert.deepEqual(statOf(high), beforeHigh, 'the 1080p file is untouched');
    assert.deepEqual(statOf(low), beforeLow, 'the [144p] file is untouched');
    assert.ok(fs.existsSync(low), 'the lower file still exists next to the better one');
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});

test('r15 item 5: a repeat 144p request with both files present skips and keeps both', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r15-coex-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r15-vendor-'));
  try {
    const { high, low } = seedBoth(outDir);
    const beforeHigh = statOf(high);
    const beforeLow = statOf(low);
    const argsFile = path.join(outDir, 'argv.txt');
    installFakeYtDlp(vendor, [
      `[download] Destination: ${low}`,
      `[download] ${low} has already been downloaded`,
    ], argsFile);
    const svc = new YtdlpService(vendor, { jsRuntime: '' });
    svc._probeMedia = async () => ({ streams: 1, duration: 19, hasVideo: true, hasAudio: true, height: 1080 });
    const doneP = waitForDone(svc);
    svc.download(makeJob(outDir, { requestedHeight: 144 }));
    const ev = await doneP;
    assert.equal(ev.skipped, true, 'the [144p] file is already there: a skip');
    assert.ok(mainArgv(argsFile).includes('[144p]'), 'the run still targets the variant file');
    assert.deepEqual(statOf(high), beforeHigh, 'the 1080p file is untouched');
    assert.deepEqual(statOf(low), beforeLow, 'the [144p] file is untouched');
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});

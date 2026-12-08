'use strict';
/**
 * Round 18, item 1 tests (v6.1.18): the old base file was
 * preserved as a variant before an upgrade overwrote it.
 *
 * The owner's coexistence decision (2026-12-08) says a
 * lower-quality file is never deleted when a higher quality
 * is asked for - but round 12's force-overwrite only
 * protected variant files. The BASE file itself was rewritten
 * in place: in the round-17 human test the only 144p copy of
 * Rick Astley (5,604,892 bytes) died when 1080p was asked for
 * and the 1080p file landed in the same base name, with no
 * [1080p] file ever created. The round-18 fix moved the old
 * base aside to `Title [id] [144p].mp4` before the run, so the
 * upgrade landed in the base name and both files survived.
 *
 * Round 22, N11 superseded the preserve move: it bailed
 * whenever a variant of that quality already existed, so the
 * round-21 human test watched a 2160p download destroy the
 * 1080p base anyway. The upgrade itself now lands as its own
 * tagged file (`Title [id] [1080p].mp4`), and the base file is
 * never touched at all - there is nothing left to preserve.
 * The tests below assert the unified _qualityVariantForDownload
 * decision (and the end-to-end upgrade) instead of the removed
 * _preserveBaseBeforeUpgrade move.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { YtdlpService } = require('../src/yt');

const WATCH = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
const VID = 'dQw4w9WgXcQ';
const OLD_TIME = new Date('2020-01-02T03:04:05Z');
const OLD_SIZE = 5604892; // the round-17 144p file, byte for byte
const NEW_SIZE = 84460019; // the round-17 1080p file

function makeSvc() {
  return new YtdlpService('/nonexistent-vendor-dir');
}

function seedBase(outDir, title = 'Rick Astley') {
  const folder = path.join(outDir, `${title} [${VID}]`);
  fs.mkdirSync(folder, { recursive: true });
  const base = path.join(folder, `${title} [${VID}].mp4`);
  fs.writeFileSync(base, Buffer.alloc(OLD_SIZE, 0));
  fs.utimesSync(base, OLD_TIME, OLD_TIME);
  return { folder, base };
}

function statOf(p) {
  const s = fs.statSync(p);
  return { size: s.size, mtimeMs: s.mtimeMs };
}

function sharedFor(existing, have, want) {
  return { existing, probe: { height: have }, want };
}

test('r18 item 1: an upgrade is a variant now - the old base is never moved or touched', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r18-preserve-'));
  try {
    const { folder, base } = seedBase(outDir);
    const before = statOf(base);
    const svc = makeSvc();
    assert.equal(await svc._qualityVariantForDownload(
      { kind: 'video', url: WATCH, requestedHeight: 1080 }, outDir,
      sharedFor(base, 144, 1080)), 1080,
      'the upgrade lands as its own [1080p] file');
    assert.deepEqual(statOf(base), before, 'the old file survives byte- and mtime-identical');
    assert.equal(fs.existsSync(path.join(folder, `Rick Astley [${VID}] [144p].mp4`)), false,
      'round 22: no preserve move renames the base anymore');
  } finally { fs.rmSync(outDir, { recursive: true, force: true }); }
});

test('r18 item 1: no variant when there is no quality difference, no probe, or no video kind', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r18-preserve-'));
  try {
    const { base } = seedBase(outDir);
    const before = statOf(base);
    const svc = makeSvc();
    // Same quality: no variant, the run skips as before.
    assert.equal(await svc._qualityVariantForDownload(
      { kind: 'video', url: WATCH, requestedHeight: 144 }, outDir,
      sharedFor(base, 144, 144)), 0);
    // Same quality again (the old downgrade case read have==want
    // here): still no variant.
    assert.equal(await svc._qualityVariantForDownload(
      { kind: 'video', url: WATCH, requestedHeight: 1080 }, outDir,
      sharedFor(base, 1080, 1080)), 0);
    // No probe at all (non-YouTube URL, no sourceId): doubt means no variant.
    assert.equal(await svc._qualityVariantForDownload(
      { kind: 'video', url: 'https://example.com/v/1', requestedHeight: 1080 }, outDir, null), 0);
    // Audio jobs have no height, so they never take a variant.
    assert.equal(await svc._qualityVariantForDownload(
      { kind: 'audio', url: WATCH, requestedHeight: 1080 }, outDir,
      sharedFor(base, 144, 1080)), 0);
    assert.deepEqual(statOf(base), before, 'the base file is untouched in every no-variant case');
  } finally { fs.rmSync(outDir, { recursive: true, force: true }); }
});

test('r18 item 1: a file that already wears a quality tag is left alone', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r18-preserve-'));
  try {
    const folder = path.join(outDir, `Rick Astley [${VID}]`);
    fs.mkdirSync(folder, { recursive: true });
    const variant = path.join(folder, `Rick Astley [${VID}] [1080p].mp4`);
    fs.writeFileSync(variant, Buffer.alloc(OLD_SIZE, 0));
    fs.utimesSync(variant, OLD_TIME, OLD_TIME);
    const before = statOf(variant);
    const svc = makeSvc();
    // The 2160p ask lands as its own [2160p] file - the [1080p]
    // file is never moved, renamed, or double-tagged.
    assert.equal(await svc._qualityVariantForDownload(
      { kind: 'video', url: WATCH, requestedHeight: 2160 }, outDir,
      sharedFor(variant, 1080, 2160)), 2160);
    assert.deepEqual(statOf(variant), before, 'the variant file is untouched');
    assert.equal(fs.existsSync(path.join(folder, `Rick Astley [${VID}] [1080p] [1080p].mp4`)), false,
      'no double-tagged file is created');
  } finally { fs.rmSync(outDir, { recursive: true, force: true }); }
});

test('r18 item 1: a variant of that quality already on disk is never overwritten (round-22: the old preserve bail)', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r18-preserve-'));
  try {
    const { folder, base } = seedBase(outDir);
    const kept = path.join(folder, `Rick Astley [${VID}] [144p].mp4`);
    fs.writeFileSync(kept, Buffer.alloc(1234, 0));
    fs.utimesSync(kept, OLD_TIME, OLD_TIME);
    const beforeBase = statOf(base);
    const beforeKept = statOf(kept);
    const svc = makeSvc();
    // The round-18 preserve move bailed here - the [144p] file
    // already existed - and the upgrade then overwrote the base
    // in place (the round-21 N11 report). The round-22 upgrade
    // lands as [1080p] instead, so both files stay put.
    assert.equal(await svc._qualityVariantForDownload(
      { kind: 'video', url: WATCH, requestedHeight: 1080 }, outDir,
      sharedFor(base, 144, 1080)), 1080,
      'the upgrade is a variant even when a [144p] file already exists');
    assert.deepEqual(statOf(base), beforeBase, 'the base file is untouched');
    assert.deepEqual(statOf(kept), beforeKept, 'the kept variant is untouched');
  } finally { fs.rmSync(outDir, { recursive: true, force: true }); }
});

// --- end-to-end run against a stand-in yt-dlp (round-13/14/15 harness).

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
    id: `r18-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    url: WATCH, title: 'Rick Astley', kind: 'video',
    formatId: 'best', outDir, subsMode: 'disabled', thumbMode: 'separate',
    sourceId: VID, ...extra,
  };
}

function mainArgv(argsFile) {
  return fs.readFileSync(argsFile, 'utf8').split('\n')[0];
}

test('r18 item 1: a 144p -> 1080p upgrade keeps both files, and needs no force flag', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r18-preserve-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r18-vendor-'));
  try {
    const { folder, base } = seedBase(outDir);
    const before = statOf(base);
    const variant = path.join(folder, `Rick Astley [${VID}] [1080p].mp4`);
    const argsFile = path.join(outDir, 'argv.txt');
    // Round 22: the upgrade targets the [1080p] variant name, so
    // the stand-in prints that destination and writes the fresh
    // file there - the verifier judges a complete file at the
    // destination.
    installFakeYtDlp(vendor, [
      `[download] Destination: ${variant}`,
      '[download] 100% of  80.55MiB at    1.00MiB/s ETA 00:00',
    ], argsFile, variant, NEW_SIZE);
    const svc = new YtdlpService(vendor, { jsRuntime: '' });
    // The probe reads the height off the file on disk: the small
    // old base probes 144p, the fresh large file probes 1080p.
    svc._probeMedia = async (file) => {
      const size = fs.statSync(file).size;
      return { streams: 1, duration: 19, hasVideo: true, hasAudio: true, height: size > 6000000 ? 1080 : 144 };
    };
    const doneP = waitForDone(svc);
    svc.download(makeJob(outDir, { requestedHeight: 1080 }));
    const ev = await doneP;
    assert.equal(ev.skipped, false, 'the upgrade is a real download, not a skip');
    const argv = mainArgv(argsFile);
    assert.ok(!argv.includes('--force-overwrites'),
      'nothing is ever overwritten, so no force flag is needed');
    assert.ok(argv.includes('[1080p]'), 'the run targets the tagged variant name');
    assert.equal(fs.statSync(variant).size, NEW_SIZE, 'the [1080p] file is the fresh download');
    assert.deepEqual(statOf(base), before, 'the old 144p file is byte- and mtime-identical');
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});

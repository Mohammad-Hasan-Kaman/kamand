'use strict';
/**
 * Round 25, E1 tests: a re-add of a TAGGED quality variant
 * ('Title [id] [720p].mp4') must not re-fetch subtitles.
 * The subtitle pass writes the plain stem
 * ('Title [id].en.srt'), but the skip shortcut used to look
 * only for 'Title [id] [720p].en.srt' and spawned a fresh
 * fetch on every re-add for a .srt already on disk.
 *
 * The probe is stubbed, as in r16 item 2: the real ffprobe
 * is not bundled on the VM, so _probeMedia would resolve
 * null and the shortcut could never trigger here.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { YtdlpService } = require('../src/yt');

const WATCH = 'https://www.youtube.com/watch?v=jNQXAC9IVRw';
const VID = 'jNQXAC9IVRw';
const HEIGHT = 720;

function seedTaggedVariant(outDir, { thumb = true, plainSrt = false, taggedSrt = false, subLang = 'en' } = {}) {
  const folder = path.join(outDir, `Me at the zoo [${VID}]`);
  fs.mkdirSync(folder, { recursive: true });
  const media = path.join(folder, `Me at the zoo [${VID}] [${HEIGHT}p].mp4`);
  fs.writeFileSync(media, Buffer.alloc(23040, 0));
  let thumbPath = '';
  if (thumb) {
    thumbPath = path.join(folder, `Me at the zoo [${VID}].webp`);
    fs.writeFileSync(thumbPath, Buffer.alloc(23040, 0));
  }
  let plainSrtPath = '';
  if (plainSrt) {
    plainSrtPath = path.join(folder, `Me at the zoo [${VID}].${subLang}.srt`);
    fs.writeFileSync(plainSrtPath, '1\n00:00:00,000 --> 00:00:01,000\nhello\n');
  }
  let taggedSrtPath = '';
  if (taggedSrt) {
    taggedSrtPath = path.join(folder, `Me at the zoo [${VID}] [${HEIGHT}p].${subLang}.srt`);
    fs.writeFileSync(taggedSrtPath, '1\n00:00:00,000 --> 00:00:01,000\nhello\n');
  }
  return { folder, media, thumb: thumbPath, plainSrt: plainSrtPath, taggedSrt: taggedSrtPath };
}

// A stand-in yt-dlp: appends one line per spawn to countFile,
// records the last argv, prints the canned stdout lines,
// exits 0.
function installCountingFake(vendorDir, stdoutLines, countFile, argsFile) {
  const dir = path.join(vendorDir, 'yt-dlp');
  fs.mkdirSync(dir, { recursive: true });
  const fake = path.join(dir, 'yt-dlp.exe');
  const script = '#!/bin/sh\n'
    + `echo x >> ${JSON.stringify(countFile)}\n`
    + `echo "$@" > ${JSON.stringify(argsFile)}\n`
    + stdoutLines.map((l) => `printf '%s\\n' ${JSON.stringify(l)}`).join('\n')
    + '\nexit 0\n';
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

function makeJob(outDir, extra = {}) {
  return {
    id: `r25e1-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    url: WATCH, title: 'Me at the zoo', kind: 'video',
    formatId: 'best', outDir, subsMode: 'disabled', thumbMode: 'separate',
    sourceId: VID, requestedHeight: HEIGHT, duration: 19, ...extra,
  };
}

function makeSvc(vendor, probe) {
  const svc = new YtdlpService(vendor, { jsRuntime: '' });
  svc._probeMedia = async () => ({ ...probe });
  return svc;
}

function subJob(outDir) {
  return makeJob(outDir, { subsMode: 'separate', subLang: 'en', subLangs: ['en'] });
}

test('r25 E1: tagged variant + plain-stem .srt spawns nothing and reports skipped', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r25e1-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r25e1-vendor-'));
  try {
    const { media } = seedTaggedVariant(outDir, { thumb: true, plainSrt: true });
    const countFile = path.join(outDir, 'spawns.txt');
    const argsFile = path.join(outDir, 'argv.txt');
    installCountingFake(vendor, [], countFile, argsFile);
    const svc = makeSvc(vendor, { streams: 1, duration: 19, hasVideo: true, hasAudio: true, height: HEIGHT });
    const events = collectEvents(svc);
    const t0 = Date.now();
    const id = await svc.download(subJob(outDir));
    assert.equal(spawnCount(countFile), 0, 'no yt-dlp spawn at all: the plain-stem .srt counts');
    const done = events.find((e) => e.type === 'done');
    assert.ok(done, 'a done event was sent');
    assert.equal(done.skipped, true, 'the shortcut reports skipped');
    assert.equal(done.dir, path.dirname(media), 'the done dir is the file folder');
    assert.ok(Date.now() - t0 < 10000, `the shortcut verdict took ${Date.now() - t0} ms`);
    assert.ok(!svc._ctls.has(id), 'the job controller is released like the close handler does');
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});

test('r25 E1: tagged variant + tagged-stem .srt also spawns nothing', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r25e1-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r25e1-vendor-'));
  try {
    seedTaggedVariant(outDir, { thumb: true, taggedSrt: true });
    const countFile = path.join(outDir, 'spawns.txt');
    const argsFile = path.join(outDir, 'argv.txt');
    installCountingFake(vendor, [], countFile, argsFile);
    const svc = makeSvc(vendor, { streams: 1, duration: 19, hasVideo: true, hasAudio: true, height: HEIGHT });
    const events = collectEvents(svc);
    await svc.download(subJob(outDir));
    assert.equal(spawnCount(countFile), 0, 'no yt-dlp spawn: the tagged-stem .srt counts too');
    const done = events.find((e) => e.type === 'done');
    assert.ok(done, 'a done event was sent');
    assert.equal(done.skipped, true, 'the shortcut reports skipped');
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});

test('r25 E1: tagged variant + no .srt at all runs only the subtitle pass', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r25e1-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r25e1-vendor-'));
  try {
    seedTaggedVariant(outDir, { thumb: true });
    const countFile = path.join(outDir, 'spawns.txt');
    const argsFile = path.join(outDir, 'argv.txt');
    installCountingFake(vendor, [], countFile, argsFile);
    const svc = makeSvc(vendor, { streams: 1, duration: 19, hasVideo: true, hasAudio: true, height: HEIGHT });
    const events = collectEvents(svc);
    await svc.download(subJob(outDir));
    assert.equal(spawnCount(countFile), 1, 'exactly one spawn: the subtitle pass, no media run');
    const argv = fs.readFileSync(argsFile, 'utf8');
    assert.ok(argv.includes('--skip-download'), 'the one spawn is the subtitle pass');
    assert.ok(argv.includes('--sub-langs'), 'the subtitle pass carries the language');
    const done = events.find((e) => e.type === 'done');
    assert.ok(done, 'a done event was sent after the subtitle pass');
    assert.equal(done.skipped, true, 'the shortcut still reports skipped');
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});

test('r25 E1: the shortcut checks the plain stem beside a tagged variant', () => {
  const ytSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'yt.js'), 'utf8').replace(/\r\n/g, '\n');
  assert.ok(ytSrc.includes("const plainStem = stem.replace(/ \\[\\d+p\\]$/, '')"),
    'the shortcut strips the variant tag to find the plain stem');
  assert.ok(ytSrc.includes('`${plainStem}.${job.subLang}.srt`'),
    'the subtitle check looks for the plain-stem .srt too');
});

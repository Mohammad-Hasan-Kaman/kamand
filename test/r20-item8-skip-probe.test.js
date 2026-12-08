'use strict';
// Round 20, item 8 (decision #8: the same quality on disk skips,
// it never re-downloads). The probe used to pick the LARGEST media
// file in the folder, so a mislabelled orphan (the 732 MB [360p]
// file that is really 2160p content) hijacked every decision: a
// 1080p request against a true-1080p base file read as a downgrade
// and really downloaded, and a 720p request spawned yt-dlp only
// for it to skip on its own. The probe now takes the variant
// tagged with the asked quality first - a re-request at a quality
// that already exists as a file must see that file, or the skip
// never fires - then the plain base file, then the largest file.
// (Phase-3 correction: the first version of this fix preferred
// the base first, and a Rick 360p re-add read the 2160p base as
// a downgrade and spawned yt-dlp, which then skipped on its own.)
// A tag that lies about its content (the orphan's [360p] tag on
// 2160p content) never answers for its tag: the base decides.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { YtdlpService } = require('../src/yt');

function makeSvc(heights) {
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  // Probe answers from the file name: the test writes files whose
  // real heights are known, no ffprobe needed.
  svc._probeMedia = async (file) => {
    const h = heights[path.basename(file)];
    if (!h) return null;
    return { streams: 1, duration: 100, hasVideo: true, hasAudio: true, height: h };
  };
  return svc;
}

function makeFolder(root, files) {
  // files: [name, size] in the per-video folder T [vid1]
  const dir = path.join(root, 'T [vid1]');
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, size] of files) fs.writeFileSync(path.join(dir, name), Buffer.alloc(size, 7));
  return dir;
}

const jobFor = (want) => ({
  kind: 'video', url: 'https://www.youtube.com/watch?v=vid1',
  title: 'T', sourceId: 'vid1', requestedHeight: want,
});

test('item 8: base file wins over a larger mislabelled orphan', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r20-item8-'));
  try {
    makeFolder(root, [
      ['T [vid1].mp4', 1000], // the true 1080p base
      ['T [vid1] [360p].mp4', 5000], // the orphan: 2160p content, [360p] tag
    ]);
    const svc = makeSvc({ 'T [vid1].mp4': 1080, 'T [vid1] [360p].mp4': 2160 });
    const found = await svc._existingMediaProbe(jobFor(1080), root);
    assert.ok(found, 'a probe result is expected');
    assert.equal(path.basename(found.existing), 'T [vid1].mp4', 'the base file is probed, not the larger orphan');
    assert.equal(found.probe.height, 1080);
    assert.equal(await svc._needsForceOverwrite(jobFor(1080), root, found), false);
    assert.equal(await svc._lowerQualityVariant(jobFor(1080), root, found), 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('item 8: a 720p request finds the real [720p] file, not the orphan', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r20-item8b-'));
  try {
    makeFolder(root, [
      ['T [vid1].mp4', 1000],
      ['T [vid1] [360p].mp4', 5000],
      ['T [vid1] [720p].mp4', 2000],
    ]);
    const svc = makeSvc({
      'T [vid1].mp4': 1080, 'T [vid1] [360p].mp4': 2160, 'T [vid1] [720p].mp4': 720,
    });
    const found = await svc._existingMediaProbe(jobFor(720), root);
    assert.ok(found);
    // The [720p] file already exists at the asked quality, so the
    // probe must see IT - have==want, no variant, the skip fires
    // in the app with no spawn. (The first version of this fix
    // probed the base instead, so the re-add read a downgrade
    // and spawned yt-dlp, which then skipped on its own.)
    assert.equal(path.basename(found.existing), 'T [vid1] [720p].mp4');
    assert.equal(found.probe.height, 720);
    assert.equal(await svc._lowerQualityVariant(jobFor(720), root, found), 0, 'same quality: no variant, skip applies');
    assert.equal(await svc._needsForceOverwrite(jobFor(720), root, found), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('item 8: a lying tag never answers for its tag - the base decides', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r20-item8f-'));
  try {
    makeFolder(root, [
      ['T [vid1].mp4', 1000], // the true 1080p base
      ['T [vid1] [360p].mp4', 5000], // the orphan: 2160p content, [360p] tag
    ]);
    const svc = makeSvc({ 'T [vid1].mp4': 1080, 'T [vid1] [360p].mp4': 2160 });
    const found = await svc._existingMediaProbe(jobFor(360), root);
    assert.ok(found);
    assert.equal(path.basename(found.existing), 'T [vid1].mp4',
      'the orphan claims [360p] but probes 2160p, so the base decides');
    assert.equal(found.probe.height, 1080);
    assert.equal(await svc._lowerQualityVariant(jobFor(360), root, found), 360, 'base 1080p > want 360p: variant');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('item 8: no base file - the exact-tag variant is probed', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r20-item8c-'));
  try {
    makeFolder(root, [
      ['T [vid1] [720p].mp4', 2000],
      ['T [vid1] [360p].mp4', 5000],
    ]);
    const svc = makeSvc({ 'T [vid1] [720p].mp4': 720, 'T [vid1] [360p].mp4': 2160 });
    const found = await svc._existingMediaProbe(jobFor(720), root);
    assert.ok(found);
    assert.equal(path.basename(found.existing), 'T [vid1] [720p].mp4', 'the [720p] variant is probed, not the larger orphan');
    assert.equal(await svc._lowerQualityVariant(jobFor(720), root, found), 0, 'same quality: no variant, skip applies');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('item 8: upgrade and downgrade still decided off the base file', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r20-item8d-'));
  try {
    makeFolder(root, [['T [vid1].mp4', 1000]]);
    const svc = makeSvc({ 'T [vid1].mp4': 144 });
    const up = await svc._existingMediaProbe(jobFor(1080), root);
    assert.equal(await svc._needsForceOverwrite(jobFor(1080), root, up), true, 'base 144p < want 1080p: upgrade');
    const svc2 = makeSvc({ 'T [vid1].mp4': 1080 });
    const down = await svc2._existingMediaProbe(jobFor(144), root);
    assert.equal(await svc2._lowerQualityVariant(jobFor(144), root, down), 144, 'base 1080p > want 144p: variant');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('item 8: an audio-only file sharing the plain stem never answers a video probe', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r20-item8e-'));
  try {
    makeFolder(root, [
      ['T [vid1].m4a', 900],
      ['T [vid1].mp4', 1000],
    ]);
    const svc = makeSvc({ 'T [vid1].m4a': 0, 'T [vid1].mp4': 720 });
    const found = await svc._existingMediaProbe(jobFor(720), root);
    assert.ok(found);
    assert.equal(path.basename(found.existing), 'T [vid1].mp4', 'the video base wins over the audio-only file');
    assert.equal(found.probe.height, 720);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

'use strict';
// Round 25, E3: a file tagged [360p] whose content is really
// 2160p turns a 360p variant download into a false skip. The
// probe plans the 360 variant correctly, but the variant output
// template names exactly the lying file, so yt-dlp says "has
// already been downloaded" and the row reports the 2160p file
// (698.6 MB in the hunt) as "already downloaded" at 360p.
// Fix: before the run spawns, _retitleLyingVariant moves the
// occupant aside under its TRUE height tag ([2160p]), freeing
// the [360p] destination for a real download. The content is
// preserved, never overwritten, and the H2c direction (a 2160p
// request against the same lying file) still skips correctly.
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
  // files: [name, content] in the per-video folder T [vid1]
  const dir = path.join(root, 'T [vid1]');
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, content] of files) {
    fs.writeFileSync(path.join(dir, name), Buffer.isBuffer(content) ? content : Buffer.alloc(content, 7));
  }
  return dir;
}

const jobFor = (want) => ({
  kind: 'video', url: 'https://www.youtube.com/watch?v=vid1',
  title: 'T', sourceId: 'vid1', requestedHeight: want,
});

test('E3: lying [360p] file is retitled to its true [2160p] tag, freeing the variant destination', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r25-e3-'));
  try {
    const dir = makeFolder(root, [['T [vid1] [360p].mp4', Buffer.from('real-2160-content')]]);
    const svc = makeSvc({ 'T [vid1] [360p].mp4': 2160 });
    const job = jobFor(360);
    const preProbe = await svc._existingMediaProbe(job, root);
    assert.ok(preProbe, 'a probe result is expected');
    assert.equal(await svc._qualityVariantForDownload(job, root, preProbe), 360,
      'probe knows the file is 2160p, so a 360 variant is planned');
    const updated = await svc._retitleLyingVariant(job, root, 360, preProbe, undefined);
    assert.equal(fs.existsSync(path.join(dir, 'T [vid1] [360p].mp4')), false,
      'the lying name no longer occupies the variant destination');
    const moved = path.join(dir, 'T [vid1] [2160p].mp4');
    assert.equal(fs.existsSync(moved), true, 'the file survives under its true height tag');
    assert.equal(fs.readFileSync(moved, 'utf8'), 'real-2160-content', 'content is preserved, not re-downloaded over');
    assert.equal(updated.existing, moved, 'the shared probe now points at the retitled file');
    // The variant template still names [360p] - but that name is
    // now free on disk, so yt-dlp really downloads into it.
    job.outDir = root;
    const args = svc._downloadArgs(job, null, false, null, null, false, false, false, false, 360, false);
    assert.ok(args.join(' ').includes('[360p].%(ext)s'), 'variant template names [360p]');
    assert.equal(fs.existsSync(path.join(dir, 'T [vid1] [360p].mp4')), false,
      'destination is free: no "already downloaded" from yt-dlp');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('E3: the H2c direction is untouched - a 2160p request still skips on the lying file', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r25-e3b-'));
  try {
    const dir = makeFolder(root, [['T [vid1] [360p].mp4', Buffer.from('real-2160-content')]]);
    const svc = makeSvc({ 'T [vid1] [360p].mp4': 2160 });
    const job = jobFor(2160);
    const preProbe = await svc._existingMediaProbe(job, root);
    assert.ok(preProbe);
    assert.equal(await svc._qualityVariantForDownload(job, root, preProbe), 0,
      'same real quality: no variant, skip applies');
    const updated = await svc._retitleLyingVariant(job, root, 0, preProbe, undefined);
    assert.equal(updated, preProbe, 'no variant means no retitle');
    assert.equal(fs.existsSync(path.join(dir, 'T [vid1] [360p].mp4')), true, 'file untouched');
    assert.equal(fs.existsSync(path.join(dir, 'T [vid1] [2160p].mp4')), false, 'no rename happened');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('E3: a file whose tag tells the truth is never retitled', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r25-e3c-'));
  try {
    const dir = makeFolder(root, [['T [vid1] [360p].mp4', Buffer.from('real-360-content')]]);
    const svc = makeSvc({ 'T [vid1] [360p].mp4': 360 });
    const job = jobFor(360);
    const preProbe = await svc._existingMediaProbe(job, root);
    assert.equal(await svc._qualityVariantForDownload(job, root, preProbe), 0,
      'true 360p on disk: no variant, skip applies');
    // Even if called with a variant, a true tag must not move.
    const updated = await svc._retitleLyingVariant(job, root, 360, preProbe, undefined);
    assert.equal(updated, preProbe);
    assert.equal(fs.existsSync(path.join(dir, 'T [vid1] [360p].mp4')), true);
    assert.equal(fs.readFileSync(path.join(dir, 'T [vid1] [360p].mp4'), 'utf8'), 'real-360-content');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('E3: when another file answers the probe, the occupant is left alone (gate - known scope limit)', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r25-e3d-'));
  try {
    const dir = makeFolder(root, [
      ['T [vid1] [360p].mp4', Buffer.from('lying-2160-content')],
      ['T [vid1] [2160p].mp4', Buffer.from('true-2160-content')],
    ]);
    const svc = makeSvc({ 'T [vid1] [360p].mp4': 2160, 'T [vid1] [2160p].mp4': 2160 });
    const job = jobFor(360);
    const preProbe = await svc._existingMediaProbe(job, root);
    // The lying-tag fallback lets the true [2160p] file answer,
    // so the shared probe's witness is NOT the occupant - the
    // gate leaves the tag alone, per the round-20 doctrine
    // (base decides). The false skip persists in this shape:
    // the variant destination is still occupied, so yt-dlp
    // would report "already downloaded". That residual case is
    // recorded, not silently fixed - it needs a live decision
    // on whether a disagreeing probe alone may rewrite a tag.
    assert.equal(path.basename(preProbe.existing), 'T [vid1] [2160p].mp4');
    const updated = await svc._retitleLyingVariant(job, root, 360, preProbe, undefined);
    assert.equal(updated, preProbe, 'gate: witness is another file, nothing moves');
    assert.equal(fs.existsSync(path.join(dir, 'T [vid1] [360p].mp4')), true);
    assert.equal(fs.readFileSync(path.join(dir, 'T [vid1] [360p].mp4'), 'utf8'), 'lying-2160-content');
    assert.equal(fs.readFileSync(path.join(dir, 'T [vid1] [2160p].mp4'), 'utf8'), 'true-2160-content');
    assert.equal(fs.existsSync(path.join(dir, 'T [vid1] [2160p] (2).mp4')), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('E3: an unprobable occupant is left alone (doubt keeps the old behaviour)', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r25-e3e-'));
  try {
    const dir = makeFolder(root, [['T [vid1] [360p].mp4', Buffer.from('unknown-content')]]);
    const svc = makeSvc({}); // every probe returns null
    const job = jobFor(360);
    const shared = { existing: path.join(dir, 'T [vid1] [360p].mp4'), probe: { height: 2160 }, want: 360 };
    const updated = await svc._retitleLyingVariant(job, root, 360, shared, undefined);
    assert.equal(updated, shared, 'no probe, no move');
    assert.equal(fs.existsSync(path.join(dir, 'T [vid1] [360p].mp4')), true);
    assert.equal(fs.existsSync(path.join(dir, 'T [vid1] [2160p].mp4')), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('E3: a .part sibling of the lying file moves with it', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r25-e3f-'));
  try {
    const dir = makeFolder(root, [
      ['T [vid1] [360p].mp4', Buffer.from('real-2160-content')],
      ['T [vid1] [360p].mp4.part', Buffer.from('stale-part')],
    ]);
    const svc = makeSvc({ 'T [vid1] [360p].mp4': 2160 });
    const job = jobFor(360);
    const preProbe = await svc._existingMediaProbe(job, root);
    await svc._retitleLyingVariant(job, root, 360, preProbe, undefined);
    assert.equal(fs.existsSync(path.join(dir, 'T [vid1] [360p].mp4.part')), false,
      'no stale part left at the variant destination');
    assert.equal(fs.existsSync(path.join(dir, 'T [vid1] [2160p].mp4.part')), true,
      'the part moves with its file');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('E3: when the true-height target already exists but cannot be probed, the occupant takes a (2) suffix', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r25-e3h-'));
  try {
    const dir = makeFolder(root, [
      ['T [vid1] [360p].mp4', Buffer.from('lying-2160-content')],
      ['T [vid1] [2160p].mp4', Buffer.from('true-2160-content-unprobable')],
    ]);
    // Only the lying file probes: the true [2160p] file is
    // unprobable, so the fallback cannot answer with it and the
    // shared probe's witness stays the occupant - the gate opens.
    const svc = makeSvc({ 'T [vid1] [360p].mp4': 2160 });
    const job = jobFor(360);
    const preProbe = await svc._existingMediaProbe(job, root);
    assert.equal(path.basename(preProbe.existing), 'T [vid1] [360p].mp4');
    const updated = await svc._retitleLyingVariant(job, root, 360, preProbe, undefined);
    assert.equal(fs.existsSync(path.join(dir, 'T [vid1] [360p].mp4')), false);
    assert.equal(fs.readFileSync(path.join(dir, 'T [vid1] [2160p].mp4'), 'utf8'), 'true-2160-content-unprobable',
      'the true file is never overwritten');
    const suffixed = path.join(dir, 'T [vid1] [2160p] (2).mp4');
    assert.equal(fs.existsSync(suffixed), true, 'occupant survives with a suffix');
    assert.equal(fs.readFileSync(suffixed, 'utf8'), 'lying-2160-content');
    assert.equal(updated.existing, suffixed, 'shared probe follows the occupant');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('E3: a lying tag in another folder cannot collide with this run, so it is left alone', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r25-e3g-'));
  try {
    const other = path.join(root, 'Other [vid1]');
    fs.mkdirSync(other, { recursive: true });
    fs.writeFileSync(path.join(other, 'T [vid1] [360p].mp4'), Buffer.from('real-2160-content'));
    const svc = makeSvc({ 'T [vid1] [360p].mp4': 2160 });
    const job = jobFor(360);
    const shared = { existing: path.join(other, 'T [vid1] [360p].mp4'), probe: { height: 2160 }, want: 360 };
    const updated = await svc._retitleLyingVariant(job, root, 360, shared, undefined);
    assert.equal(updated, shared, 'nothing in the run folder, nothing moves');
    assert.equal(fs.existsSync(path.join(other, 'T [vid1] [360p].mp4')), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

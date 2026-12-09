'use strict';
/**
 * Round 25, P25-1 tests: a video pin added through the batch path
 * (multi-link paste) enqueued WITHOUT sourceId and WITHOUT
 * requestedHeight - the pin branch in enqueueBatch sent only
 * url/title/platform/thumb/kind/formatId/formatLabel/duration/
 * subtitles, while the pin card's download button sends both
 * fields (renderer/app.js, card: `requestedHeight: pHeight ||
 * undefined, sourceId: info.id || undefined`).
 *
 * Without them the engine is blind for that job:
 * - _qualityVariantForDownload returns 0 (want = 0), so a
 *   re-download over a lower-quality file on disk skips with
 *   "has already been downloaded" instead of landing a tagged
 *   [1280p] variant (round 24, N11 backstop gated on wantH > 0);
 * - resumeVid() falls back to '' for a Pinterest URL, so the
 *   resume state files and the .resume-bak cleanup never run;
 * - _downloadArgs leaves 'best' uncapped, so the download can
 *   take the true best while the card promised the height the
 *   picker showed (round 19, item 5).
 *
 * The batch path has no quality select, so 'best' is the tallest
 * height the pin offered (item.qualities, same max-reduce the
 * card uses) and the pin id is info.id. The image item in the
 * same branch was already fine (enqueuePinImageItem sends
 * sourceId) and is untouched.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { YtdlpService } = require('../src/yt');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const app = read('renderer/app.js');

// The enqueueBatch function body, so the assertions below pin
// the batch branch and cannot pass off the card's identical
// lines elsewhere in the file.
const batchStart = app.indexOf('async function enqueueBatch(');
assert.ok(batchStart >= 0, 'enqueueBatch exists');
const batchEnd = app.indexOf('\n}\n', batchStart);
const batch = app.slice(batchStart, batchEnd);
const pinStart = batch.indexOf("info.type === 'pin'");
assert.ok(pinStart >= 0, 'enqueueBatch has a pin branch');
const pinBranch = batch.slice(pinStart);

test('r25 P25-1: the batch pin-video branch passes sourceId and requestedHeight', () => {
  // Tallest offered height, same max-reduce as the card.
  assert.ok(pinBranch.includes('const pQuals = item.qualities || [];'),
    'batch reads the item qualities');
  assert.ok(pinBranch.includes('const pHeight = pQuals.reduce((m, q) => Math.max(m, q.height || 0), 0);'),
    'batch takes the tallest offered height');
  assert.ok(pinBranch.includes('requestedHeight: pHeight || undefined, sourceId: info.id || undefined,'),
    'batch video enqueue carries both fields, like the card');
  // The video enqueue keeps its old fields - the fix adds, it
  // does not reshape the job.
  assert.ok(pinBranch.includes("formatId: 'best', formatLabel: T.qualityBest,"),
    'batch video still enqueues as best');
  assert.ok(pinBranch.includes('duration: item.duration || info.duration || 0,'),
    'batch video still carries duration');
});

test('r25 P25-1: the batch fields match what the pin info shape actually carries', () => {
  // src/yt.js builds the pin shape with id + per-item qualities,
  // so info.id / item.qualities resolve in the batch branch.
  const yt = read('src/yt.js');
  assert.ok(yt.includes("type: 'pin',"), 'engine returns a pin shape');
  assert.ok(yt.includes('id: shape.id,'), 'pin shape carries the pin id');
  assert.ok(yt.includes('qualities: shape.qualities || [],'),
    'pin video item carries its qualities');
  // enqueue() stores both fields on the job (the pump then
  // passes them to the engine).
  assert.ok(app.includes('requestedHeight: input.requestedHeight || 0'),
    'enqueue stores requestedHeight on the job');
  assert.ok(app.includes("...(input.sourceId ? { sourceId: input.sourceId } : {}),"),
    'enqueue stores sourceId on the job');
});

function makeSvc() {
  return new YtdlpService('/nonexistent-vendor-dir');
}

// A downloads dir holding one earlier download of the pin at a
// lower quality: the content folder the outtmpl produces, with
// the landed media file in it.
function seedDownloaded(outDir, pinId, height) {
  const folder = path.join(outDir, `Pin ${pinId} [${pinId}]`);
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, `Pin ${pinId} [${pinId}].mp4`);
  fs.writeFileSync(file, Buffer.alloc(1024, 0));
  return { folder, file };
}

function svcWithProbe(heightOrNull) {
  const svc = makeSvc();
  svc._probeMedia = async () => (heightOrNull === null ? null
    : { streams: 1, duration: 19, hasVideo: true, hasAudio: true, height: heightOrNull });
  return svc;
}

const PIN_ID = '498140408800084351';
const PIN_URL = `https://www.pinterest.com/pin/${PIN_ID}/`;

// The job the batch path builds AFTER the fix: pin 498 fetched
// at 1280p best, with a 640p file already on disk.
function batchJob() {
  return {
    kind: 'video', url: PIN_URL, sourceId: PIN_ID, requestedHeight: 1280,
  };
}

test('r25 P25-1: the batch-built job downloads a tagged variant over a lower-quality file', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r25-p25-1-'));
  try {
    seedDownloaded(outDir, PIN_ID, 640);
    const svc = svcWithProbe(640);
    assert.equal(await svc._qualityVariantForDownload(batchJob(), outDir), 1280,
      'best (1280p) lands as its own [1280p] file, the 640p file stays');
  } finally { fs.rmSync(outDir, { recursive: true, force: true }); }
});

test('r25 P25-1: the pre-fix job (no sourceId, no requestedHeight) skips - the bug', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r25-p25-1-'));
  try {
    seedDownloaded(outDir, PIN_ID, 640);
    const svc = svcWithProbe(640);
    // Exactly what enqueueBatch sent before the fix: no height
    // asked, no pin id, so the engine cannot tell this is a
    // re-download at a higher quality.
    assert.equal(await svc._qualityVariantForDownload(
      { kind: 'video', url: PIN_URL }, outDir), 0,
      'pre-fix job: variant check blind, download skips as already-downloaded');
  } finally { fs.rmSync(outDir, { recursive: true, force: true }); }
});

test('r25 P25-1: the batch-built job caps the best selector at the shown height', () => {
  const svc = makeSvc();
  const job = {
    url: PIN_URL, title: `Pin ${PIN_ID}`, kind: 'video',
    formatId: 'best', sourceId: PIN_ID, requestedHeight: 640,
    outDir: path.join('C:', 'dl', 'Pinterest'),
  };
  const args = svc._downloadArgs(job, '', false, null, null);
  const i = args.indexOf('-f');
  assert.ok(i >= 0, 'a -f selector is present');
  assert.ok(args[i + 1].includes('bestvideo[height<=640]'),
    'best is capped at the height the picker showed');
  const uncapped = svc._downloadArgs(
    { ...job, requestedHeight: 0, sourceId: '' }, '', false, null, null);
  const j = uncapped.indexOf('-f');
  assert.ok(!uncapped[j + 1].includes('height<='),
    'without requestedHeight the selector is uncapped (pre-fix behaviour)');
});

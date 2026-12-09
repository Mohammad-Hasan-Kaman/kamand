'use strict';
/**
 * Round 25, Q25-5: `library:list` blocked on uncapped frame-thumb
 * generation (up to 60 s per file, no negative cache), and the
 * "consolidate folders" click waited on the same listing even
 * though its plan needs no thumbnails.
 *
 * Fix: the listing returns immediately with only cheap (sidecar)
 * thumbnails; frame grabs moved to the separate
 * `library:frameThumbs` IPC (src/library-thumbs.js) - capped
 * batch, 30 s start budget, failed grabs remembered in a
 * `<key>.failed` marker (key = path+size+mtime, so a changed
 * file retries). The renderer renders first, then patches the
 * returned thumbs into the rows it already showed.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const mainJs = read('main.js');
const appJs = read('renderer/app.js');
const preloadJs = read('preload.js');
const T = require('../src/library-thumbs');

function tmpDir(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'q25-5-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
const vid = (i, thumb) => ({
  path: `/dl/v${i}.mp4`, kind: 'video', size: 1000 + i, mtime: 1700000000000 + i, thumb: thumb || '',
});
const fileUrl = (p) => `file://${p}`;

/* ------------------------------------------- wiring (text) ------ */
test('q25-5: library:list no longer awaits any frame grab', () => {
  const listBlock = mainJs.slice(mainJs.indexOf("ipcMain.handle('library:list'"));
  const listEnd = listBlock.indexOf("ipcMain.handle('library:frameThumbs'");
  assert.ok(listEnd > 0, 'frameThumbs handler exists after library:list');
  const listHandler = listBlock.slice(0, listEnd);
  assert.doesNotMatch(listHandler, /yt\.frameThumb/, 'no frameThumb call on the listing path');
  assert.doesNotMatch(listHandler, /await Promise\.all\(\[worker/, 'no worker pool awaited in the listing');
  assert.match(mainJs, /ipcMain\.handle\('library:frameThumbs'/, 'separate frameThumbs handler');
  assert.match(mainJs, /fillFrameThumbs\(/, 'handler delegates to library-thumbs');
  assert.match(preloadJs, /libraryFrameThumbs/, 'preload exposes libraryFrameThumbs');
});

test('q25-5: renderer renders the list first, then patches thumbs in', () => {
  const fn = appJs.slice(appJs.indexOf('async function loadLibrary()'));
  const body = fn.slice(0, fn.indexOf('\nfunction renderLibrary()'));
  assert.ok(body.indexOf('renderLibrary();') < body.indexOf('K.libraryFrameThumbs'),
    'renderLibrary runs before the frameThumbs call');
  assert.match(body, /f\.kind === 'video' && !f\.thumb/, 'only thumb-less videos are sent');
  assert.match(body, /if \(t && !f\.thumb\) \{ f\.thumb = t;/, 'late reply only fills rows still thumb-less');
  assert.match(body, /if \(changed\) renderLibrary\(\);/, 'rows repaint once thumbs land');
});

test('q25-5: consolidate still uses libraryList - which is fast now, thumbs are never awaited there', () => {
  assert.match(appJs, /const listing = await K\.libraryList\(\)\.catch\(\(\) => null\);/,
    'consolidate click takes the listing as before');
  const consolidate = appJs.slice(appJs.indexOf("qs('#lib-consolidate')"));
  const consolidateBody = consolidate.slice(0, consolidate.indexOf("qsAll('#lib-filter"));
  assert.doesNotMatch(consolidateBody, /libraryFrameThumbs/, 'consolidate path never asks for frame thumbs');
});

/* ------------------------------------------- pickMissing ------ */
test('q25-5: pickMissing caps the batch at 8 and skips non-videos / thumbed rows', () => {
  const files = Array.from({ length: 30 }, (_, i) => vid(i));
  files.push({ path: '/dl/a.mp3', kind: 'audio', size: 1, mtime: 1, thumb: '' });
  files.push(vid(99, 'file:///already.jpg'));
  const picked = T.pickMissing(files, undefined, null);
  assert.equal(picked.length, T.FRAME_THUMB_BATCH, 'at most 8 per call');
  assert.ok(picked.every((f) => f.kind === 'video' && !f.thumb), 'only thumb-less videos');
  assert.deepEqual(picked.map((f) => f.path), files.slice(0, 8).map((f) => f.path),
    'oldest (listing order, newest first) wins the batch');
});

test('q25-5: pickMissing skips files with a failed marker, retries after the file changes', (t) => {
  const cacheDir = tmpDir(t);
  const f = vid(1);
  T.markFailed(cacheDir, T.thumbKeyFor(f));
  assert.deepEqual(T.pickMissing([f], undefined, cacheDir), [], 'failed file skipped on next open');
  const changed = { ...f, mtime: f.mtime + 1000 };
  assert.deepEqual(T.pickMissing([changed], undefined, cacheDir), [changed],
    'same path with a new mtime gets a new key and retries');
});

/* ------------------------------------------- fillFrameThumbs ------ */
test('q25-5: fill returns cached thumbs without grabbing, grabs the rest', async (t) => {
  const cacheDir = tmpDir(t);
  const files = [vid(1), vid(2)];
  // Pre-seed v1's cache entry as if an earlier open grabbed it.
  fs.writeFileSync(path.join(cacheDir, T.thumbKeyFor(files[0]) + '.jpg'), 'jpg');
  let grabs = 0;
  const frameThumb = async (_p, o) => { grabs++; fs.writeFileSync(o, 'jpg'); return { ok: true }; };
  const out = await T.fillFrameThumbs({ cacheDir, files, frameThumb, fileUrl });
  assert.equal(grabs, 1, 'only the uncached video is grabbed');
  assert.equal(Object.keys(out).length, 2, 'both videos get a thumb URL');
  assert.equal(out[files[0].path], fileUrl(path.join(cacheDir, T.thumbKeyFor(files[0]) + '.jpg')));
});

test('q25-5: a failed grab is remembered - 30 bad videos cost one capped batch per open, never re-grabbed', async (t) => {
  const cacheDir = tmpDir(t);
  const files = Array.from({ length: 30 }, (_, i) => vid(i));
  let grabs = 0;
  const frameThumb = async () => { grabs++; return { ok: false }; };
  const out1 = await T.fillFrameThumbs({ cacheDir, files, frameThumb, fileUrl });
  assert.deepEqual(out1, {}, 'no thumbs from failed grabs');
  assert.equal(grabs, T.FRAME_THUMB_BATCH, 'only the capped batch is attempted');
  // The next open does NOT retry the 8 failed files - it moves on
  // to the next 8 never-attempted videos, and so on until every
  // video has a marker; only then does a call grab nothing.
  await T.fillFrameThumbs({ cacheDir, files, frameThumb, fileUrl });
  assert.equal(grabs, 2 * T.FRAME_THUMB_BATCH, 'second open tries the next batch, not the failed one');
  await T.fillFrameThumbs({ cacheDir, files, frameThumb, fileUrl });
  await T.fillFrameThumbs({ cacheDir, files, frameThumb, fileUrl });
  assert.equal(grabs, 30, 'all 30 attempted once across opens');
  await T.fillFrameThumbs({ cacheDir, files, frameThumb, fileUrl });
  assert.equal(grabs, 30, 'once every video has a marker, no open grabs anything');
  assert.equal(fs.readdirSync(cacheDir).filter((n) => n.endsWith('.failed')).length,
    30, 'one marker per attempted video');
});

test('q25-5: a throwing grab cannot fail the batch', async (t) => {
  const cacheDir = tmpDir(t);
  const files = [vid(1), vid(2)];
  const frameThumb = async (p, o) => {
    if (p.endsWith('v1.mp4')) throw new Error('ffmpeg exploded');
    fs.writeFileSync(o, 'jpg');
    return { ok: true };
  };
  const out = await T.fillFrameThumbs({ cacheDir, files, frameThumb, fileUrl });
  assert.equal(Object.keys(out).length, 1, 'the good video still gets its thumb');
  assert.ok(out[files[1].path], 'v2 thumb present');
});

test('q25-5: start budget - no new grab starts after the budget expires', async (t) => {
  const cacheDir = tmpDir(t);
  const files = Array.from({ length: 12 }, (_, i) => vid(i));
  let grabs = 0;
  const frameThumb = async (_p, o) => {
    grabs++;
    await new Promise((r) => setTimeout(r, 120));
    fs.writeFileSync(o, 'jpg');
    return { ok: true };
  };
  const started = Date.now();
  const out = await T.fillFrameThumbs({
    cacheDir, files, frameThumb, fileUrl, budgetMs: 100, workers: 3,
  });
  // 3 workers start at once; each grab takes ~120 ms but the
  // 100 ms budget is spent by the time the first wave finishes,
  // so no second wave starts.
  assert.ok(grabs <= 3, `at most one wave starts (got ${grabs})`);
  assert.ok(Date.now() - started < 2000, 'the call returns promptly after the budget');
  assert.equal(Object.keys(out).length, grabs, 'every started grab that finished lands');
});

test('q25-5: fillFrameThumbs never throws and returns {} without its inputs', async () => {
  assert.deepEqual(await T.fillFrameThumbs({}), {});
  assert.deepEqual(await T.fillFrameThumbs({ cacheDir: '/nonexistent', files: [], frameThumb: async () => ({ ok: false }), fileUrl }), {});
});

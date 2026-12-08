'use strict';
// Round 19, item 13 (hunt #13): re-downloading Pinterest pin
// 498140408800084351 ended "skipped" in 4.7 s, but the skip
// path had already touched the disk: the old base file was
// renamed to [1280p].mp4 (same bytes, same mtime), the .jpg
// sidecar was re-fetched (fresh mtime), and a 0-byte .mp4.part
// was left behind. The chain, from the source: the job asked
// for a higher quality than the file on disk, so the round-18
// preserve move moved the base aside before the run - and the
// run then ended skipped, with the file still aside. A skipped
// download must touch nothing: the preserved base went back to
// its own name, the thumbnail check matches the preserved
// file's plain stem (so the sidecar is not re-fetched), and the
// empty .part the run opened is removed.
//
// Round 22, N11 removed the preserve move itself - the upgrade
// lands as its own tagged file, so the base can no longer be
// left aside - but the other two guards still stand: a skipped
// run still drops the empty .part it opened, and the thumbnail
// check still matches a variant file by its plain stem. The
// tests below assert the round-22 shape of the same law.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { YtdlpService } = require('../src/yt');

const PIN_ID = '498140408800084351';
const FOLDER = `Pinterest video #${PIN_ID} [${PIN_ID}]`;
const BASE = `Pinterest video #${PIN_ID} [${PIN_ID}].mp4`;
const JPG = `Pinterest video #${PIN_ID} [${PIN_ID}].jpg`;

function makeSvc() {
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  svc.binPath = () => process.execPath; // the fake child is node
  return svc;
}

function makePinDir() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r19-item13-'));
  const dir = path.join(root, FOLDER);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, BASE), Buffer.alloc(100, 7));
  fs.writeFileSync(path.join(dir, JPG), Buffer.alloc(50, 3));
  return { root, dir, base: path.join(dir, BASE), jpg: path.join(dir, JPG) };
}

function pinJob(outDir) {
  return {
    id: 'pin13', kind: 'video',
    url: `https://www.pinterest.com/pin/${PIN_ID}/`,
    title: `Pinterest video #${PIN_ID}`,
    sourceId: PIN_ID, outDir, requestedHeight: 1920,
  };
}

// The existing file probes as 1280p while the job asks for
// 1920p, so the engine downloads the asked quality as its own
// tagged file (round 22) instead of overwriting the base.
function stubProbe(svc, base) {
  svc._existingMediaProbe = async () => ({
    existing: base, probe: { height: 1280, duration: 21, streams: 1 }, want: 1920,
  });
}

function waitForEvent(svc, pred, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const seen = [];
    const timer = setTimeout(() => {
      svc.off('event', onEv);
      reject(new Error(`timed out; events seen: ${JSON.stringify(seen)}`));
    }, timeoutMs);
    const onEv = (e) => {
      seen.push(e);
      if (pred(e)) { clearTimeout(timer); svc.off('event', onEv); resolve(e); }
    };
    svc.on('event', onEv);
  });
}

test('item 13: a skipped run leaves the disk untouched and leaves no .part', async () => {
  const { root, dir, base, jpg } = makePinDir();
  const svc = makeSvc();
  stubProbe(svc, base);
  const dest = base;
  // The child says the media is already there and opens the
  // base .part (0 bytes), exactly like the hunt's run did.
  svc._downloadArgs = () => ['-e',
    `const fs=require('fs');const d=${JSON.stringify(dest)};`
    + `fs.writeFileSync(d+'.part','');`
    + `console.log('[download] '+d+' has already been downloaded');`];
  const jpgMtime = fs.statSync(jpg).mtimeMs;
  try {
    const doneP = waitForEvent(svc, (e) => e.type === 'done');
    await svc.download(pinJob(root), '');
    const done = await doneP;
    assert.equal(done.skipped, true, 'the run ends skipped');
    assert.equal(fs.existsSync(base), true, 'the base file is back at its own name');
    assert.equal(fs.existsSync(path.join(dir, `${FOLDER} [1280p].mp4`)), false,
      'no [1280p] variant is left behind');
    assert.equal(fs.existsSync(`${base}.part`), false, 'no empty .part is left behind');
    assert.deepEqual([...fs.readFileSync(base)], [...Buffer.alloc(100, 7)],
      'the restored file is byte-identical');
    assert.equal(fs.statSync(jpg).mtimeMs, jpgMtime, 'the thumbnail was not re-fetched');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('item 13: a run that lands media lands it as its own tagged file, base untouched', async () => {
  const { root, dir, base } = makePinDir();
  const svc = makeSvc();
  stubProbe(svc, base);
  // Round 22: the upgrade targets the [1920p] variant name, so
  // the child really downloads there: a 100 KiB file at the
  // variant name, with a matching progress line.
  const dest = path.join(dir, `${FOLDER} [1920p].mp4`);
  svc._downloadArgs = () => ['-e',
    `const fs=require('fs');const d=${JSON.stringify(dest)};`
    + `fs.writeFileSync(d,Buffer.alloc(102400));`
    + `console.log('[download] Destination: '+d);`
    + `console.log('[download] 100% of 100.00KiB at 1.00MiB/s ETA 00:00');`];
  try {
    const doneP = waitForEvent(svc, (e) => e.type === 'done');
    await svc.download(pinJob(root), '');
    const done = await doneP;
    assert.equal(done.skipped, false, 'the run ends done, not skipped');
    assert.equal(fs.statSync(base).size, 100, 'the old base file is untouched');
    assert.deepEqual([...fs.readFileSync(base)], [...Buffer.alloc(100, 7)],
      'the old base keeps its bytes');
    assert.equal(fs.statSync(dest).size, 102400, 'the fresh file landed at the tagged name');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('item 13: the thumbnail check matches a preserved file by its plain stem', async () => {
  const { root, dir, base, jpg } = makePinDir();
  const svc = makeSvc();
  // The base as the old preserve move used to leave it (round
  // 22: the move is gone, but the plain-stem match still stands
  // for a file that wears a tag).
  const renamed = path.join(dir, `${FOLDER} [1280p].mp4`);
  fs.renameSync(base, renamed);
  try {
    const job = pinJob(root);
    assert.equal(await svc._thumbnailAlreadyOnDisk(job, root, 0), true,
      'sidecar at the plain stem counts for the preserved file');
    fs.rmSync(jpg);
    assert.equal(await svc._thumbnailAlreadyOnDisk(job, root, 0), false,
      'without the sidecar the thumbnail is still fetched');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

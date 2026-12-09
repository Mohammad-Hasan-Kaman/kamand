'use strict';
/**
 * Round 23 fixes tests (v6.1.23): the e14 hunt on the 6.1.22 install.
 *
 *  N17. A download stuck on a dead direct route sat silent for 150 s
 *       (the .part locked at 219,380,000 B in all 31 samples) and the
 *       flip back to the tunnel failed the row instead of resuming
 *       it. The watchdog now fails visibly after 90 s (checked every
 *       15 s), the download spawn waits up to 30 s for an in-flight
 *       tunnel bring-up, a spawn that still meets a not-ready tunnel
 *       re-queues instead of failing, and a resumed run shows its
 *       resumed bytes at once.
 *  N11. BBB 2160p completed ("done · 1.40 GB") but no [2160p].mp4
 *       exists - the tag lives on the .part and is lost at
 *       finalise/merge. The tag is applied to the landed file now.
 *  N26. A .resume-bak.part survived a successful completion
 *       (984,847,756 B after Mario 720p). It is deleted on success.
 *  N21. Retention was by video id, not row - a cancelled Rick row
 *       locked both Rick .part files. Retention is by the resumable
 *       row's exact .part path now.
 *  N22. Re-adding the same quality created a second row. It now
 *       resumes the existing row (cancelled/failed) or answers
 *       "already in queue" (done/skipped).
 *  N7.  Fresh downloads make no new folder, and the old split
 *       folders (Mario [144p] in 3 folders) had no UI merge. The
 *       Library gains a planner + consolidator that only moves
 *       files whose name is free at the destination - duplicates
 *       and conflicts are listed, never moved or deleted.
 *  N23/N3: recorded, not fixed (N23 refuted by the hunt itself;
 *       N3 passed for a fresh pair).
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { YtdlpService } = require('../src/yt');
const files = require('../src/files');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const app = read('renderer/app.js');
const ytSrc = read('src/yt.js');
const mainSrc = read('main.js');

const WATCH = 'https://www.youtube.com/watch?v=jNQXAC9IVRw';
const VID = 'jNQXAC9IVRw';
const RICK = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';

// A stand-in yt-dlp: prints the canned stdout/stderr lines, runs
// the extra shell commands, exits with the given code. argv is
// appended to argsFile when given.
function installFakeYtDlpEx(vendorDir, { stdout = [], stderr = [], code = 0, extra = '', argsFile = '' }) {
  const dir = path.join(vendorDir, 'yt-dlp');
  fs.mkdirSync(dir, { recursive: true });
  const fake = path.join(dir, 'yt-dlp.exe');
  const script = '#!/bin/sh\n'
    + (argsFile ? `echo "$@" >> ${JSON.stringify(argsFile)}\n` : '')
    + stdout.map((l) => `printf '%s\\n' ${JSON.stringify(l)}`).join('\n') + '\n'
    + stderr.map((l) => `printf '%s\\n' ${JSON.stringify(l)} >&2`).join('\n') + '\n'
    + (extra ? `${extra}\n` : '')
    + `exit ${code}\n`;
  fs.writeFileSync(fake, script, { mode: 0o755 });
  return fake;
}

function collectEvents(svc) {
  const events = [];
  svc.on('event', (e) => { if (e) events.push(e); });
  return events;
}

function waitForEvent(svc, pred, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('no matching event within timeout')), timeoutMs);
    const onEv = (e) => {
      if (!e) return;
      if (pred(e)) { clearTimeout(timer); svc.off('event', onEv); resolve(e); }
    };
    svc.on('event', onEv);
  });
}

function makeJob(outDir, extra = {}) {
  return {
    id: `r23-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    url: WATCH, title: 'Me at the zoo', kind: 'video',
    formatId: 'best', outDir, subsMode: 'disabled', thumbMode: 'separate',
    sourceId: VID, ...extra,
  };
}

// --- N17: the silent stall ---

test('N17: the stall watchdog fails visibly after 90 s, checked every 15 s', () => {
  assert.ok(ytSrc.includes('let stallBudget = 90000;'),
    'the watchdog budget is 90 s, not 180 s (the hunt watched 150 s of silence inside the old window)');
  assert.ok(ytSrc.includes("}, 15000);"),
    'the watchdog checks every 15 s, not 30 s');
  assert.ok(ytSrc.includes("'download stalled (no progress for 90 s) - tunnel reconnecting'"),
    'the stall message names the 90 s deadline');
  assert.ok(!ytSrc.includes('no progress for 3 min'),
    'no 3-minute stall message remains anywhere in the engine');
});

test('N17: the download spawn waits for an in-flight tunnel bring-up in tunnel mode', () => {
  assert.ok(mainSrc.includes("state.get('tunnelMode', 'auto') === 'tunnel'"),
    'the yt:download handler knows the tunnel-only mode');
  assert.ok(mainSrc.includes('await waitForTunnelUp(30000);'),
    'the spawn waits up to 30 s for the tunnel, mirroring the yt:info round-17-1a branch');
});

test('N17: a tunnel-unavailable spawn re-queues the row instead of failing it', () => {
  const i = app.indexOf("if (/tunnel-unavailable/.test(String(e && e.message || e))) {");
  assert.ok(i >= 0, 'the pump catches tunnel-unavailable separately');
  const elseAt = app.indexOf('} else {', i);
  assert.ok(elseAt > i, 'the re-queue branch ends at the else');
  const block = app.slice(i, elseAt);
  assert.ok(block.includes("j.status = 'queued'"), 'the row re-queues');
  assert.ok(block.includes('j.retryAt = Date.now() + 15000'), 'with a 15 s backoff');
  assert.ok(block.includes('setTimeout('), 'and the pump retries it');
  assert.ok(!block.includes('pushHistory'), 'with no history entry for a row that never failed');
});

test('N17/N21: a resumed run reports its .part paths and its resumed bytes at once', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r23-n17-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r23-n17-vendor-'));
  try {
    const folder = path.join(outDir, `Me at the zoo [${VID}]`);
    fs.mkdirSync(folder, { recursive: true });
    // The hunt's shape, scaled down: a .part with real bytes on
    // disk behind a 0% row, plus its .resume-bak sibling.
    const part = path.join(folder, `Me at the zoo [${VID}].f298.mp4.part`);
    fs.writeFileSync(part, Buffer.alloc(1000000, 0xAB));
    const bak = path.join(folder, `Me at the zoo [${VID}].f298.mp4.resume-bak.part`);
    fs.writeFileSync(bak, Buffer.alloc(1000000, 0xAB));
    const final = path.join(folder, `Me at the zoo [${VID}].mp4`);
    installFakeYtDlpEx(vendor, {
      stdout: [
        `[download] Destination: ${final}`,
        '[download] 100% of   4.77MiB at    1.00MiB/s ETA 00:00',
      ],
      extra: `truncate -s 5000000 ${JSON.stringify(final)}`,
    });
    const svc = new YtdlpService(vendor, { jsRuntime: '' });
    svc._probeMedia = async () => ({ streams: 1, duration: 19, hasVideo: true, hasAudio: true, height: 720 });
    const events = collectEvents(svc);
    const doneP = waitForEvent(svc, (e) => e.type === 'done');
    // expectedTotal 5,000,000 B: the row knows its total before
    // the first progress line (the hunt's row read "/ 1.29 GB").
    svc.download(makeJob(outDir, { requestedHeight: 720, expectedTotal: 5000000 }));
    const done = await doneP;
    assert.equal(done.skipped, false, 'the download lands');
    const partsEv = events.find((e) => e.type === 'parts');
    assert.ok(partsEv, 'a parts event is emitted');
    assert.ok(partsEv.paths.includes(part), 'it names the exact .part path');
    assert.ok(partsEv.paths.includes(bak), 'and its .resume-bak sibling');
    const firstProgress = events.find((e) => e.type === 'progress');
    assert.ok(firstProgress, 'a progress event is emitted');
    assert.ok(firstProgress.downloaded > 900 && firstProgress.downloaded < 1100,
      `the first progress event shows the resumed bytes (~977 KB), got ${firstProgress.downloaded} KB`);
    assert.ok(firstProgress.total > 4800 && firstProgress.total < 5000,
      `against the known total (~4882 KB), got ${firstProgress.total} KB`);
    assert.ok(firstProgress.pct > 15 && firstProgress.pct < 25,
      `so the row reads ~20%, not 0%, got ${firstProgress.pct}%`);
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});

// --- N11: the variant tag must survive finalise ---

test('N11: _applyVariantTag tags the landed file, never overwrites, never touches a skip', () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r23-n11u-'));
  try {
    const plain = path.join(dir, 'BBB [aqz-KE-bpKQ].mp4');
    fs.writeFileSync(plain, Buffer.alloc(1000, 1));
    const tagged = svc._applyVariantTag(plain, 2160);
    assert.equal(tagged, path.join(dir, 'BBB [aqz-KE-bpKQ] [2160p].mp4'),
      'the 2160p tag lands on the final file');
    assert.ok(fs.existsSync(tagged) && !fs.existsSync(plain), 'a rename, not a copy');
    assert.equal(svc._applyVariantTag(tagged, 2160), tagged, 'an already-tagged file is untouched');
    assert.equal(svc._applyVariantTag(tagged, 0), tagged, 'variant 0 never tags');
    // A tagged target that already exists: the file stays put.
    const plain2 = path.join(dir, 'Other [x].mp4');
    const taken = path.join(dir, 'Other [x] [720p].mp4');
    fs.writeFileSync(plain2, Buffer.alloc(10, 2));
    fs.writeFileSync(taken, Buffer.alloc(20, 3));
    assert.equal(svc._applyVariantTag(plain2, 720), plain2, 'an occupied target is never overwritten');
    assert.equal(fs.statSync(plain2).size, 10, 'the plain file keeps its bytes');
    assert.equal(fs.statSync(taken).size, 20, 'the existing tagged file keeps its bytes');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('N11: a 2160p run that lands untagged is tagged before the done event', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r23-n11-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r23-n11-vendor-'));
  try {
    const folder = path.join(outDir, `Me at the zoo [${VID}]`);
    fs.mkdirSync(folder, { recursive: true });
    // The hunt's shape: a 1080p file is already on disk, so the
    // 2160p ask runs as variant 2160 (the .part carries the tag)
    // - and the merge drops it, landing an untagged file.
    const base = path.join(folder, `Me at the zoo [${VID}] [1080p].mp4`);
    fs.writeFileSync(base, Buffer.alloc(313328, 7));
    const merged = path.join(folder, `Me at the zoo [${VID}].mp4`);
    const part = path.join(folder, `Me at the zoo [${VID}] [2160p].f401.mp4`);
    installFakeYtDlpEx(vendor, {
      stdout: [
        `[download] Destination: ${part}`,
        '[download] 100% of   1.43MiB at    1.00MiB/s ETA 00:00',
        `[Merger] Merging formats into "${merged}"`,
      ],
      extra: `truncate -s 1500000 ${JSON.stringify(merged)}`,
    });
    const svc = new YtdlpService(vendor, { jsRuntime: '' });
    // The probe keys on size: the 1080p base is 313,328 B, the
    // fresh 2160p merge is 1,500,000 B.
    svc._probeMedia = async (file) => {
      let size = 0;
      try { size = fs.statSync(file).size; } catch (_) {}
      return { streams: 1, duration: 19, hasVideo: true, hasAudio: true, height: size === 1500000 ? 2160 : 1080 };
    };
    const doneP = waitForEvent(svc, (e) => e.type === 'done');
    svc.download(makeJob(outDir, { requestedHeight: 2160 }));
    const done = await doneP;
    assert.equal(done.skipped, false, 'the upgrade is a real download');
    const tagged = path.join(folder, `Me at the zoo [${VID}] [2160p].mp4`);
    assert.ok(fs.existsSync(tagged), 'the final file carries [2160p]');
    assert.ok(!fs.existsSync(merged), 'no untagged file remains');
    assert.equal(fs.statSync(tagged).size, 1500000, 'the tagged file is the download');
    assert.equal(fs.statSync(base).size, 313328, 'the [1080p] file is untouched');
    assert.equal(done.size, 1500000, 'the done event reports the new file');
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});

// --- N26: .resume-bak must not survive success ---

test('N26: _clearResumeBackups only removes this job variant\'s backups', () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r23-n26u-'));
  try {
    const folder = path.join(dir, 'Mario [marioid]');
    fs.mkdirSync(folder, { recursive: true });
    const bak720 = path.join(folder, 'Mario [marioid] [720p].f298.mp4.resume-bak.part');
    const bak0 = path.join(folder, 'Mario [marioid].f298.mp4.resume-bak.part');
    const bak1080 = path.join(folder, 'Mario [marioid] [1080p].f298.mp4.resume-bak.part');
    const other = path.join(folder, 'Mario [otherid] [720p].f298.mp4.resume-bak.part');
    for (const f of [bak720, bak0, bak1080, other]) fs.writeFileSync(f, Buffer.alloc(100, 0));
    assert.equal(svc._clearResumeBackups(dir, 'marioid', 720), 1, 'one backup removed');
    assert.ok(!fs.existsSync(bak720), 'the 720p backup goes');
    assert.ok(fs.existsSync(bak0), 'the untagged backup stays');
    assert.ok(fs.existsSync(bak1080), 'the other variant\'s backup stays');
    assert.ok(fs.existsSync(other), 'another video\'s backup stays');
    assert.equal(svc._clearResumeBackups(dir, 'marioid', 0), 1, 'the untagged backup goes on a variant-0 success');
    assert.ok(!fs.existsSync(bak0), 'the untagged backup is gone');
    assert.ok(fs.existsSync(bak1080), 'the 1080p backup still stays');
    assert.equal(svc._clearResumeBackups('/nonexistent-dir', 'marioid', 720), 0, 'a missing root is a quiet 0');
    assert.equal(svc._clearResumeBackups(dir, '', 720), 0, 'no video id is a quiet 0');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('N26: a stale .resume-bak from before a relaunch is deleted on success', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r23-n26-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r23-n26-vendor-'));
  try {
    const folder = path.join(outDir, `Me at the zoo [${VID}]`);
    fs.mkdirSync(folder, { recursive: true });
    // The hunt's shape: a backup this process never snapshotted
    // (a previous run, before a relaunch) - the in-memory map
    // cannot know it, so only the disk sweep can remove it. A
    // 1080p file is already on disk, so the 720p ask runs as
    // variant 720 and the sweep knows which backups are its own.
    const base = path.join(folder, `Me at the zoo [${VID}] [1080p].mp4`);
    fs.writeFileSync(base, Buffer.alloc(313328, 7));
    const bak = path.join(folder, `Me at the zoo [${VID}] [720p].f298.mp4.resume-bak.part`);
    fs.writeFileSync(bak, Buffer.alloc(1000000, 0xAB));
    const final = path.join(folder, `Me at the zoo [${VID}] [720p].mp4`);
    installFakeYtDlpEx(vendor, {
      stdout: [
        `[download] Destination: ${final}`,
        '[download] 100% of   4.77MiB at    1.00MiB/s ETA 00:00',
      ],
      extra: `truncate -s 5000000 ${JSON.stringify(final)}`,
    });
    const svc = new YtdlpService(vendor, { jsRuntime: '' });
    svc._probeMedia = async (file) => {
      let size = 0;
      try { size = fs.statSync(file).size; } catch (_) {}
      return { streams: 1, duration: 19, hasVideo: true, hasAudio: true, height: size === 5000000 ? 720 : 1080 };
    };
    const doneP = waitForEvent(svc, (e) => e.type === 'done');
    svc.download(makeJob(outDir, { requestedHeight: 720 }));
    await doneP;
    assert.ok(!fs.existsSync(bak), 'the stale backup is gone after the verified success');
    assert.equal(fs.statSync(base).size, 313328, 'the [1080p] file is untouched');
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});

// --- N21: retention by exact .part path ---

test('N21: find/delete keep a resumable row\'s exact .part and drop its sibling', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r23-n21-'));
  try {
    const folder = path.join(dir, 'Rick Astley [dQw4w9WgXcQ]');
    fs.mkdirSync(folder, { recursive: true });
    // The hunt's shape: one cancelled Rick row locks both Rick
    // .parts by video id (76,444,051 + 44,658,454 B). By path,
    // the live row keeps only its own file.
    const kept = path.join(folder, 'Rick Astley [dQw4w9WgXcQ].f136.mp4.part');
    const orphan = path.join(folder, 'Rick Astley [dQw4w9WgXcQ].f298.mp4.part');
    fs.writeFileSync(kept, Buffer.alloc(76444051, 0));
    fs.writeFileSync(orphan, Buffer.alloc(44658454, 0));
    const keepIds = new Set(['dQw4w9WgXcQ']);
    // Legacy (no paths): the video id keeps both - the safe
    // direction for rows that never reported paths.
    assert.equal(files.findOrphanParts(dir, keepIds).length, 0,
      'by video id alone both files are kept');
    // By path: the row reported its exact .part, so its video id
    // must NOT be in keepIds (the contract in src/files.js) -
    // otherwise the id would keep the sibling too.
    const found = files.findOrphanParts(dir, new Set(), new Set([kept]));
    assert.deepEqual(found.map((f) => f.name), ['Rick Astley [dQw4w9WgXcQ].f298.mp4.part'],
      'by exact path only the sibling is an orphan');
    assert.equal(found[0].size, 44658454, 'the orphan carries its real size');
    const r = files.deleteOrphanParts(dir, new Set(), new Set([kept]));
    assert.equal(r.deleted.length, 1, 'one file deleted');
    assert.equal(r.bytes, 44658454, 'and only its bytes');
    assert.ok(fs.existsSync(kept), 'the live row\'s .part survives');
    assert.ok(!fs.existsSync(orphan), 'the sibling is gone');
    // isOrphanPart itself is unchanged (round-22 tests assert it).
    assert.equal(files.isOrphanPart('Rick Astley [dQw4w9WgXcQ].f136.mp4.part', keepIds), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('N21: the main-process IPCs accept { keepIds, keepPaths } and the legacy array', () => {
  assert.ok(mainSrc.includes('function splitKeepArg(arg)'), 'the IPCs split the new argument shape');
  assert.ok(mainSrc.includes("return { keepIds: arg.keepIds || [], keepPaths: arg.keepPaths || [] };"),
    'an object argument yields both keep sets');
  assert.ok(mainSrc.includes("return { keepIds: arg || [], keepPaths: [] };"),
    'a legacy array still yields keepIds with no paths');
  assert.ok(mainSrc.includes('files.findOrphanParts(downloadsRoot(), keepIds, keepPaths)'),
    'the scan forwards both sets');
  assert.ok(mainSrc.includes('files.deleteOrphanParts(downloadsRoot(), keepIds, keepPaths)'),
    'the delete forwards both sets');
});

test('N21: the renderer stores the engine\'s part paths and clears them on done', () => {
  assert.ok(app.includes("if (e.type === 'parts') {"),
    'a parts event branch exists in the download-event handler');
  assert.ok(app.includes('j.partPaths = [...new Set([...(j.partPaths || []), ...e.paths.map(String)])];'),
    'the paths accumulate on the job (persisted with it)');
  assert.ok(app.includes('j.partPaths = undefined;'),
    'a finished row clears its paths - it locks nothing');
  assert.ok(app.includes('const keep = { keepIds: [...keepIds], keepPaths: [...keepPaths] };'),
    'the clean-parts handler builds both keep sets');
  assert.ok(app.includes('if (Array.isArray(j.partPaths) && j.partPaths.length) {'),
    'rows with paths keep by path, rows without fall back to video ids');
});

// --- N22: no second row for the same quality ---

test('N22: enqueue resumes a cancelled/failed row and answers already-in-queue for a finished one', () => {
  const i = app.indexOf("['canceled', 'failed'].includes(j.status)");
  assert.ok(i >= 0, 'the duplicate check covers cancelled/failed rows');
  const block = app.slice(i - 200, i + 900);
  assert.ok(block.includes("j.status = 'queued'"), 'the ended row re-queues');
  assert.ok(block.includes('j.retryCount = 0; j.retryAt = 0; j.userCanceled = false;'),
    'with its retry state reset, like resumeJob');
  assert.ok(block.includes('paintJob(j); persistQueue(); pump();'),
    'and the pump dispatches it');
  const j = app.indexOf("['done', 'skipped'].includes(j.status)");
  assert.ok(j >= 0, 'the duplicate check covers done/skipped rows');
  const block2 = app.slice(j, j + 300);
  assert.ok(block2.includes('dupJobs.add(j)'), 'the finished row answers already-in-queue');
  assert.ok(block2.includes('return j;'), 'and no second row is created');
  // The Pinterest selected-download path rides enqueue() too, so
  // the same check covers the N24 re-add (see r23-n24-n27).
  assert.ok(app.includes("j = enqueue({\n          url: info.url || sourceUrl, title: info.title, platform: plat,"),
    'the pin selected-download still enqueues through the same duplicate check');
});

// --- N7: plan and perform a folder consolidation ---

test('N7: the planner moves only free names and lists duplicates and conflicts', () => {
  // The hunt's exact shapes: Mario [144p] in 3 folders,
  // byte-identical; BBB [240p] in 3 folders, byte-identical.
  const listing = [
    { dir: '/dl/Mario (4K Rem', path: '/dl/Mario (4K Rem/Mario [marioid] [144p].mp4', name: 'Mario [marioid] [144p].mp4', size: 1000 },
    { dir: '/dl/Mario [marioid]', path: '/dl/Mario [marioid]/Mario [marioid] [144p].mp4', name: 'Mario [marioid] [144p].mp4', size: 1000 },
    { dir: '/dl/Mario', path: '/dl/Mario/Mario [marioid] [144p].mp4', name: 'Mario [marioid] [144p].mp4', size: 1000 },
    { dir: '/dl/BBB [bbb]', path: '/dl/BBB [bbb]/BBB [bbb] [240p].mp4', name: 'BBB [bbb] [240p].mp4', size: 2000 },
    { dir: '/dl/BBB', path: '/dl/BBB/BBB [bbb] [240p].mp4', name: 'BBB [bbb] [240p].mp4', size: 2000 },
    // A file with a free name in a non-canonical folder: movable.
    { dir: '/dl/Mario [marioid]', path: '/dl/Mario [marioid]/Mario [marioid] [720p].mp4', name: 'Mario [marioid] [720p].mp4', size: 3000 },
    { dir: '/dl/Mario [marioid]', path: '/dl/Mario [marioid]/Mario [marioid].webp', name: 'Mario [marioid].webp', size: 21000 },
    { dir: '/dl/Mario', path: '/dl/Mario/Mario [marioid].srt', name: 'Mario [marioid].srt', size: 50 },
    // Same name, different size in the canonical folder: a conflict.
    { dir: '/dl/Mario [marioid]', path: '/dl/Mario [marioid]/Mario [marioid].jpg', name: 'Mario [marioid].jpg', size: 100 },
    { dir: '/dl/Mario', path: '/dl/Mario/Mario [marioid].jpg', name: 'Mario [marioid].jpg', size: 101 },
  ];
  const plan = files.planFolderConsolidation(listing);
  assert.equal(plan.groups, 2, 'two split videos (Mario, BBB)');
  assert.deepEqual(plan.duplicates.map((d) => d.name).sort(),
    ['BBB [bbb] [240p].mp4', 'Mario [marioid] [144p].mp4', 'Mario [marioid] [144p].mp4'],
    'byte-identical copies are duplicates, never moves');
  assert.equal(plan.conflicts.length, 1, 'the different-size .jpg is a conflict');
  assert.equal(plan.conflicts[0].name, 'Mario [marioid].jpg', 'the conflict names its file');
  assert.equal(plan.moves.length, 1, 'only the free-named .srt moves');
  assert.equal(plan.moves[0].name, 'Mario [marioid].srt', 'the move is the subtitle');
  // A listing with no split folders plans nothing.
  const single = files.planFolderConsolidation([
    { dir: '/dl/A [a]', path: '/dl/A [a]/A [a].mp4', name: 'A [a].mp4', size: 10 },
  ]);
  assert.deepEqual([single.moves, single.duplicates, single.conflicts, single.groups], [[], [], [], 0],
    'one folder per video is already consolidated');
});

test('N7: the consolidator only renames planned moves, inside the root, never overwriting', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r23-n7-'));
  try {
    const canon = path.join(dir, 'Mario [marioid]');
    const other = path.join(dir, 'Mario');
    fs.mkdirSync(canon, { recursive: true });
    fs.mkdirSync(other, { recursive: true });
    const srt = path.join(other, 'Mario [marioid].srt');
    fs.writeFileSync(srt, 'subtitles');
    const dup = path.join(other, 'Mario [marioid] [144p].mp4');
    fs.writeFileSync(dup, Buffer.alloc(100, 0));
    fs.writeFileSync(path.join(canon, 'Mario [marioid] [144p].mp4'), Buffer.alloc(100, 0));
    // The canonical folder holds the most files, so it wins
    // the tie-break outright (without these the other folder
    // would be canonical and the subtitle would not move).
    fs.writeFileSync(path.join(canon, 'Mario [marioid] [720p].mp4'), Buffer.alloc(3000, 0));
    fs.writeFileSync(path.join(canon, 'Mario [marioid].jpg'), Buffer.alloc(100, 0));
    const plan = files.planFolderConsolidation([
      { dir: canon, path: path.join(canon, 'Mario [marioid] [144p].mp4'), name: 'Mario [marioid] [144p].mp4', size: 100 },
      { dir: canon, path: path.join(canon, 'Mario [marioid] [720p].mp4'), name: 'Mario [marioid] [720p].mp4', size: 3000 },
      { dir: canon, path: path.join(canon, 'Mario [marioid].jpg'), name: 'Mario [marioid].jpg', size: 100 },
      { dir: other, path: dup, name: 'Mario [marioid] [144p].mp4', size: 100 },
      { dir: other, path: srt, name: 'Mario [marioid].srt', size: 9 },
    ]);
    const r = files.consolidateFolders(dir, plan);
    assert.equal(r.moved.length, 1, 'the subtitle moves');
    assert.equal(r.skipped.length, 0, 'nothing is skipped');
    assert.ok(fs.existsSync(path.join(canon, 'Mario [marioid].srt')), 'the subtitle is in the canonical folder');
    assert.ok(!fs.existsSync(srt), 'and gone from the old folder');
    assert.ok(fs.existsSync(dup), 'the duplicate is never moved or deleted');
    assert.equal(r.bytes, 9, 'the moved bytes are counted');
    // An escape attempt (a move outside the root) is skipped.
    const evil = files.consolidateFolders(dir, { moves: [{ from: srt, to: '/etc/evil', name: 'evil', size: 1 }] });
    assert.equal(evil.moved.length, 0, 'a move outside the root never runs');
    assert.equal(evil.skipped.length, 1, 'it is reported as skipped');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('N7: the Library has a consolidate button wired to the plan/perform IPCs', () => {
  assert.ok(read('renderer/index.html').includes('id="lib-consolidate"'),
    'the button sits next to the clean-parts button');
  assert.ok(read('renderer/index.html').includes('data-i18n="consolidateFolders"'),
    'it is labelled from i18n');
  assert.ok(app.includes("qs('#lib-consolidate').addEventListener('click'"),
    'the button has a handler');
  assert.ok(app.includes('K.libraryPlanConsolidation(listing'),
    'the handler plans from the library listing');
  assert.ok(app.includes('K.libraryConsolidateFolders(plan)'),
    'and performs the confirmed plan');
  assert.ok(read('preload.js').includes('libraryPlanConsolidation'),
    'the plan IPC is exposed');
  assert.ok(read('preload.js').includes('libraryConsolidateFolders'),
    'the perform IPC is exposed');
  assert.ok(mainSrc.includes("ipcMain.handle('library:planConsolidation'"),
    'the main process plans');
  assert.ok(mainSrc.includes("ipcMain.handle('library:consolidateFolders'"),
    'the main process performs');
});

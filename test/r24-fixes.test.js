'use strict';
/**
 * Round 24 fixes (2026-12-09): the round-23 human test's open
 * items - N17 (150 s silent stall), N25 (Pinterest 99% freeze),
 * N28 (resumed-progress inflation), N11 (2160p landing
 * untagged), N7 (split folders + surviving triplets). N18
 * (Mario 1080p cap) is closed as genuine - no code change -
 * and is covered by the live human test, not here.
 */
const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { YtdlpService, createTotalStabilizer } = require('../src/yt');
const files = require('../src/files');

const SRC = path.join(__dirname, '..', 'src', 'yt.js');
const ytSrc = fs.readFileSync(SRC, 'utf8');

function tmpRoot(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}
function rmDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* gone */ }
}

// ---------------------------------------------------------------- N17

test('N17: the watchdog measures changed progress only - no lastProgress remains', () => {
  assert.ok(!/\blastProgress\b/.test(ytSrc), 'lastProgress must be gone from src/yt.js');
  assert.ok(ytSrc.includes('lastRealProgress'), 'lastRealProgress replaces it');
  assert.ok(ytSrc.includes('Date.now() - lastRealProgress > stallBudget'), 'hangWatch checks lastRealProgress');
  assert.ok(ytSrc.includes('if (!progressSent) lastRealProgress = Date.now();'), 'stdout counts activity only before the first progress event');
  assert.ok(ytSrc.includes('if (down !== lastRealDown || tot !== lastRealTot)'), 'pushProgress refreshes only on a changed (down, total)');
  assert.ok(ytSrc.includes('if (dest[1].trim() !== lastDest) lastRealProgress = Date.now();'), 'a re-printed Destination does not refresh');
});

test('N17: a stalled run errors after 90 s of identical progress (fake binary, mock timers)', { skip: process.platform === 'win32' ? 'the fake yt-dlp is a POSIX shell script; Windows cannot execute it (same spawn-UNKNOWN family as the 64 pre-existing fake-binary failures) - the stall is proven live in the human test instead' : false }, async (t) => {
  const vendor = tmpRoot('kt-r24-vendor-');
  const outDir = tmpRoot('kt-r24-out-');
  let svc = null;
  let id = '';
  mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'] });
  t.after(() => { try { mock.timers.reset(); } catch (_) { /* already reset */ } });
  try {
    // The fake yt-dlp: one Destination + the same progress line
    // five times, then silence forever - the hunt's shape
    // (re-printed lines would refresh the old watchdog; here
    // there is not even that). Five repeats: the stabilizer's
    // repeat gate only confirms a total on its third repeat, so
    // a single line would never surface as a progress event.
    // exec sleep: the shell IS the sleeper, so the stall kill
    // (SIGTERM) ends it instead of orphaning a sleep child.
    const fake = path.join(vendor, 'yt-dlp.exe');
    const dest = path.join(outDir, 'Test video [bCiYTuyhDN8] [720p].f298.mp4');
    const lines = [
      '#!/bin/sh',
      `printf '[download] Destination: ${dest}\\n'`,
      'printf "[download]  54.0%% of ~  1.29GiB at   1.00MiB/s ETA 10:00\\n"',
      'printf "[download]  54.0%% of ~  1.29GiB at   1.00MiB/s ETA 10:00\\n"',
      'printf "[download]  54.0%% of ~  1.29GiB at   1.00MiB/s ETA 10:00\\n"',
      'printf "[download]  54.0%% of ~  1.29GiB at   1.00MiB/s ETA 10:00\\n"',
      'printf "[download]  54.0%% of ~  1.29GiB at   1.00MiB/s ETA 10:00\\n"',
      'exec sleep 30',
      '',
    ];
    fs.writeFileSync(fake, lines.join('\n'));
    fs.chmodSync(fake, 0o755);
    svc = new YtdlpService(vendor, { jsRuntime: '' });
    const events = [];
    svc.on('event', (e) => events.push(e));
    const job = {
      kind: 'video',
      url: 'https://www.youtube.com/watch?v=bCiYTuyhDN8',
      title: 'Test video',
      sourceId: 'bCiYTuyhDN8',
      requestedHeight: 720,
      subsMode: 'disabled',
      thumbMode: 'disabled',
      outDir,
    };
    // download() is async and resolves to the job id (events flow
    // via the emitter), so the stall is observed on the event
    // stream, not a promise.
    try {
      id = await svc.download(job, null);
    } catch (e) {
      assert.fail(`download() threw: ${e && e.message}`);
    }
    assert.equal(typeof id, 'string');
    // Let the spawn + first progress line happen on the real
    // event loop (setImmediate is NOT mocked), then jump the
    // mocked clock past the 90 s budget. The stall handler sends
    // the error synchronously inside the ticked interval.
    for (let i = 0; i < 200 && !events.some((e) => e.type === 'progress'); i++) {
      await new Promise((r) => setImmediate(r));
    }
    const progress = events.filter((e) => e.type === 'progress');
    assert.ok(progress.length >= 1, `expected a progress event before the stall, got ${JSON.stringify(events.map((e) => e.type))}`);
    mock.timers.tick(110000);
    const errors = events.filter((e) => e.type === 'error');
    assert.equal(errors.length, 1, `expected exactly one stall error, got ${JSON.stringify(events.map((e) => e.type))}`);
    assert.match(errors[0].message, /download stalled \(no progress for 90 s\) - tunnel reconnecting/);
    assert.equal(errors[0].id, id);
  } finally {
    // Kill the fake child whatever the outcome: an orphaned
    // sleep keeps the test runner's event loop alive for its
    // whole 30 s (and a failed test must not hang the suite).
    try { if (svc && id) svc.cancel(id); } catch (_) { /* gone */ }
    try { mock.timers.reset(); } catch (_) { /* already reset */ }
    rmDir(vendor);
    rmDir(outDir);
  }
});

// ---------------------------------------------------------------- N25

test('N25: the pin-498 HLS ramp re-anchors instead of pinning 99% on 21 KB', () => {
  // Real totals from the VM reproduction (/tmp/pin498hls/stdout.log,
  // format V_HLSV4-1610): 10.44 KiB, 20.90 KiB, then 2.03 MiB and
  // climbing. In KiB, first 10 values.
  const totals = [10.44, 20.90, 2078.72, 2078.72, 2089.96, 2109.52, 2160.64, 2252.80, 2263.04, 2273.28];
  const stab = createTotalStabilizer(0);
  const shown = totals.map((v) => stab(v));
  assert.deepEqual(shown.slice(0, 4), [0, 0, 0, 20.88], 'the artifact totals stay unconfirmed under the old ceiling');
  assert.ok(shown[4] >= 2000, `after the plateau the display must show ~2 MiB, got ${shown[4]} KiB`);
  assert.equal(stab.isRamping(2089.96), false, 'after the re-anchor the same estimate is no longer ramping');
  // Mid-ramp, before the plateau confirms, the raw estimate IS
  // ramping - that is when the caller suppresses the event.
  const mid = createTotalStabilizer(0);
  mid(10.44); mid(20.90); mid(2078.72);
  assert.equal(mid.isRamping(2078.72), true, 'a 100x jump over the artifact ceiling is a ramp, not a total');
  // A capped run never ramps: the ceiling comes from real data.
  const capped = createTotalStabilizer(24 * 1024 * 1024);
  assert.equal(capped.isRamping(2078.72), false);
});

test('N25: the round-17 ratchet and round-16 spike still do not re-anchor', () => {
  const ratchet = createTotalStabilizer(0);
  const seq = [10, 19, 19, 19, 38, 38, 38, 76];
  assert.deepEqual(seq.map((v) => ratchet(v)), [0, 0, 0, 19, 20, 20, 20, 20]);
  const spike = createTotalStabilizer(0);
  const out = [149.2, 149.2, 149.2, 341.3, 341.3, 341.3].map((v) => spike(v));
  assert.ok(out[out.length - 1] < 341.3, `a 2.3x spike must clamp, not re-anchor (got ${out[out.length - 1]})`);
  assert.ok(!spike.isRamping(341.3), 'a 2.3x spike is not a ramp');
});

// ---------------------------------------------------------------- N28

test('N28: the run folder is computable from the shared cap rule (Mario + BBB)', () => {
  const mario = files.sanitizeFileName(
    `${files.cappedPinTitle('150 player Mario Kart 64 - over a 100 karts - Mario Kart 64 PC Ultimate Bart, Jason, Chucky, Goku', 26, 11)} [bCiYTuyhDN8]`);
  assert.equal(mario, '150 player Mario Kart 64 - over a 100 karts - Mario Kart 64 PC [bCiYTuyhDN8]',
    'the 62-char cap reproduces the PC folder exactly (outDir E:\\OneDrive\\Videos\\YouTube is 26 chars)');
  const bbb = files.cappedPinTitle('Big Buck Bunny 60fps 4K - Official Blender Foundation Short Film', 26, 11);
  assert.equal(bbb, 'Big Buck Bunny 60fps 4K - Official Blender Foundation Short Fi',
    'the 64-char BBB title caps to the "Short Fi" folder, not "Short Film"');
});

// ---------------------------------------------------------------- N11

test('N11: intermediates are not finished media', () => {
  assert.equal(files.isIntermediateMedia('Big Buck Bunny [aqz-KE-bpKQ] [2160p].f315.webm'), true);
  assert.equal(files.isIntermediateMedia('Big Buck Bunny [aqz-KE-bpKQ] [2160p].f258.m4a'), true);
  assert.equal(files.isIntermediateMedia('Big Buck Bunny [aqz-KE-bpKQ] [2160p].temp.mp4'), true);
  assert.equal(files.isIntermediateMedia('Big Buck Bunny [aqz-KE-bpKQ] [720p].f311.mp4'), true);
  assert.equal(files.isIntermediateMedia('Big Buck Bunny [aqz-KE-bpKQ] [2160p].mp4'), false);
  assert.equal(files.isIntermediateMedia('Big Buck Bunny [aqz-KE-bpKQ].mp4'), false);
  assert.equal(files.isIntermediateMedia('report.final.mp4'), false, 'a legit dotted title is not an intermediate');
  assert.equal(files.isIntermediateMedia('Title [id] [1080p].mp4'), false);
});

test('N11: no intermediate answers the existing-media probe (BBB layout)', async () => {
  const outDir = tmpRoot('kt-r24-n11-');
  try {
    // The hunt's disk layout: the 1.4 GB f315 + the 761 MB .temp
    // are the LARGEST files, so the old code probed them as 2160p.
    const film = path.join(outDir, 'Big Buck Bunny 60fps 4K - Official Blender Foundation Short Film [aqz-KE-bpKQ]');
    const fi = path.join(outDir, 'Big Buck Bunny 60fps 4K - Official Blender Foundation Short Fi [aqz-KE-bpKQ]');
    fs.mkdirSync(film, { recursive: true });
    fs.mkdirSync(fi, { recursive: true });
    const big = Buffer.alloc(1024, 7);
    fs.writeFileSync(path.join(film, 'Big Buck Bunny [aqz-KE-bpKQ] [2160p].f315.webm'), big);
    fs.writeFileSync(path.join(film, 'Big Buck Bunny [aqz-KE-bpKQ] [2160p].temp.mp4'), big);
    fs.writeFileSync(path.join(film, 'Big Buck Bunny [aqz-KE-bpKQ] [2160p].f258.m4a'), big);
    fs.writeFileSync(path.join(film, 'Big Buck Bunny [aqz-KE-bpKQ] [1080p].mp4'), Buffer.alloc(100, 1));
    fs.writeFileSync(path.join(fi, 'Big Buck Bunny [aqz-KE-bpKQ] [240p].mp4'), Buffer.alloc(50, 2));
    const svc = new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: '' });
    svc._probeMedia = async (f) => {
      if (f.includes('.f315.') || f.includes('.temp.')) return { height: 2160 };
      if (f.includes('[1080p]')) return { height: 1080 };
      if (f.includes('[240p]')) return { height: 240 };
      return { height: 0 };
    };
    const job = { kind: 'video', url: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ', sourceId: 'aqz-KE-bpKQ', requestedHeight: 2160, title: 'Big Buck Bunny 60fps 4K - Official Blender Foundation Short Film' };
    const found = svc._findExistingMedia(outDir, 'aqz-KE-bpKQ', job, 2160);
    assert.ok(found, 'some complete file must answer');
    assert.ok(!files.isIntermediateMedia(path.basename(found)), `an intermediate must never answer, got ${found}`);
    assert.ok(found.includes('[1080p]') || found.includes('[240p]'), `only a complete file may answer, got ${found}`);
    // The variant decision: the disk holds 1080p at best, so a
    // 2160p request downloads as its own tagged file (2160),
    // not variant 0 (the hunt's untagged overwrite).
    const variant = await svc._qualityVariantForDownload(job, outDir);
    assert.equal(variant, 2160);
  } finally {
    rmDir(outDir);
  }
});

// ---------------------------------------------------------------- N7

function n7Fixture() {
  // The fixture root is a fixed-name temp dir - 26 chars on the
  // VM's /tmp, 53 on Windows (C:\Users\Nik\AppData\Local\Temp).
  // The folder names are computed from the shared cap rule for
  // WHATEVER length the root has, so the pin-cap folder is the
  // one a fresh download writes to on this machine - never a
  // hardcoded 62-char truncation (that broke on Windows: the
  // root is 53 chars there, so the cap is 48, not 62).
  const root = path.join(os.tmpdir(), 'kt-r24-0123456789abcd');
  rmDir(root);
  fs.mkdirSync(root, { recursive: true });
  const bbbFull = 'Big Buck Bunny 60fps 4K - Official Blender Foundation Short Film';
  const bbbCapped = files.cappedPinTitle(bbbFull, root.length, 11);
  const bbbFi = `${bbbCapped} [aqz-KE-bpKQ]`; // pin-cap folder (1 file)
  const bbbFilm = `${bbbFull} [aqz-KE-bpKQ]`; // most-files folder
  const bbbShort = `${bbbFull.slice(0, 40)} [aqz-KE-bpKQ]`; // third folder
  const mFull = '150 player Mario Kart 64 - over a 100 karts - Mario Kart 64 PC Ultimate Bart, Jason, Chucky, Goku';
  const mCapped = files.cappedPinTitle(mFull, root.length, 11);
  const mPC = `${mCapped} [bCiYTuyhDN8]`; // pin-cap folder
  const mUltimat = `${mFull.slice(0, mCapped.length + 7)} [bCiYTuyhDN8]`;
  const mUltimate = `${mFull.slice(0, mCapped.length + 8)} [bCiYTuyhDN8]`;
  const listing = [];
  const add = (dir, name, size) => {
    const d = path.join(root, dir);
    fs.mkdirSync(d, { recursive: true });
    const p = path.join(d, name);
    // The bytes on disk are small stand-ins (100 B): the plan
    // carries the real PC sizes in the listing, and the hash
    // check only needs equal bytes - a 417 MB fixture would
    // fill the VM's 512 MB /tmp and fail the suite with ENOSPC.
    fs.writeFileSync(p, Buffer.alloc(Math.min(size, 100), 7));
    listing.push({ dir: d, path: p, name, size });
    return p;
  };
  // BBB: most files live in the full-title folder, the fresh run
  // lands in the pin-cap folder; the short folder holds a
  // same-name 240p.
  add(bbbFi, 'Big Buck Bunny [aqz-KE-bpKQ] [240p].mp4', 41694200);
  add(bbbFilm, 'Big Buck Bunny [aqz-KE-bpKQ] [1080p].mp4', 1000);
  add(bbbFilm, 'Big Buck Bunny [aqz-KE-bpKQ] [1440p].mp4', 2000);
  add(bbbShort, 'Big Buck Bunny [aqz-KE-bpKQ] [240p].mp4', 41694200);
  // Mario 144p triplet: same size, different names, three folders.
  const m144 = ' [bCiYTuyhDN8] [144p].mp4';
  add(mPC, `${mCapped}${m144}`, 111323469);
  add(mUltimat, `${mFull.slice(0, mCapped.length + 7)}${m144}`, 111323469);
  add(mUltimate, `${mFull.slice(0, mCapped.length + 8)}${m144}`, 111323469);
  return { root, listing, bbbFi, bbbFilm, mPC };
}

test('N7: canonical is the pin-cap folder, content triplets are deleteGroups, never moves', () => {
  const { root, listing, bbbFi, mPC } = n7Fixture();
  try {
    const plan = files.planFolderConsolidation(listing);
    assert.equal(plan.groups, 2);
    // BBB moves go INTO the pin-cap folder, not the most-files one.
    const bbbMoves = plan.moves.filter((m) => m.name.includes('[1080p]') || m.name.includes('[1440p]'));
    assert.equal(bbbMoves.length, 2, `BBB 1080p/1440p must move, got ${JSON.stringify(plan.moves)}`);
    assert.ok(bbbMoves.every((m) => m.to.startsWith(path.join(root, bbbFi))), 'moves target the pin-cap folder');
    // The same-name 240p duplicate deletes (keep the canonical copy).
    assert.equal(plan.duplicates.length, 1);
    assert.equal(plan.deleteGroups.filter((g) => g.size === 41694200).length, 1);
    // The Mario triplet: one content group, keep the canonical
    // copy, remove the other two - and NONE of the three moves.
    const mario = plan.contentDuplicates.filter((g) => g.tag === '144p');
    assert.equal(mario.length, 1, `expected one 144p content group, got ${JSON.stringify(plan.contentDuplicates)}`);
    assert.equal(mario[0].remove.length, 2);
    assert.ok(mario[0].keep.startsWith(path.join(root, mPC)), 'keep is the pin-cap copy');
    assert.ok(!plan.moves.some((m) => m.name.includes('[144p]')), 'a file slated for deletion is never also a move');
    assert.ok(plan.deleteGroups.some((g) => g.keep === mario[0].keep && g.remove.length === 2));
  } finally {
    rmDir(root);
  }
});

test('N7: deleteDuplicateFiles deletes only on a SHA-256 match, keeps the canonical copy', async () => {
  const { root, listing } = n7Fixture();
  try {
    const plan = files.planFolderConsolidation(listing);
    // Same bytes, same size, different names: the two non-canonical
    // 144p copies hash identically to the kept one.
    const r = await files.deleteDuplicateFiles(root, plan.deleteGroups);
    assert.equal(r.deleted.length, 3, `expected 3 deletions (2x 144p + 1x 240p), got ${JSON.stringify(r)}`);
    assert.equal(r.skipped.length, 0);
    // The kept copies survive, the removed ones are gone.
    for (const g of plan.deleteGroups) {
      assert.ok(fs.existsSync(g.keep), `kept copy must survive: ${g.keep}`);
      for (const p of g.remove) assert.ok(!fs.existsSync(p), `removed copy must be gone: ${p}`);
    }
    // Same size, DIFFERENT bytes: never deleted, however the plan
    // was built. (A forged deleteGroup with a wrong keep hash.)
    const dirA = path.join(root, 'A [aaaaaaaaaaaaaaaaaaaa]');
    const dirB = path.join(root, 'B [aaaaaaaaaaaaaaaaaaaa]');
    fs.mkdirSync(dirA, { recursive: true });
    fs.mkdirSync(dirB, { recursive: true });
    const keep = path.join(dirA, 'x [aaaaaaaaaaaaaaaaaaaa] [720p].mp4');
    const other = path.join(dirB, 'y [aaaaaaaaaaaaaaaaaaaa] [720p].mp4');
    fs.writeFileSync(keep, Buffer.alloc(100, 1));
    fs.writeFileSync(other, Buffer.alloc(100, 2));
    const r2 = await files.deleteDuplicateFiles(root, [{ keep, remove: [other], size: 100 }]);
    assert.equal(r2.deleted.length, 0, 'a hash mismatch must not delete');
    assert.equal(r2.skipped.length, 1);
    assert.ok(fs.existsSync(other), 'the mismatched file must survive');
    // A path outside the root is never touched.
    const outside = path.join(os.tmpdir(), 'kt-r24-outside.mp4');
    fs.writeFileSync(outside, Buffer.alloc(100, 1));
    const r3 = await files.deleteDuplicateFiles(root, [{ keep, remove: [outside], size: 100 }]);
    assert.equal(r3.deleted.length, 0);
    assert.ok(fs.existsSync(outside));
    fs.rmSync(outside, { force: true });
  } finally {
    rmDir(root);
  }
});

test('N7: deleteGroups carry the real size when listing paths use Windows separators', () => {
  // The keep path is built as canonical + '/' + name while the
  // listing paths come from path.join ('\' on Windows) - the
  // size lookup must compare separator-normalized strings, or
  // every same-name group reports size 0 on the PC (caught by
  // the second PC suite run: 0 !== 41694200).
  const root = 'C:\\Users\\Nik\\AppData\\Local\\Temp\\kt-r24-0123456789abcd';
  const bbbFull = 'Big Buck Bunny 60fps 4K - Official Blender Foundation Short Film';
  const bbbCapped = files.cappedPinTitle(bbbFull, root.length, 11);
  const bbbFi = `${bbbCapped} [aqz-KE-bpKQ]`;
  const bbbShort = `${bbbFull.slice(0, 40)} [aqz-KE-bpKQ]`;
  const listing = [
    { dir: `${root}\\${bbbFi}`, path: `${root}\\${bbbFi}\\Big Buck Bunny [aqz-KE-bpKQ] [240p].mp4`, name: 'Big Buck Bunny [aqz-KE-bpKQ] [240p].mp4', size: 41694200 },
    { dir: `${root}\\${bbbShort}`, path: `${root}\\${bbbShort}\\Big Buck Bunny [aqz-KE-bpKQ] [240p].mp4`, name: 'Big Buck Bunny [aqz-KE-bpKQ] [240p].mp4', size: 41694200 },
  ];
  const plan = files.planFolderConsolidation(listing);
  assert.equal(plan.duplicates.length, 1);
  assert.equal(plan.deleteGroups.length, 1);
  assert.equal(plan.deleteGroups[0].size, 41694200, 'the size lookup must survive the separator mismatch');
});

test('N7: consolidation creates a missing canonical folder', () => {
  const root = tmpRoot('kt-r24-cons-');
  try {
    const from = path.join(root, 'Old [vid00000000001]', 'a [vid00000000001].mp4');
    fs.mkdirSync(path.dirname(from), { recursive: true });
    fs.writeFileSync(from, Buffer.alloc(10, 3));
    const to = path.join(root, 'New [vid00000000001]', 'a [vid00000000001].mp4');
    const r = files.consolidateFolders(root, { moves: [{ from, to, name: 'a [vid00000000001].mp4', size: 10 }] });
    assert.equal(r.moved.length, 1);
    assert.ok(fs.existsSync(to));
    assert.ok(!fs.existsSync(from));
  } finally {
    rmDir(root);
  }
});

test('N7 follow-up (live H3b): same-folder triplets are deleteGroups too', () => {
  // The BBB [240p] three all sit in ONE folder ("Short Film")
  // under three truncated title prefixes - the old two-folder
  // guard let them survive every merge. The group still needs a
  // second folder to be processed at all, so the pin-cap folder
  // holds the fresh [2160p].mp4 (as on the real disk).
  const root = tmpRoot('kt-r24-samefolder-');
  try {
    const bbbFull = 'Big Buck Bunny 60fps 4K - Official Blender Foundation Short Film';
    const bbbCapped = files.cappedPinTitle(bbbFull, root.length, 11);
    const bbbFi = `${bbbCapped} [aqz-KE-bpKQ]`;
    const bbbFilm = `${bbbFull} [aqz-KE-bpKQ]`;
    const listing = [];
    const add = (dir, name, size) => {
      const d = path.join(root, dir);
      fs.mkdirSync(d, { recursive: true });
      const p = path.join(d, name);
      fs.writeFileSync(p, Buffer.alloc(100, 7));
      listing.push({ dir: d, path: p, name, size });
      return p;
    };
    add(bbbFi, 'Big Buck Bunny [aqz-KE-bpKQ] [2160p].mp4', 1500118345);
    add(bbbFilm, 'Big Buck Bunny 60fps 4K - Official Blender Foundation Short Fi [aqz-KE-bpKQ] [240p].mp4', 41694200);
    add(bbbFilm, 'Big Buck Bunny 60fps 4K - Official Blender Foundation Short Fil [aqz-KE-bpKQ] [240p].mp4', 41694200);
    add(bbbFilm, 'Big Buck Bunny 60fps 4K - Official Blender Foundation Short Film [aqz-KE-bpKQ] [240p].mp4', 41694200);
    const plan = files.planFolderConsolidation(listing);
    const g240 = plan.contentDuplicates.filter((g) => g.tag === '240p');
    assert.equal(g240.length, 1, `expected one 240p content group, got ${JSON.stringify(plan.contentDuplicates)}`);
    assert.equal(g240[0].remove.length, 2, 'two of the three same-folder copies must be removed');
    assert.ok(!plan.moves.some((m) => m.name.includes('[240p]')), 'a file slated for deletion is never also a move');
    assert.equal(plan.deleteGroups.filter((g) => g.size === 41694200).length, 1);
  } finally {
    rmDir(root);
  }
});

test('N7 follow-up (live H3b): a filename truncated before its [id] is attributed via its folder', () => {
  // The Mario full-title [144p] file's name was cut before the
  // [id] bracket ("...Mario Kart 64 P [144p].mp4") - the old
  // planner could not attribute it to any video, so the
  // triplet never formed. The folder name carries the [id].
  const root = tmpRoot('kt-r24-truncname-');
  try {
    const mFull = '150 player Mario Kart 64 - over a 100 karts - Mario Kart 64 PC Ultimate Bart, Jason, Chucky, Goku';
    const mCapped = files.cappedPinTitle(mFull, root.length, 11);
    const mPC = `${mCapped} [bCiYTuyhDN8]`;
    const mFullDir = `${mFull} [bCiYTuyhDN8]`;
    const listing = [];
    const add = (dir, name, size) => {
      const d = path.join(root, dir);
      fs.mkdirSync(d, { recursive: true });
      const p = path.join(d, name);
      fs.writeFileSync(p, Buffer.alloc(100, 7));
      listing.push({ dir: d, path: p, name, size });
      return p;
    };
    add(mFullDir, '150 player Mario Kart 64 - over a 100 karts - Mario Kart 64 P [144p].mp4', 111323469);
    add(mPC, '150 player Mario Kart 64 - over a 100 karts - Mario Kart 64 PC [bCiYTuyhDN8] [144p].mp4', 111323469);
    add(mPC, '150 player Mario Kart 64 - over a 100 karts - Mario Kart 64 PC Ultimat [bCiYTuyhDN8] [144p].mp4', 111323469);
    const plan = files.planFolderConsolidation(listing);
    const m144 = plan.contentDuplicates.filter((g) => g.tag === '144p');
    assert.equal(m144.length, 1, `expected one 144p content group, got ${JSON.stringify(plan.contentDuplicates)}`);
    assert.equal(m144[0].remove.length, 2);
    assert.ok(m144[0].keep.includes('[144p].mp4'));
  } finally {
    rmDir(root);
  }
});

test('N7 follow-up (live H3b): a .part and its .resume-bak are never a duplicate pair', () => {
  // A .part and its backup share tag and size by construction;
  // flagging them would delete the resume backup and destroy
  // resumable progress. Intermediates are excluded from the
  // content-duplicate grouping outright.
  const root = tmpRoot('kt-r24-partpair-');
  try {
    const listing = [];
    const add = (dir, name, size) => {
      const d = path.join(root, dir);
      fs.mkdirSync(d, { recursive: true });
      const p = path.join(d, name);
      fs.writeFileSync(p, Buffer.alloc(100, 7));
      listing.push({ dir: d, path: p, name, size });
      return p;
    };
    const run = '150 player Mario Kart 64 - over a 100 karts - Mario Kart 64 PC [bCiYTuyhDN8]';
    const full = '150 player Mario Kart 64 - over a 100 karts - Mario Kart 64 PC Ultimate Bart, Jason, Chucky, Goku [bCiYTuyhDN8]';
    add(run, '150 player Mario Kart 64 - over a 100 karts - Mario Kart 64 PC [bCiYTuyhDN8] [1080p].f299.mp4.part', 247440075);
    add(run, '150 player Mario Kart 64 - over a 100 karts - Mario Kart 64 PC [bCiYTuyhDN8] [1080p].f299.mp4.resume-bak.part', 247440075);
    add(full, '150 player Mario Kart 64 - over a 100 karts - Mario Kart 64 PC Ultimate Bart, Jason, Chucky, Goku [bCiYTuyhDN8] [144p].mp4', 111323469);
    const plan = files.planFolderConsolidation(listing);
    assert.equal(plan.contentDuplicates.filter((g) => g.tag === '1080p').length, 0, 'the .part pair must never be a content duplicate');
    assert.equal(plan.deleteGroups.filter((g) => g.size === 247440075).length, 0);
  } finally {
    rmDir(root);
  }
});

test('N7 follow-up 2 (live H3c): a single-folder video still plans its same-folder triplets', () => {
  // After the H3b merge the BBB [240p] three all sit in the ONE
  // canonical folder ("Short Fi") - the outer folders guard
  // skipped the video entirely, so the plan never saw them.
  const root = tmpRoot('kt-r24-singlefolder-');
  try {
    const bbbFull = 'Big Buck Bunny 60fps 4K - Official Blender Foundation Short Film';
    const bbbCapped = files.cappedPinTitle(bbbFull, root.length, 11);
    const bbbFi = `${bbbCapped} [aqz-KE-bpKQ]`;
    const listing = [];
    const add = (dir, name, size) => {
      const d = path.join(root, dir);
      fs.mkdirSync(d, { recursive: true });
      const p = path.join(d, name);
      fs.writeFileSync(p, Buffer.alloc(100, 7));
      listing.push({ dir: d, path: p, name, size });
      return p;
    };
    add(bbbFi, 'Big Buck Bunny 60fps 4K - Official Blender Foundation Short Fi [aqz-KE-bpKQ] [240p].mp4', 41694200);
    add(bbbFi, 'Big Buck Bunny 60fps 4K - Official Blender Foundation Short Fil [aqz-KE-bpKQ] [240p].mp4', 41694200);
    add(bbbFi, 'Big Buck Bunny 60fps 4K - Official Blender Foundation Short Film [aqz-KE-bpKQ] [240p].mp4', 41694200);
    const plan = files.planFolderConsolidation(listing);
    assert.equal(plan.moves.length, 0, 'a single-folder video has nothing to move');
    const g240 = plan.contentDuplicates.filter((g) => g.tag === '240p');
    assert.equal(g240.length, 1, `expected one 240p content group, got ${JSON.stringify(plan.contentDuplicates)}`);
    assert.equal(g240[0].remove.length, 2, 'two of the three same-folder copies must be removed');
    assert.equal(plan.deleteGroups.filter((g) => g.size === 41694200).length, 1);
  } finally {
    rmDir(root);
  }
});

test('N7 follow-up 2 (live H3c): a single-folder pair is a deleteGroup, .part debris never is', () => {
  // The Aparat pair (keep + remove, same folder, same size)
  // vanished from the plan after the H3b move left the video
  // with one folder - the group must survive that. A .part
  // and its .resume-bak in the same folder still never count.
  const root = tmpRoot('kt-r24-singlepair-');
  try {
    const dir = 'آموزش بافت اسکاج [74163291]';
    const listing = [];
    const add = (name, size) => {
      const d = path.join(root, dir);
      fs.mkdirSync(d, { recursive: true });
      const p = path.join(d, name);
      fs.writeFileSync(p, Buffer.alloc(100, 7));
      listing.push({ dir: d, path: p, name, size });
      return p;
    };
    add('آموزش بافت اسکاج [74163291].mp4', 297943016);
    add('آموزش بافت اسکاج گل [74163291].mp4', 297943016);
    add('آموزش بافت اسکاج [74163291] [1080p].f299.mp4.part', 247440075);
    add('آموزش بافت اسکاج [74163291] [1080p].f299.mp4.resume-bak.part', 247440075);
    const plan = files.planFolderConsolidation(listing);
    assert.equal(plan.deleteGroups.length, 1, `expected one deleteGroup, got ${JSON.stringify(plan.deleteGroups)}`);
    assert.equal(plan.deleteGroups[0].remove.length, 1);
    assert.equal(plan.deleteGroups[0].size, 297943016);
    assert.ok(!plan.deleteGroups.some((g) => g.size === 247440075), 'part debris is never a deleteGroup');
  } finally {
    rmDir(root);
  }
});

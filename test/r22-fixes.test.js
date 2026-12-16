'use strict';
/**
 * Round 22 fixes (v6.1.22): the eight items from the round-21
 * phase-3 human test on the 6.1.21 install.
 *
 *  N7. The title pin changes the download folder: the cap in
 *      _downloadArgs shrank with the quality variant, so the
 *      same video's qualities landed in differently-truncated
 *      folders ("Short Fil" vs "Short Film"), orphaning old
 *      .part files and hiding old complete files from the skip.
 *      The cap now reserves the worst-case variant tail on
 *      every run, and the subtitle pass carries the same pin.
 *  N8. Resume restarts from byte 0: yt-dlp wipes a .part it
 *      cannot resume ("[download] Unable to resume" - a tunnel
 *      egress refusing byte ranges) and restarts from 0 (Mario
 *      720p .part 418,475,099 -> 10,295,553). The job now
 *      snapshots its .part/.ytdl files before each run and
 *      restores the snapshot when a run reports resume-lost,
 *      and a run with a .part to resume drops --http-chunk-size
 *      (a chunked resume demands an exact chunk-end match).
 *      The resume test below proves a real resume by CONTENT:
 *      the landed file carries the seeded .part bytes plus the
 *      session bytes - not just a completed file.
 *  N10. Skip reports the wrong file's size: a BBB 240p re-add
 *      (39.8 MB on disk) reported "already downloaded -
 *      1.40 GB / 1.40 GB" (the 2160p file's size). The thumbnail
 *      check now reads the probed file's own folder/stem, a
 *      skipped run reports the probed file's size, and the
 *      exact-tag match wins globally across folders.
 *  N11. The untagged file is a shared slot: a 2160p download
 *      overwrote the 1080p base in place (1,500,118,345 B over
 *      313,328,629 B) because the upgrade path only knew how to
 *      overwrite and the preserve move bailed when a variant of
 *      that quality already existed. Any re-download at a
 *      different quality now lands as its own [Np]-tagged file.
 *  N3 (live). The 120 s history merge was too short: pin 498's
 *      video finished ~7 minutes after its image skipped, so
 *      the pin still shows two entries. Different-kind entries
 *      (video vs image) for the same URL now merge however far
 *      apart they finish; same-kind pairs keep the 120 s window.
 *  Pinterest 498. The 99% stall (49.6 s at "99% | 21 KB /
 *      21 KB") + return to queue: the thumbnail's progress line
 *      arrives with no Destination line in the vendored output,
 *      and the old code counted its 21 KB as the whole download;
 *      and the HLS fragment recovery ran only on the exit-0
 *      path, while this failure exits 1 ("The downloaded file
 *      is empty") with the complete fragments still on disk.
 *  B5. One-off crash mid-fetch, no logs: the main process now
 *      persists uncaught exceptions / unhandled rejections to
 *      main-errors.log (instrumentation, not a fix claim - the
 *      crash itself was never reproduced).
 *  Pin 244. Fetch took 162.3 s with no buttons: the pin-page
 *      ladder's 45 s deadline was checked only between
 *      attempts, so four routes x 20 s curl timeouts ran ~80 s
 *      against it on a slow egress. The fetch now honours the
 *      remaining budget. (The egress slowness itself is not a
 *      code defect: the same pin fetches in ~2 s from the VM.)
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('net');
const { execFileSync } = require('node:child_process');

const { YtdlpService } = require('../src/yt');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const app = read('renderer/app.js');
const ytSrc = read('src/yt.js');

const WATCH = 'https://www.youtube.com/watch?v=jNQXAC9IVRw';
const VID = 'jNQXAC9IVRw';

function fnBody(src, startMarker, endMarker) {
  const start = src.indexOf(startMarker);
  assert.ok(start >= 0, `${startMarker} must exist`);
  const end = src.indexOf(endMarker, start);
  assert.ok(end > start, `${endMarker} must follow ${startMarker}`);
  return src.slice(start, end);
}

// A stand-in yt-dlp: prints the canned stdout/stderr lines, runs
// the extra shell commands (file writes, truncates), exits with
// the given code. argv is appended to argsFile when given.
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
    id: `r22-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    url: WATCH, title: 'Me at the zoo', kind: 'video',
    formatId: 'best', outDir, subsMode: 'disabled', thumbMode: 'separate',
    sourceId: VID, ...extra,
  };
}

// --- N7: one folder per video, whatever the quality ---

const LONG_TITLE = 'Big Buck Bunny 4K 60fps - OFFICIAL Blu-ray 4K 60fps Short Film by Blender Foundation with a very long descriptive title that keeps going';

test('N7: the title pin is identical for every quality variant', () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  const job = { url: WATCH, title: LONG_TITLE, kind: 'video', sourceId: VID };
  const outDir = path.join(os.tmpdir(), 'r22-n7');
  const plain = svc._pinTitleArgs(job, outDir, 0, null);
  const low = svc._pinTitleArgs(job, outDir, 144, null);
  const high = svc._pinTitleArgs(job, outDir, 2160, null);
  assert.deepEqual(low, plain, 'a 144p run pins the same title as a plain run');
  assert.deepEqual(high, plain, 'a 2160p run pins the same title as a plain run');
  assert.ok(plain.length >= 4, 'the pin is present');
  const capped = plain[3];
  assert.ok(capped.length < LONG_TITLE.length, 'the long title is actually capped');
  // The old cap: variant 0 allowed 70 chars here, variant 2160
  // only 62 - the two folders differed. The fixed cap reserves
  // the worst-case tail for every run.
  assert.ok(!plain.join(' ').includes('[2160p]'), 'the pin itself carries no variant tag');
});

test('N7: _downloadArgs carries the same pinned title for every variant', () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  const outDir = path.join(os.tmpdir(), 'r22-n7');
  const job = { url: WATCH, title: LONG_TITLE, kind: 'video', formatId: 'best', outDir, sourceId: VID };
  const pinOf = (variant) => {
    const args = svc._downloadArgs(job, '', false, null, null, false, false, false, false, variant);
    const s = args.join(' ');
    const m = /--replace-in-metadata title \^\.\*\$ (.*?) --replace-in-metadata id /.exec(s);
    assert.ok(m, 'the pin is in the argv');
    return m[1];
  };
  assert.equal(pinOf(2160), pinOf(0), 'the folder name is variant-independent');
  assert.equal(pinOf(144), pinOf(0), 'the folder name is variant-independent (low)');
  const i0 = svc._downloadArgs(job, '', false, null, null, false, false, false, false, 0).indexOf('-o');
  const i2160 = svc._downloadArgs(job, '', false, null, null, false, false, false, false, 2160).indexOf('-o');
  assert.ok(i0 >= 0 && i2160 >= 0, 'an -o template is present in both');
});

test('N7: the subtitle pass carries the same pin as the media run', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r22-n7sub-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r22-n7sub-vendor-'));
  try {
    const folder = path.join(outDir, `Me at the zoo [${VID}]`);
    fs.mkdirSync(folder, { recursive: true });
    const final = path.join(folder, `Me at the zoo [${VID}].mp4`);
    const argsFile = path.join(outDir, 'argv.txt');
    installFakeYtDlpEx(vendor, {
      stdout: [
        `[download] Destination: ${final}`,
        '[download] 100% of  22.50KiB at    1.00MiB/s ETA 00:00',
      ],
      extra: `truncate -s 23040 ${JSON.stringify(final)}`,
      argsFile,
    });
    const svc = new YtdlpService(vendor, { jsRuntime: '' });
    svc._probeMedia = async () => ({ streams: 1, duration: 19, hasVideo: true, hasAudio: true, height: 1080 });
    const events = collectEvents(svc);
    const doneP = waitForEvent(svc, (e) => e.type === 'done');
    svc.download(makeJob(outDir, {
      title: LONG_TITLE, subsMode: 'separate', subLang: 'fa', subLangs: ['fa'],
    }));
    const done = await doneP;
    assert.equal(done.skipped, false, 'the media run really downloads');
    const lines = fs.readFileSync(argsFile, 'utf8').split('\n').filter(Boolean);
    assert.equal(lines.length, 2, 'two spawns: the media run and the subtitle pass');
    const pinOf = (line) => {
      const m = /--replace-in-metadata title \^\.\*\$ (.*?) --replace-in-metadata id /.exec(line);
      assert.ok(m, 'the pin is in the argv');
      return m[1];
    };
    assert.equal(pinOf(lines[1]), pinOf(lines[0]),
      'the subtitle pass pins the same title, so it lands in the media folder');
    assert.ok(lines[1].includes('--skip-download'), 'the second spawn is the subtitle pass');
    assert.ok(!events.some((e) => e.type === 'error'), 'no error event');
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});

// --- N8: resume restarts from byte 0 ---

test('N8: _downloadArgs drops --http-chunk-size when a .part is to be resumed', () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  const job = { url: WATCH, title: 'Me at the zoo', kind: 'video', formatId: 'best', outDir: '/tmp/dl', sourceId: VID };
  const fresh = svc._downloadArgs(job, '', false, null, null, false, false, false, false, 0, false);
  assert.ok(fresh.includes('--http-chunk-size'), 'a fresh run keeps the 10M chunks');
  const resumed = svc._downloadArgs(job, '', false, null, null, false, false, false, false, 0, true);
  assert.ok(!resumed.includes('--http-chunk-size'), 'a resumed run drops the chunk size');
  const def = svc._downloadArgs(job, '', false, null, null);
  assert.ok(def.includes('--http-chunk-size'), 'the default (no flag) keeps the chunk size');
});

test('N8: a run that reports resume-lost hands the .part back at its pre-run size', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r22-n8-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r22-n8-vendor-'));
  try {
    const folder = path.join(outDir, `Me at the zoo [${VID}]`);
    fs.mkdirSync(folder, { recursive: true });
    const part = path.join(folder, `Me at the zoo [${VID}].f298.mp4.part`);
    fs.writeFileSync(part, Buffer.alloc(1000000, 0xAB));
    const final = path.join(folder, `Me at the zoo [${VID}].mp4`);
    installFakeYtDlpEx(vendor, {
      stdout: [
        '[download] Unable to resume',
        `[download] Destination: ${final}`,
        '[download]  1.0% of  10.00MiB at    1.00MiB/s ETA 00:10',
      ],
      stderr: ['ERROR: simulated network failure'],
      code: 1,
      // yt-dlp's wipe, byte for byte: the .part restarts at 0.
      extra: `truncate -s 1000 ${JSON.stringify(part)}`,
    });
    const svc = new YtdlpService(vendor, { jsRuntime: '' });
    const events = collectEvents(svc);
    const errP = waitForEvent(svc, (e) => e.type === 'error');
    svc.download(makeJob(outDir, { requestedHeight: 720 }));
    const err = await errP;
    assert.ok(err.message, 'the job errors (the run failed)');
    assert.ok(events.some((e) => e.type === 'log' && /resume lost/.test(e.message || '')),
      'the resume loss is logged once');
    assert.equal(fs.statSync(part).size, 1000000,
      'the .part is restored to its pre-run size, not the wiped 1000 bytes');
    const backup = path.join(folder, `Me at the zoo [${VID}].f298.mp4.resume-bak.part`);
    assert.ok(fs.existsSync(backup), 'the snapshot is kept for the next attempt');
    assert.equal(fs.statSync(backup).size, 1000000, 'the snapshot holds the pre-run bytes');
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});

test('N8: a successful run deletes its resume snapshots', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r22-n8ok-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r22-n8ok-vendor-'));
  try {
    const folder = path.join(outDir, `Me at the zoo [${VID}]`);
    fs.mkdirSync(folder, { recursive: true });
    const part = path.join(folder, `Me at the zoo [${VID}].f298.mp4.part`);
    fs.writeFileSync(part, Buffer.alloc(500000, 0xAB));
    const final = path.join(folder, `Me at the zoo [${VID}].mp4`);
    installFakeYtDlpEx(vendor, {
      stdout: [
        `[download] Destination: ${final}`,
        '[download] 100% of   1.00MiB at    1.00MiB/s ETA 00:00',
      ],
      extra: `truncate -s 1048576 ${JSON.stringify(final)}`,
    });
    const svc = new YtdlpService(vendor, { jsRuntime: '' });
    svc._probeMedia = async () => ({ streams: 1, duration: 19, hasVideo: true, hasAudio: true, height: 720 });
    const doneP = waitForEvent(svc, (e) => e.type === 'done');
    svc.download(makeJob(outDir, { requestedHeight: 720 }));
    const done = await doneP;
    assert.equal(done.skipped, false, 'the run lands the file');
    const leftovers = fs.readdirSync(folder).filter((n) => n.includes('.resume-bak.'));
    assert.deepEqual(leftovers, [], 'no snapshot copies are left behind after success');
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});

test('N8: a resumed run lands the seeded bytes plus the session bytes (real resume, by content)', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r22-n8res-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r22-n8res-vendor-'));
  try {
    const folder = path.join(outDir, `Me at the zoo [${VID}]`);
    fs.mkdirSync(folder, { recursive: true });
    const part = path.join(folder, `Me at the zoo [${VID}].f298.mp4.part`);
    fs.writeFileSync(part, Buffer.alloc(1000000, 0xAB));
    const final = path.join(folder, `Me at the zoo [${VID}].mp4`);
    const sizeFile = path.join(outDir, 'part-size-at-spawn.txt');
    installFakeYtDlpEx(vendor, {
      stdout: [
        `[download] Destination: ${final}`,
        '[download] 100% of   1.00MiB at    1.00MiB/s ETA 00:00',
      ],
      // The fake is yt-dlp resuming: it starts from the .part
      // as it finds it (record the size it saw), carries the
      // seeded bytes into the final file, and appends the
      // session bytes on top - a restart from 0 would produce
      // a file without the seeded prefix.
      extra: `stat -c%s ${JSON.stringify(part)} > ${JSON.stringify(sizeFile)}`
        + `; cat ${JSON.stringify(part)} > ${JSON.stringify(final)}`
        + `; truncate -s 1048576 ${JSON.stringify(final)}`,
    });
    const svc = new YtdlpService(vendor, { jsRuntime: '' });
    svc._probeMedia = async () => ({ streams: 1, duration: 19, hasVideo: true, hasAudio: true, height: 720 });
    const events = collectEvents(svc);
    const doneP = waitForEvent(svc, (e) => e.type === 'done');
    svc.download(makeJob(outDir, { requestedHeight: 720 }));
    const done = await doneP;
    assert.equal(done.size, 1048576, 'the landed file is the seeded bytes plus the session bytes');
    assert.equal(Number(fs.readFileSync(sizeFile, 'utf8').trim()), 1000000,
      'the downloader found the .part intact at spawn time');
    assert.ok(!events.some((e) => e.type === 'log' && /resume lost/.test(e.message || '')),
      'no resume loss on a healthy resume');
    const landed = fs.readFileSync(final);
    assert.ok(landed.slice(0, 1000000).every((b) => b === 0xAB),
      'the landed file carries the seeded .part bytes, not a restart from 0');
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});

// --- N10: skip reports the wrong file's size ---

const BBB_ID = 'aqz-KE-bpKQ';
const BBB_WATCH = 'https://www.youtube.com/watch?v=aqz-KE-bpKQ';

function seedTwoFolders(outDir) {
  // The phase-3 shape: the untagged 2160p base in the OLD folder,
  // the [240p] file in the NEW folder (the N7 pin shift split
  // them). Sizes are small stand-ins for 1,500,118,345 B and
  // 41,694,200 B; the ratio is what the assertions check.
  const oldFolder = path.join(outDir, `Big Buck Bunny 4K 60fps [${BBB_ID}]`);
  const newFolder = path.join(outDir, `Big Buck Bunny 4K 60fps - OFFICIAL [${BBB_ID}]`);
  fs.mkdirSync(oldFolder, { recursive: true });
  fs.mkdirSync(newFolder, { recursive: true });
  const base = path.join(oldFolder, `Big Buck Bunny 4K 60fps [${BBB_ID}].mp4`);
  fs.writeFileSync(base, Buffer.alloc(1500000, 0));
  const variant = path.join(newFolder, `Big Buck Bunny 4K 60fps - OFFICIAL [${BBB_ID}] [240p].mp4`);
  fs.writeFileSync(variant, Buffer.alloc(41000, 0));
  return { oldFolder, newFolder, base, variant };
}

function probeByName(svc, heights) {
  // The [240p] file probes 240p; anything else in the fixture
  // (the untagged base) probes 2160p.
  svc._probeMedia = async (file) => {
    const name = path.basename(file);
    for (const [frag, h] of Object.entries(heights)) {
      if (name.includes(frag)) return { streams: 1, duration: 596, hasVideo: true, hasAudio: true, height: h };
    }
    return { streams: 1, duration: 596, hasVideo: true, hasAudio: true, height: 2160 };
  };
}

function bbbJob(outDir, extra = {}) {
  return {
    id: `r22-n10-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    url: BBB_WATCH, title: 'Big Buck Bunny 4K 60fps', kind: 'video',
    formatId: 'best', outDir, subsMode: 'disabled', thumbMode: 'separate',
    sourceId: BBB_ID, requestedHeight: 240, ...extra,
  };
}

test('N10: the exact-tag match wins globally across folders', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r22-n10find-'));
  try {
    const { variant } = seedTwoFolders(outDir);
    const svc = new YtdlpService('/nonexistent-vendor-dir');
    const found = svc._findExistingMedia(outDir, BBB_ID, { kind: 'video' }, 240);
    assert.equal(found, variant,
      'the [240p] file answers for a 240p ask, whichever folder readdir returns first');
  } finally { fs.rmSync(outDir, { recursive: true, force: true }); }
});

test('N10: a 240p re-add with its thumbnail skips without spawning and reports the 240p size', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r22-n10a-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r22-n10a-vendor-'));
  try {
    const { newFolder, variant } = seedTwoFolders(outDir);
    // The variant's own thumbnail next to it.
    fs.writeFileSync(path.join(newFolder, `Big Buck Bunny 4K 60fps - OFFICIAL [${BBB_ID}] [240p].webp`), Buffer.alloc(21000, 0));
    const argsFile = path.join(outDir, 'argv.txt');
    installFakeYtDlpEx(vendor, {
      stdout: ['[download] should never spawn'],
      argsFile,
    });
    const svc = new YtdlpService(vendor, { jsRuntime: '' });
    probeByName(svc, { '[240p]': 240 });
    // The probe stub keys on the filename: the base has no [Np]
    // tag, so it probes as the 2160p file it is.
    const events = collectEvents(svc);
    const doneP = waitForEvent(svc, (e) => e.type === 'done');
    svc.download(bbbJob(outDir));
    const done = await doneP;
    assert.equal(done.skipped, true, 'the same-quality re-add skips');
    assert.equal(done.size, 41000, 'the row shows the 240p file, not the 2160p base');
    assert.ok(!fs.existsSync(argsFile), 'no yt-dlp spawn at all: the shortcut fires');
    assert.ok(!events.some((e) => e.type === 'error'), 'no error event');
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});

test('N10: without the thumbnail the run path still reports the asked file size', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r22-n10b-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r22-n10b-vendor-'));
  try {
    const { base } = seedTwoFolders(outDir);
    const argsFile = path.join(outDir, 'argv.txt');
    // The run resolves the plain destination (the OLD folder's
    // base) and yt-dlp reports it already downloaded - the
    // phase-3 shape, where the row showed 1.40 GB for a 240p ask.
    installFakeYtDlpEx(vendor, {
      stdout: [
        `[download] Destination: ${base}`,
        `[download] ${base} has already been downloaded`,
      ],
      argsFile,
    });
    const svc = new YtdlpService(vendor, { jsRuntime: '' });
    probeByName(svc, { '[240p]': 240 });
    const doneP = waitForEvent(svc, (e) => e.type === 'done');
    svc.download(bbbJob(outDir));
    const done = await doneP;
    assert.equal(done.skipped, true, 'the run moved 0 bytes of media');
    assert.equal(done.size, 41000,
      'the row shows the asked 240p file, not the 2160p file yt-dlp found');
    assert.ok(fs.existsSync(argsFile), 'a run did happen (no thumbnail, so no shortcut)');
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});

// --- N11: the untagged file is a shared slot ---

test('N11: a 2160p ask over a 1080p base + existing [1080p] lands as [2160p] and touches nothing', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r22-n11-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r22-n11-vendor-'));
  try {
    // The phase-3 shape: the 1080p base AND a [1080p] variant
    // already on disk (the round-20 leftover) - the old preserve
    // move bailed on exactly this, and the 2160p download then
    // overwrote the base in place.
    const folder = path.join(outDir, `Me at the zoo [${VID}]`);
    fs.mkdirSync(folder, { recursive: true });
    const base = path.join(folder, `Me at the zoo [${VID}].mp4`);
    fs.writeFileSync(base, Buffer.alloc(313328, 7));
    const kept = path.join(folder, `Me at the zoo [${VID}] [1080p].mp4`);
    fs.writeFileSync(kept, Buffer.alloc(313328, 7));
    const variant = path.join(folder, `Me at the zoo [${VID}] [2160p].mp4`);
    const argsFile = path.join(outDir, 'argv.txt');
    installFakeYtDlpEx(vendor, {
      stdout: [
        `[download] Destination: ${variant}`,
        '[download] 100% of   1.43MiB at    1.00MiB/s ETA 00:00',
      ],
      extra: `truncate -s 1500000 ${JSON.stringify(variant)}`,
      argsFile,
    });
    const svc = new YtdlpService(vendor, { jsRuntime: '' });
    svc._probeMedia = async (file) => {
      const name = path.basename(file);
      const h = name.includes('[2160p]') ? 2160 : 1080;
      return { streams: 1, duration: 19, hasVideo: true, hasAudio: true, height: h };
    };
    const doneP = waitForEvent(svc, (e) => e.type === 'done');
    svc.download(makeJob(outDir, { requestedHeight: 2160 }));
    const done = await doneP;
    assert.equal(done.skipped, false, 'the upgrade is a real download');
    const argv = fs.readFileSync(argsFile, 'utf8').split('\n')[0];
    assert.ok(argv.includes('[2160p]'), 'the upgrade lands as its own tagged file');
    assert.ok(!argv.includes('--force-overwrites'), 'nothing is ever overwritten');
    assert.equal(fs.statSync(base).size, 313328, 'the 1080p base is untouched');
    assert.deepEqual([...fs.readFileSync(base)], [...Buffer.alloc(313328, 7)], 'the base keeps its bytes');
    assert.equal(fs.statSync(kept).size, 313328, 'the existing [1080p] variant is untouched');
    assert.equal(fs.statSync(variant).size, 1500000, 'the [2160p] file is the fresh download');
    assert.equal(done.size, 1500000, 'the done event reports the new file');
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});

// --- N3 (live): the 120 s history merge is too short ---

function reviveMerge() {
  const body = fnBody(app,
    'function mergeHistoryEntry(list, entry, nowMs) {',
    'function pushHistory(j) {');
  return eval(`(${body.trim().replace(/;$/, '')})`); // eslint-disable-line no-eval
}

const PIN_URL = 'https://www.pinterest.com/pin/498140408800084351/';

test('N3: pin 498 - video done 7 minutes after the image skipped merges into one entry', () => {
  const merge = reviveMerge();
  const t0 = 1796754721000;
  const skipped = { title: 'Pinterest video #498140408800084351', url: PIN_URL, platform: 'pinterest', status: 'skipped', when: t0, kind: 'image' };
  const done = { title: 'Pinterest video #498140408800084351', url: PIN_URL, platform: 'pinterest', status: 'done', when: t0 + 420000, kind: 'video' };
  let list = merge([], skipped, t0);
  list = merge(list, done, t0 + 420000);
  assert.equal(list.length, 1, 'the pin is one history entry, not two - 7 minutes apart');
  assert.equal(list[0].status, 'done', 'the newer done overwrites the skip');
  assert.equal(list[0].when, t0 + 420000, 'the entry keeps the newer time');
});

test('N3: same-kind re-download 10 minutes later stays its own entry (kinds known)', () => {
  const merge = reviveMerge();
  const t0 = 1796754721000;
  const a = { title: 'A', url: 'https://x/a/', platform: 'youtube', status: 'done', when: t0, kind: 'video' };
  const b = { title: 'A', url: 'https://x/a/', platform: 'youtube', status: 'done', when: t0 + 600000, kind: 'video' };
  let list = merge([], a, t0);
  list = merge(list, b, t0 + 600000);
  assert.equal(list.length, 2, 'a genuine re-download 10 minutes later is its own entry');
});

test('N3: a video and its audio twin do not merge across time (not a pin pair)', () => {
  const merge = reviveMerge();
  const t0 = 1796754721000;
  const v = { title: 'A', url: 'https://x/a/', platform: 'youtube', status: 'done', when: t0, kind: 'video' };
  const a = { title: 'A', url: 'https://x/a/', platform: 'youtube', status: 'done', when: t0 + 420000, kind: 'audio' };
  let list = merge([], v, t0);
  list = merge(list, a, t0 + 420000);
  assert.equal(list.length, 2, 'two deliberate downloads stay two entries');
});

test('N3: pushHistory carries the job kind into the entry', () => {
  const body = fnBody(app, 'function pushHistory(j) {', 'function terminalErrorText(j, em) {');
  assert.ok(body.includes('kind: j.kind'), 'pushHistory records the kind the merge needs');
});

// --- Pinterest 498: 99% stall + return to queue ---

test('Pinterest 498: a thumbnail progress line with no Destination never becomes the total', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r22-p498a-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r22-p498a-vendor-'));
  try {
    const folder = path.join(outDir, `Pinterest video #498140408800084351 [498140408800084351]`);
    fs.mkdirSync(folder, { recursive: true });
    const final = path.join(folder, `Pinterest video #498140408800084351 [498140408800084351].mp4`);
    installFakeYtDlpEx(vendor, {
      stdout: [
        // The vendored yt-dlp prints the thumbnail's progress
        // with no Destination line before it - the old code
        // counted its 21 KB as the whole download and the row
        // sat at 99% for the rest of the run. Three identical
        // lines: the total stabilizer confirms a value only on
        // the third repeat, so one line alone would prove
        // nothing either way.
        '[download] 100% of  21.00KiB at    1.00MiB/s ETA 00:00',
        '[download] 100% of  21.00KiB at    1.00MiB/s ETA 00:00',
        '[download] 100% of  21.00KiB at    1.00MiB/s ETA 00:00',
        `[download] Destination: ${final}`,
        '[download] 100% of   5.00MiB at    1.00MiB/s ETA 00:00',
        '[download] 100% of   5.00MiB at    1.00MiB/s ETA 00:00',
        '[download] 100% of   5.00MiB at    1.00MiB/s ETA 00:00',
      ],
      extra: `truncate -s 5242880 ${JSON.stringify(final)}`,
    });
    const svc = new YtdlpService(vendor, { jsRuntime: '' });
    svc._probeMedia = async () => ({ streams: 1, duration: 21, hasVideo: true, hasAudio: true, height: 720 });
    const events = collectEvents(svc);
    const doneP = waitForEvent(svc, (e) => e.type === 'done');
    svc.download({
      id: `r22-p498a-${Date.now()}`, url: PIN_URL,
      title: 'Pinterest video #498140408800084351', kind: 'video',
      formatId: 'best', outDir, subsMode: 'disabled', thumbMode: 'separate',
      sourceId: '498140408800084351',
    });
    const done = await doneP;
    assert.equal(done.skipped, false, 'the media run lands the file');
    const progress = events.filter((e) => e.type === 'progress');
    assert.ok(progress.length > 0, 'progress events were sent');
    assert.ok(progress.every((e) => e.total >= 5000),
      'no progress event carries the 21 KB thumbnail total');
    assert.ok(progress.some((e) => e.total === 5120),
      'the media total (5.00 MiB) is the denominator');
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});

test('Pinterest 498: an exit-1 HLS range-conflict run recovers the file from its fragments', async (t) => {
  // Real ffmpeg/ffprobe needed: the recovery concats, probes and
  // merges the fragments. Skip (like the r12 probe test) when
  // the machine cannot generate the fixture.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r22-p498b-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r22-p498b-vendor-'));
  try {
    let fixture;
    try {
      fixture = path.join(dir, 'fixture.mp4');
      execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i',
        'testsrc=size=320x180:rate=15:duration=2', '-f', 'lavfi', '-i',
        'sine=frequency=440:duration=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-shortest', fixture], { timeout: 60000 });
    } catch (_) {
      t.skip('ffmpeg could not generate the 2 s fixture on this machine');
      return;
    }
    // The ffmpeg shim: real binaries the recovery and the probe
    // can run (ffmpegDir answers only when ffmpeg.exe sits beside
    // them, as on Windows). On Windows there is no /usr/bin to
    // symlink and an empty ffmpeg.exe cannot run, so point the
    // service at the repo's bundled vendor/ffmpeg instead.
    let ffmpegShimDir = null;
    if (process.platform === 'win32') {
      const bundled = path.join(root, 'vendor', 'ffmpeg');
      if (fs.existsSync(path.join(bundled, 'ffmpeg.exe'))
        && fs.existsSync(path.join(bundled, 'ffprobe.exe'))) {
        ffmpegShimDir = bundled;
      } else {
        t.skip('no bundled vendor/ffmpeg on this Windows machine');
        return;
      }
    } else {
      const shim = path.join(vendor, 'ffmpeg');
      fs.mkdirSync(shim, { recursive: true });
      try {
        fs.symlinkSync('/usr/bin/ffmpeg', path.join(shim, 'ffmpeg'));
        fs.symlinkSync('/usr/bin/ffprobe', path.join(shim, 'ffprobe'));
      } catch (_) {
        t.skip('no system ffmpeg/ffprobe to shim');
        return;
      }
      fs.writeFileSync(path.join(shim, 'ffmpeg.exe'), '');
      ffmpegShimDir = shim;
    }
    // The pin-498 leftovers, rebuilt small: the 2 s fixture split
    // into 3 fragments per track (a byte split concats back to the
    // whole file, exactly like the real HLS fragments).
    const outDir = path.join(dir, 'dl');
    const folder = path.join(outDir, `Pinterest video #498140408800084351 [498140408800084351]`);
    fs.mkdirSync(folder, { recursive: true });
    const bytes = fs.readFileSync(fixture);
    const thirds = [Math.floor(bytes.length / 3), Math.floor(bytes.length / 3), bytes.length - 2 * Math.floor(bytes.length / 3)];
    const stems = [
      `Pinterest video #498140408800084351 [498140408800084351].fV_HLSV4-1610.mp4`,
      `Pinterest video #498140408800084351 [498140408800084351].fV_HLSV4-audio1-1.mp4`,
    ];
    for (const stem of stems) {
      let off = 0;
      thirds.forEach((len, i) => {
        fs.writeFileSync(path.join(folder, `${stem}.part-Frag${i + 1}.part`), bytes.subarray(off, off + len));
        off += len;
      });
    }
    const videoDest = path.join(folder, stems[0]);
    const audioDest = path.join(folder, stems[1]);
    installFakeYtDlpEx(vendor, {
      stdout: [
        `[download] Destination: ${videoDest}`,
        '[download]   0.9% of   3.96MiB at    1.00MiB/s ETA 00:03',
        `[download] Destination: ${audioDest}`,
        '[download]  48.0% of   7.98MiB at    1.00MiB/s ETA 00:00',
      ],
      stderr: [
        'ERROR: Conflicting range. (start=123+1 > end=123). Giving up after 5 retries',
        'ERROR: The downloaded file is empty',
      ],
      code: 1,
    });
    const svc = new YtdlpService(vendor, { jsRuntime: '' });
    if (ffmpegShimDir) svc.ffmpegDir = () => ffmpegShimDir;
    const events = collectEvents(svc);
    const doneP = waitForEvent(svc, (e) => e.type === 'done', 30000);
    svc.download({
      id: `r22-p498b-${Date.now()}`, url: PIN_URL,
      title: 'Pinterest video #498140408800084351', kind: 'video',
      formatId: 'best', outDir, subsMode: 'disabled', thumbMode: 'separate',
      sourceId: '498140408800084351',
    });
    const done = await doneP;
    assert.equal(done.skipped, false, 'the recovered file is a real download, not a skip');
    assert.ok(done.size > 0, 'the done event carries the recovered size');
    assert.ok(fs.existsSync(audioDest), 'the rebuilt file lands at the run destination');
    assert.equal(fs.statSync(audioDest).size, done.size, 'the landed file is the recovered size');
    assert.ok(events.some((e) => e.type === 'log' && /recovered the complete file/.test(e.message || '')),
      'the recovery is logged');
    assert.ok(!events.some((e) => e.type === 'error'), 'the job does not error out');
    const fragsLeft = fs.readdirSync(folder).filter((n) => /\.part-Frag\d+\.part$/.test(n));
    assert.deepEqual(fragsLeft, [], 'the consumed fragments are cleaned up');
    const probe = await svc._probeMedia(audioDest);
    assert.ok(probe && probe.hasVideo && probe.duration > 0, 'the rebuilt file probes as real media');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});

// --- Pin 244: the fetch budget ---

test('pin 244: a pin-page fetch honours the remaining budget instead of a fixed 20 s', async () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  // A blackhole: accepts the connection and never answers, so
  // curl waits out its --max-time instead of failing fast.
  const sockets = new Set();
  const server = net.createServer((sock) => { sockets.add(sock); sock.on('close', () => sockets.delete(sock)); });
  await new Promise((res) => server.listen(0, '127.0.0.1', res));
  const port = server.address().port;
  try {
    const t0 = Date.now();
    const r = await svc._fetchPinPage(`http://127.0.0.1:${port}/pin/244812929739519212/`, null, undefined, 3000);
    const ms = Date.now() - t0;
    assert.equal(r, null, 'no page comes back from a blackhole');
    assert.ok(ms >= 2500 && ms < 12000, `the budgeted fetch settles in ~3 s, took ${ms} ms`);
  } finally {
    for (const s of sockets) s.destroy();
    await new Promise((res) => server.close(res));
  }
});

test('pin 244: a refused connection still fails fast with no budget', async () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  const t0 = Date.now();
  const r = await svc._fetchPinPage('http://127.0.0.1:9/pin/1/', null, undefined);
  const ms = Date.now() - t0;
  assert.equal(r, null, 'a refused connection is a miss, not a page');
  assert.ok(ms < 10000, `a refused connection fails fast, took ${ms} ms`);
});

// --- B5: the crash log exists (instrumentation, not a fix claim) ---

test('B5: main.js persists main-process crashes to main-errors.log', () => {
  const main = read('main.js');
  assert.ok(main.includes("main-errors.log"), 'the crash log file is named');
  assert.ok(main.includes("process.on('uncaughtException'"), 'uncaught exceptions are caught');
  assert.ok(main.includes("process.on('unhandledRejection'"), 'unhandled rejections are caught too');
  assert.ok(main.includes('appendFileSync'), 'the log is appended, not just printed');
});

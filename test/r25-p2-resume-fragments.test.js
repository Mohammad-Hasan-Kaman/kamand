'use strict';
/**
 * Round 25, P2: `resumeStateFiles()` counted dead HLS/DASH
 * fragments as resume state.
 *
 * The hunt reproduced it on the real pin-498 repro folder: after
 * the native attempt exited 1, the folder held 24
 * `.part-FragN.part` files (video + audio, 19,365,288 B) and no
 * assembled `.part` - yet the old filter read them as resume
 * state, so the retry row opened with a phantom percentage, the
 * snapshot copied all 24 files to `.resume-bak` (2x disk), and
 * the `parts` event locked the orphans as this run's resume
 * state. Only the assembled `.part` (+ `.ytdl`) of this
 * variant is resume state; a fragment resumes nothing.
 *
 * Both tests run the real `download()` against the fake yt-dlp
 * harness from the round-23 tests, scaled down from the hunt's
 * shape. The terminal event is `error` in both: the leftover
 * fragments still fail `_verifyYtOutput` (that is P1, a
 * separate wave) and the fragment recovery cannot rebuild from
 * the stub-probed bytes - the P2 assertions are all about the
 * pre-spawn events and the snapshot, which happen before that.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { YtdlpService } = require('../src/yt');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const ytSrc = read('src/yt.js');

const WATCH = 'https://www.youtube.com/watch?v=jNQXAC9IVRw';
const VID = 'jNQXAC9IVRw';
const PIN_URL = 'https://www.pinterest.com/pin/498140408800084351/';
const PIN_ID = '498140408800084351';
const PIN_TITLE = 'Pinterest video #498140408800084351';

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
    id: `r25-p2-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    url: WATCH, title: 'Me at the zoo', kind: 'video',
    formatId: 'best', outDir, subsMode: 'disabled', thumbMode: 'separate',
    sourceId: VID, ...extra,
  };
}

// Size-keyed probe stub: only the file the fake "downloads"
// (5,000,000 B) and the pre-existing base file (313,328 B, 720p)
// probe as real media. Anything else - in particular a
// fragment-concat temp - probes empty, so the HLS recovery
// cannot rebuild from the stub bytes and the fragments stay
// on disk for the assertions.
function probeStub() {
  return async (file) => {
    let size = 0;
    try { size = fs.statSync(file).size; } catch (_) {}
    if (size === 5000000) return { streams: 1, duration: 19, hasVideo: true, hasAudio: true, height: 1152 };
    if (size === 313328) return { streams: 1, duration: 19, hasVideo: true, hasAudio: true, height: 720 };
    return { streams: 0, duration: 0, hasVideo: false, hasAudio: false, height: 0 };
  };
}

test('P2 (static): both resume filters skip fragment parts', () => {
  assert.ok(ytSrc.includes('const isFragmentPartName = (name) =>'),
    'the fragment predicate exists next to resumeStateFiles');
  assert.ok(ytSrc.includes('/\\.part-Frag\\d+(\\.part)?$/i'),
    'the predicate matches `.part-FragN.part` and bare `.part-FragN`');
  const uses = ytSrc.split('if (isFragmentPartName(name)) continue;').length - 1;
  // Round 27, P0-2: a third use - the run-folder media scan that
  // feeds the disk ticker skips fragments too.
  assert.equal(uses, 3,
    `all three filters skip fragments (scoped list, all-folders glob, run-folder ticker scan), got ${uses}`);
});

test('P2: a fragments-only folder reads as no resume state (pin-498 shape)', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r25-p2-fragonly-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r25-p2-fragonly-vendor-'));
  try {
    const folder = path.join(outDir, `${PIN_TITLE} [${PIN_ID}]`);
    fs.mkdirSync(folder, { recursive: true });
    // The pre-existing 720p base forces the 1152p variant, so
    // the fragment names wear the [1152p] tag, exactly like the
    // hunt's repro folder.
    fs.writeFileSync(path.join(folder, `${PIN_TITLE} [${PIN_ID}].mp4`), Buffer.alloc(313328, 7));
    // The hunt's shape, scaled down: 24 fragments, 12 per track,
    // 1,000 B each (24,000 B - the old filter read the real
    // folder as 24 files / 19,365,288 B "resumed").
    const stems = [
      `${PIN_TITLE} [${PIN_ID}] [1152p].fV_HLSV4-1254.mp4`,
      `${PIN_TITLE} [${PIN_ID}] [1152p].fV_HLSV4-audio1-1.mp4`,
    ];
    const frags = [];
    for (const stem of stems) {
      for (let i = 1; i <= 12; i += 1) {
        const p = path.join(folder, `${stem}.part-Frag${i}.part`);
        fs.writeFileSync(p, Buffer.alloc(1000, 0xAB));
        frags.push(p);
      }
    }
    const final = path.join(folder, `${PIN_TITLE} [${PIN_ID}] [1152p].mp4`);
    const argsFile = path.join(outDir, 'argv.txt');
    installFakeYtDlpEx(vendor, {
      stdout: [
        `[download] Destination: ${final}`,
        '[download] 100% of   4.77MiB at    1.00MiB/s ETA 00:00',
      ],
      extra: `truncate -s 5000000 ${JSON.stringify(final)}`,
      argsFile,
    });
    const svc = new YtdlpService(vendor, { jsRuntime: '' });
    svc._probeMedia = probeStub();
    const events = collectEvents(svc);
    // The run ends in `error` (P1: the leftover fragments fail
    // verify); the P2 behaviour is all pre-spawn, so either
    // terminal event ends the wait.
    const endP = waitForEvent(svc, (e) => e.type === 'done' || e.type === 'error');
    svc.download({
      id: `r25-p2-${Date.now()}`,
      url: PIN_URL, title: PIN_TITLE, kind: 'video',
      formatId: 'best', outDir, subsMode: 'disabled', thumbMode: 'separate',
      sourceId: PIN_ID, requestedHeight: 1152, expectedTotal: 5000000,
    });
    await endP;
    // 1. No phantom percentage: the old filter sent a progress
    // event with the fragments' 23.4 KB before the spawn (the
    // real folder's 18.47 MiB would have shown the same way on
    // a larger total). The only legit progress here is the
    // 100% line at ~4,882 KB.
    const phantom = events.find((e) => e.type === 'progress' && e.downloaded > 0 && e.downloaded < 100);
    assert.equal(phantom, undefined,
      `no pre-spawn progress from dead fragments, got ${JSON.stringify(phantom)}`);
    // 2. No 2x disk copy: the snapshot backs up resume state
    // only, and fragments are not resume state.
    const baks = fs.readdirSync(folder).filter((n) => n.includes('.resume-bak.'));
    assert.deepEqual(baks, [], `no .resume-bak copy of any fragment, got ${baks}`);
    // 3. No retention lock: no `parts` event names the orphans,
    // so a library cleanup no longer keeps them as this run's
    // resume state.
    const partsEvs = events.filter((e) => e.type === 'parts');
    assert.deepEqual(partsEvs, [], 'no parts event at all for a fragments-only folder');
    // 4. Since 6.1.47 a Pinterest run never carries
    // --http-chunk-size at all (chunked reads corrupt its
    // byte-range HLS), fragments or not - so the chunk flag can
    // no longer prove the fragments were not read as resume
    // state here. The plain-HTTP scenario below proves that
    // half: fragments-only keeps the flag, a real .part (next
    // test) drops it.
    const argv = fs.readFileSync(argsFile, 'utf8');
    assert.ok(!argv.includes('--http-chunk-size'),
      'a Pinterest run omits --http-chunk-size (6.1.47)');
    // 5. The fix is non-destructive: the fragments are still
    // there, byte-identical, for diagnosis or HLS recovery.
    assert.equal(frags.length, 24, 'the fixture really holds 24 fragments');
    for (const f of frags) assert.equal(fs.statSync(f).size, 1000, `${path.basename(f)} untouched`);
    // 6. The same fragments-only shape on a plain-HTTP job:
    // nothing to resume, so --http-chunk-size stays on (the old
    // all-folders glob dropped it whenever any .part existed,
    // fragments included) and no parts event fires.
    const outDir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'r25-p2-fragonly-yt-'));
    const vendor2 = fs.mkdtempSync(path.join(os.tmpdir(), 'r25-p2-fragonly-yt-vendor-'));
    try {
      const folder2 = path.join(outDir2, `Me at the zoo [${VID}]`);
      fs.mkdirSync(folder2, { recursive: true });
      for (let i = 1; i <= 6; i += 1) {
        fs.writeFileSync(path.join(folder2, `Me at the zoo [${VID}].f298.mp4.part-Frag${i}.part`),
          Buffer.alloc(1000, 0xAB));
      }
      const final2 = path.join(folder2, `Me at the zoo [${VID}].mp4`);
      const argsFile2 = path.join(outDir2, 'argv.txt');
      installFakeYtDlpEx(vendor2, {
        stdout: [
          `[download] Destination: ${final2}`,
          '[download] 100% of   4.77MiB at    1.00MiB/s ETA 00:00',
        ],
        extra: `truncate -s 5000000 ${JSON.stringify(final2)}`,
        argsFile: argsFile2,
      });
      const svc2 = new YtdlpService(vendor2, { jsRuntime: '' });
      svc2._probeMedia = probeStub();
      const events2 = collectEvents(svc2);
      const endP2 = waitForEvent(svc2, (e) => e.type === 'done' || e.type === 'error');
      svc2.download(makeJob(outDir2, { requestedHeight: 720, expectedTotal: 5000000 }));
      await endP2;
      assert.deepEqual(events2.filter((e) => e.type === 'parts'), [],
        'no parts event for a plain-HTTP fragments-only folder');
      const argv2 = fs.readFileSync(argsFile2, 'utf8');
      assert.ok(argv2.includes('--http-chunk-size'),
        'a fragments-only plain-HTTP run keeps --http-chunk-size');
    } finally {
      fs.rmSync(outDir2, { recursive: true, force: true });
      fs.rmSync(vendor2, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});

test('P2: a real .part still resumes, fragments next to it do not', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r25-p2-mixed-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r25-p2-mixed-vendor-'));
  try {
    const folder = path.join(outDir, `Me at the zoo [${VID}]`);
    fs.mkdirSync(folder, { recursive: true });
    // One assembled .part with real bytes, plus 6 dead
    // fragments of the same format next to it.
    const part = path.join(folder, `Me at the zoo [${VID}].f298.mp4.part`);
    fs.writeFileSync(part, Buffer.alloc(1000000, 0xAB));
    const frags = [];
    for (let i = 1; i <= 6; i += 1) {
      const p = path.join(folder, `Me at the zoo [${VID}].f298.mp4.part-Frag${i}.part`);
      fs.writeFileSync(p, Buffer.alloc(1000, 0xAB));
      frags.push(p);
    }
    const final = path.join(folder, `Me at the zoo [${VID}].mp4`);
    const argsFile = path.join(outDir, 'argv.txt');
    installFakeYtDlpEx(vendor, {
      stdout: [
        `[download] Destination: ${final}`,
        '[download] 100% of   4.77MiB at    1.00MiB/s ETA 00:00',
      ],
      extra: `truncate -s 5000000 ${JSON.stringify(final)}`,
      argsFile,
    });
    const svc = new YtdlpService(vendor, { jsRuntime: '' });
    svc._probeMedia = probeStub();
    const events = collectEvents(svc);
    const endP = waitForEvent(svc, (e) => e.type === 'done' || e.type === 'error');
    svc.download(makeJob(outDir, { requestedHeight: 720, expectedTotal: 5000000 }));
    await endP;
    const partsEv = events.find((e) => e.type === 'parts');
    assert.ok(partsEv, 'a parts event is emitted for the real .part');
    assert.ok(partsEv.paths.includes(part), 'it names the exact .part path');
    assert.ok(!partsEv.paths.some((p) => p.includes('.part-Frag')),
      `it names no fragment, got ${partsEv.paths}`);
    // The resumed bytes are the .part alone (1,000,000 B =
    // 976.6 KB), not the .part plus 6,000 B of fragments
    // (982.4 KB).
    const firstProgress = events.find((e) => e.type === 'progress');
    assert.ok(firstProgress, 'a progress event is emitted');
    assert.ok(firstProgress.downloaded > 970 && firstProgress.downloaded < 980,
      `the first progress shows the .part only (~977 KB), got ${firstProgress.downloaded} KB`);
    // The snapshot backs up the .part - and only the .part: the
    // pre-spawn parts event names the backup (a fragment backup
    // would carry '.part-Frag' and is already excluded above).
    // By assertion time the run has SUCCEEDED - the real base
    // verifies stale fragments beside a complete file ok, so
    // success cleanup (round 23, N26) has already deleted the
    // snapshot and the folder holds no .resume-bak files.
    const bakName = `Me at the zoo [${VID}].f298.mp4.resume-bak.part`;
    assert.ok(partsEv.paths.includes(path.join(folder, bakName)),
      `the pre-spawn parts event names the .part snapshot, got ${partsEv.paths}`);
    const baks = fs.readdirSync(folder).filter((n) => n.includes('.resume-bak.'));
    assert.deepEqual(baks, [], `success cleanup removed the snapshot, got ${baks}`);
    // A real .part still keeps the run unchunked.
    const argv = fs.readFileSync(argsFile, 'utf8');
    assert.ok(!argv.includes('--http-chunk-size'),
      'a run with a real .part still drops --http-chunk-size');
    for (const f of frags) assert.equal(fs.statSync(f).size, 1000, `${path.basename(f)} untouched`);
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});

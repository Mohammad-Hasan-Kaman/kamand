'use strict';
/**
 * Round 25 follow-up (v6.1.28): N25b - the pin-498 1152p row froze at
 * 8% / 3.1 MB / 36.7 MB for 16.4 s while the file kept growing, and its
 * pct fell 38 -> 26 -> 8 along the way (r24 H4pin2).
 *
 * Root cause (see ~/workspace/kemend-r25-build/r25-n25b-diagnosis.md):
 * the native HLS attempt fails on every fragment with "Conflicting
 * range", so the job retries once with --hls-prefer-ffmpeg - and the
 * ffmpeg downloader prints NO progress lines at all while it works,
 * so the row wears the dead attempt's last numbers until the merge.
 * Two more defects in the same path: progress lines with speed N/A
 * (383 of 912 lines in the VM repro) were dropped by the regex, and
 * the HLS estimate wobble (pct x latest total goes up AND down) was
 * read as a restart by the round-22 N17 rescale, so pct fell.
 *
 * Fix (src/yt.js only): F1 parses N/A- or Unknown-speed /
  * negative- or Unknown-ETA lines;
 * F2 holds aggregate downloaded bytes monotonic within a run unless a
 * restart was actually observed (re-printed Destination, or
 * "Unable to resume"); F3 holds the row at the ffmpeg retry and
 * keeps it moving off a disk ticker through silent phases.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { YtdlpService } = require('../src/yt');

const PIN = 'https://www.pinterest.com/pin/498140408800084351/';
const PIN_ID = '498140408800084351';
const PIN_TITLE = 'Pinterest video #498140408800084351';

// The stateful fakes below are sh/node polyglots: the test shim
// routes every #! file through Git sh (CreateProcess cannot run a
// script named .exe), so line 2 re-execs the file under node while
// reading as a plain comment to node itself.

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

function collectEvents(svc, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const events = [];
    const timer = setTimeout(() => reject(new Error(`no done event within timeout; got: ${JSON.stringify(events.map((e) => e.type))}`)), timeoutMs);
    const onEv = (e) => {
      if (!e) return;
      events.push(e);
      if (e.type === 'done') { clearTimeout(timer); svc.off('event', onEv); resolve(events); }
      if (e.type === 'error') { clearTimeout(timer); svc.off('event', onEv); reject(new Error(`unexpected error event: ${e.message}; events: ${JSON.stringify(events)}`)); }
    };
    svc.on('event', onEv);
  });
}

function makePinJob(outDir, extra = {}) {
  return {
    id: `r25-n25b-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    url: PIN, title: PIN_TITLE, kind: 'video',
    formatId: 'V_HLSV4-1254', outDir,
    subsMode: 'disabled', thumbMode: 'separate',
    sourceId: PIN_ID, requestedHeight: 1152, ...extra,
  };
}

// --- F1: N/A-speed / negative-ETA lines still carry pct + total ---

test('N25b F1: HLS lines with N/A / Unknown speed and negative / Unknown ETA still produce progress events', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r25-n25b-f1-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r25-n25b-f1-vendor-'));
  try {
    const folder = path.join(outDir, `${PIN_TITLE} [${PIN_ID}]`);
    fs.mkdirSync(folder, { recursive: true });
    const final = path.join(folder, `${PIN_TITLE} [${PIN_ID}] [1152p].mp4`);
    // The VM repro's shape: N/A speed + negative ETA, totals wobbling.
    // Three repeats of the same total let the stabilizer confirm it.
    installFakeYtDlpEx(vendor, {
      stdout: [
        `[download] Destination: ${final}`,
        '[download]   8.4% of ~   1.72MiB at        N/A/s ETA -1:56:12 (frag 0/11)',
        '[download]   8.7% of ~   1.76MiB at        N/A/s ETA -1:56:12 (frag 0/11)',
        '[download]   8.3% of ~   1.85MiB at        N/A/s ETA -1:56:12 (frag 0/11)',
        // Same family: yt-dlp spells a missing speed "Unknown B/s"
        // and a missing ETA "ETA Unknown" (its None spellings; the
        // repro log shows ETA Unknown twice). Three identical lines
        // so the stabilizer confirms the 6.40 MiB total.
        '[download]  12.0% of   6.40MiB at        Unknown B/s ETA Unknown (frag 0/11)',
        '[download]  12.0% of   6.40MiB at        Unknown B/s ETA Unknown (frag 0/11)',
        '[download]  12.0% of   6.40MiB at        Unknown B/s ETA Unknown (frag 0/11)',
        '[download]  45.0% of ~   6.40MiB at    1.20MiB/s ETA 00:03 (frag 0/11)',
        `[Merger] Merging formats into "${final}"`,
      ],
      extra: `truncate -s 19342439 ${JSON.stringify(final)}`,
    });
    const svc = new YtdlpService(vendor, { jsRuntime: '' });
    svc._probeMedia = async () => null;
    const eventsP = collectEvents(svc);
    svc.download(makePinJob(outDir));
    const events = await eventsP;
    const prog = events.filter((e) => e.type === 'progress');
    assert.ok(prog.length >= 1, `expected progress events from N/A lines, got ${JSON.stringify(prog)}`);
    assert.ok(prog.some((e) => e.pct > 0 && e.downloaded > 0 && e.total > 0),
      `no event carries pct+downloaded+total: ${JSON.stringify(prog)}`);
    assert.ok(prog.every((e) => Number.isFinite(e.speed) && e.speed >= 0),
      `N/A speed must read as 0, got ${JSON.stringify(prog.map((e) => e.speed))}`);
    assert.ok(prog.every((e) => !String(e.eta || '').startsWith('-')),
      `negative ETA must read as none, got ${JSON.stringify(prog.map((e) => e.eta))}`);
    assert.ok(prog.every((e) => e.eta !== 'Unknown'),
      `Unknown ETA must read as none, got ${JSON.stringify(prog.map((e) => e.eta))}`);
    // The Unknown lines are the only 0-speed lines in the 12-45%
    // band (N/A lines sit at ~8%, the numeric line at 45% with a
    // real speed), so this event can only come from them.
    assert.ok(prog.some((e) => e.speed === 0 && e.pct >= 12 && e.pct < 45),
      `no event from the Unknown-speed lines: ${JSON.stringify(prog)}`);
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});

// --- F2: HLS wobble without a restart never moves pct backwards ---

test('N25b F2: a falling HLS estimate with no restart never lowers pct or downloaded', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r25-n25b-f2-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r25-n25b-f2-vendor-'));
  try {
    const folder = path.join(outDir, `${PIN_TITLE} [${PIN_ID}]`);
    fs.mkdirSync(folder, { recursive: true });
    const final = path.join(folder, `${PIN_TITLE} [${PIN_ID}] [1152p].mp4`);
    // The live shape (r24 H4pin2 t=3.6 -> 4.1 -> 6.1): 38% at 2.5 MB,
    // then 26% at 1.7 MB, then 24% at 1.6 MB - no re-Destination, no
    // "Unable to resume". The old code rescaled pct down each time.
    installFakeYtDlpEx(vendor, {
      stdout: [
        `[download] Destination: ${final}`,
        '[download]  38.0% of   6.40MiB at    1.20MiB/s ETA 00:16',
        '[download]  38.0% of   6.40MiB at    1.20MiB/s ETA 00:16',
        '[download]  38.0% of   6.40MiB at    1.20MiB/s ETA 00:16',
        '[download]  26.0% of   6.40MiB at    1.20MiB/s ETA 00:17',
        '[download]  27.0% of   6.40MiB at    1.10MiB/s ETA 00:18',
        '[download]  24.0% of   6.40MiB at  476.00KiB/s ETA 00:41',
        '[download]  45.0% of   6.40MiB at  233.00KiB/s ETA 01:26',
        `[Merger] Merging formats into "${final}"`,
      ],
      extra: `truncate -s 19342439 ${JSON.stringify(final)}`,
    });
    const svc = new YtdlpService(vendor, { jsRuntime: '' });
    svc._probeMedia = async () => null;
    const eventsP = collectEvents(svc);
    svc.download(makePinJob(outDir));
    const events = await eventsP;
    const prog = events.filter((e) => e.type === 'progress');
    assert.ok(prog.length >= 2, `expected progress events, got ${JSON.stringify(prog)}`);
    assert.ok(!prog.some((e) => e.rescaled), `wobble must not rescale: ${JSON.stringify(prog)}`);
    for (let i = 1; i < prog.length; i++) {
      assert.ok(prog[i].pct >= prog[i - 1].pct,
        `pct fell ${prog[i - 1].pct} -> ${prog[i].pct}: ${JSON.stringify(prog)}`);
      assert.ok(prog[i].downloaded >= prog[i - 1].downloaded,
        `downloaded fell ${prog[i - 1].downloaded} -> ${prog[i].downloaded}: ${JSON.stringify(prog)}`);
    }
    assert.ok(prog[prog.length - 1].pct >= 38, `pct never reaches its 38% peak again: ${JSON.stringify(prog)}`);
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});

// --- F3: the ffmpeg-HLS retry holds the row and the disk ticker never moves it backwards ---

test('N25b F3: a silent ffmpeg-HLS retry holds the row instead of zeroing it', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r25-n25b-f3-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r25-n25b-f3-vendor-'));
  try {
    const folder = path.join(outDir, `${PIN_TITLE} [${PIN_ID}]`);
    const dest = path.join(folder, `${PIN_TITLE} [${PIN_ID}] [1152p].mp4`);
    const argsFile = path.join(outDir, 'argv.log');
    const counterFile = path.join(outDir, 'count');
    // Stateful fake (node): invocation 1 = native HLS attempt - three
    // identical lines so the stabilizer shows 32%, then Conflicting
    // range on stdout + "downloaded file is empty" on stderr, exit 1.
    // Invocation 2 = ffmpeg attempt - one Destination, then silence
    // while the output file grows in steps (the live ffmpeg phase),
    // then the Merger line, exit 0. argv is logged per invocation.
    const dir = path.join(vendor, 'yt-dlp');
    fs.mkdirSync(dir, { recursive: true });
    const fake = path.join(dir, 'yt-dlp.exe');
    const script = '#!/bin/sh\n' + '// 2>/dev/null; exec node \"$0\" \"$@\"\n'
      + 'const fs = require("fs");\n'
      + `const dest = ${JSON.stringify(dest)};\n`
      + `const folder = ${JSON.stringify(folder)};\n`
      + `const argsFile = ${JSON.stringify(argsFile)};\n`
      + `const counterFile = ${JSON.stringify(counterFile)};\n`
      + 'fs.appendFileSync(argsFile, process.argv.slice(2).join(" ") + "\\n---\\n");\n'
      + 'let n = 0;\n'
      + 'try { n = parseInt(fs.readFileSync(counterFile, "utf8"), 10) || 0; } catch (_) {}\n'
      + 'fs.writeFileSync(counterFile, String(n + 1));\n'
      + 'fs.mkdirSync(folder, { recursive: true });\n'
      + 'const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);\n'
      + 'if (n === 0) {\n'
      + '  console.log("[download] Destination: " + dest.replace(/\\.mp4$/, ".fV_HLSV4-1254.mp4"));\n'
      + '  for (let i = 0; i < 3; i++) console.log("[download]  32.0% of  157.70MiB at    2.50MiB/s ETA 00:10");\n'
      + '  console.log("[download] Got error: Conflicting range. (start=974 > end=973). Retrying (1/5)...");\n'
      + '  console.log("[download] Got error: Conflicting range. (start=974 > end=973). Giving up after 5 retries");\n'
      + '  console.error("ERROR: The downloaded file is empty");\n'
      + '  process.exit(1);\n'
      + '} else {\n'
      + '  console.log("[download] Destination: " + dest);\n'
      // Grow the ffmpeg output in 4 steps over ~8 s of silence.
      + '  const sizes = [4000000, 9000000, 14000000, 19342439];\n'
      + '  for (const s of sizes) { fs.writeFileSync(dest, Buffer.alloc(s, 0x41)); sleep(2000); }\n'
      + '  console.log("[Merger] Merging formats into \\"" + dest + "\\"");\n'
      + '  process.exit(0);\n'
      + '}\n';
    fs.writeFileSync(fake, script, { mode: 0o755 });
    const svc = new YtdlpService(vendor, { jsRuntime: '' });
    svc._probeMedia = async () => null;
    const eventsP = collectEvents(svc, 45000);
    svc.download(makePinJob(outDir));
    const events = await eventsP;
    const done = events.find((e) => e.type === 'done');
    assert.ok(done, 'the ffmpeg retry completes the job');
    assert.ok(done.size > 0, 'done carries the landed file size');
    // The retry really used the ffmpeg HLS downloader.
    const argv = fs.readFileSync(argsFile, 'utf8').split('\n---\n').filter(Boolean);
    assert.equal(argv.length, 2, `expected two spawns, got ${argv.length}`);
    assert.ok(!argv[0].includes('--hls-prefer-ffmpeg'), 'the first attempt is native');
    assert.ok(argv[1].includes('--hls-prefer-ffmpeg'), 'the retry asks for the ffmpeg HLS downloader');
    const prog = events.filter((e) => e.type === 'progress');
    // The hold (round 28): a rescaled ffmpeg-phase event at the retry
    // start that KEEPS the dead attempt's 32% (and its downloaded
    // bytes) instead of zeroing the row - the video bytes are already
    // on disk and the retry reuses them, so 0% was a lie.
    const reset = prog.find((e) => e.rescaled && e.phase === 'ffmpeg' && e.pct === 32 && e.downloaded > 0);
    assert.ok(reset, `no ffmpeg-retry hold event: ${JSON.stringify(prog)}`);
    // The row never falls to 0% (or below the held 32%) anywhere in
    // the retry: no reset-to-zero, and the disk ticker never moves it
    // backwards while its sum sits below the held numbers.
    assert.ok(!prog.some((e) => e.phase === 'ffmpeg' && e.pct === 0),
      `row fell to 0% during the ffmpeg retry: ${JSON.stringify(prog)}`);
    assert.ok(prog.filter((e) => e.phase === 'ffmpeg').every((e) => e.pct >= 32),
      `row fell below the held 32% during the ffmpeg retry: ${JSON.stringify(prog)}`);
    // The ffmpeg-phase events still carry real downloaded bytes.
    const ticked = prog.filter((e) => e.phase === 'ffmpeg' && e.downloaded > 0);
    assert.ok(ticked.length >= 1, `no ffmpeg-phase event with downloaded bytes: ${JSON.stringify(prog)}`);
    for (let i = 1; i < ticked.length; i++) {
      assert.ok(ticked[i].downloaded >= ticked[i - 1].downloaded,
        `ffmpeg-phase downloaded must not fall: ${JSON.stringify(ticked)}`);
    }
    assert.ok(ticked[ticked.length - 1].downloaded > 1000,
      `ffmpeg-phase event must report real downloaded bytes: ${JSON.stringify(ticked)}`);
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});

// --- F3b (round 27, P0-2): the same silent ffmpeg retry, but the
// Destination line never arrives - the ticker must still move off
// the run-folder scan, and the diagnostic log must say so.
test('N25b F3b: a silent ffmpeg-HLS retry with no Destination line still holds the row', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r25-n25b-f3b-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r25-n25b-f3b-vendor-'));
  try {
    const folder = path.join(outDir, `${PIN_TITLE} [${PIN_ID}]`);
    // The live precondition: the folder exists (a previous run of
    // this pin left it), so runFolder resolves and the folder scan
    // can see the retry's output file.
    fs.mkdirSync(folder, { recursive: true });
    const dest = path.join(folder, `${PIN_TITLE} [${PIN_ID}] [1152p].mp4`);
    const argsFile = path.join(outDir, 'argv.log');
    const counterFile = path.join(outDir, 'count');
    // Stateful fake (node): invocation 1 = native HLS attempt - three
    // identical lines so the stabilizer shows 32%, then Conflicting
    // range on stdout + "downloaded file is empty" on stderr, exit 1.
    // Invocation 2 = ffmpeg attempt - one Destination, then silence
    // while the output file grows in steps (the live ffmpeg phase),
    // then the Merger line, exit 0. argv is logged per invocation.
    const dir = path.join(vendor, 'yt-dlp');
    fs.mkdirSync(dir, { recursive: true });
    const fake = path.join(dir, 'yt-dlp.exe');
    const script = '#!/bin/sh\n' + '// 2>/dev/null; exec node \"$0\" \"$@\"\n'
      + 'const fs = require("fs");\n'
      + `const dest = ${JSON.stringify(dest)};\n`
      + `const folder = ${JSON.stringify(folder)};\n`
      + `const argsFile = ${JSON.stringify(argsFile)};\n`
      + `const counterFile = ${JSON.stringify(counterFile)};\n`
      + 'fs.appendFileSync(argsFile, process.argv.slice(2).join(" ") + "\\n---\\n");\n'
      + 'let n = 0;\n'
      + 'try { n = parseInt(fs.readFileSync(counterFile, "utf8"), 10) || 0; } catch (_) {}\n'
      + 'fs.writeFileSync(counterFile, String(n + 1));\n'
      + 'fs.mkdirSync(folder, { recursive: true });\n'
      + 'const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);\n'
      + 'if (n === 0) {\n'
      + '  console.log("[download] Destination: " + dest.replace(/\\.mp4$/, ".fV_HLSV4-1254.mp4"));\n'
      + '  for (let i = 0; i < 3; i++) console.log("[download]  32.0% of  157.70MiB at    2.50MiB/s ETA 00:10");\n'
      + '  console.log("[download] Got error: Conflicting range. (start=974 > end=973). Retrying (1/5)...");\n'
      + '  console.log("[download] Got error: Conflicting range. (start=974 > end=973). Giving up after 5 retries");\n'
      + '  console.error("ERROR: The downloaded file is empty");\n'
      + '  process.exit(1);\n'
      + '} else {\n'
      // No Destination line at all: the retry's output grows on the
      // path the folder scan must find on its own.
      // Grow the ffmpeg output in 4 steps over ~8 s of silence.
      + '  const sizes = [4000000, 9000000, 14000000, 19342439];\n'
      + '  for (const s of sizes) { fs.writeFileSync(dest, Buffer.alloc(s, 0x41)); sleep(2000); }\n'
      + '  console.log("[Merger] Merging formats into \\"" + dest + "\\"");\n'
      + '  process.exit(0);\n'
      + '}\n';
    fs.writeFileSync(fake, script, { mode: 0o755 });
    const svc = new YtdlpService(vendor, { jsRuntime: '' });
    svc._probeMedia = async () => null;
    const eventsP = collectEvents(svc, 45000);
    svc.download(makePinJob(outDir));
    const events = await eventsP;
    const done = events.find((e) => e.type === 'done');
    assert.ok(done, 'the ffmpeg retry completes the job');
    assert.ok(done.size > 0, 'done carries the landed file size');
    // The retry really used the ffmpeg HLS downloader.
    const argv = fs.readFileSync(argsFile, 'utf8').split('\n---\n').filter(Boolean);
    assert.equal(argv.length, 2, `expected two spawns, got ${argv.length}`);
    assert.ok(!argv[0].includes('--hls-prefer-ffmpeg'), 'the first attempt is native');
    assert.ok(argv[1].includes('--hls-prefer-ffmpeg'), 'the retry asks for the ffmpeg HLS downloader');
    const prog = events.filter((e) => e.type === 'progress');
    // The hold (round 28): a rescaled ffmpeg-phase event at the retry
    // start that KEEPS the dead attempt's 32% (and its downloaded
    // bytes) instead of zeroing the row - the video bytes are already
    // on disk and the retry reuses them, so 0% was a lie.
    const reset = prog.find((e) => e.rescaled && e.phase === 'ffmpeg' && e.pct === 32 && e.downloaded > 0);
    assert.ok(reset, `no ffmpeg-retry hold event: ${JSON.stringify(prog)}`);
    // The row never falls to 0% (or below the held 32%) anywhere in
    // the retry: no reset-to-zero, and the disk ticker never moves it
    // backwards while its sum sits below the held numbers.
    assert.ok(!prog.some((e) => e.phase === 'ffmpeg' && e.pct === 0),
      `row fell to 0% during the ffmpeg retry: ${JSON.stringify(prog)}`);
    assert.ok(prog.filter((e) => e.phase === 'ffmpeg').every((e) => e.pct >= 32),
      `row fell below the held 32% during the ffmpeg retry: ${JSON.stringify(prog)}`);
    // The ffmpeg-phase events still carry real downloaded bytes.
    const ticked = prog.filter((e) => e.phase === 'ffmpeg' && e.downloaded > 0);
    assert.ok(ticked.length >= 1, `no ffmpeg-phase event with downloaded bytes: ${JSON.stringify(prog)}`);
    for (let i = 1; i < ticked.length; i++) {
      assert.ok(ticked[i].downloaded >= ticked[i - 1].downloaded,
        `ffmpeg-phase downloaded must not fall: ${JSON.stringify(ticked)}`);
    }
    assert.ok(ticked[ticked.length - 1].downloaded > 1000,
      `ffmpeg-phase event must report real downloaded bytes: ${JSON.stringify(ticked)}`);
    // The diagnostic: the watch set was empty on the Destination
    // side and fed by the folder scan.
    const diag = events.filter((e) => e.type === 'log' && /disk ticker: partDests=0/.test(e.message || ''));
    assert.ok(diag.length >= 1, `no disk-ticker diagnostic with empty partDests: ${JSON.stringify(events.filter((e) => e.type === 'log'))}`);
    assert.ok(diag.some((e) => /runFolderFiles=1/.test(e.message)), `diagnostic must name the folder file: ${JSON.stringify(diag)}`);
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});
// --- F3c (round 28): the ffmpeg retry is NOT silent at the child
// level - ffmpeg prints `time=` progress to stderr, which yt-dlp
// forwards. The row must walk from the held pct to 99% on the
// remux clock instead of freezing at the held pct for ~22 s.
test('N25b F3c: a silent-looking ffmpeg-HLS retry moves the row on the ffmpeg remux clock', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r25-n25b-f3c-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r25-n25b-f3c-vendor-'));
  try {
    const folder = path.join(outDir, `${PIN_TITLE} [${PIN_ID}]`);
    const dest = path.join(folder, `${PIN_TITLE} [${PIN_ID}] [1152p].mp4`);
    const argsFile = path.join(outDir, 'argv.log');
    const counterFile = path.join(outDir, 'count');
    const dir = path.join(vendor, 'yt-dlp');
    fs.mkdirSync(dir, { recursive: true });
    const fake = path.join(dir, 'yt-dlp.exe');
    const script = '#!/bin/sh\n' + '// 2>/dev/null; exec node \"$0\" \"$@\"\n'
      + 'const fs = require("fs");\n'
      + `const dest = ${JSON.stringify(dest)};\n`
      + `const folder = ${JSON.stringify(folder)};\n`
      + `const argsFile = ${JSON.stringify(argsFile)};\n`
      + `const counterFile = ${JSON.stringify(counterFile)};\n`
      + 'fs.appendFileSync(argsFile, process.argv.slice(2).join(" ") + "\\n---\\n");\n'
      + 'let n = 0;\n'
      + 'try { n = parseInt(fs.readFileSync(counterFile, "utf8"), 10) || 0; } catch (_) {}\n'
      + 'fs.writeFileSync(counterFile, String(n + 1));\n'
      + 'fs.mkdirSync(folder, { recursive: true });\n'
      + 'const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);\n'
      + 'if (n === 0) {\n'
      + '  console.log("[download] Destination: " + dest.replace(/\\.mp4$/, ".fV_HLSV4-1254.mp4"));\n'
      + '  for (let i = 0; i < 3; i++) console.log("[download]  32.0% of  157.70MiB at    2.50MiB/s ETA 00:10");\n'
      + '  console.log("[download] Got error: Conflicting range. (start=974 > end=973). Retrying (1/5)...");\n'
      + '  console.log("[download] Got error: Conflicting range. (start=974 > end=973). Giving up after 5 retries");\n'
      + '  console.error("ERROR: The downloaded file is empty");\n'
      + '  process.exit(1);\n'
      + '} else {\n'
      + '  console.log("[download] Destination: " + dest);\n'
      + '  const sizes = [4000000, 9000000, 14000000, 19342439];\n'
      + '  for (const s of sizes) { fs.writeFileSync(dest, Buffer.alloc(s, 0x41)); sleep(1500); }\n'
      + '  process.stderr.write("Duration: 00:00:20.53, start: 0.000000, bitrate: 0 kb/s\\n");\n'
      + '  process.stderr.write("frame=  100 fps=0.0 q=-1.0 size=  1024KiB time=00:00:05.00 bitrate=1000.0kbits/s speed=10.0x\\r"); sleep(1500);\n'
      + '  process.stderr.write("frame=  300 fps=0.0 q=-1.0 size=  2048KiB time=00:00:12.00 bitrate=1100.0kbits/s speed=12.0x\\r"); sleep(1500);\n'
      + '  process.stderr.write("frame=  616 fps=0.0 q=-1.0 Lsize=  3158KiB time=00:00:20.53 bitrate=1249.9kbits/s speed=22.5x\\r"); sleep(1000);\n'
      + '  console.log("[Merger] Merging formats into \\"" + dest + "\\"");\n'
      + '  process.exit(0);\n'
      + '}\n';
    fs.writeFileSync(fake, script, { mode: 0o755 });
    const svc = new YtdlpService(vendor, { jsRuntime: '' });
    svc._probeMedia = async () => null;
    const eventsP = collectEvents(svc, 45000);
    svc.download(makePinJob(outDir));
    const events = await eventsP;
    const done = events.find((e) => e.type === 'done');
    assert.ok(done, 'the ffmpeg retry completes the job');
    const argv = fs.readFileSync(argsFile, 'utf8').split('\n---\n').filter(Boolean);
    assert.equal(argv.length, 2, `expected two spawns, got ${argv.length}`);
    assert.ok(argv[1].includes('--hls-prefer-ffmpeg'), 'the retry asks for the ffmpeg HLS downloader');
    const prog = events.filter((e) => e.type === 'progress');
    // The hold first: the retry starts at the dead attempt's 32%.
    const reset = prog.find((e) => e.rescaled && e.phase === 'ffmpeg' && e.pct === 32 && e.downloaded > 0);
    assert.ok(reset, `no ffmpeg-retry hold event: ${JSON.stringify(prog)}`);
    // The remux clock then walks the row up: time= 5s -> ~48%,
    // 12s -> ~71%, 20.53s -> 99%. Strictly increasing, never
    // below the held 32%, never 0%.
    const remux = prog.filter((e) => e.phase === 'ffmpeg' && e.pct > 32);
    assert.ok(remux.length >= 2, `no remux progress events: ${JSON.stringify(prog)}`);
    for (let i = 1; i < remux.length; i++) {
      assert.ok(remux[i].pct > remux[i - 1].pct,
        `remux pct must climb: ${JSON.stringify(remux)}`);
    }
    assert.ok(remux[remux.length - 1].pct >= 90,
      `remux must reach the high 90s: ${JSON.stringify(remux)}`);
    assert.ok(prog.filter((e) => e.phase === 'ffmpeg').every((e) => e.pct >= 32),
      `row fell below the held 32% during the ffmpeg retry: ${JSON.stringify(prog)}`);
    assert.ok(!prog.some((e) => e.phase === 'ffmpeg' && e.pct === 0),
      `row fell to 0% during the ffmpeg retry: ${JSON.stringify(prog)}`);
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});
// --- F3d (round 28): the disk ticker's gate is the ROW's stall,
// not the send silence. yt-dlp re-prints the same HLS progress
// line (same pct, new speed/total) for seconds while the video leg
// grows, and each re-print refreshed lastSentAt so the ticker never
// fired (pin 498 froze 18 s at 23% while .part grew 17.9 -> 19.36
// MB). Here invocation 1 prints a stuck 10% line while the dest
// file grows; the ticker must lift the row on real disk bytes.
test('N25b F3d: a stuck HLS progress line must not starve the disk ticker', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r25-n25b-f3d-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r25-n25b-f3d-vendor-'));
  try {
    const folder = path.join(outDir, `${PIN_TITLE} [${PIN_ID}]`);
    const dest = path.join(folder, `${PIN_TITLE} [${PIN_ID}] [1152p].mp4`);
    const argsFile = path.join(outDir, 'argv.log');
    const counterFile = path.join(outDir, 'count');
    const dir = path.join(vendor, 'yt-dlp');
    fs.mkdirSync(dir, { recursive: true });
    const fake = path.join(dir, 'yt-dlp.exe');
    const script = '#!/bin/sh\n' + '// 2>/dev/null; exec node \"$0\" \"$@\"\n'
      + 'const fs = require("fs");\n'
      + `const dest = ${JSON.stringify(dest)};\n`
      + `const folder = ${JSON.stringify(folder)};\n`
      + `const argsFile = ${JSON.stringify(argsFile)};\n`
      + `const counterFile = ${JSON.stringify(counterFile)};\n`
      + 'fs.appendFileSync(argsFile, process.argv.slice(2).join(" ") + "\\n---\\n");\n'
      + 'let n = 0;\n'
      + 'try { n = parseInt(fs.readFileSync(counterFile, "utf8"), 10) || 0; } catch (_) {}\n'
      + 'fs.writeFileSync(counterFile, String(n + 1));\n'
      + 'fs.mkdirSync(folder, { recursive: true });\n'
      + 'const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);\n'
      + 'if (n === 0) {\n'
      + '  console.log("[download] Destination: " + dest.replace(/\\.mp4$/, ".fV_HLSV4-1254.mp4"));\n'
      + '  const part = dest.replace(/\\.mp4$/, ".fV_HLSV4-1254.mp4.part");\n'
      + '  const sizes = [4000000, 9000000, 14000000, 19000000, 24000000, 29000000, 34000000];\n'
      + '  for (const s of sizes) { fs.writeFileSync(part, Buffer.alloc(s, 0x41)); console.log("[download]  10.0% of    1.90MiB at    2.50MiB/s ETA 00:10"); sleep(2000); }\n'
      + '  console.log("[download] Got error: Conflicting range. (start=974 > end=973). Retrying (1/5)...");\n'
      + '  console.log("[download] Got error: Conflicting range. (start=974 > end=973). Giving up after 5 retries");\n'
      + '  console.error("ERROR: The downloaded file is empty");\n'
      + '  process.exit(1);\n'
      + '} else {\n'
      + '  console.log("[download] Destination: " + dest);\n'
      + '  const sizes = [4000000, 9000000, 14000000, 19342439];\n'
      + '  for (const s of sizes) { fs.writeFileSync(dest, Buffer.alloc(s, 0x41)); sleep(1500); }\n'
      + '  console.log("[Merger] Merging formats into \\"" + dest + "\\"");\n'
      + '  process.exit(0);\n'
      + '}\n';
    fs.writeFileSync(fake, script, { mode: 0o755 });
    const svc = new YtdlpService(vendor, { jsRuntime: '' });
    svc._probeMedia = async () => null;
    const eventsP = collectEvents(svc, 45000);
    svc.download(makePinJob(outDir));
    const events = await eventsP;
    const done = events.find((e) => e.type === 'done');
    assert.ok(done, 'the ffmpeg retry completes the job');
    const prog = events.filter((e) => e.type === 'progress');
    const firstFfmpeg = prog.findIndex((e) => e.phase === 'ffmpeg');
    assert.ok(firstFfmpeg >= 0, 'the retry ran');
    // Before the retry, the ticker must have lifted the row off
    // real disk bytes (19 MB on disk against a 1.90 MiB total) even
    // though every printed line said 10%.
    const before = prog.slice(0, firstFfmpeg);
    const lift = before.find((e) => e.pct > 10 && e.rescaled);
    assert.ok(lift, `no ticker lift before the retry: ${JSON.stringify(before)}`);
    assert.ok(before.every((e) => e.pct >= 10),
      `row fell below the stuck 10% line: ${JSON.stringify(before)}`);
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});
// --- F3e (round 28): the ffmpeg-HLS retry's fragment download is
// silent at the child level (no progress lines, no ffmpeg time=
// lines until the mux) AND invisible to the disk ticker (the
// .part only appears at the mux, and the folder scan excludes
// .part-Frag<N>.part files) - live, pin 498 froze 16 s at 44.6%
// while the 24 fragments downloaded. The ticker now counts the
// retry's fragment files (progress signal, not resume state) and
// climbs the row on the disk delta since its last advance, so the
// row must walk up from the held 32% while the fragments arrive.
test('N25b F3e: a silent ffmpeg-HLS retry climbs the row on its fragment files', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r25-n25b-f3e-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r25-n25b-f3e-vendor-'));
  try {
    const folder = path.join(outDir, `${PIN_TITLE} [${PIN_ID}]`);
    const dest = path.join(folder, `${PIN_TITLE} [${PIN_ID}] [1152p].mp4`);
    const argsFile = path.join(outDir, 'argv.log');
    const counterFile = path.join(outDir, 'count');
    const dir = path.join(vendor, 'yt-dlp');
    fs.mkdirSync(dir, { recursive: true });
    const fake = path.join(dir, 'yt-dlp.exe');
    const script = '#!/bin/sh\n' + '// 2>/dev/null; exec node \"$0\" \"$@\"\n'
      + 'const fs = require("fs");\n'
      + `const dest = ${JSON.stringify(dest)};\n`
      + `const folder = ${JSON.stringify(folder)};\n`
      + `const argsFile = ${JSON.stringify(argsFile)};\n`
      + `const counterFile = ${JSON.stringify(counterFile)};\n`
      + 'fs.appendFileSync(argsFile, process.argv.slice(2).join(" ") + "\\n---\\n");\n'
      + 'let n = 0;\n'
      + 'try { n = parseInt(fs.readFileSync(counterFile, "utf8"), 10) || 0; } catch (_) {}\n'
      + 'fs.writeFileSync(counterFile, String(n + 1));\n'
      + 'fs.mkdirSync(folder, { recursive: true });\n'
      + 'const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);\n'
      + 'if (n === 0) {\n'
      + '  console.log("[download] Destination: " + dest.replace(/\\.mp4$/, ".fV_HLSV4-1254.mp4"));\n'
      + '  for (let i = 0; i < 3; i++) console.log("[download]  32.0% of  157.70MiB at    2.50MiB/s ETA 00:10");\n'
      + '  console.log("[download] Got error: Conflicting range. (start=974 > end=973). Retrying (1/5)...");\n'
      + '  console.log("[download] Got error: Conflicting range. (start=974 > end=973). Giving up after 5 retries");\n'
      + '  console.error("ERROR: The downloaded file is empty");\n'
      + '  process.exit(1);\n'
      + '} else {\n'
      + '  console.log("[download] Destination: " + dest);\n'
      + '  for (let i = 0; i < 5; i++) { fs.writeFileSync(dest + ".part-Frag" + i + ".part", Buffer.alloc(3868488, 0x41)); sleep(2500); }\n'
      + '  fs.writeFileSync(dest, Buffer.alloc(19342439, 0x41));\n'
      + '  console.log("[Merger] Merging formats into \\"" + dest + "\\"");\n'
      + '  process.exit(0);\n'
      + '}\n';
    fs.writeFileSync(fake, script, { mode: 0o755 });
    const svc = new YtdlpService(vendor, { jsRuntime: '' });
    svc._probeMedia = async () => null;
    const eventsP = collectEvents(svc, 45000);
    svc.download(makePinJob(outDir));
    const events = await eventsP;
    const done = events.find((e) => e.type === 'done');
    assert.ok(done, 'the ffmpeg retry completes the job');
    const argv = fs.readFileSync(argsFile, 'utf8').split('\n---\n').filter(Boolean);
    assert.equal(argv.length, 2, `expected two spawns, got ${argv.length}`);
    assert.ok(argv[1].includes('--hls-prefer-ffmpeg'), 'the retry asks for the ffmpeg HLS downloader');
    const prog = events.filter((e) => e.type === 'progress');
    const reset = prog.find((e) => e.rescaled && e.phase === 'ffmpeg' && e.pct === 32 && e.downloaded > 0);
    assert.ok(reset, `no ffmpeg-retry hold event: ${JSON.stringify(prog)}`);
    // The fragment download moves the row: the ticker counts the
    // .part-Frag files and climbs on the disk delta since the last
    // advance (32% -> ~37% -> ~39% -> ~41% against the inflated
    // 157.70 MiB total). Strictly increasing, never below the held
    // 32%, never 0%.
    const climb = prog.filter((e) => e.phase === 'ffmpeg' && e.pct > 32);
    assert.ok(climb.length >= 2, `no fragment climb events: ${JSON.stringify(prog)}`);
    for (let i = 1; i < climb.length; i++) {
      assert.ok(climb[i].pct > climb[i - 1].pct,
        `fragment climb pct must rise: ${JSON.stringify(climb)}`);
    }
    assert.ok(climb[climb.length - 1].pct >= 36,
      `fragment climb must clear 36%: ${JSON.stringify(climb)}`);
    assert.ok(prog.filter((e) => e.phase === 'ffmpeg').every((e) => e.pct >= 32),
      `row fell below the held 32% during the ffmpeg retry: ${JSON.stringify(prog)}`);
    assert.ok(!prog.some((e) => e.phase === 'ffmpeg' && e.pct === 0),
      `row fell to 0% during the ffmpeg retry: ${JSON.stringify(prog)}`);
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});
// --- F3f (round 28): the ffmpeg-HLS retry fetches its segments
// silently - no frame= lines, no disk growth, no fragment files
// (live, pin 498 on 6.1.35: frags=0, disk flat, row 8 s at 44.6%).
// The only signal before the mux is ffmpeg opening each HLS input
// (`[in#N @ ...] Opening '<url>' for reading`). Each newly opened
// input is a real milestone, so the row must step a third of the
// way from the held pct to 99% per input (32% -> ~54% -> ~77%).
test('N25b F3f: a silent ffmpeg-HLS retry steps the row on ffmpeg input openings', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r25-n25b-f3f-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r25-n25b-f3f-vendor-'));
  try {
    const folder = path.join(outDir, `${PIN_TITLE} [${PIN_ID}]`);
    const dest = path.join(folder, `${PIN_TITLE} [${PIN_ID}] [1152p].mp4`);
    const argsFile = path.join(outDir, 'argv.log');
    const counterFile = path.join(outDir, 'count');
    const dir = path.join(vendor, 'yt-dlp');
    fs.mkdirSync(dir, { recursive: true });
    const fake = path.join(dir, 'yt-dlp.exe');
    const script = '#!/bin/sh\n' + '// 2>/dev/null; exec node \"$0\" \"$@\"\n'
      + 'const fs = require("fs");\n'
      + `const dest = ${JSON.stringify(dest)};\n`
      + `const folder = ${JSON.stringify(folder)};\n`
      + `const argsFile = ${JSON.stringify(argsFile)};\n`
      + `const counterFile = ${JSON.stringify(counterFile)};\n`
      + 'fs.appendFileSync(argsFile, process.argv.slice(2).join(" ") + "\\n---\\n");\n'
      + 'let n = 0;\n'
      + 'try { n = parseInt(fs.readFileSync(counterFile, "utf8"), 10) || 0; } catch (_) {}\n'
      + 'fs.writeFileSync(counterFile, String(n + 1));\n'
      + 'fs.mkdirSync(folder, { recursive: true });\n'
      + 'const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);\n'
      + 'if (n === 0) {\n'
      + '  console.log("[download] Destination: " + dest.replace(/\\.mp4$/, ".fV_HLSV4-1254.mp4"));\n'
      + '  for (let i = 0; i < 3; i++) console.log("[download]  32.0% of  157.70MiB at    2.50MiB/s ETA 00:10");\n'
      + '  console.log("[download] Got error: Conflicting range. (start=974 > end=973). Retrying (1/5)...");\n'
      + '  console.log("[download] Got error: Conflicting range. (start=974 > end=973). Giving up after 5 retries");\n'
      + '  console.error("ERROR: The downloaded file is empty");\n'
      + '  process.exit(1);\n'
      + '} else {\n'
      + '  console.log("[download] Destination: " + dest);\n'
      + '  process.stderr.write("[in#0 @ 0000008000600840] Opening \'https://v1.pinimg.com/videos/iht/hls/fc/01/10/fc01103ac9bc25e6ebc1ef8935974d50_640w.cmfv\' for reading\\n"); sleep(2000);\n'
      + '  process.stderr.write("[in#1 @ 0000008001547480] Opening \'https://v1.pinimg.com/videos/iht/hls/fc/01/10/fc01103ac9bc25e6ebc1ef8935974d50_audio.cmfa\' for reading\\n"); sleep(2000);\n'
      + '  fs.writeFileSync(dest, Buffer.alloc(19342439, 0x41));\n'
      + '  console.log("[Merger] Merging formats into \\"" + dest + "\\"");\n'
      + '  process.exit(0);\n'
      + '}\n';
    fs.writeFileSync(fake, script, { mode: 0o755 });
    const svc = new YtdlpService(vendor, { jsRuntime: '' });
    svc._probeMedia = async () => null;
    const eventsP = collectEvents(svc, 45000);
    svc.download(makePinJob(outDir));
    const events = await eventsP;
    const done = events.find((e) => e.type === 'done');
    assert.ok(done, 'the ffmpeg retry completes the job');
    const argv = fs.readFileSync(argsFile, 'utf8').split('\n---\n').filter(Boolean);
    assert.equal(argv.length, 2, `expected two spawns, got ${argv.length}`);
    assert.ok(argv[1].includes('--hls-prefer-ffmpeg'), 'the retry asks for the ffmpeg HLS downloader');
    const prog = events.filter((e) => e.type === 'progress');
    const reset = prog.find((e) => e.rescaled && e.phase === 'ffmpeg' && e.pct === 32 && e.downloaded > 0);
    assert.ok(reset, `no ffmpeg-retry hold event: ${JSON.stringify(prog)}`);
    // One step per opened input: 32% -> ~54% (video) -> ~77%
    // (audio). Strictly increasing, never below the held 32%,
    // never 0%.
    const steps = prog.filter((e) => e.phase === 'ffmpeg' && e.pct > 32);
    assert.ok(steps.length >= 2, `no input-opening step events: ${JSON.stringify(prog)}`);
    for (let i = 1; i < steps.length; i++) {
      assert.ok(steps[i].pct > steps[i - 1].pct,
        `input-opening step pct must rise: ${JSON.stringify(steps)}`);
    }
    assert.ok(steps[steps.length - 1].pct >= 70,
      `input-opening steps must clear 70%: ${JSON.stringify(steps)}`);
    assert.ok(prog.filter((e) => e.phase === 'ffmpeg').every((e) => e.pct >= 32),
      `row fell below the held 32% during the ffmpeg retry: ${JSON.stringify(prog)}`);
    assert.ok(!prog.some((e) => e.phase === 'ffmpeg' && e.pct === 0),
      `row fell to 0% during the ffmpeg retry: ${JSON.stringify(prog)}`);
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});

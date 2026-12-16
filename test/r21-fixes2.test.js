'use strict';
// Round 21, fixes part 2 (v6.1.21): the fresh hunt findings N1,
// N3, N5, N6 from the round-21 hunt on the 6.1.20 install.
//
//  N1. The 99% stall in the YouTube audio/merge phase: mid-download
//      the denominator is the video part alone (BBB 240p: 10.0 MB
//      to 96%), then it jumps to the full total (39.4 MB) and the
//      monotonic pct pins at 99% while the audio downloads (~18 s
//      live, t=18.2-36.5; Mario 144p: same shape, 46.3 MB video,
//      104.0 MB total, ~19 s). Two paths:
//      (a) sizes known: the engine floors the denominator on the
//          button's expected total (video+audio, muxed-aware) from
//          the first progress line, so pct climbs smoothly across
//          both parts; (b) sizes unknown: when a part joins late
//          the engine rescales pct honestly and flags the event
//          with phase 'audio' instead of wearing a fake 99%.
//  N3. Duplicate history entries: one Pinterest pin enqueues TWO
//      jobs with the same URL (video + image), and each terminal
//      event writes its own entry - the Dyson pin showed as
//      "skipped" 21:52:51 and "done" 21:52:58. Entries for the
//      same URL inside a short window merge into one.
//  N5. navHistory "dead": NOT an app bug - see the test below.
//      navHistory is only the i18n key of the Library page's
//      history segment button, not a nav item; the hunt script
//      collected every [data-i18n^="nav"] in the document and
//      clicked that button while the Queue panel was active, so
//      setLibTab ran inside the hidden Library panel and the
//      visible page stayed Queue. Locked here by structure.
//  N6. Icon-only queue-row buttons with empty text: the up/down/
//      folder buttons carry a title tooltip but no aria-label,
//      so they have no accessible name. All three icon-button
//      makers (queue row, history row, library file row) now
//      set aria-label from the same title.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { YtdlpService, createTotalStabilizer } = require('../src/yt');
const { getI18n } = require('../src/i18n');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const app = read('renderer/app.js');
const ytSrc = read('src/yt.js');
const indexHtml = read('renderer/index.html');

function fnBody(src, startMarker, endMarker) {
  const start = src.indexOf(startMarker);
  assert.ok(start >= 0, `${startMarker} must exist`);
  const end = src.indexOf(endMarker, start);
  assert.ok(end > start, `${endMarker} must follow ${startMarker}`);
  return src.slice(start, end);
}

// A stand-in yt-dlp: prints the canned stdout lines, creates the
// merged file itself (truncate = sparse, no RAM), exits 0 - the
// same shape as the r13 fake, plus the file creation the
// verifier needs for a merged run.
function installFakeYtDlp(vendorDir, lines, createCmd) {
  const dir = path.join(vendorDir, 'yt-dlp');
  fs.mkdirSync(dir, { recursive: true });
  const fake = path.join(dir, 'yt-dlp.exe');
  const script = '#!/bin/sh\n'
    + lines.map((l) => `printf '%s\\n' ${JSON.stringify(l)}`).join('\n')
    + (createCmd ? `\n${createCmd}\n` : '')
    + 'exit 0\n';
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

function progressLines(videoPath, audioPath, videoTotal, audioTotal, audioPcts) {
  const lines = [`[download] Destination: ${videoPath}`];
  for (const p of [10, 50, 96, 100]) {
    lines.push(`[download]  ${p}% of ${videoTotal} at    1.00MiB/s ETA 00:0${(100 - p) % 10}`);
  }
  lines.push(`[download] Destination: ${audioPath}`);
  for (const p of audioPcts) {
    lines.push(`[download]  ${p}% of ${audioTotal} at    1.00MiB/s ETA 00:1${p % 10}`);
  }
  return lines;
}

// Live BBB 240p numbers (hunt B2b): video part 10.0 MiB, audio
// 29.4 MiB, full total 39.4 MiB, landed file 41,694,200 B.
const BBB_VIDEO_KB = 10.00 * 1024;
const BBB_AUDIO_KB = 29.40 * 1024;
const BBB_TOTAL_KB = BBB_VIDEO_KB + BBB_AUDIO_KB; // 40345.6
const BBB_FILE_BYTES = 41694200;
// Live Mario 144p numbers (hunt B3b): video 46.3 MiB, audio
// 57.7 MiB, full total 104.0 MiB, landed file 111,323,469 B.
const MARIO_VIDEO_KB = 46.30 * 1024;
const MARIO_AUDIO_KB = 57.70 * 1024;
const MARIO_TOTAL_KB = MARIO_VIDEO_KB + MARIO_AUDIO_KB; // 106496
const MARIO_FILE_BYTES = 111323469;

function makeJob(outDir, extra = {}) {
  return {
    id: `r21n1-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    url: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ', title: 'Big Buck Bunny',
    kind: 'video', formatId: '135', outDir,
    subsMode: 'disabled', thumbMode: 'separate', sourceId: 'aqz-KE-bpKQ',
    duration: 0, ...extra,
  };
}

async function runCanned({ outDir, videoTotal, audioTotal, audioPcts, mergedName, mergedBytes, jobExtra }) {
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r21n1-vendor-'));
  try {
    const videoPath = path.join(outDir, `Big Buck Bunny [aqz-KE-bpKQ].f135.mp4`);
    const audioPath = path.join(outDir, `Big Buck Bunny [aqz-KE-bpKQ].f140.m4a`);
    const mergedPath = path.join(outDir, mergedName);
    const lines = [
      ...progressLines(videoPath, audioPath, videoTotal, audioTotal, audioPcts),
      `[Merger] Merging formats into "${mergedPath}"`,
    ];
    installFakeYtDlp(vendor, lines, `truncate -s ${mergedBytes} ${JSON.stringify(mergedPath)}`);
    const svc = new YtdlpService(vendor, { jsRuntime: '' });
    const eventsP = collectEvents(svc);
    svc.download(makeJob(outDir, jobExtra));
    const events = await eventsP;
    return { events, done: events.find((e) => e.type === 'done') };
  } finally {
    fs.rmSync(vendor, { recursive: true, force: true });
  }
}

function progressEvents(events) {
  return events.filter((e) => e.type === 'progress');
}

// N1 (a), updated for 6.2.8: the expectedTotal denominator floor
// was removed on purpose - a promised total larger than the
// fetched format pinned the row far below the truth for the whole
// download (owner report). The denominator is the actual part sum:
// video-only until the audio part joins and confirms, then the
// full total, with the join-hold (phase 'audio') covering the
// peak - never an unexplained fake-99% stall.
test('N1 (a) BBB 240p: with expectedTotal the denominator follows the part sum to the full 39.4 MB', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r21n1-bbb-'));
  try {
    const { events, done } = await runCanned({
      outDir, videoTotal: '10.00MiB', audioTotal: '29.40MiB', audioPcts: [10, 25, 40, 55, 70, 85, 100],
      mergedName: 'Big Buck Bunny [aqz-KE-bpKQ].mp4', mergedBytes: BBB_FILE_BYTES,
      jobExtra: { expectedTotal: Math.round(BBB_TOTAL_KB * 1024), sizeCap: Math.round(BBB_TOTAL_KB * 1024) },
    });
    assert.ok(done && !done.skipped, 'the run completes as a real download');
    assert.equal(done.size, BBB_FILE_BYTES, 'done carries the landed file size');
    const prog = progressEvents(events);
    assert.ok(prog.length >= 3, `expected progress events, got ${prog.length}`);
    // No floor: the first shown total is the video part alone,
    // and no event ever exceeds the full part sum.
    assert.ok(Math.abs(prog[0].total - BBB_VIDEO_KB) < 1,
      `the first total is the video part (no expectedTotal floor since 6.2.8), got ${prog[0].total}`);
    for (const e of prog) {
      assert.ok(e.total <= BBB_TOTAL_KB + 1, `no event's total exceeds the full part sum, got ${e.total}`);
    }
    // Once the audio part joins and confirms, the denominator is
    // the full total (within 1 KiB: bytes vs parsed MiB floats).
    const last = prog[prog.length - 1];
    assert.ok(Math.abs(last.total - BBB_TOTAL_KB) < 1, `the final total is the full 39.4 MB, got ${last.total}`);
    // Mid-audio numbers are honest: downloaded past the video
    // part against the full denominator.
    const midAudio = prog.find((e) => e.downloaded > BBB_VIDEO_KB && Math.abs(e.total - BBB_TOTAL_KB) < 1);
    assert.ok(midAudio, `no honest mid-audio event: ${JSON.stringify(prog)}`);
    // A stall is 99% AFTER the denominator already knows the
    // full scope with no phase explaining it (the join-hold
    // carries phase 'audio'; the video phase's own 99% is the
    // honest end of the known scope, not a stall).
    const stall = prog.find((e) => e.pct >= 99 && e.total > BBB_VIDEO_KB * 1.05 && e.downloaded < e.total * 0.95 && e.phase !== 'audio');
    assert.ok(!stall, `fake-99% stall event still present: ${JSON.stringify(stall)}`);
    for (let i = 1; i < prog.length; i++) {
      assert.ok(prog[i].pct >= prog[i - 1].pct, `pct fell ${prog[i - 1].pct} -> ${prog[i].pct}`);
    }
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
});

test('N1 (a) Mario 144p: with expectedTotal the denominator follows the part sum to the full 104.0 MB', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r21n1-mario-'));
  try {
    const { events, done } = await runCanned({
      outDir, videoTotal: '46.30MiB', audioTotal: '57.70MiB', audioPcts: [10, 25, 40, 55, 70, 85, 100],
      mergedName: 'Big Buck Bunny [aqz-KE-bpKQ].mp4', mergedBytes: MARIO_FILE_BYTES,
      jobExtra: { expectedTotal: Math.round(MARIO_TOTAL_KB * 1024), sizeCap: Math.round(MARIO_TOTAL_KB * 1024) },
    });
    assert.ok(done && !done.skipped, 'the run completes as a real download');
    const prog = progressEvents(events);
    assert.ok(prog.length >= 3, `expected progress events, got ${prog.length}`);
    assert.ok(Math.abs(prog[0].total - MARIO_VIDEO_KB) < 1,
      `the first total is the video part (no expectedTotal floor since 6.2.8), got ${prog[0].total}`);
    for (const e of prog) {
      assert.ok(e.total <= MARIO_TOTAL_KB + 1, `no event's total exceeds the full part sum, got ${e.total}`);
    }
    const last = prog[prog.length - 1];
    assert.ok(Math.abs(last.total - MARIO_TOTAL_KB) < 1, `the final total is the full 104.0 MB, got ${last.total}`);
    const midAudio = prog.find((e) => e.downloaded > MARIO_VIDEO_KB && Math.abs(e.total - MARIO_TOTAL_KB) < 1);
    assert.ok(midAudio, `no honest mid-audio event: ${JSON.stringify(prog)}`);
    const stall = prog.find((e) => e.pct >= 99 && e.total > MARIO_VIDEO_KB * 1.05 && e.downloaded < e.total * 0.95 && e.phase !== 'audio');
    assert.ok(!stall, `fake-99% stall event still present: ${JSON.stringify(stall)}`);
    for (let i = 1; i < prog.length; i++) {
      assert.ok(prog[i].pct >= prog[i - 1].pct, `pct fell ${prog[i - 1].pct} -> ${prog[i].pct}`);
    }
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
});

// N1 (b): sizes unknown (no sizeCap, no expectedTotal - a
// playlist/batch job). The audio phase lasts long enough live
// (~18 s, dozens of progress lines) for the stall to bite, so
// the canned run uses seven audio lines. Round 27, P1-2
// (join-hold): the bar no longer drops off the 99% peak when
// the audio part joins (pin 498 fell 47% -> 8%) - it holds the
// peak with phase 'audio' until the honest pct catches up, and
// the downloaded/total numbers stay honest throughout. A 99%
// event is a stall only when it carries no phase: the hold
// explains itself with 'audio'.
test('N1 (b) BBB 240p, sizes unknown: a late-joining audio part holds the peak with phase audio', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r21n1-nocap-'));
  try {
    const { events, done } = await runCanned({
      outDir, videoTotal: '10.00MiB', audioTotal: '29.40MiB', audioPcts: [10, 25, 40, 55, 70, 85, 100],
      mergedName: 'Big Buck Bunny [aqz-KE-bpKQ].mp4', mergedBytes: BBB_FILE_BYTES,
      jobExtra: {},
    });
    assert.ok(done && !done.skipped, 'the run completes as a real download');
    const prog = progressEvents(events);
    // A stall is 99% after the denominator already knows the
    // full scope - the video phase's own 99% | 10.0/10.0 is the
    // honest end of the known scope, not a stall.
    const stall = prog.find((e) => e.pct >= 99 && e.total > BBB_VIDEO_KB * 1.05 && e.downloaded < e.total * 0.95 && e.phase !== 'audio');
    assert.ok(!stall, `fake-99% stall event still present: ${JSON.stringify(stall)}`);
    const audioPhase = prog.find((e) => e.phase === 'audio' && e.downloaded > BBB_VIDEO_KB);
    assert.ok(audioPhase, `no audio-phase event: ${JSON.stringify(prog)}`);
    assert.ok(audioPhase.pct >= 99, `the audio-phase event holds the pre-join peak, got ${audioPhase.pct}`);
    assert.ok(Math.abs(audioPhase.total - BBB_TOTAL_KB) < 1, `the hold event carries the joined total, got ${audioPhase.total}`);
    // pct never falls: the join holds the peak instead of rescaling.
    for (let i = 1; i < prog.length; i++) {
      assert.ok(prog[i].pct >= prog[i - 1].pct, `pct fell ${prog[i - 1].pct} -> ${prog[i].pct}: ${JSON.stringify(prog)}`);
    }
    assert.ok(!prog.some((e) => e.rescaled), `the join must not rescale: ${JSON.stringify(prog)}`);
    // The numbers stay honest through the hold: the hold event
    // carries downloaded bytes already past the video part (the
    // audio lines kept arriving while pct held at 99).
    const peakEvent = prog.find((e) => e.pct >= 99 && e.total <= BBB_VIDEO_KB * 1.05);
    assert.ok(peakEvent && audioPhase.downloaded > peakEvent.downloaded,
      `the downloaded bytes grow past the video part through the hold: ${JSON.stringify(prog)}`);
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
});

test('N1 (b): the stabilizer re-anchors its ceiling when a part joins', () => {
  // Without a cap the ceiling is 2x the first estimate - anchored
  // on the video-only total it would clamp the true 39.4 MB total
  // to 20.0 MB. A join re-anchors it on the new scope; the repeat
  // gate still has to confirm the new total before it shows.
  const s = createTotalStabilizer(0);
  const feed = (seq) => seq.map((v) => s(v));
  assert.deepEqual(feed([10.0, 10.0, 10.0]), [0, 0, 10.0], 'video-only total confirms first');
  s.notePartJoined();
  assert.deepEqual(feed([39.4, 39.4, 39.4]), [10.0, 10.0, 39.4],
    'the joined total confirms on its third repeat instead of clamping at 20.0');
  // A spike right after the join still cannot jump the display.
  const s2 = createTotalStabilizer(0);
  s2(10.0); s2(10.0); s2(10.0);
  s2.notePartJoined();
  assert.equal(s2(300.0), 10.0, 'a one-off spike after the join never shows');
  assert.equal(s2(39.4), 10.0, 'the real total still needs its repeats');
});

test('N1: the renderer computes the expected total muxed-aware and plumbs it to the engine', () => {
  assert.ok(app.includes('const videoExpectedTotal = () => {'),
    'the preview computes the button-promised file size (video+audio, muxed-aware)');
  assert.ok(app.includes('expectedTotal: videoExpectedTotal() || undefined'),
    'the video download carries the expected total');
  assert.ok(app.includes('expectedTotal: (info.audio && info.audio.size) || undefined'),
    'the audio-only download carries the audio size as its expected total');
  assert.ok(app.includes('expectedTotal: input.expectedTotal || 0,'),
    'enqueue keeps the expected total on the job');
  assert.ok(app.includes('expectedTotal: j.expectedTotal || undefined,'),
    'the pump passes the expected total to the engine over IPC');
  // The cap is untouched: it stays the stabilizer ceiling, and a
  // muxed row may still double-count the audio there - only the
  // denominator floor is exact.
  assert.ok(app.includes('sizeCap: videoSizeCap() || undefined'),
    'sizeCap keeps its old meaning (stabilizer ceiling)');
  const cap = fnBody(app, 'const videoSizeCap = () => {', 'qs(\'[data-role="download"]\'');
  assert.ok(cap.includes('return v + ((info.audio && info.audio.size) || 0);'),
    'videoSizeCap itself is unchanged');
  const exp = fnBody(app, 'const videoExpectedTotal = () => {', 'qs(\'[data-role="download"]\'');
  assert.ok(exp.includes('row.muxed') && exp.includes('? 0 : a'), 'a muxed row adds no audio - its size already holds it');
  assert.ok(exp.includes('sizeEstimated'), 'a bitrate-guess size is not promised as the denominator');
  assert.ok(ytSrc.includes('expectedTotalKb'), 'the engine reads the expected total');
  assert.ok(ytSrc.includes('phase'), 'the engine flags the audio phase on progress events');
  assert.ok(ytSrc.includes('rescaled'), 'the engine flags the honest pct drop');
  // The renderer accepts the honest drop instead of pinning pct.
  const handler = fnBody(app, "if (e.type === 'progress') {", "if (e.type === 'merging')");
  assert.ok(handler.includes('e.rescaled'), 'the progress handler lets a rescaled event lower pct');
  assert.ok(handler.includes('j.phase = e.phase'), 'the progress handler stores the phase');
  assert.ok(app.includes('T.downloadingAudio'), 'the row shows the audio-phase label instead of a bare pct');
});

// N3: one pin, two jobs, one history entry.
function reviveMerge() {
  const body = fnBody(app,
    'function mergeHistoryEntry(list, entry, nowMs) {',
    'function pushHistory(j) {');
  return eval(`(${body.trim().replace(/;$/, '')})`); // eslint-disable-line no-eval
}

test('N3: same URL 7 s apart (the live Dyson pair) merges into one entry, done wins', () => {
  const merge = reviveMerge();
  const t0 = 1796754721000; // 21:52:01
  const skipped = { title: 'Dyson Purifier Big+Quiet Formaldehyde', url: 'https://www.pinterest.com/pin/10414642883216189/', platform: 'pinterest', status: 'skipped', when: t0 + 50000 };
  const done = { title: 'Dyson Purifier Big+Quiet Formaldehyde', url: 'https://www.pinterest.com/pin/10414642883216189/', platform: 'pinterest', status: 'done', when: t0 + 57000 };
  let list = merge([], skipped, t0 + 50000);
  list = merge(list, done, t0 + 57000);
  assert.equal(list.length, 1, 'the pin is one history entry, not two');
  assert.equal(list[0].status, 'done', 'the newer done overwrites the skip');
  assert.equal(list[0].when, t0 + 57000, 'the entry keeps the newer time');
});

test('N3: reversed order (done first, skip second) still keeps done', () => {
  const merge = reviveMerge();
  const t0 = 1796754721000;
  const done = { title: 'Dyson', url: 'https://x/pin/1/', platform: 'pinterest', status: 'done', when: t0 };
  const skipped = { title: 'Dyson', url: 'https://x/pin/1/', platform: 'pinterest', status: 'skipped', when: t0 + 5000 };
  let list = merge([], done, t0);
  list = merge(list, skipped, t0 + 5000);
  assert.equal(list.length, 1, 'still one entry');
  assert.equal(list[0].status, 'done', 'a later skip must not demote a completed download');
});

test('N3: same URL 10 minutes apart, and a different URL, stay separate entries', () => {
  const merge = reviveMerge();
  const t0 = 1796754721000;
  const a = { title: 'A', url: 'https://x/a/', platform: 'youtube', status: 'done', when: t0 };
  const b = { title: 'A', url: 'https://x/a/', platform: 'youtube', status: 'done', when: t0 + 600000 };
  const c = { title: 'B', url: 'https://x/b/', platform: 'youtube', status: 'done', when: t0 + 7000 };
  let list = merge([], a, t0);
  list = merge(list, b, t0 + 600000);
  assert.equal(list.length, 2, 'a genuine re-download 10 minutes later is its own entry');
  list = merge(list, c, t0 + 607000);
  assert.equal(list.length, 3, 'a different URL never merges');
});

test('N3: pushHistory merges through the helper', () => {
  const body = fnBody(app, 'function pushHistory(j) {', 'function terminalErrorText(j, em) {');
  assert.ok(body.includes('mergeHistoryEntry('), 'pushHistory must merge instead of always unshifting');
});

// N5: navHistory is not a nav item. The hunt script collected
// every [data-i18n^="nav"] in the document - including the
// Library page's history segment button, which stays in the DOM
// while hidden - and clicked it while Queue was active. The
// click ran setLibTab('history') inside the hidden Library
// panel, so the visible page stayed Queue. The real history tab
// works (hunt E2b confirmed it via Library -> History).
test('N5: navHistory is the Library history tab, not a nav item', () => {
  assert.ok(!indexHtml.includes('data-page="history"'), 'there is no History nav button');
  assert.ok(indexHtml.includes('data-lib-tab="history" data-i18n="navHistory"'),
    'navHistory is the i18n key of the Library history segment button');
  assert.ok(app.includes("qsAll('#lib-tabs .seg-btn').forEach((b) => b.addEventListener('click', () => setLibTab(b.dataset.libTab)))"),
    'the segment button switches the Library tab');
  const navKeys = [...indexHtml.matchAll(/data-i18n="(nav[A-Za-z]+)"/g)].map((m) => m[1]);
  assert.deepEqual(navKeys.filter((k) => k !== 'navHistory').sort(),
    ['navAbout', 'navHome', 'navLibrary', 'navQueue', 'navSettings'].sort(),
    'the real nav items are home/queue/library/settings/about only');
});

// N6: icon-only buttons need an accessible name, not just a
// hover tooltip. The hunt read textContent ("", "", "لغو", "")
// - the up/down/folder buttons have title tooltips already,
// but no aria-label, and their SVGs carry no <title>.
test('N6: the queue-row icon buttons set aria-label from their title', () => {
  const paint = fnBody(app, 'function paintJob(j) {', 'function paintJobProgress(j) {');
  assert.ok(paint.includes("b.setAttribute('aria-label', title)"),
    "paintJob's mk must set aria-label, not just title");
  for (const call of [
    "mk('pause', () => pauseJob(j), T.pause)",
    "mk('up', () => bumpPriority(j, 1), T.priorityUp)",
    "mk('down', () => bumpPriority(j, -1), T.priorityDown)",
    "mk('folder', () => K.openFolder(j.fileDir || j.outDir || downloadsDir), T.openFolder)",
    "mk('trash', () => removeJob(j), T.remove)",
  ]) {
    assert.ok(paint.includes(call), `queue-row icon button still passes its title: ${call}`);
  }
});

test('N6: the history-row and library file-row icon buttons set aria-label too', () => {
  const hist = fnBody(app, 'function historyRow(h) {', 'function renderHistory()');
  assert.ok(hist.includes("b.setAttribute('aria-label'"), 'the history folder button needs an accessible name');
  const lib = fnBody(app, "const mk = (ico, title, fn) => {", "mk('play', T.openFile,");
  assert.ok(lib.includes("b.setAttribute('aria-label'"), 'the library file buttons need an accessible name');
});

test('N6: every icon-button title key exists in all 7 locales, and so does the audio-phase label', () => {
  const keys = ['pause', 'priorityUp', 'priorityDown', 'openFolder', 'remove',
    'openFile', 'toGif', 'openContaining', 'copyPath', 'deleteFile', 'downloadingAudio'];
  for (const lang of ['fa', 'en', 'de', 'ar', 'es', 'ru', 'zh']) {
    const strings = getI18n(lang);
    for (const k of keys) {
      assert.ok(typeof strings[k] === 'string' && strings[k].length > 0,
        `${k} must exist in ${lang}`);
    }
  }
});

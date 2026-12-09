'use strict';
/**
 * Round 27, P1-2 tests (v6.1.30): the join-hold.
 *
 * Pin 498 fell 47% -> 8% when the audio part joined: the total
 * grew (the audio part's scope arrived) while the bytes did not
 * fall, and the old join block rescaled pct down to the honest
 * value and flagged it, so the row looked broken. The join
 * now HOLDS the bar at the pre-join peak with phase 'audio'
 * until the honest pct catches up, then releases it - no
 * rescaled flag, no drop, and the downloaded/total numbers
 * stay honest in every event. A real restart (the bytes fell)
 * still passes once through the untouched N17 block.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { YtdlpService } = require('../src/yt');

// A stand-in yt-dlp: prints the canned stdout lines, creates the
// merged file itself (truncate = sparse, no RAM), exits 0 - the
// same shape as the r13/r21 fake.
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

function progressLines(videoPath, audioPath, videoTotal, audioTotal, videoPcts, audioPcts) {
  const lines = [`[download] Destination: ${videoPath}`];
  for (const p of videoPcts) {
    lines.push(`[download]  ${p}% of ${videoTotal} at    1.00MiB/s ETA 00:0${(100 - p) % 10}`);
  }
  lines.push(`[download] Destination: ${audioPath}`);
  for (const p of audioPcts) {
    lines.push(`[download]  ${p}% of ${audioTotal} at    1.00MiB/s ETA 00:1${p % 10}`);
  }
  return lines;
}

// The pin-498 shape: video 17.0 MiB to 47%, then the audio part
// (18.9 MiB) joins - the joined total is 35.9 MiB, and the old
// code dropped the bar 47% -> 8% (honest pct on the new total).
const VIDEO_KB = 17.00 * 1024;
const AUDIO_KB = 18.90 * 1024;
const TOTAL_KB = VIDEO_KB + AUDIO_KB; // 36761.6
const MERGED_BYTES = 37650000;

async function runJoin({ outDir, videoPcts, audioPcts }) {
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r27p12-vendor-'));
  try {
    const videoPath = path.join(outDir, 'Big Buck Bunny [aqz-KE-bpKQ].f135.mp4');
    const audioPath = path.join(outDir, 'Big Buck Bunny [aqz-KE-bpKQ].f140.m4a');
    const mergedPath = path.join(outDir, 'Big Buck Bunny [aqz-KE-bpKQ].mp4');
    const lines = [
      ...progressLines(videoPath, audioPath, '17.00MiB', '18.90MiB', videoPcts, audioPcts),
      `[Merger] Merging formats into "${mergedPath}"`,
    ];
    installFakeYtDlp(vendor, lines, `truncate -s ${MERGED_BYTES} ${JSON.stringify(mergedPath)}`);
    const svc = new YtdlpService(vendor, { jsRuntime: '' });
    const eventsP = collectEvents(svc);
    svc.download({
      id: `r27p12-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      url: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ', title: 'Big Buck Bunny',
      kind: 'video', formatId: '135', outDir,
      subsMode: 'disabled', thumbMode: 'separate', sourceId: 'aqz-KE-bpKQ', duration: 0,
    });
    const events = await eventsP;
    return { events, done: events.find((e) => e.type === 'done') };
  } finally {
    fs.rmSync(vendor, { recursive: true, force: true });
  }
}

test('r27 P1-2: the 47% join holds the peak with phase audio, never drops', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r27p12-join-'));
  try {
    const { events, done } = await runJoin({
      outDir, videoPcts: [5, 15, 25, 35, 47], audioPcts: [10, 25, 40, 55, 70, 85, 100],
    });
    assert.ok(done && !done.skipped, 'the run completes as a real download');
    const prog = events.filter((e) => e.type === 'progress');
    assert.ok(prog.length >= 4, `expected progress events, got ${prog.length}: ${JSON.stringify(prog)}`);
    // No rescaled event at all in this shape: the join holds, and
    // there is no restart and no ffmpeg reset.
    assert.ok(!prog.some((e) => e.rescaled), `the join must not rescale: ${JSON.stringify(prog)}`);
    // pct never decreases - the old code fell 47 -> 8 here.
    for (let i = 1; i < prog.length; i++) {
      assert.ok(prog[i].pct >= prog[i - 1].pct, `pct fell ${prog[i - 1].pct} -> ${prog[i].pct}: ${JSON.stringify(prog)}`);
    }
    // The video phase reached 47% on the video-only total (the
    // pin-498 shape). The stabilizer holds that total for the
    // first audio lines, so the bar may climb past 47 on the
    // stale denominator before the join is consumed - the peak
    // is whatever pct the bar reached by then, and the hold is
    // judged against it, not against 47.
    const peakEvent = prog.find((e) => Math.abs(e.pct - 47) < 1 && Math.abs(e.total - VIDEO_KB) < 1);
    assert.ok(peakEvent, `no 47% peak event on the video-only total: ${JSON.stringify(prog)}`);
    const preJoin = prog.filter((e) => Math.abs(e.total - VIDEO_KB) < 1);
    const peakBeforeJoin = Math.max(...preJoin.map((e) => e.pct));
    // The hold: the first event on the joined total carries the
    // peak pct (no drop when the denominator jumps) and the
    // audio phase, with honest numbers.
    const firstJoined = prog.find((e) => Math.abs(e.total - TOTAL_KB) < 1);
    assert.ok(firstJoined, `no event on the joined total: ${JSON.stringify(prog)}`);
    assert.ok(Math.abs(firstJoined.pct - peakBeforeJoin) < 0.5,
      `the join dropped the bar ${peakBeforeJoin} -> ${firstJoined.pct}: ${JSON.stringify(prog)}`);
    assert.ok(firstJoined.phase === 'audio', `the hold event carries phase audio: ${JSON.stringify(firstJoined)}`);
    assert.ok(firstJoined.downloaded > peakEvent.downloaded && firstJoined.downloaded < TOTAL_KB,
      `the hold event's numbers stay honest: ${JSON.stringify(firstJoined)}`);
    // The honest pct catches up and releases the peak: a later
    // event climbs past the hold pct on the joined total.
    const released = prog.find((e) => e.pct > firstJoined.pct + 0.01 && Math.abs(e.total - TOTAL_KB) < 1);
    assert.ok(released, `the honest pct never caught up past the peak: ${JSON.stringify(prog)}`);
    // downloaded/total keep moving through the hold.
    const last = prog[prog.length - 1];
    assert.ok(last.downloaded > firstJoined.downloaded, `the downloaded bytes grow past the hold: ${JSON.stringify(prog)}`);
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
});

test('r27 P1-2: source - the join block holds, the restart block still drops', () => {
  const ytSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'yt.js'), 'utf8').replace(/\r\n/g, '\n');
  // The join block remembers the peak and nothing else.
  assert.ok(ytSrc.includes('if (honestPct < shownPct) {\n            pctPeakBeforeJoin = shownPct;\n          }'),
    'the join block only remembers the peak');
  assert.ok(!ytSrc.includes('pctPeakBeforeJoin = shownPct;\n            shownPct = Math.min(99, honestPct);'),
    'the join block no longer drops shownPct');
  // The real-restart block is byte-for-byte the old shape.
  assert.ok(ytSrc.includes("if (!rescaled && lastShown && down < lastShown.down * 0.9) {"),
    'the N17 restart block is untouched');
  // The release is strictly greater, so the peak survives the hold.
  assert.ok(ytSrc.includes('if (shownPct > pctPeakBeforeJoin) pctPeakBeforeJoin = 0;'),
    'the peak releases only when the honest pct passes it');
});

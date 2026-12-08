'use strict';
// Round 20, item 6: the 99% freeze is shorter than the 15 s
// no-event staleness, so it never fired - Big Buck Bunny 1080p
// sat on "99% | 269.1 MB / 298.5 MB | 2.5 MB/s | ETA 03:49" for
// ~10 s, and 144p the same for ~8 s, all inside one freeze. The
// engine now detects the freeze itself: yt-dlp keeps printing
// the SAME progress line while the last fragment or the merge
// prep runs, so when the displayed values repeat unchanged for
// 5 s, one frozen progress event goes out and the renderer hides
// the speed and ETA at once. A changed value re-arms it, and a
// healthy download - whose values move line to line - never
// earns a frozen event.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { YtdlpService } = require('../src/yt');

function makeSvc(childArgs) {
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  svc.binPath = () => process.execPath; // the fake child is node
  svc._existingMediaProbe = async () => null;
  svc._downloadArgs = () => childArgs;
  return svc;
}

// A child that prints the SAME progress line every 500 ms, then
// sits: the 99% tail of a download that stopped moving.
// Round 22: the Destination line comes first, as real yt-dlp
// always prints it before a part's progress - the engine's
// sidecar guard (round 22, Pinterest 498) ignores progress
// lines that arrive before any Destination, so a fake without
// one exercises the guard instead of the freeze detector.
const FROZEN_LINE = "console.log('[download] Destination: T [dQw4w9WgXcQ].f136.mp4'); setInterval(()=>console.log('[download]  99.0% of  10.00MiB at    2.50MiB/s ETA 03:49'), 500); setTimeout(()=>{}, 30000);";
// A child whose values move line to line: a healthy download.
const MOVING_LINE = "console.log('[download] Destination: T [dQw4w9WgXcQ].f136.mp4'); let p=0; setInterval(()=>{ p+=2; console.log('[download]  '+p.toFixed(1)+'% of  10.00MiB at    2.50MiB/s ETA 00:0'+(9-Math.min(9,Math.floor(p/10)))); if(p>=100) process.exit(0); }, 500); setTimeout(()=>process.exit(0), 30000);";

test('item 6: identical progress lines for 5 s earn one frozen event', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r20-item6-'));
  try {
    const svc = makeSvc(['-e', FROZEN_LINE]);
    const job = {
      id: 'frz1', kind: 'video',
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      title: 'T', sourceId: 'dQw4w9WgXcQ', outDir: root, requestedHeight: 240,
    };
    const frozenP = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('no frozen progress event within 12 s')), 12000);
      svc.on('event', (e) => {
        if (e.type === 'progress' && e.frozen === true) { clearTimeout(timer); resolve(e); }
      });
    });
    const runP = svc.download(job, '');
    const ev = await frozenP;
    assert.equal(Math.floor(ev.pct), 99, 'the frozen event carries the frozen pct');
    assert.ok(ev.total > 0, 'the frozen event carries a total');
    await svc.cancel('frz1');
    await runP;
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('item 6: moving values never earn a frozen event', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r20-item6b-'));
  try {
    const svc = makeSvc(['-e', MOVING_LINE]);
    const job = {
      id: 'mov1', kind: 'video',
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      title: 'T', sourceId: 'dQw4w9WgXcQ', outDir: root, requestedHeight: 240,
    };
    let frozenSeen = 0;
    svc.on('event', (e) => { if (e.type === 'progress' && e.frozen === true) frozenSeen += 1; });
    // download() returns the job id at once - the run continues
    // on events - so wait for the run to end (the child exits at
    // 100% after ~25 s) instead of a fixed 500 ms: a 5 s freeze
    // window cannot be ruled out by a single sample.
    const terminalP = new Promise((resolve) => {
      const timer = setTimeout(() => resolve('timeout'), 45000);
      svc.on('event', (e) => {
        if (['done', 'error', 'canceled'].includes(e.type)) { clearTimeout(timer); resolve(e.type); }
      });
    });
    await svc.download(job, '');
    await terminalP;
    assert.equal(frozenSeen, 0, 'a healthy download must not be flagged frozen');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('item 6: a canceled row gets a labelled retry button (round 20 follow-up)', () => {
  const appSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8');
  assert.ok(appSrc.includes("if (j.status === 'failed' || j.status === 'canceled') mkText(T.retry, () => resumeJob(j), T.retry);"),
    'a failed or canceled row must offer a labelled retry button');
  assert.ok(appSrc.includes("else if (j.status === 'paused') mkText(T.resume, () => resumeJob(j), T.resume);"),
    'a paused row must offer a labelled resume button');
  assert.ok(!appSrc.includes("mk('play', () => resumeJob(j)"),
    'no icon-only play button may remain on queue rows');
});

test('item 6 follow-up: _killChild never spawns taskkill off Windows', async () => {
  // The VM suite caught this live: _killChild spawned taskkill
  // unguarded, and on Linux a spawn of a missing binary does NOT
  // throw - it emits an async 'error' with no listener, which
  // crashes the whole process with an unhandled 'error' event.
  // Cancelling a download on Linux killed the test process
  // outright (this file hung for 20 minutes before the cause was
  // found). Tree-kill is Windows-only now; elsewhere the child
  // gets a plain SIGTERM and dies without any taskkill spawn.
  // The sleeper is node itself, not the `sleep` binary: this
  // test runs on the PC suite too, and Windows has no sleep.
  const { spawn } = require('node:child_process');
  const svc = makeSvc([]);
  const child = spawn(process.execPath, ['-e', 'setTimeout(()=>{}, 30000)']);
  let crashed = false;
  const onErr = () => { crashed = true; };
  child.on('error', onErr);
  svc._killChild(child);
  await new Promise((r) => setTimeout(r, 800));
  assert.equal(crashed, false, 'no spawn error may escape _killChild');
  assert.throws(() => process.kill(child.pid, 0), 'the child must be dead after _killChild');
});

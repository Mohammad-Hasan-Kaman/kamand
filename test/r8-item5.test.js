'use strict';
/**
 * Round 8, item 5 — SoundCloud HLS progress inflated (~38 MB shown for a
 * ~5.5 MB track). The display path summed each part's MAXIMUM total ever
 * seen (totalKb) while the verifier already used the LATEST estimate
 * (finalKb). Driven by a FAKE yt-dlp binary (a node script) so the real
 * YtdlpService runs end to end: its progress lines balloon 12 -> 47 MiB
 * before settling at 6.18 MiB for a 5.64 MiB file (the Pinterest numbers
 * from v613b), and every emitted progress event must carry the latest
 * estimate as its total, with downloaded <= total.
 *
 * Round 16, item 3 changed the contract: emissions now carry the
 * STABILIZED total - a lower estimate applies only once it repeats
 * on 3 consecutive lines - so the 90% and 95% lines still show the
 * held 47 MiB and the third 6.18 line locks the display onto the
 * true size. The fake therefore carries a third 6.18 line (95%):
 * a real download emits many lines at the settled total, so the
 * repeat is realistic, and without it the stabilizer could never
 * lock within this short fixture.
 *
 * Round 17, item 2 changed it again: the stabilizer now has a
 * ceiling (2x the first estimate without a format-size cap), so
 * the 47 MiB phantom never shows at all - the 50% line is
 * clamped to 24 MiB, and the settled 6.18 MiB still wins in the
 * end. The first-three-emissions expectation below is updated
 * for that reason, and only that reason.
 *
 * Scratch lives under ~/workspace/kt-r8/test-scratch (not /tmp: the
 * 512 MB tmpfs filled up once this round) and is removed afterwards.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { YtdlpService } = require('../src/yt');

const FAKE_YT = `#!/usr/bin/env node
const fs = require('fs');
const args = process.argv.slice(2);
if (args.includes('--skip-download')) process.exit(0); // subtitle pass
const out = process.env.FAKE_OUT || '/tmp';
const dest = out + '/f.mp4';
try { fs.writeFileSync(dest, Buffer.alloc(5913441, 7)); } catch (_) {}
process.stdout.write('[download] Destination: ' + dest + '\\n');
process.stdout.write('[download]  10.0% of   12.00MiB at    1.00MiB/s ETA 00:10\\n');
process.stdout.write('[download]  50.0% of   47.00MiB at    1.00MiB/s ETA 00:05\\n');
process.stdout.write('[download]  90.0% of    6.18MiB at    1.00MiB/s ETA 00:01\\n');
process.stdout.write('[download]  95.0% of    6.18MiB at    1.00MiB/s ETA 00:00\\n');
process.stdout.write('[download] 100.0% of    6.18MiB at    1.00MiB/s ETA 00:00\\n');
process.exit(0);
`;

const SCRATCH = path.join(__dirname, '..', '..', 'kt-r8', 'test-scratch');
let vendorDir;
let outDir;
let oldFakeOut;

function writeExe(file, content) {
  fs.writeFileSync(file, content);
  fs.chmodSync(file, 0o755);
}

before(() => {
  fs.mkdirSync(SCRATCH, { recursive: true });
  vendorDir = fs.mkdtempSync(path.join(SCRATCH, 'r8i5-vendor-'));
  fs.mkdirSync(path.join(vendorDir, 'yt-dlp'));
  writeExe(path.join(vendorDir, 'yt-dlp', 'yt-dlp.exe'), FAKE_YT);
  outDir = fs.mkdtempSync(path.join(SCRATCH, 'r8i5-out-'));
  oldFakeOut = process.env.FAKE_OUT;
  process.env.FAKE_OUT = outDir;
});

after(() => {
  if (oldFakeOut === undefined) delete process.env.FAKE_OUT;
  else process.env.FAKE_OUT = oldFakeOut;
  for (const d of [vendorDir, outDir]) {
    try { fs.rmSync(d, { recursive: true, force: true }); } catch (_) {}
  }
});

test('r8 item5: ballooning HLS totals - emitted total is the latest estimate, downloaded <= total', async () => {
  const svc = new YtdlpService(vendorDir);
  svc._probeMedia = async () => ({ streams: 2, duration: 120.32, hasVideo: true, hasAudio: true });
  const events = [];
  svc.on('event', (e) => events.push(e));
  const id = await svc.download({
    id: 'r8i5job', kind: 'video', url: 'https://www.youtube.com/watch?v=x',
    formatId: 'best', outDir, duration: 120.41,
  }, '');
  // The fake exits at once; give the close handler time to verify.
  for (let i = 0; i < 50 && !events.some((e) => e.type === 'done' || e.type === 'error'); i++) {
    await new Promise((r) => setTimeout(r, 100));
  }
  const progress = events.filter((e) => e.type === 'progress');
  assert.ok(progress.length >= 3, `expected >=3 progress emissions, got ${progress.length}: ${JSON.stringify(events.map((e) => e.type))}`);
  // Stabilized totals, in KiB: 12 MiB, the 47 MiB balloon
  // clamped to the 2x ceiling (24 MiB, round 17), then the
  // locked 6.18 MiB once the settled total repeated three times.
  const expectedTotals = [12 * 1024, 24 * 1024, 6.18 * 1024];
  for (let i = 0; i < 3; i++) {
    assert.ok(Math.abs(progress[i].total - expectedTotals[i]) < 2,
      `emission ${i}: total must be the stabilized estimate ${expectedTotals[i]} KiB, got ${progress[i].total}`);
    assert.ok(progress[i].downloaded <= progress[i].total,
      `emission ${i}: downloaded ${progress[i].downloaded} must be <= total ${progress[i].total}`);
  }
  // The last emission converges on the true size: 6.18 MiB, not the
  // 47 MiB balloon peak (the old code showed ~38 MB here: 50% of 47
  // MiB stuck as the max, plus the renderer's Math.max).
  const last = progress[progress.length - 1];
  assert.ok(Math.abs(last.total - 6.18 * 1024) < 2, `final total must converge to 6.18 MiB, got ${last.total} KiB`);
  assert.equal(last.downloaded <= last.total, true);
  // And the run itself completes: the file on disk (5,913,441 bytes)
  // matches the converged total.
  assert.deepEqual(events.filter((e) => ['done', 'error'].includes(e.type)).map((e) => e.type), ['done']);
  svc.killAll();
});

test('r8 item5: renderer takes the event downloaded as-is, clamped to the event total', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8');
  const at = src.indexOf("if (e.type === 'progress') {");
  assert.notEqual(at, -1);
  const body = src.slice(at, at + 800);
  assert.match(body, /j\.downloadedKb = e\.total > 0 \? Math\.min\(e\.downloaded \|\| 0, e\.total\)/,
    'downloaded must be clamped to the event total, not Math.maxed');
  assert.doesNotMatch(body, /j\.downloadedKb = Math\.max\(/,
    'the old Math.max on downloadedKb must be gone');
  assert.match(body, /j\.pct = Math\.max\(j\.pct \|\| 0, e\.pct \|\| 0\)/,
    'the progress bar itself must still never go backwards');
});

'use strict';
/**
 * v6.1.4 round 4 (2026-12-04): the four remaining items the owner
 * ordered completed ("مانده ها را کامل کن").
 *  - Item 1 (Pinterest PIN1): the ffmpeg-HLS retry lands only the
 *    first ~2 s of a 15 s video, but the full fragments sit on disk
 *    unmuxed - the app now rebuilds the complete file from them.
 *  - Item 2 (verifier hole): the duration check used to apply only
 *    to already-downloaded or merged files, so the 2 s file passed
 *    as "done". It now applies to every probed media file; the
 *    0.85 threshold comes from measurements (every known-good file
 *    probes within 0.4% of its expected duration).
 *  - Item 3 (Google Play): the FDFE chain resolves over the tunnel
 *    (the round-3 failure was the verify script's missing session
 *    cache, not the app), the APK downloads and SHA-256-verifies;
 *    the direct dispenser is Cloudflare-403'd, so playInfo now
 *    tries the next route on a per-route service refusal instead
 *    of failing at once - and the About text no longer promises
 *    an APKPure mirror that does not exist.
 *  - Item 4 (tunnel cold start): a broken MASQUE-H2 route burned
 *    5 x 25 s = ~136 s before the fallback; the verify budget is
 *    now 15 s (a working route verifies in ~1-4 s) while the try
 *    count stayed 5 then (MASQUE-H3 once needed ~5 verifies before
 *    it started passing traffic); 6.2.6 later cut it to 3.
 * No binary is ever spawned here except through the existing fake
 * vendor dir, _probeMedia is stubbed where a probe is needed, and
 * the one live-data test skips unless the real PIN1 fragments and
 * the vendored ffmpeg are present on this machine.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { YtdlpService } = require('../src/yt');
const TunnelManager = require('../src/tunnel');
const { getI18n, langs } = require('../src/i18n');
const root = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

function tmpOut() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'kt-614-'));
}

/* --------------------------------------- verifier duration check ----- */

test('v614 verify: the PIN1 2-second file fails for a 15-second video (no merge, no already-downloaded)', async () => {
  // The round-3 hole, exactly: the ffmpeg-HLS retry lands a direct
  // single file, so the old (sawAlready || mergedPath) precondition
  // skipped the duration check and the job reported "done".
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  svc._probeMedia = async () => ({ streams: 2, duration: 2.0, hasVideo: true, hasAudio: true });
  const outDir = tmpOut();
  const dest = path.join(outDir, 'Dyson Purifier Big+Quiet Formaldehyde [10414642883216189].mp4');
  fs.writeFileSync(dest, Buffer.alloc(274224, 7));
  const verdict = await svc._verifyYtOutput({
    job: { kind: 'video', duration: 15 }, outDir, lastDest: dest, mergedPath: '',
    alreadyPath: '', sawAlready: false,
    parts: [{ totalKb: 268, finalKb: 268, downKb: 268 }], partDests: [dest],
  });
  assert.equal(verdict.ok, false, `expected rejection, got: ${JSON.stringify(verdict)}`);
  assert.match(verdict.message, /much shorter than the source/);
});

test('v614 verify: known-good durations still pass (measured ratios, 2026-12-04)', async () => {
  // probed / expected, all within 0.4%: zoo, Bunny, TikTok, Aparat,
  // PIN2, SoundCloud, muxed PIN1. The 0.85 threshold has a 37x margin.
  const rows = [
    [19.064, 19], [634.624, 634.62], [25.917, 25.92], [265.613, 265.61],
    [120.316, 120.32], [176.608, 176.61], [15.019, 15],
  ];
  for (const [probed, expected] of rows) {
    const svc = new YtdlpService('/nonexistent-vendor-dir');
    svc._probeMedia = async () => ({ streams: 2, duration: probed, hasVideo: true, hasAudio: true });
    const outDir = tmpOut();
    const dest = path.join(outDir, 'v.mp4');
    fs.writeFileSync(dest, Buffer.alloc(1000000, 7));
    const verdict = await svc._verifyYtOutput({
      job: { kind: 'video', duration: expected }, outDir, lastDest: dest, mergedPath: '',
      alreadyPath: '', sawAlready: false,
      parts: [{ totalKb: 977, finalKb: 977, downKb: 977 }], partDests: [dest],
    });
    assert.equal(verdict.ok, true, `probed ${probed} / expected ${expected}: ${JSON.stringify(verdict)}`);
  }
});

test('v614 verify: the duration check is skipped when the source duration is unknown', async () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  svc._probeMedia = async () => ({ streams: 2, duration: 2.0, hasVideo: true, hasAudio: true });
  const outDir = tmpOut();
  const dest = path.join(outDir, 'v.mp4');
  fs.writeFileSync(dest, Buffer.alloc(1000000, 7));
  const verdict = await svc._verifyYtOutput({
    job: { kind: 'video' }, outDir, lastDest: dest, mergedPath: '',
    alreadyPath: '', sawAlready: false,
    parts: [{ totalKb: 977, finalKb: 977, downKb: 977 }], partDests: [dest],
  });
  assert.equal(verdict.ok, true, `expected ok, got: ${JSON.stringify(verdict)}`);
});

test('v614 verify: the 0.85 threshold boundary', async () => {
  const at = async (probed) => {
    const svc = new YtdlpService('/nonexistent-vendor-dir');
    svc._probeMedia = async () => ({ streams: 2, duration: probed, hasVideo: true, hasAudio: true });
    const outDir = tmpOut();
    const dest = path.join(outDir, 'v.mp4');
    fs.writeFileSync(dest, Buffer.alloc(1000000, 7));
    return svc._verifyYtOutput({
      job: { kind: 'video', duration: 15 }, outDir, lastDest: dest, mergedPath: '',
      alreadyPath: '', sawAlready: false,
      parts: [{ totalKb: 977, finalKb: 977, downKb: 977 }], partDests: [dest],
    });
  };
  assert.equal((await at(12.75)).ok, true, 'exactly 85% passes');
  assert.equal((await at(12.7)).ok, false, 'just below 85% fails');
});

/* --------------------------------------------- HLS fragment helpers -- */

const PIN1_TITLE = 'Dyson Purifier Big+Quiet Formaldehyde [10414642883216189]';
function pin1Names() {
  const names = [];
  for (let n = 1; n <= 9; n++) {
    names.push(`${PIN1_TITLE}.fV_HLSV3_MOBILE-1025.mp4.part-Frag${n}.part`);
    names.push(`${PIN1_TITLE}.fV_HLSV3_MOBILE-audio1-1.mp4.part-Frag${n}.part`);
  }
  return names;
}

test('v614 hls: fragment parts group by fragment set, sorted numerically', () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  const names = [...pin1Names().reverse(), 'video.mp4', 'video.mp4.part', 'x.part-FragX.part', 'y.part-Frag10.part'];
  const groups = svc._groupHlsFragments(names);
  assert.equal(groups.size, 3);
  const video = groups.get(`${PIN1_TITLE}.fV_HLSV3_MOBILE-1025.mp4`);
  const audio = groups.get(`${PIN1_TITLE}.fV_HLSV3_MOBILE-audio1-1.mp4`);
  assert.equal(video.length, 9);
  assert.equal(audio.length, 9);
  assert.deepEqual(video.map((f) => f.n), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.deepEqual(audio.map((f) => f.n), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  // Frag10 sorts after Frag9 numerically, not lexicographically.
  assert.deepEqual(groups.get('y').map((f) => f.n), [10]);
});

test('v614 hls: binary concat joins fragments in order', () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  const outDir = tmpOut();
  const a = path.join(outDir, 'a.bin');
  const b = path.join(outDir, 'b.bin');
  const c = path.join(outDir, 'c.bin');
  fs.writeFileSync(a, Buffer.from([1, 2, 3]));
  fs.writeFileSync(b, Buffer.from([4, 5]));
  fs.writeFileSync(c, Buffer.from([6, 7, 8, 9]));
  const out = path.join(outDir, 'joined.bin');
  assert.equal(svc._concatFragments([a, b, c], out), 9);
  assert.deepEqual([...fs.readFileSync(out)], [1, 2, 3, 4, 5, 6, 7, 8, 9]);
});

/* --------------------------------------- recovery, live PIN1 data ---- */

test('v614 hls: recovery rebuilds the PIN1 file from its real fragments', async (t) => {
  // Runs only where the round-3 leftovers and the vendored ffmpeg
  // live (the owner's PC); everywhere else it skips instead of
  // failing - the synthetic tests above cover the logic.
  const fragDir = 'C:\\Users\\Nik\\kt-verify-613\\v613d-pin1\\Dyson Purifier Big+Quiet Formaldehyde [10414642883216189]';
  const vendorDir = 'C:\\Users\\Nik\\kamantube\\vendor';
  if (!fs.existsSync(fragDir) || !fs.existsSync(path.join(vendorDir, 'ffmpeg', 'ffmpeg.exe'))) {
    t.skip('real PIN1 fragments / vendored ffmpeg not present on this machine');
    return;
  }
  const outDir = tmpOut();
  for (const name of fs.readdirSync(fragDir)) {
    fs.copyFileSync(path.join(fragDir, name), path.join(outDir, name));
  }
  const dest = path.join(outDir, `${PIN1_TITLE}.mp4`);
  fs.writeFileSync(dest, Buffer.alloc(274224, 7)); // the failed 2 s file
  const svc = new YtdlpService(vendorDir);
  const rec = await svc._recoverHlsFragments({ job: { kind: 'video', duration: 15 }, outDir, lastDest: dest });
  assert.equal(rec.ok, true, `expected recovery, got: ${JSON.stringify(rec)}`);
  assert.equal(rec.fragments, 18);
  // 6.1.47: every PIN1 fragment on disk holds its segment six
  // times over (the range-conflict retries appended it again and
  // again; the init fragments three times), so the honest rebuild
  // is the ~1.93 MB single-copy file - the old 11-12 MB figure was
  // the repeated-segment file itself. Duration below is the
  // completeness proof.
  assert.ok(rec.size > 1800000 && rec.size < 2000000, `size ${rec.size}`);
  assert.ok(Math.abs(rec.duration - 15.019) < 0.05, `duration ${rec.duration}`);
  assert.equal(fs.statSync(dest).size, rec.size, 'the failed file is replaced by the rebuild');
  assert.equal(fs.readdirSync(outDir).filter((n) => /\.part-Frag\d+\.part$/i.test(n)).length, 0, 'consumed fragments are gone');
  assert.equal(fs.readdirSync(outDir).filter((n) => n.startsWith('.r4-')).length, 0, 'no temp files left');
});

/* ---------------------------------------------- tunnel cold start ---- */

function stubbedTunnel(verify) {
  const t = new TunnelManager('/nonexistent-vendor');
  t.freePort = async () => 1819;
  t._spawnAttempt = () => ({ exitCode: null });
  t._portOpen = async () => true;
  t._killProc = () => {};
  t.verifyProxy = verify;
  return t;
}

test('v614 tunnel: a broken route gets exactly MAX_SLOW_TRIES verifies at the 15 s budget, then falls through', async () => {
  const budgets = [];
  const t = stubbedTunnel(async (proxy, ms) => { budgets.push(ms); return false; });
  const t0 = Date.now();
  const r = await t.runAttempt({ id: 'masque-h2', args: ['--masque', '--h2'], label: 'MASQUE · HTTP/2' }, 120000);
  const elapsed = Date.now() - t0;
  assert.equal(r.ok, false);
  // 6.2.6 cut MAX_SLOW_TRIES from 5 to 3 alongside the tunnel
  // rework (explicit transport flags, 2-of-3-target connect).
  assert.equal(budgets.length, 3, `expected 3 verifies, got ${budgets.length}`);
  assert.ok(budgets.every((ms) => ms === 15000), `budgets: ${budgets.join(',')}`);
  assert.ok(elapsed < 30000, `took ${elapsed} ms - must not burn the 120 s attempt timeout`);
});

test('v614 tunnel: a working route verifies on the first try and connects at once', async () => {
  let calls = 0;
  const t = stubbedTunnel(async () => { calls++; return true; });
  const r = await t.runAttempt({ id: 'masque-h3', args: ['--masque'], label: 'MASQUE · HTTP/3' }, 120000);
  assert.equal(r.ok, true);
  assert.equal(t.usingTunnel, true);
  assert.equal(t.protocolLabel, 'MASQUE · HTTP/3');
  assert.equal(calls, 1);
});

test('v614 tunnel: the tuning constants are named, not magic numbers (source)', () => {
  const src = read('src/tunnel.js');
  assert.ok(src.includes('VERIFY_TIMEOUT_MS = 15000'), 'the 15 s verify budget must be a named constant');
  assert.ok(src.includes('MAX_SLOW_TRIES = 3'), 'the 3-try patience (6.2.6) must be a named constant');
  assert.ok(src.includes('verifyProxy(proxy, VERIFY_TIMEOUT_MS)'), 'runAttempt must use the named budget');
  assert.ok(src.includes('slowTries >= MAX_SLOW_TRIES'), 'runAttempt must use the named try count');
  assert.ok(!src.includes('verifyProxy(proxy, 25000)'), 'no 25 s verify budget may remain');
});

/* ------------------------------------------------- Google Play ------- */

test('v614 play: a per-route service refusal tries the next route (source)', () => {
  // The dispenser is Cloudflare-403'd on the direct route while the
  // tunnel route resolves fine - the old code threw after the first
  // route and never tried the tunnel.
  const src = read('main.js');
  assert.ok(src.includes("e.code === 'play-transport' || e.code === 'play-service-down'"), 'playInfo must continue on a per-route service refusal');
  assert.ok(src.includes("if (!resolved) throw new Error('play-service-down')"), 'a run out of routes still reports service-down');
});

test('v614 play: the About text promises no APKPure mirror in any language', () => {
  assert.ok(langs.length >= 7, `expected 7 languages, got ${langs.length}`);
  for (const lang of langs) {
    const about = getI18n(lang).aboutText;
    assert.ok(about && about.length > 100, `${lang}: about text present`);
    assert.ok(!/APKPure/i.test(about), `${lang}: must not promise an APKPure mirror`);
    // fa names it in Persian (گوگل‌پلی); de hyphenates it
    // (Google-Play-Link); the rest use the Latin name.
    assert.ok(/(Google[ -]Play|گوگل‌پلی)/i.test(about) && /APK/.test(about), `${lang}: must still describe the Play APK download`);
  }
});

'use strict';
/**
 * v6.1.3 round 2 (2026-12-02): the three release blockers the run-N
 * verification left open, plus the loading-window fix the owner
 * reported after installing 6.1.3 over 6.1.0.
 *  - stdout decoding: yt-dlp.exe prints in the console codepage,
 *    so ø/’ arrive as single bytes and Node's UTF-8 decode turned
 *    them into U+FFFD, hiding the landed file from the verifier.
 *  - Pinterest video: the pinned mp4+m4a selector matches nothing
 *    when the only audio track is mp4; the relaxed selector works.
 *  - Pinterest HLS totals balloon mid-download, so a complete file
 *    failed the size check; the verdict now judges against the last
 *    progress estimate (finalKb), not the biggest one seen.
 *  - Loading window: ready-to-show is an empty shell - the main
 *    window must wait for the renderer's boot to finish.
 * No binary is ever spawned here except through the existing fake
 * vendor dir; _probeMedia is stubbed where a probe is needed.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { YtdlpService, decodeConsoleText, hlsDownloaderArgs } = require('../src/yt');
const root = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

/* ------------------------------------------------- stdout decoding --- */

test('v613b decode: console-codepage bytes recover ø, ’ and …', () => {
  assert.equal(decodeConsoleText(Buffer.from([0x46, 0x65, 0x61, 0x74, 0x20, 0x4d, 0xF8, 0x29])), 'Feat Mø)');
  assert.equal(decodeConsoleText(Buffer.from([0x49, 0x92, 0x76, 0x65])), 'I’ve');
  assert.equal(decodeConsoleText(Buffer.from([0x77, 0x61, 0x69, 0x74, 0x85])), 'wait…');
});

test('v613b decode: valid UTF-8 and plain ASCII pass through untouched', () => {
  assert.equal(decodeConsoleText(Buffer.from('Mø — ½', 'utf8')), 'Mø — ½');
  assert.equal(decodeConsoleText(Buffer.from('[download] Destination: C:\\dl\\v.mp4', 'utf8')), '[download] Destination: C:\\dl\\v.mp4');
  assert.equal(decodeConsoleText('already a string'), 'already a string');
});

/* -------------------------------------------------- relaxed format --- */

const JOB = {
  kind: 'video', url: 'https://www.pinterest.com/pin/10414642883216189/',
  formatId: 'best', subsMode: 'separate', thumbMode: 'separate', outDir: '/tmp/dl',
};
const plain = new YtdlpService('/nonexistent-vendor-dir');

test('v613b format: the default video selector still pins mp4+m4a', () => {
  // JOB is a Pinterest pin: since 6.1.47 it takes the relaxed form
  // on the FIRST run (its only audio track is mp4, so the pinned
  // selector was a guaranteed format error). The pin itself lives
  // on for every other site, now with a filesize>0 guard first so
  // a sizeless placeholder format never wins over the real one.
  const pinArgs = plain._downloadArgs(JOB, '', false, null);
  assert.ok(pinArgs.includes('bestvideo+bestaudio/best'),
    'Pinterest starts relaxed, no doomed pinned attempt');
  const args = plain._downloadArgs(
    { ...JOB, url: 'https://www.youtube.com/watch?v=x' }, '', false, null);
  assert.ok(args.includes(
    'bestvideo[ext=mp4][filesize>0]+bestaudio[ext=m4a]'
    + '/bestvideo[filesize>0]+bestaudio[ext=m4a]'
    + '/bestvideo[ext=mp4]+bestaudio[ext=m4a]/best'));
});

test('v613b format: the relaxed retry drops the ext pins (Pinterest audio is mp4)', () => {
  const args = plain._downloadArgs(JOB, '', false, null, null, true);
  assert.ok(args.includes('bestvideo+bestaudio/best'));
  assert.ok(!args.some((a) => String(a).includes('[ext=')),
    'the relaxed selector carries no ext pin at all');
});

test('v613b format: explicit picks and quality caps are never relaxed', () => {
  const byId = plain._downloadArgs({ ...JOB, formatId: 'V_HLSV3_MOBILE-1025' }, '', false, null, null, true);
  assert.ok(byId.some((a) => String(a).startsWith('V_HLSV3_MOBILE-1025+bestaudio')));
  const capped = plain._downloadArgs({ ...JOB, formatId: 'best', maxHeight: 1080 }, '', false, null, null, true);
  assert.ok(capped.some((a) => String(a).includes('bestvideo[height<=1080]')));
  assert.ok(!capped.includes('bestvideo+bestaudio/best'));
});

test('v613b format: _usesDefaultFormat only matches the default video selector', () => {
  assert.equal(plain._usesDefaultFormat(JOB, null), true);
  assert.equal(plain._usesDefaultFormat({ ...JOB, formatId: '137' }, null), false);
  assert.equal(plain._usesDefaultFormat({ ...JOB, maxHeight: 720 }, null), false);
  assert.equal(plain._usesDefaultFormat({ ...JOB, kind: 'audio' }, null), false);
  assert.equal(plain._usesDefaultFormat(JOB, 'https://cdn.example/x.mp4'), false);
});

/* ------------------------------------------- ffmpeg HLS downloader --- */

test('v613b format: the ffmpeg-HLS retry flag adds --hls-prefer-ffmpeg and only then', () => {
  const withFfmpeg = plain._downloadArgs(JOB, '', false, null, null, true, true);
  assert.ok(withFfmpeg.includes('--hls-prefer-ffmpeg'));
  assert.ok(withFfmpeg.includes('bestvideo+bestaudio/best'));
  const without = plain._downloadArgs(JOB, '', false, null, null, true, false);
  assert.ok(!without.includes('--hls-prefer-ffmpeg'));
  const plainDefault = plain._downloadArgs(JOB, '', false, null);
  assert.ok(!plainDefault.includes('--hls-prefer-ffmpeg'));
});

test('v613b format: the range-conflict retry is wired (source)', () => {
  // The retry ladder lives in download()'s close handler; the unit
  // coverage for it is the flag above plus this wiring check, and
  // the live PIN1 re-verify is the real proof.
  const src = read('src/yt.js');
  assert.ok(src.includes('sawRangeConflict'), 'the range-conflict memory must exist');
  assert.ok(src.includes('/Conflicting range/i'), 'the range error must be recognised');
  assert.ok(src.includes('if (sawRangeConflict && !ffmpegHls)'), 'the retry must fire once on a range conflict');
  // 6.2.24: the flag itself moved into hlsDownloaderArgs (a proxied
  // run must prefer the NATIVE downloader, or ffmpeg bypasses the
  // tunnel); _downloadArgs spreads the helper's verdict.
  assert.ok(src.includes('args.push(...hlsDownloaderArgs(proxy, preferFfmpegHls))'),
    'the arg builder must take the HLS downloader from the helper');
  assert.deepEqual(hlsDownloaderArgs('socks5h://127.0.0.1:1819', true),
    ['--hls-prefer-ffmpeg'], 'the range-conflict retry forces ffmpeg, tunnel or not');
  assert.deepEqual(hlsDownloaderArgs('socks5h://127.0.0.1:1819', false),
    ['--hls-prefer-native'], 'a plain proxied run stays native so it rides the tunnel');
  assert.deepEqual(hlsDownloaderArgs('', false), [],
    'a direct run keeps yt-dlp\'s own default');
});

/* ------------------------------------------------------- trim 200 ---- */

test('v613b trim: both yt-dlp arg lists trim filenames at 200, not 110', () => {
  const src = read('src/yt.js');
  const hits = src.match(/'--trim-filenames', '200'/g) || [];
  assert.equal(hits.length, 2, 'main run + subtitle pass must share the trim');
  assert.ok(!/'--trim-filenames', '110'/.test(src), 'the 110 trim squeezed real titles to a few characters');
});

/* ------------------------------------------- id-based folder scan ---- */

function tmpOut() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'kt-613b-'));
}

test('v613b verify: a folder mangled past recovery is found by video id', async () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  svc._probeMedia = async () => ({ streams: 1, duration: 176.61, hasVideo: false, hasAudio: true });
  const outDir = tmpOut();
  const folder = path.join(outDir, 'Major Lazer & Dj Snake - Lean On (Feat Mø) [193711892]');
  fs.mkdirSync(folder, { recursive: true });
  const media = path.join(folder, 'Major L.m4a');
  fs.writeFileSync(media, Buffer.alloc(1024 * 1024, 7));
  fs.writeFileSync(path.join(folder, 'Major L.jpg'), Buffer.alloc(265 * 1024, 7));
  // The Destination line as yt-dlp printed it: the FOLDER part carries
  // U+FFFD, so neither stat() nor the dirname scan can name it.
  const mangled = path.join(outDir, 'Major Lazer & Dj Snake - Lean On (Feat \uFFFD) [193711892]', 'Major L.m4a');
  const verdict = await svc._verifyYtOutput({
    job: { kind: 'audio', sourceId: '193711892', duration: 176 }, outDir, lastDest: mangled, mergedPath: '',
    alreadyPath: '', sawAlready: false,
    parts: [{ totalKb: 3500, downKb: 3500 }], partDests: [mangled],
  });
  assert.equal(verdict.ok, true, `expected ok, got: ${JSON.stringify(verdict)}`);
  assert.equal(verdict.file, media, 'the media file wins over the thumbnail');
});

test('v613b verify: the id scan needs the right id - a wrong id still fails', async () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  const outDir = tmpOut();
  const folder = path.join(outDir, 'Major Lazer & Dj Snake - Lean On (Feat Mø) [193711892]');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'Major L.m4a'), Buffer.alloc(1024 * 1024, 7));
  const mangled = path.join(outDir, 'Major Lazer & Dj Snake - Lean On (Feat \uFFFD) [193711892]', 'Major L.m4a');
  const verdict = await svc._verifyYtOutput({
    job: { kind: 'audio', sourceId: '999999999', duration: 176 }, outDir, lastDest: mangled, mergedPath: '',
    alreadyPath: '', sawAlready: false,
    parts: [{ totalKb: 3500, downKb: 3500 }], partDests: [mangled],
  });
  assert.equal(verdict.ok, false);
  assert.match(verdict.message, /without leaving a file behind/);
});

/* --------------------------------- last estimate, not the biggest ---- */

test('v613b verify: a complete file passes against the last total, not the ballooned max', async () => {
  // Pinterest pin2 (run N): progress totals ran 12 -> 47 MiB for a
  // 5.64 MiB file; judging against the 47 MiB max failed the complete
  // 120.32 s file. The last estimate (6.18 MiB) is the honest one.
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  svc._probeMedia = async () => ({ streams: 2, duration: 120.32, hasVideo: true, hasAudio: true });
  const outDir = tmpOut();
  const dest = path.join(outDir, 'Funny C.mp4');
  fs.writeFileSync(dest, Buffer.alloc(5913441, 7));
  const verdict = await svc._verifyYtOutput({
    job: { kind: 'video', duration: 120.41 }, outDir, lastDest: dest, mergedPath: '',
    alreadyPath: '', sawAlready: false,
    parts: [{ totalKb: 48947, finalKb: 6328, downKb: 5800 }], partDests: [dest],
  });
  assert.equal(verdict.ok, true, `expected ok, got: ${JSON.stringify(verdict)}`);
});

test('v613b verify: a file far below even the last reported total still fails', async () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  svc._probeMedia = async () => ({ streams: 2, duration: 60, hasVideo: true, hasAudio: true });
  const outDir = tmpOut();
  const dest = path.join(outDir, 'Funny C.mp4');
  fs.writeFileSync(dest, Buffer.alloc(100 * 1024, 7));
  const verdict = await svc._verifyYtOutput({
    job: { kind: 'video', duration: 120.41 }, outDir, lastDest: dest, mergedPath: '',
    alreadyPath: '', sawAlready: false,
    parts: [{ totalKb: 47800, finalKb: 47800, downKb: 5800 }], partDests: [dest],
  });
  assert.equal(verdict.ok, false);
  assert.match(verdict.message, /incomplete download/);
});

test('v613b verify: a merged file passes against the last totals of its parts', async () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  svc._probeMedia = async () => ({ streams: 2, duration: 120.32, hasVideo: true, hasAudio: true });
  const outDir = tmpOut();
  const merged = path.join(outDir, 'v.mp4');
  fs.writeFileSync(merged, Buffer.alloc(5900 * 1024, 7));
  const verdict = await svc._verifyYtOutput({
    job: { kind: 'video', duration: 120.41 }, outDir, lastDest: merged, mergedPath: merged,
    alreadyPath: '', sawAlready: false,
    parts: [{ totalKb: 40000, finalKb: 5000, downKb: 5000 }, { totalKb: 8000, finalKb: 1000, downKb: 1000 }],
    partDests: [path.join(outDir, 'v.f137.mp4'), path.join(outDir, 'v.f140.m4a')],
  });
  assert.equal(verdict.ok, true, `expected ok, got: ${JSON.stringify(verdict)}`);
});

/* ------------------------------------------- parallel client race ---- */

test('v613b rotation: the race returns the first success, not the sum', async () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  const t0 = Date.now();
  const attempt = (client) => new Promise((resolve) => {
    setTimeout(() => resolve(`ok-${client || 'default'}`), client === 'tv' ? 20 : client === 'ios' ? 50 : 80);
  });
  const r = await svc._runWithRotation(['tv', 'ios', 'web_safari'], attempt, 150000);
  const ms = Date.now() - t0;
  assert.equal(r, 'ok-tv');
  assert.ok(ms < 70, `the race should take ~max, not sum (took ${ms} ms)`);
});

test('v613b rotation: losers are aborted when a winner lands', async () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  const signals = {};
  const attempt = (client, _t, signal) => {
    signals[client || 'default'] = signal;
    if (client === 'tv') return Promise.resolve('win');
    return new Promise((_res, rej) => {
      signal.addEventListener('abort', () => rej(new Error('aborted')), { once: true });
    });
  };
  const r = await svc._runWithRotation(['tv', 'ios'], attempt, 150000);
  assert.equal(r, 'win');
  await new Promise((res) => setTimeout(res, 20));
  assert.equal(signals.default.aborted, true);
  assert.equal(signals.ios.aborted, true);
});

test('v613b rotation: when all fail with the wall, the wall is thrown', async () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  const wall = new Error('ERROR: [youtube] x: Sign in to confirm you are not a bot');
  await assert.rejects(
    svc._runWithRotation(['tv', 'ios'], async () => { throw wall; }, 150000),
    (e) => e === wall,
  );
});

test('v613b rotation: a non-retryable error fails fast without waiting for the rest', async () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  const t0 = Date.now();
  const dead = new Error('ERROR: [youtube] x: Private video');
  await assert.rejects(
    svc._runWithRotation(['tv', 'ios'], async (c) => {
      if (!c) throw dead;
      await new Promise((res) => setTimeout(res, 5000));
      return 'late';
    }, 150000),
    (e) => e === dead,
  );
  assert.ok(Date.now() - t0 < 1000, 'the dead-video error must not wait for the slow attempt');
});

test('v613b rotation: each attempt timeout is the budget capped at 90 s', async () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  const seen = [];
  // One attempt (no extra clients): the timeout it receives is
  // the budget capped at 90 s.
  await svc._runWithRotation([], async (_c, timeout) => { seen.push(timeout); return 'ok'; }, 150000);
  assert.deepEqual(seen, [90000]);
});

/* ------------------------------------------------- loading window ---- */
test('v613b loading window: hand-over waits for the renderer-ready signal', () => {
  const main = read('main.js');
  assert.match(main, /!mainReady \|\| !rendererReady/, 'tryHandOver must require rendererReady');
  assert.match(main, /ipcMain\.on\('renderer-ready'/, 'the main process must listen for renderer-ready');
  assert.match(main, /setTimeout\(handOver, 15000\)/, 'the 15 s safety net must stay');
  assert.match(main, /show: false,/, 'the main window must still start hidden');
});

test('v613b loading window: preload exposes the signal and boot sends it', () => {
  assert.match(read('preload.js'), /rendererReady: \(\) => ipcRenderer\.send\('renderer-ready'\)/);
  assert.match(read('renderer/app.js'), /K\.rendererReady\(\)/, 'boot must signal readiness when it finishes');
});

'use strict';
/**
 * Round 23 fixes tests, part 2 (v6.1.23): N24, N25, N27, N18.
 *
 *  N24. Re-adding pin 498 via "download selected" did not skip and
 *       made a duplicate [1920p] pair (mp4 24,829,142 + jpg 251,109
 *       = 25,080,251 B duplicated). Pinterest's V_720P format
 *       declares height 1920 with no codec at all and downloads as
 *       720x1280 - the picker offered a phantom 1920p, the first
 *       download landed untagged at 1280p, and the re-add saw
 *       have=1280 != want=1920 and duplicated the file.
 *  N25. The 99% display freeze is still present (~5 s stuck at
 *       "99% | 21 KB / 21 KB" while fragments grew; denominator
 *       45.7 MB vs final file 23.7 MB). A thumbnail progress line
 *       rewrote a media part's totals, and a part joining late
 *       re-anchored the ceiling at 2x the ballooned estimate.
 *  N27. The direct route is dead for fetch too - Rick on direct
 *       failed in 120,324 ms with "fetching info took too long";
 *       the same fetch on the tunnel returned complete in 10,090 ms.
 *       One fetch is bounded at 60 s by code; the 120 s was two
 *       sequential budgets (a second fetch for the same URL). The
 *       fix dedups same-URL fetches and names the dead direct route
 *       in the timeout text. The PC's direct death is environment
 *       (Iranian egress drops youtube.com direct - the VM reaches
 *       it in ~1 s), not a fetch-path code bug.
 *  N18. The 1080p cap in 2 of 7 YouTube fetches (Mario capped in
 *       both, Rick never in 5). Round 22 only retried when the
 *       winner was tv/ios; the default client's capped list earned
 *       no retry at all. Any capped win now earns a retry with the
 *       OTHER clients, and a capped result is cached for 120 s
 *       instead of 300 s.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { YtdlpService, createTotalStabilizer } = require('../src/yt');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const app = read('renderer/app.js');
const ytSrc = read('src/yt.js');
const mainSrc = read('main.js');

const RICK = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
const RICK_ID = 'dQw4w9WgXcQ';

// --- N24: the phantom 1920p ---

// The formats that matter from pin 498's real -J output (VM,
// 2026-12-09): HLS video tracks up to 720x1280 with real codecs,
// plus the codec-less direct format V_720P declaring 1080x1920.
// The live check proved V_720P downloads as a 720x1280 file
// (4,147,791 B) - its declared height is a lie.
function pin498Formats() {
  return [
    { format_id: 'V_HLSV4-1610', ext: 'mp4', height: 1280, width: 720, tbr: 1610.741, vcodec: 'avc1.64001F', acodec: 'none', protocol: 'm3u8_native' },
    { format_id: 'V_HLSV4-1254', ext: 'mp4', height: 1152, width: 648, tbr: 1254.0, vcodec: 'avc1.64001F', acodec: 'none', protocol: 'm3u8_native' },
    { format_id: 'V_HLSV4-893', ext: 'mp4', height: 864, width: 486, tbr: 893.0, vcodec: 'avc1.64001F', acodec: 'none', protocol: 'm3u8_native' },
    { format_id: 'V_HLSV4-audio1-1', ext: 'mp4', height: 0, width: 0, vcodec: 'none', acodec: 'mp4a.40.2', protocol: 'm3u8_native' },
    { format_id: 'V_720P', ext: 'mp4', height: 1920, width: 1080, protocol: 'https' },
  ];
}

function pin498Json() {
  return {
    id: '498140408800084351', title: 'Pinterest video #498140408800084351',
    webpage_url: 'https://www.pinterest.com/pin/498140408800084351/',
    duration: 30, subtitles: {}, automatic_captions: {},
    formats: pin498Formats(),
  };
}

test('N24: a codec-less format no longer outranks the tallest real video track', () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  const shape = svc._videoShape(pin498Json(), 'https://www.pinterest.com/pin/498140408800084351/');
  assert.equal(shape.type, 'video', 'the pin still shapes as a video');
  const top = shape.qualities.reduce((m, q) => Math.max(m, q.height || 0), 0);
  assert.equal(top, 1280, 'the top quality is the real 1280p track, not the phantom 1920p');
  assert.ok(!shape.qualities.some((q) => (q.height || 0) > 1280),
    'no quality above the tallest codec-bearing track is offered');
  assert.equal(shape.qualities[0].formatId, 'V_HLSV4-1610',
    'the top row is the real HLS track');
  assert.ok(!shape.qualities.some((q) => q.formatId === 'V_720P'),
    'the codec-less format never becomes its own quality row');
});

test('N24: heights stand when no codec-bearing track exists at all (Twitch clips)', () => {
  // The guard's other leg: Twitch clip formats declare height
  // but no vcodec anywhere, so there is nothing real to cap
  // against - their heights must survive untouched.
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  const shape = svc._videoShape({
    id: '2900910618', title: 'T', webpage_url: 'https://clips.twitch.tv/x',
    formats: [
      { format_id: 'portrait-360', ext: 'mp4', height: 360, fps: 30, protocol: 'https' },
      { format_id: 'portrait-720', ext: 'mp4', height: 720, fps: 60, protocol: 'https' },
      { format_id: '1080', ext: 'mp4', height: 1080, fps: 60, protocol: 'https' },
    ],
    subtitles: {},
  });
  assert.deepEqual(shape.qualities.map((q) => q.height), [1080, 720, 360],
    'codec-less heights stand when no codec-bearing track exists');
});

// --- N25: the 99% freeze and the ballooned denominator ---

test('N25: the stabilizer re-anchors on the joined aggregate at 1.25x, not 2x', () => {
  // Pin 498's numbers: the video part ballooned to ~23 MiB and
  // the old reset re-anchored the ceiling at 2x it - the row
  // showed a 45.7 MB denominator for a 23.7 MB file. The new
  // anchor takes the joined aggregate (23 MiB) and caps the
  // ceiling at 1.25x it (~28.75 MiB).
  const s = createTotalStabilizer(0);
  const feed = (seq) => seq.map((v) => s(v));
  assert.deepEqual(feed([10.0, 10.0, 10.0]), [0, 0, 10.0], 'the video-only total confirms first');
  s.notePartJoined(23.0);
  assert.deepEqual(feed([23.0, 23.0, 23.0]), [10.0, 10.0, 23.0],
    'the joined total confirms on its third repeat');
  // A spike right after the join still cannot jump the display:
  // the ceiling is 1.25x the joined aggregate (28.75), so a
  // 45.7 MiB phantom clamps there and still needs its repeats.
  const s2 = createTotalStabilizer(0);
  s2(10.0); s2(10.0); s2(10.0);
  s2.notePartJoined(23.0);
  assert.equal(s2(45.7), 10.0, 'a one-off spike after the join never shows');
  assert.equal(s2(23.0), 10.0, 'the real total still needs its repeats');
  // The no-argument form keeps the old reset (round-21 N1(b)
  // direct unit tests depend on it).
  const s3 = createTotalStabilizer(0);
  s3(10.0); s3(10.0); s3(10.0);
  s3.notePartJoined();
  assert.deepEqual([s3(39.4), s3(39.4), s3(39.4)], [10.0, 10.0, 39.4],
    'notePartJoined() with no argument still resets and re-anchors at 2x');
});

test('N25: a thumbnail progress line mid-stream cannot rewrite a media part\'s totals', async () => {
  // A replay of pin 498's log shape: the video part's total
  // balloons (4.11 -> 21.5 MiB) while fragments grow, and a
  // 21 KB thumbnail line lands mid-stream. Before the fix it
  // overwrote the video part's finalKb/downKb and the row froze
  // at "99% | 21 KB / 21 KB".
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r23-n25-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r23-n25-vendor-'));
  try {
    const folder = path.join(outDir, 'Pinterest video #498140408800084351 [498140408800084351]');
    fs.mkdirSync(folder, { recursive: true });
    const final = path.join(folder, 'Pinterest video #498140408800084351 [498140408800084351].mp4');
    const dir = path.join(vendor, 'yt-dlp');
    fs.mkdirSync(dir, { recursive: true });
    const fake = path.join(dir, 'yt-dlp.exe');
    // A shell fake (the canned-line helper cannot interleave a
    // mid-stream sidecar line with the video lines in order).
    const lines = [
      `[download] Destination: ${final}`,
      '[download]   0.0% of ~   4.11MiB at    136.23B/s ETA 02:38:10 (frag 0/11)',
      '[download]   0.8% of ~   3.92MiB at    4.09KiB/s ETA 02:22:51 (frag 0/11)',
      '[download]   2.6% of ~   4.59MiB at   18.49KiB/s ETA 02:08:43 (frag 0/11)',
      // The thumbnail sidecar: 21 KB against a ~5 MiB part.
      '[download] 100% of   21.09KiB at    1.00MiB/s ETA 00:00',
      '[download]   7.9% of ~  21.19MiB at    1.19MiB/s ETA 45:13 (frag 0/11)',
      '[download]   8.5% of ~  21.49MiB at    1.19MiB/s ETA 45:13 (frag 0/11)',
      '[download] 100% of ~  21.50MiB at    1.19MiB/s ETA 00:00',
    ];
    const script = '#!/bin/sh\n'
      + lines.map((l) => `printf '%s\\n' ${JSON.stringify(l)}`).join('\n') + '\n'
      + `truncate -s 23700000 ${JSON.stringify(final)}\n`
      + 'exit 0\n';
    fs.writeFileSync(fake, script, { mode: 0o755 });
    const svc = new YtdlpService(vendor, { jsRuntime: '' });
    svc._probeMedia = async () => ({ streams: 1, duration: 30, hasVideo: true, hasAudio: true, height: 1280 });
    const events = [];
    svc.on('event', (e) => { if (e) events.push(e); });
    const doneP = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('no done event within timeout')), 15000);
      const onEv = (e) => {
        if (e && e.type === 'done') { clearTimeout(timer); svc.off('event', onEv); resolve(e); }
      };
      svc.on('event', onEv);
    });
    svc.download({
      id: `r23-n25-${Date.now()}`, url: 'https://www.pinterest.com/pin/498140408800084351/',
      title: 'Pinterest video #498140408800084351', kind: 'video', formatId: 'best',
      outDir, subsMode: 'disabled', thumbMode: 'separate', sourceId: '498140408800084351',
    });
    await doneP;
    const progress = events.filter((e) => e.type === 'progress');
    assert.ok(progress.length > 0, 'progress events were emitted');
    const tinyTotals = progress.filter((e) => e.total > 0 && e.total < 100);
    assert.deepEqual(tinyTotals, [],
      'no progress event ever carries the thumbnail\'s 21 KB as the total');
    const frozen = progress.filter((e) => e.total > 0 && e.downloaded >= e.total * 0.99 && e.downloaded < 1000);
    assert.deepEqual(frozen, [],
      'no progress event pins the row at 99% on a 21 KB total while the media grows');
    const last = progress[progress.length - 1];
    // The stabilizer's standing contract (rounds 16-18): the
    // ceiling is fixed by the FIRST estimate and never ratchets
    // up, so a ballooning HLS total (4.11 -> 21.5 MiB) shows
    // held near 2x the first estimate (~8 MiB) instead of
    // chasing the balloon - the done event carries the real
    // 23.7 MB size (round 20, item 2). What round 23 fixes is
    // the freeze and the join re-anchor (the unit test above),
    // not this ceiling rule.
    assert.ok(last.total >= 4000 && last.total <= 8500,
      `the final total is the stabilizer-held ~8 MiB (2x the 4.11 MiB first estimate), got ${last.total} KB`);
    assert.ok(last.downloaded <= last.total,
      'the downloaded figure never exceeds the shown total');
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});

// --- N27: the dead direct route ---

test('N27: one fetch is bounded at 60 s by code, and a second fetch for the same URL no longer starts', () => {
  // The engine bounds one info fetch at INFO_TIMEOUT_MS and the
  // main process's withRouteFallback throws on info-timeout
  // without trying a second route - so the hunt's 120,324 ms
  // was two sequential budgets, not one fetch. The renderer
  // now dedups same-URL fetches.
  assert.ok(ytSrc.includes('const INFO_TIMEOUT_MS = 60000;'),
    'one info fetch is bounded at 60 s in the engine');
  assert.ok(mainSrc.includes("if (/info-timeout|info-cancelled/.test(String(e && e.message || ''))) throw e;"),
    'the main-process fallback ends on info-timeout instead of burning a second budget');
  assert.ok(app.includes('let fetchInFlightUrl = \'\';'),
    'the renderer tracks the URL a fetch is running for');
  assert.ok(app.includes('if (url && fetchInFlightUrl === url) return;'),
    'a second startFetch for the same URL returns without spawning');
  assert.ok(app.includes("if (mySeq === fetchSeq) { fetchInFlightUrl = ''; setFetchRunningUi(false); }"),
    'the claim clears when the owning fetch ends');
  assert.ok(app.includes("fetchInFlightUrl = ''; // round 23, N27: the orphaned fetch no longer owns the URL either"),
    'leaving the page clears the claim too');
  assert.ok(app.includes("fetchInFlightUrl = ''; // round 23, N27: the cancelled fetch no longer owns the URL either"),
    'cancelling the fetch clears the claim too');
});

test('N27: a direct-route timeout names the route and the fix', () => {
  assert.ok(app.includes("if (/info-timeout/.test(m) && (fetchRoute === 'direct' || fetchRoute === 'direct-first')) {"),
    'the timeout text branches on the direct route');
  assert.ok(app.includes('return T.infoTimeoutDirect || friendlyError(m, url);'),
    'and uses the direct-route hint');
  const fa = read('src/i18n.js');
  assert.ok(fa.includes('infoTimeoutDirect'), 'the key exists in i18n');
  assert.ok(/infoTimeoutDirect: '[^']*تونل[^']*'/.test(fa),
    'the Persian text names the tunnel as the fix');
});

// --- N18: the 1080p cap, whichever client wins ---

function rickFormats(extra) {
  const base = [
    { format_id: '137', ext: 'mp4', height: 1080, width: 1920, filesize: 77160000, tbr: 3038, fps: 25, vcodec: 'avc1.640028', acodec: 'none', video_ext: 'mp4' },
    { format_id: '136', ext: 'mp4', height: 720, width: 1280, filesize: 25230000, tbr: 993, fps: 25, vcodec: 'avc1.4D401F', acodec: 'none', video_ext: 'mp4' },
    { format_id: '135', ext: 'mp4', height: 480, width: 854, filesize: 13450000, tbr: 530, fps: 25, vcodec: 'avc1.4D401E', acodec: 'none', video_ext: 'mp4' },
    { format_id: '134', ext: 'mp4', height: 360, width: 640, filesize: 8000000, tbr: 315, fps: 25, vcodec: 'avc1.4D401E', acodec: 'none', video_ext: 'mp4' },
    { format_id: '133', ext: 'mp4', height: 240, width: 426, filesize: 4110000, tbr: 162, fps: 25, vcodec: 'avc1.4D4015', acodec: 'none', video_ext: 'mp4' },
    { format_id: '160', ext: 'mp4', height: 144, width: 256, filesize: 1000000, tbr: 40, fps: 25, vcodec: 'avc1.4D400C', acodec: 'none', video_ext: 'mp4' },
    { format_id: '140', ext: 'm4a', height: 0, width: 0, filesize: 3447031, tbr: 128, fps: 0, vcodec: 'none', acodec: 'mp4a.40.2', abr: 128 },
  ];
  return [...(extra || []), ...base];
}

function rickJson(formats) {
  return {
    id: RICK_ID, title: 'Rick Astley - Never Gonna Give You Up (Official Video) (Remastered in 4K)',
    webpage_url: RICK, duration: 213, view_count: 1000000, upload_date: '20091025',
    description: 'The official video', uploader: 'Rick Astley',
    thumbnail: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
    subtitles: {}, automatic_captions: {}, formats,
  };
}

const CAPPED_1080 = rickJson(rickFormats());
const FULL_2160 = rickJson(rickFormats([
  { format_id: '401', ext: 'mp4', height: 2160, width: 3840, filesize: 229200000, tbr: 9025, fps: 25, vcodec: 'av01.0.12M.08', acodec: 'none', video_ext: 'mp4' },
]));

// A stand-in yt-dlp for info(): answers -J per player client and
// logs which client each call used. The `instant` client answers
// at once (it wins the race); every other client waits 300 ms.
// defaultJson is what the no-client call returns; when allCapped
// is set every client returns the capped list (a video that
// genuinely tops at 1080p).
function installInfoFake(vendorDir, argsFile, defaultJson, instant = 'ios', allCapped = false) {
  const dir = path.join(vendorDir, 'yt-dlp');
  fs.mkdirSync(dir, { recursive: true });
  const fake = path.join(dir, 'yt-dlp.exe');
  // Polyglot sh/node header (see r22-n12-n21): sh runs the fake
  // on Windows, so it must exec node itself.
  const script = '#!/bin/sh\n'
    + '\':\' //; exec node "$0" "$@"\n'
    + 'const fs = require("fs");\n'
    + 'const argv = process.argv.slice(2);\n'
    + `const log = ${JSON.stringify(argsFile)};\n`
    + `const capped = ${JSON.stringify(CAPPED_1080)};\n`
    + `const full = ${JSON.stringify(FULL_2160)};\n`
    + `const def = ${JSON.stringify(defaultJson)};\n`
    + `const instant = ${JSON.stringify(instant)};\n`
    + `const allCapped = ${JSON.stringify(allCapped)};\n`
    + 'let client = "default";\n'
    + 'const i = argv.indexOf("--extractor-args");\n'
    + 'if (i >= 0 && argv[i + 1]) { const m = /player_client=([\\w]+)/.exec(argv[i + 1]); if (m) client = m[1]; }\n'
    + 'fs.appendFileSync(log, client + "\\n");\n'
    + 'const delay = client === instant ? 0 : 300;\n'
    + 'const payload = allCapped ? capped : (client === "default" ? def : (client === "ios" ? capped : full));\n'
    + 'setTimeout(() => { process.stdout.write(JSON.stringify(payload)); }, delay);\n';
  fs.writeFileSync(fake, script, { mode: 0o755 });
  return fake;
}

function topHeight(info) {
  return (info.qualities || []).reduce((m, q) => Math.max(m, q.height || 0), 0);
}

function clientCalls(argsFile) {
  if (!fs.existsSync(argsFile)) return [];
  return fs.readFileSync(argsFile, 'utf8').split('\n').filter(Boolean);
}

test('N18: a capped DEFAULT win is repaired by a retry with the other clients', async () => {
  // The round-22 gap: the union retry only fired for tv/ios
  // wins, but the default client wins the race just as often -
  // and its capped list earned no retry at all. Mario capped
  // in 2 of 2 fetches while Rick never capped in 5.
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r23-n18-vendor-'));
  const argsFile = path.join(vendor, 'calls.txt');
  try {
    installInfoFake(vendor, argsFile, CAPPED_1080, 'default');
    const svc = new YtdlpService(vendor, { jsRuntime: '' });
    const info = await svc.info(RICK, '', null);
    assert.equal(info.type, 'video', 'the info still resolves');
    assert.equal(topHeight(info), 2160, 'the merged list reaches 2160p, not the default 1080p cap');
    const calls = clientCalls(argsFile);
    assert.ok(calls.includes('default'), 'the race was won by the default client');
    assert.ok(calls.some((c) => c !== 'default'), 'another client ran as the repair retry');
  } finally { fs.rmSync(vendor, { recursive: true, force: true }); }
});

test('N18: a video that genuinely tops at 1080p keeps its list after the retry', async () => {
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r23-n18c-vendor-'));
  const argsFile = path.join(vendor, 'calls.txt');
  try {
    installInfoFake(vendor, argsFile, CAPPED_1080, 'default', true);
    const svc = new YtdlpService(vendor, { jsRuntime: '' });
    const info = await svc.info(RICK, '', null);
    assert.equal(topHeight(info), 1080, 'a genuinely-capped video still tops at 1080p');
    assert.ok(clientCalls(argsFile).length > 1, 'the repair retry ran and changed nothing');
  } finally { fs.rmSync(vendor, { recursive: true, force: true }); }
});

test('N18: a capped result is cached for 120 s, not 300 s', async () => {
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r23-n18d-vendor-'));
  const argsFile = path.join(vendor, 'calls.txt');
  try {
    // Every client caps here, so the first fetch resolves capped
    // and the retry loop runs once; the cache then holds it.
    installInfoFake(vendor, argsFile, CAPPED_1080, 'default', true);
    const svc = new YtdlpService(vendor, { jsRuntime: '' });
    const first = await svc.info(RICK, '', null);
    assert.equal(topHeight(first), 1080, 'the first fetch caps');
    const callsAfterFirst = clientCalls(argsFile).length;
    assert.ok(callsAfterFirst >= 1, 'the first fetch extracted');
    // A second fetch inside 120 s is still served from the cache.
    const second = await svc.info(RICK, '', null);
    assert.equal(topHeight(second), 1080, 'the cached cap is served');
    assert.equal(clientCalls(argsFile).length, callsAfterFirst,
      'no second extraction inside the 120 s capped window');
    // Age the entry past 120 s (but inside 300 s): the next
    // fetch must re-extract instead of serving the stale cap.
    const key = [...svc._infoCache.keys()][0];
    const entry = svc._infoCache.get(key);
    assert.ok(entry && entry.capped === true, 'the entry is marked capped');
    entry.t = Date.now() - 121000;
    const third = await svc.info(RICK, '', null);
    assert.equal(topHeight(third), 1080, 'the re-extraction still caps (every client caps here)');
    assert.ok(clientCalls(argsFile).length > callsAfterFirst,
      'the aged capped entry re-extracts instead of serving the stale cap');
  } finally { fs.rmSync(vendor, { recursive: true, force: true }); }
});

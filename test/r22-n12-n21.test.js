'use strict';
/**
 * Round 22 fixes, second hunt (v6.1.22): the ten items from the
 * parallel e13 hunt on the 6.1.21 install, plus the N14 lock on
 * the N10/N11 family.
 *
 *  N12. GIF conversion is broken: "Convert to GIF" on zoo
 *      [144p].mp4 made a 0-byte .gif in under 3 s, no ffmpeg
 *      running, no error/success/progress. ffmpeg creates its
 *      output before reading the input, so a dying run leaves
 *      the corpse; the only feedback was a 4.2 s toast. A
 *      failed run now deletes its output and returns ffmpeg's
 *      own last line, and a run whose output stays empty is a
 *      failure too.
 *  N13. "Copy direct link" always gave itag 18 (360p), with no
 *      selection and with 720p picked. 'best' is yt-dlp's best
 *      SINGLE file with video+audio (at most 720p progressive,
 *      often only 18); an HLS itag's -g answer is a playlist
 *      manifest; and an itag the detail page's client knew can
 *      be missing from this call's extraction, failing the
 *      copy and leaving the stale clipboard behind. The link
 *      now resolves bestvideo+bestaudio (first line = the video
 *      stream), falls back to the best https video at the chosen
 *      height on a manifest or a missing itag, and a failed copy
 *      clears the clipboard instead of leaving the old link.
 *  N14. Fresh N11/N10 evidence: with [480p].mp4 (17,649,857 B)
 *      on disk, a 480p re-add downloaded in 13.2 s as an
 *      untagged 17,616,369 B file and destroyed the untagged
 *      243,823,846 B base - the only high-quality copy. The
 *      N10/N11 fixes cover it; this test locks the exact shape
 *      (same-quality re-add over a different-quality base must
 *      skip, report the [480p] size, and leave the base alone).
 *  N15. Queue # numbers did not update after a manual priority
 *      move: the DOM reordered but the labels were painted only
 *      per job on status changes. bumpPriority now repaints the
 *      queued rows.
 *  N16. Two-step delete: a queued row had no delete button
 *      (cancel only turned it into "canceled · retry"), and a
 *      history row had none at all (only "clear all 177 rows").
 *      Both now delete in one click. Row deletion never touches
 *      the disk.
 *  N17. Tunnel flip mid-download: on direct the Mario 240p
 *      download sat silent for 60 s (its child kept the dead
 *      SOCKS proxy until the 180 s watchdog), and on the return
 *      to tunnel it restarted from 0 (.part 53,400,872 ->
 *      12,251,176 B), with the row reading 32% next to 11.7 MB.
 *      A mode change now restarts running jobs on the new route
 *      at once, and a mid-run byte drop resets the pinned pct
 *      (flagged rescaled, so the bar may fall with it).
 *  N18. The quality list is unstable: Rick capped at 1080p in
 *      one fetch and showed the full list (2160p) ~20 minutes
 *      later, same video, same session. The rotation is a race
 *      and the first success wins - when a capping client
 *      (tv/ios serve at most 1080p) wins it, the list caps. A
 *      capped win now earns one retry with the default client
 *      and the format lists merge.
 *  N19. @BlenderFoundation 404s; search shows videos only.
 *      No code fix: the handle does not exist (the channel's
 *      real handle is @BlenderOfficial, which resolves fine;
 *      /c/ and /channel/ forms work too). The 404 is YouTube's
 *      correct answer for a nonexistent handle, surfaced
 *      clearly. Search is video-only by design (ytsearch).
 *  N20. Psiphon has no visible control. No code fix: Kamand's
 *      tunnel recipes are MASQUE-only (masque-h2/masque-h3/
 *      gool); Psiphon is not in Kamand's code or tunnel at all,
 *      so a toggle would be a fake control.
 *  N21. Stale .part files pile up (the Mario folder held four,
 *      ~693 MB); the app never cleaned them. A manual cleanup
 *      in the Library lists orphaned .part files (no resumable
 *      row owns them) and deletes only those, after a confirm
 *      showing the count and size.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { YtdlpService } = require('../src/yt');
const files = require('../src/files');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const app = read('renderer/app.js');
const ytSrc = read('src/yt.js');
const mainSrc = read('main.js');
const indexHtml = read('renderer/index.html');

const WATCH = 'https://www.youtube.com/watch?v=jNQXAC9IVRw';
const VID = 'jNQXAC9IVRw';
const RICK = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';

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
    id: `r22b-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    url: WATCH, title: 'Me at the zoo', kind: 'video',
    formatId: 'best', outDir, subsMode: 'disabled', thumbMode: 'separate',
    sourceId: VID, ...extra,
  };
}

// --- N12: GIF conversion ---

function installFakeFfmpeg(dir) {
  // A stand-in ffmpeg: writes a non-empty .gif to its last arg,
  // or (FAKE_FFMPEG_FAIL=1) creates the empty output real ffmpeg
  // leaves behind and dies with its own last line on stderr.
  // Polyglot sh/node header: the Windows test shim runs shebang
  // fakes through sh, which cannot run a node shebang directly.
  const script = '#!/bin/sh\n'
    + '\':\' //; exec node "$0" "$@"\n'
    + 'const fs = require("fs");\n'
    + 'const out = process.argv[process.argv.length - 1];\n'
    + 'if (process.env.FAKE_FFMPEG_FAIL === "1") {\n'
    + '  fs.writeFileSync(out, "");\n'
    + '  console.error("moov atom not found");\n'
    + '  process.exit(1);\n'
    + '}\n'
    + 'fs.writeFileSync(out, Buffer.from("GIF89a" + "x".repeat(1000)));\n';
  const exe = path.join(dir, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
  fs.writeFileSync(exe, script, { mode: 0o755 });
  return dir;
}

test('N12: a failed conversion leaves no 0-byte .gif and names the reason', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r22b-n12-'));
  try {
    const src = path.join(dir, `Me at the zoo [${VID}] [144p].mp4`);
    fs.writeFileSync(src, Buffer.alloc(507809, 0));
    const svc = new YtdlpService('/nonexistent-vendor-dir');
    svc.ffmpegDir = () => installFakeFfmpeg(dir);
    process.env.FAKE_FFMPEG_FAIL = '1';
    let r;
    try { r = await svc.toGif(src); } finally { delete process.env.FAKE_FFMPEG_FAIL; }
    assert.equal(r.ok, false, 'the conversion reports failure');
    assert.ok(/moov atom/.test(r.error || ''), 'the reason is ffmpeg\'s own last line, not a bare failure');
    assert.ok(!fs.existsSync(path.join(dir, `Me at the zoo [${VID}] [144p].gif`)),
      'no 0-byte corpse is left on disk');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('N12: a successful conversion lands a non-empty .gif', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r22b-n12ok-'));
  try {
    const src = path.join(dir, `Me at the zoo [${VID}] [144p].mp4`);
    fs.writeFileSync(src, Buffer.alloc(507809, 0));
    const svc = new YtdlpService('/nonexistent-vendor-dir');
    svc.ffmpegDir = () => installFakeFfmpeg(dir);
    const r = await svc.toGif(src);
    assert.equal(r.ok, true, 'the conversion reports success');
    const out = path.join(dir, `Me at the zoo [${VID}] [144p].gif`);
    assert.equal(r.path, out, 'the returned path is the .gif');
    assert.ok(fs.statSync(out).size > 0, 'the .gif is non-empty');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('N12: two concurrent conversions of one file run ffmpeg once', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r22b-n12x2-'));
  try {
    const src = path.join(dir, `Me at the zoo [${VID}] [144p].mp4`);
    fs.writeFileSync(src, Buffer.alloc(1024, 0));
    const svc = new YtdlpService('/nonexistent-vendor-dir');
    let runs = 0;
    const fakeDir = installFakeFfmpeg(dir);
    const real = svc.ffmpegDir;
    svc.ffmpegDir = () => { runs += 1; return fakeDir; };
    const [a, b] = await Promise.all([svc.toGif(src), svc.toGif(src)]);
    assert.equal(a.ok, true, 'the first call succeeds');
    assert.equal(b.ok, true, 'the second call succeeds too');
    assert.equal(runs, 1, 'ffmpeg ran once for the shared path');
    svc.ffmpegDir = real;
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('N12: the renderer shows the conversion failure reason', () => {
  assert.ok(app.includes("toast(T.gifFailed + (r && r.error ? ': ' + r.error : ''), true)"),
    'a failed GIF toast must name ffmpeg\'s reason');
});

// --- N13: copy direct link ---

function stubExec(svc, handler) {
  const seen = [];
  svc._exec = async (args) => { seen.push(args); return handler(args); };
  return seen;
}

const YT_URL = RICK;

test('N13: no selection copies the best video stream, not the best single file', async () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: '' });
  const seen = stubExec(svc, (args) => {
    const f = args[args.indexOf('-f') + 1];
    assert.equal(f, 'bestvideo+bestaudio/best', 'best resolves to best video + audio');
    return 'https://example.com/v2160?itag=401\nhttps://example.com/a140?itag=140\n';
  });
  const link = await svc.directUrl(YT_URL, '', null, 'best');
  assert.ok(/itag=401/.test(link), 'the link is the 2160p video stream');
  assert.ok(!/itag=18/.test(link), 'never the 360p progressive');
  assert.equal(seen.length, 1, 'one extraction, no fallback needed');
});

test('N13: an explicit 720p copies the 720p stream', async () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: '' });
  stubExec(svc, (args) => {
    const f = args[args.indexOf('-f') + 1];
    assert.equal(f, '136+bestaudio[ext=m4a]/136+bestaudio/bestvideo[height<=720]+bestaudio/best[height<=720]', 'the itag resolves like the download does');
    return 'https://example.com/v720?itag=136\nhttps://example.com/a140?itag=140\n';
  });
  const link = await svc.directUrl(YT_URL, '', null, '136', 720);
  assert.ok(/itag=136/.test(link), 'the link is the 720p stream');
});

test('N13: an HLS itag falls back to the best https video at the chosen height', async () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: '' });
  const seen = stubExec(svc, (args) => {
    const f = args[args.indexOf('-f') + 1];
    if (f.startsWith('232+')) return 'https://manifest.googlevideo.com/api/manifest/hls_playlist/itag/232/index.m3u8\n';
    if (f.startsWith('bestvideo[height<=720]')) return 'https://example.com/v720?itag=136\nhttps://example.com/a140?itag=140\n';
    throw new Error(`unexpected selector ${f}`);
  });
  const link = await svc.directUrl(YT_URL, '', null, '232', 720);
  assert.ok(/itag=136/.test(link), 'the fallback is the 720p https stream');
  assert.ok(!/manifest/.test(link), 'never a playlist manifest');
  assert.ok(seen.some((a) => String(a[a.indexOf('-f') + 1]).startsWith('bestvideo[height<=720][protocol=https]')),
    'the fallback selector pins https at the chosen height');
});

test('N13: an itag this extraction does not know falls back instead of failing the copy', async () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: '' });
  stubExec(svc, (args) => {
    const f = args[args.indexOf('-f') + 1];
    if (f.startsWith('232+')) throw new Error('Requested format is not available');
    return 'https://example.com/v720?itag=136\nhttps://example.com/a140?itag=140\n';
  });
  // The hunt's D4: the 720p copy failed (format 232 missing from
  // this extraction) and the clipboard kept the stale itag-18 URL.
  const link = await svc.directUrl(YT_URL, '', null, '232', 720);
  assert.ok(/itag=136/.test(link), 'the copy still returns the 720p stream');
});

test('N13: the renderer passes the chosen height and leaves the clipboard alone on failure', () => {
  assert.ok(app.includes('K.getStreamUrl(info.url || sourceUrl, routeArgFor(sourceUrl), opts, chosen.formatId, chosen.height || 0)'),
    'the copy call must carry the chosen height for the fallback');
  // 6.2.31: a failed copy no longer erases whatever the user had
  // copied before - the clipboard is left alone on failure.
  assert.ok(!app.includes("navigator.clipboard.writeText('')"),
    'a failed copy must not clear the clipboard');
  assert.ok(app.includes("copyBtn.textContent = T.fetchingInfo || ''"),
    'the button must say it is fetching while the signed URL resolves');
});

// Sparse file of an exact size (truncate needs the file to exist).
function sparse(file, size) {
  fs.writeFileSync(file, Buffer.alloc(0));
  fs.truncateSync(file, size);
}

// --- N14: the 480p re-add must skip, not destroy the base ---

const RICK_ID = 'dQw4w9WgXcQ';

function seedRickFolders(outDir) {
  // The hunt's C4 shape, with the real byte counts as sparse
  // files (truncate is instant): the untagged 243,823,846 B base
  // in the OLD folder, the [480p] 17,649,857 B file (with its
  // thumbnail) in the NEW folder.
  const oldFolder = path.join(outDir, `Rick Astley - Never Gonna Give You Up [${RICK_ID}]`);
  const newFolder = path.join(outDir, `Rick Astley - Never Gonna Give You Up (4K Remaster) [${RICK_ID}]`);
  fs.mkdirSync(oldFolder, { recursive: true });
  fs.mkdirSync(newFolder, { recursive: true });
  const base = path.join(oldFolder, `Rick Astley - Never Gonna Give You Up [${RICK_ID}].mp4`);
  sparse(base, 243823846);
  const variant = path.join(newFolder, `Rick Astley - Never Gonna Give You Up (4K Remaster) [${RICK_ID}] [480p].mp4`);
  sparse(variant, 17649857);
  fs.writeFileSync(path.join(newFolder, `Rick Astley - Never Gonna Give You Up (4K Remaster) [${RICK_ID}] [480p].webp`), Buffer.alloc(21000, 0));
  return { oldFolder, newFolder, base, variant };
}

test('N14: a 480p re-add over a different-quality base skips and leaves the base alone', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r22b-n14-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r22b-n14-vendor-'));
  try {
    const { base, variant } = seedRickFolders(outDir);
    const baseMtime = fs.statSync(base).mtimeMs;
    const argsFile = path.join(outDir, 'argv.txt');
    installFakeYtDlpEx(vendor, {
      stdout: ['[download] should never spawn'],
      argsFile,
    });
    const svc = new YtdlpService(vendor, { jsRuntime: '' });
    svc._probeMedia = async (file) => {
      const name = path.basename(file);
      const height = name.includes('[480p]') ? 480 : 1440;
      return { streams: 1, duration: 213, hasVideo: true, hasAudio: true, height };
    };
    const events = collectEvents(svc);
    const doneP = waitForEvent(svc, (e) => e.type === 'done');
    svc.download({
      id: `r22b-n14-${Date.now()}`,
      url: RICK, title: 'Rick Astley - Never Gonna Give You Up', kind: 'video',
      formatId: 'best', outDir, subsMode: 'disabled', thumbMode: 'separate',
      sourceId: RICK_ID, requestedHeight: 480,
    });
    const done = await doneP;
    assert.equal(done.skipped, true, 'the same-quality re-add skips instead of downloading');
    assert.equal(done.size, 17649857, 'the row shows the [480p] file, not the 243 MB base');
    assert.ok(!fs.existsSync(argsFile), 'no yt-dlp spawn at all: the shortcut fires');
    const after = fs.statSync(base);
    assert.equal(after.size, 243823846, 'the untagged base is byte-identical');
    assert.equal(after.mtimeMs, baseMtime, 'the untagged base was never touched');
    assert.equal(fs.statSync(variant).size, 17649857, 'the [480p] file is untouched too');
    assert.ok(!events.some((e) => e.type === 'error'), 'no error event');
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});

// --- N15: queue numbers follow a manual reorder ---

test('N15: bumpPriority repaints the queued rows', () => {
  assert.ok(app.includes('function bumpPriority(j, dir) {'),
    'bumpPriority must exist');
  const body = app.slice(app.indexOf('function bumpPriority(j, dir) {'));
  const end = body.indexOf('\n}\n');
  const fn = body.slice(0, end);
  assert.ok(fn.includes('updateQueueChrome()'),
    'after reordering the DOM, bumpPriority must repaint the queued rows (their #N comes from paintJob)');
});

// --- N16: one-click delete for queued and history rows ---

test('N16: a queued row has its own delete button', () => {
  assert.ok(app.includes("if (j.status === 'queued') mk('trash', () => removeJob(j), T.remove);"),
    'a queued row must offer delete in one click, not cancel-then-delete');
});

test('N16: a history row has its own delete button that only drops the entry', () => {
  assert.ok(app.includes("const i = history.indexOf(h);"),
    'a history row must delete just its own entry');
  assert.ok(app.includes('persistHistory(); renderHistory();'),
    'the history delete must persist and re-render');
  // The history delete path must never touch the disk: no file
  // removal call sits anywhere near it.
  const row = app.slice(app.indexOf('function historyRow(h) {'));
  const del = row.slice(row.indexOf("del.addEventListener('click'"));
  assert.ok(!/rmSync|unlinkSync|libraryDelete/.test(del.slice(0, del.indexOf('});') + 3)),
    'deleting a history entry must never delete a file');
});

// --- N17: route flip mid-download ---

test('N17: a mid-run byte drop resets the pinned pct and flags rescaled', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r22b-n17-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r22b-n17-vendor-'));
  try {
    const folder = path.join(outDir, `Super Mario Bros [${VID}]`);
    fs.mkdirSync(folder, { recursive: true });
    const final = path.join(folder, `Super Mario Bros [${VID}].f133.mp4`);
    // The hunt's E2 shape: 32% at 50.9 MB of 157.7 MB, then the
    // run restarts from 0 - the same Destination re-printed, the
    // progress back at 7.4% / 11.7 MB. The 32% line repeats three
    // times: the total stabilizer only locks onto a total after
    // 3 identical lines, so fewer would emit no 32% event at
    // all. The child sleeps after printing so the test can cancel
    // it cleanly.
    installFakeYtDlpEx(vendor, {
      stdout: [
        `[download] Destination: ${final}`,
        '[download]  32.0% of  157.70MiB at    2.50MiB/s ETA 00:10',
        '[download]  32.0% of  157.70MiB at    2.50MiB/s ETA 00:10',
        '[download]  32.0% of  157.70MiB at    2.50MiB/s ETA 00:10',
        `[download] Destination: ${final}`,
        '[download]   7.4% of  157.70MiB at    2.50MiB/s ETA 00:10',
      ],
      extra: 'sleep 30',
    });
    const svc = new YtdlpService(vendor, { jsRuntime: '' });
    svc._probeMedia = async () => null;
    const job = makeJob(outDir, {
      id: 'r22b-n17', url: RICK, title: 'Super Mario Bros', sourceId: VID,
      requestedHeight: 240,
    });
    const firstP = waitForEvent(svc, (e) => e.type === 'progress' && Math.floor(e.pct) === 32);
    const reP = waitForEvent(svc, (e) => e.type === 'progress' && e.rescaled === true, 15000);
    const runP = svc.download(job);
    const first = await firstP;
    assert.ok(first.downloaded > 40000, 'the row first shows ~50 MB downloaded');
    const re = await reP;
    assert.ok(re.pct < 32, 'the pct falls with the bytes instead of wearing the old 32% peak');
    assert.ok(Math.abs(re.pct - 7.4) < 1, 'the pct is the honest 7.4%');
    assert.ok(re.downloaded < first.downloaded * 0.5, 'the downloaded bytes fell back too');
    // The canceled event fires synchronously inside cancel(), so
    // awaiting the run promise is the reliable end, not a listener
    // attached after the cancel (it would miss the event).
    await svc.cancel('r22b-n17');
    await runP;
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});

test('N17: a connection-mode change restarts running jobs, and the restart is not a user cancel', () => {
  assert.ok(app.includes("if (['downloading', 'merging'].includes(j.status)) restartJobForRoute(j);"),
    'flipping the connection mode must restart running jobs on the new route');
  assert.ok(app.includes("if (j.routeRestart) { j.routeRestart = false; persistQueue(); pump(); updateOverall(); return; }"),
    'the canceled handler must let a route-change restart through instead of flipping the row to canceled');
});

// --- N18: the quality list must not depend on which client wins the race ---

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
  { format_id: '271', ext: 'webm', height: 1440, width: 2560, filesize: 144100000, tbr: 5674, fps: 25, vcodec: 'vp9', acodec: 'none', video_ext: 'webm' },
]));

// A stand-in yt-dlp for info(): answers -J per player client and
// logs which client each call used. The `instant` client answers
// at once (it wins the race); every other client waits 300 ms
// (aborted mid-wait in the race, and the default client's retry
// answers after the same wait). defaultJson is what the no-client
// call returns. Round 23: `allCapped` makes every client return
// the capped list - the round-23 rework retries ALL other clients
// on any capped win, so a genuinely-capped video needs every
// client capped, not just the winner.
function installInfoFake(vendorDir, argsFile, defaultJson, instant = 'ios', allCapped = false) {
  const dir = path.join(vendorDir, 'yt-dlp');
  fs.mkdirSync(dir, { recursive: true });
  const fake = path.join(dir, 'yt-dlp.exe');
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

test('N18: a capped ios win is repaired by one default-client retry', async () => {
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r22b-n18-vendor-'));
  const argsFile = path.join(vendor, 'calls.txt');
  try {
    installInfoFake(vendor, argsFile, FULL_2160);
    const svc = new YtdlpService(vendor, { jsRuntime: '' });
    const info = await svc.info(RICK, '', null);
    assert.equal(info.type, 'video', 'the info still resolves');
    assert.equal(topHeight(info), 2160, 'the merged list reaches 2160p, not the ios 1080p cap');
    const calls = clientCalls(argsFile);
    assert.ok(calls.includes('ios'), 'the race was won by ios');
    assert.ok(calls.filter((c) => c === 'default').length >= 1,
      'the default client ran again as the repair retry (its line is the retry\'s: it always completes)');
  } finally { fs.rmSync(vendor, { recursive: true, force: true }); }
});

test('N18: a default-client win needs no retry', async () => {
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r22b-n18b-vendor-'));
  const argsFile = path.join(vendor, 'calls.txt');
  try {
    installInfoFake(vendor, argsFile, FULL_2160, 'default');
    const svc = new YtdlpService(vendor, { jsRuntime: '' });
    const info = await svc.info(RICK, '', null);
    assert.equal(topHeight(info), 2160, 'the full list is kept');
    // The default client won the race, so no repair retry ran:
    // exactly one default-client call in the log (the race
    // itself), even though ios/tv/web_safari also started.
    const calls = clientCalls(argsFile);
    assert.equal(calls.filter((c) => c === 'default').length, 1,
      'no repair retry after a full-list win');
  } finally { fs.rmSync(vendor, { recursive: true, force: true }); }
});

test('N18: a video that genuinely tops at 1080p keeps its list after the retry', async () => {
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r22b-n18c-vendor-'));
  const argsFile = path.join(vendor, 'calls.txt');
  try {
    // Round 23: every client caps here - the reworked retry
    // asks tv/ios/web_safari too, and any one of them serving the
    // full list would uncap it (that is the fix working).
    installInfoFake(vendor, argsFile, CAPPED_1080, 'default', true);
    const svc = new YtdlpService(vendor, { jsRuntime: '' });
    const info = await svc.info(RICK, '', null);
    assert.equal(topHeight(info), 1080, 'a genuinely-capped video still tops at 1080p');
    assert.ok(clientCalls(argsFile).filter((c) => c === 'default').length >= 1,
      'the repair retry ran once and changed nothing');
  } finally { fs.rmSync(vendor, { recursive: true, force: true }); }
});

// --- N21: stale .part cleanup ---

test('N21: isOrphanPart only names .part files no live row owns', () => {
  const keep = new Set(['dQw4w9WgXcQ']);
  assert.equal(files.isOrphanPart('Rick Astley [dQw4w9WgXcQ].f136.mp4.part', keep), false,
    'a live row protects its .part');
  assert.equal(files.isOrphanPart('Mario [abc123].f298.mp4.part', keep), true,
    'an abandoned .part is an orphan');
  assert.equal(files.isOrphanPart('Mario [abc123] [720p].f298.mp4.part', keep), true,
    'a tagged abandoned .part is an orphan too');
  assert.equal(files.isOrphanPart('Pin 498 [xyz].mp4.part-Frag12.part', keep), true,
    'a leftover HLS fragment part is an orphan too');
  assert.equal(files.isOrphanPart('random-download.part', keep), false,
    'a .part with no bracketed id cannot be attributed - keep it');
  assert.equal(files.isOrphanPart('Rick Astley [dQw4w9WgXcQ].mp4', keep), false,
    'a complete file is never an orphan');
  assert.equal(files.isOrphanPart('Rick Astley [dQw4w9WgXcQ].mp4.ytdl', keep), false,
    'only .part files are in scope here');
  assert.deepEqual(files.partBracketIds('A [v1] [720p].f298.mp4.part'), ['v1', '720p'],
    'every bracketed token is a candidate id');
});

test('N21: videoIdsFromUrl covers the job URLs the queue holds', () => {
  assert.ok(files.videoIdsFromUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ').includes('dQw4w9WgXcQ'),
    'watch v=');
  assert.ok(files.videoIdsFromUrl('https://youtu.be/dQw4w9WgXcQ').includes('dQw4w9WgXcQ'),
    'short link');
  assert.ok(files.videoIdsFromUrl('https://www.youtube.com/shorts/dQw4w9WgXcQ').includes('dQw4w9WgXcQ'),
    'shorts');
  assert.ok(files.videoIdsFromUrl('https://www.pinterest.com/pin/1234567890123456/').includes('1234567890123456'),
    'pinterest pin');
  assert.deepEqual(files.videoIdsFromUrl('not a url'), [], 'garbage yields nothing');
});

test('N21: find/delete only remove orphaned .part files, with the real hunt sizes', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r22b-n21-'));
  try {
    const mario = path.join(dir, 'Mario Folder [marioid]');
    fs.mkdirSync(mario, { recursive: true });
    // The hunt's Mario folder: four orphaned .part files (~693 MB).
    const orphans = [
      ['Super Mario [marioid].f133.mp4.part', 86603136],
      ['Super Mario [marioid].f135.mp4.part', 361284969],
      ['Super Mario [marioid].f298.mp4.part', 82302135],
      ['Super Mario [marioid].mp4.part', 163156784],
    ];
    for (const [name, size] of orphans) sparse(path.join(mario, name), size);
    // A live row's .part, a complete file, and an unattributable .part.
    const livePart = path.join(mario, 'Rick Astley [dQw4w9WgXcQ].f136.mp4.part');
    sparse(livePart, 5000000);
    const done = path.join(mario, 'Rick Astley [dQw4w9WgXcQ].mp4');
    sparse(done, 17649857);
    const stray = path.join(mario, 'browser-download.part');
    sparse(stray, 12345);
    const keep = new Set(['dQw4w9WgXcQ']);
    const found = files.findOrphanParts(dir, keep);
    assert.equal(found.length, 4, 'exactly the four orphans are found');
    const total = found.reduce((a, f) => a + f.size, 0);
    assert.equal(total, 86603136 + 361284969 + 82302135 + 163156784,
      'the total is the hunt\'s ~693 MB');
    const r = files.deleteOrphanParts(dir, keep);
    assert.equal(r.deleted.length, 4, 'four files deleted');
    assert.equal(r.bytes, total, 'the freed bytes match the scan');
    for (const [name] of orphans) assert.ok(!fs.existsSync(path.join(mario, name)), `${name} is gone`);
    assert.ok(fs.existsSync(livePart), 'the live row\'s .part survives');
    assert.ok(fs.existsSync(done), 'the complete file survives');
    assert.ok(fs.existsSync(stray), 'the unattributable .part survives');
    assert.deepEqual(files.findOrphanParts(dir, keep), [], 'a second scan finds nothing');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('N21: the cleanup is wired end to end (IPC + Library button)', () => {
  assert.ok(mainSrc.includes("ipcMain.handle('library:scanParts'"),
    'main must offer the orphan scan');
  assert.ok(mainSrc.includes("ipcMain.handle('library:cleanParts'"),
    'main must offer the orphan delete');
  assert.ok(mainSrc.includes('files.findOrphanParts(downloadsRoot()'),
    'the scan walks the downloads root');
  assert.ok(read('preload.js').includes('libraryScanParts'),
    'preload must expose the scan');
  assert.ok(read('preload.js').includes('libraryCleanParts'),
    'preload must expose the delete');
  assert.ok(indexHtml.includes('id="lib-clean-parts"'),
    'the Library toolbar must carry the cleanup button');
  assert.ok(app.includes("qs('#lib-clean-parts').addEventListener('click'"),
    'the button must have its handler');
  assert.ok(app.includes("window.confirm((T.cleanPartsConfirm || '')"),
    'the delete must ask first, showing the count and size');
});

'use strict';
// Round 21 (v6.1.21): five carried-forward items from the round-20
// hunt, each with its own regression test.
//
//  1. Long-title trim hazard, regular YouTube (candidate 4): the
//     title was pinned into --replace-in-metadata for Aparat in
//     round 20, but a plain YouTube page URL rode the same
//     template twice with no pin, so a long title could eat the
//     file's [id] tail under --trim-filenames 200 exactly as the
//     Aparat file did.
//  2. Pinterest 99% row (candidate 2): the 21 KB thumbnail part's
//     total was the whole progress denominator while the media
//     part had no total yet. Thumbnail parts are excluded from
//     the progress total (and from the verifier's merged-size
//     sum) for non-image jobs.
//  3. Canceled rows vanish on relaunch (candidate 5): persistQueue
//     dropped 'canceled' jobs, so the row and its .part resume
//     were lost at relaunch. They persist now, idle, with the
//     retry button intact.
//  4. Folder-picker buttons (candidate 6): re-decided, NOT moved
//     - see the styles.css comment. They confirm no typed text
//     (they open the native folder dialog) and the natural RTL
//     flow already puts them on the left.
//  5. BBB 240p/144p buttons bigger than 360p (candidate 3): NOT
//     a computation bug - the display is the faithful sum of the
//     format list yt-dlp returned. Proven here with both lists:
//     the complete list is monotonic, and the list that carries
//     muxed format 18 + opus 258 reproduces the round-20 live
//     numbers (34.6 / 39.4 / 28.7 MiB) exactly.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { YtdlpService, sumPartTotals } = require('../src/yt');

const svc = new YtdlpService('/nonexistent-vendor-dir');
const MIB = 1024 * 1024;

const LONG_TITLE = 'آموزش بافت اسکاج گل قلاب‌بافی  اسکاج گل زیبا و کاربردی | Crochet Flower Scrubber';
const OUTDIR = 'E:\\OneDrive\\Videos\\YouTube';
const YT_ID = 'aqzKEbpKQxx';

function replaceArgs(args) {
  const out = {};
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--replace-in-metadata') out[args[i + 1]] = args[i + 3];
  }
  return out;
}

function ytJob(over) {
  return {
    kind: 'video', title: LONG_TITLE,
    url: `https://www.youtube.com/watch?v=${YT_ID}`,
    sourceId: YT_ID, formatId: '278', outDir: OUTDIR,
    ...over,
  };
}

function pathMinusExt(outDir, title, vid, variant) {
  const tail = title.length + 3 + vid.length + (variant ? variant.length + 4 : 0);
  return outDir.length + 1 + (title.length + 3 + vid.length) + 1 + tail;
}

// --- item 1: YouTube title pin ---------------------------------------

test('r21 item 1: a long regular-YouTube title is capped so the file keeps its [id]', () => {
  const args = svc._downloadArgs(ytJob(), '', false, null, null, false, false, false, false, 0);
  const rep = replaceArgs(args);
  assert.equal(rep.id, YT_ID, 'the pinned id must be the video id');
  assert.ok(!/  /.test(rep.title), 'whitespace runs must collapse to one space');
  assert.ok(pathMinusExt(OUTDIR, rep.title, YT_ID) <= 196,
    `the capped title must fit under the trim (path-minus-ext ${pathMinusExt(OUTDIR, rep.title, YT_ID)})`);
  assert.ok(rep.title.length < LONG_TITLE.replace(/\s+/g, ' ').length, 'the long title must actually be cut');
});

test('r21 item 1: the id comes from the URL when sourceId is missing (youtu.be / shorts)', () => {
  for (const url of [`https://youtu.be/${YT_ID}`, `https://www.youtube.com/shorts/${YT_ID}`]) {
    const { sourceId, ...rest } = ytJob({ url });
    const rep = replaceArgs(svc._downloadArgs(rest, '', false, null, null, false, false, false, false, 0));
    assert.equal(rep.id, YT_ID, `${url} must yield its video id`);
    assert.ok(rep.title.length > 0, 'the title must still pin');
  }
});

test('r21 item 1: a short YouTube title passes through untouched', () => {
  const rep = replaceArgs(svc._downloadArgs(ytJob({ title: 'Short Title' }), '', false, null, null, false, false, false, false, 0));
  assert.equal(rep.title, 'Short Title');
  assert.equal(rep.id, YT_ID);
});

test('r21 item 1: a YouTube job with no title pins nothing (no "video [id]" rename)', () => {
  const { title, sourceId, ...rest } = ytJob();
  const args = svc._downloadArgs(rest, '', false, null, null, false, false, false, false, 0);
  assert.ok(!args.includes('--replace-in-metadata'),
    'without a title there is nothing safe to pin - the natural title IS the video title');
});

test('r21 item 1: a direct Aparat job without a title keeps the old "video" fallback pin', () => {
  const job = {
    kind: 'video', url: 'https://www.aparat.com/v/fbkpalt', sourceId: '74163291',
    formatId: 'aparat-144', outDir: OUTDIR,
    directMap: { 144: 'https://example.com/v-144p.mp4' },
  };
  const rep = replaceArgs(svc._downloadArgs(job, '', false, 'https://example.com/v-144p.mp4', null, false, false, false, false, 0));
  assert.equal(rep.title, 'video', 'the direct-file fallback pin is preserved');
  assert.equal(rep.id, '74163291');
});

// --- item 2: thumbnail parts out of the progress total ----------------

test('r21 item 2: a finished thumbnail alone is not a total (no fake 99%)', () => {
  const parts = [
    { totalKb: 0, downKb: 0 }, // media part, total still unknown
    { totalKb: 21, finalKb: 21, downKb: 21 }, // thumbnail, done
  ];
  const dests = ['Title [x].mp4', 'Title [x].webp'];
  assert.deepEqual(sumPartTotals(parts, dests, true), { tot: 0, down: 0 },
    'excluding the thumbnail leaves no denominator, so no progress event fires');
  assert.deepEqual(sumPartTotals(parts, dests, false), { tot: 21, down: 21 },
    'the old behaviour (thumbnail counted) is kept when exclusion is off');
});

test('r21 item 2: a thumbnail does not inflate a media total', () => {
  const parts = [
    { totalKb: 10240, finalKb: 10240, downKb: 5120 },
    { totalKb: 21, finalKb: 21, downKb: 21 },
  ];
  const dests = ['Title [x].mp4', 'Title [x].jpg'];
  assert.deepEqual(sumPartTotals(parts, dests, true), { tot: 10240, down: 5120 });
  // An image job's own file IS its media: .jpg is not excluded there.
  assert.deepEqual(sumPartTotals(parts, dests, false), { tot: 10261, down: 5141 });
});

test('r21 item 2: the download progress path excludes thumbnails for video jobs', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'yt.js'), 'utf8');
  assert.ok(src.includes('sumPartTotals(parts, partDests, job.kind !== \'image\')'),
    'pushProgress must pass the thumbnail exclusion for non-image jobs');
});

test('r21 item 2: a thumbnail must not condemn a small complete merged file', async () => {
  // A 30 KB merged file plus its 21 KB thumbnail: the old sum
  // expected 51 KB, and 30 < 51 x 0.75 failed the file as
  // incomplete. With the thumbnail excluded the expectation is
  // the media part alone, and the file passes.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-r21-thumb-'));
  const merged = path.join(dir, 'Title [x].mp4');
  const thumb = path.join(dir, 'Title [x].webp');
  fs.writeFileSync(merged, Buffer.alloc(30 * 1024));
  fs.writeFileSync(thumb, Buffer.alloc(21 * 1024));
  const verdict = await svc._verifyYtOutput({
    job: { kind: 'video' }, outDir: dir, mergedPath: merged,
    parts: [
      { totalKb: 30, finalKb: 30, downKb: 30 },
      { totalKb: 21, finalKb: 21, downKb: 21 },
    ],
    partDests: [merged, thumb],
  });
  assert.equal(verdict.ok, true, 'the merged file must verify once its thumbnail is not counted');
  assert.equal(verdict.size, 30 * 1024);
  fs.rmSync(dir, { recursive: true, force: true });
});

// --- item 3: canceled rows survive a relaunch ------------------------

test('r21 item 3: persistQueue keeps canceled jobs in the snapshot', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8');
  const start = app.indexOf('async function persistQueue() {');
  const end = app.indexOf('async function persistHistory() {', start);
  assert.ok(start >= 0 && end > start, 'persistQueue must exist');
  const body = app.slice(start, end);
  assert.ok(body.includes("'canceled'"),
    "persistQueue's status filter must include 'canceled', like 'failed'");
});

test('r21 item 3: a canceled row comes back with its retry button, idle', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8');
  // The canceled event persists (so the snapshot written at cancel
  // time already holds the row).
  const handlerAt = app.indexOf("if (e.type === 'canceled') {");
  assert.ok(handlerAt > 0, 'the canceled event handler must exist');
  assert.ok(app.slice(handlerAt, handlerAt + 400).includes('persistQueue()'),
    'the canceled event must persist the queue');
  // The row's retry button covers canceled rows, and resumeJob
  // re-queues them (clearing userCanceled) onto the same .part.
  assert.ok(app.includes("if (j.status === 'failed' || j.status === 'canceled') mkText(T.retry, () => resumeJob(j), T.retry);"),
    'a canceled row must carry the retry button');
  const resumeAt = app.indexOf('async function resumeJob(j) {');
  const resume = app.slice(resumeAt, app.indexOf('}', resumeAt) + 1);
  assert.ok(resume.includes("j.status = 'queued'"), 'resumeJob must re-queue the job');
  assert.ok(resume.includes('j.userCanceled = false'), 'resumeJob must clear the canceled flag');
  // Boot restore renders every saved job with no status filter -
  // a canceled row is restored exactly like a failed one.
  const restoreAt = app.indexOf("const savedQ = await K.settingGet('queueV3')");
  const restore = app.slice(restoreAt, app.indexOf('updateQueueChrome();', restoreAt));
  assert.ok(restore.includes('jobs.set(j.id, j)') && restore.includes('renderQueueItem(j)'),
    'boot restore must take every saved job into the queue');
  assert.ok(!restore.includes('.status'),
    'boot restore must not filter any status out - a canceled row is restored exactly like a failed one');
});

// --- item 4: folder-picker buttons ------------------------------------

test('r21 item 4: folder pickers are not input-confirm buttons', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'styles.css'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '');
  const app = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8');
  // The neighbour is a read-only path label, not a text input.
  for (const [pathId, btnId] of [['pf-dir-path', 'pf-dir-pick'], ['s-dir-path', 's-dir-pick']]) {
    assert.ok(html.includes(`<span class="dir-path" id="${pathId}">`),
      `${pathId} must be a read-only span, not an input`);
    assert.ok(html.indexOf(`id="${btnId}"`) > html.indexOf(`id="${pathId}"`),
      `${btnId} follows its path label in the markup, so the natural RTL flow already puts it left`);
  }
  // Neither picker row reverses its direction: plain flex means
  // the DOM-last button lands left in RTL, the same side the
  // input-confirm buttons were moved to in round 20.
  assert.ok(!/\.pf-dir-row[^{]*\{[^}]*row-reverse/.test(css), '.pf-dir-row must not reverse');
  assert.ok(!/\.set-control-path[^{]*\{[^}]*row-reverse/.test(css), '.set-control-path must not reverse');
  // The buttons open the native folder dialog; they confirm no
  // typed text, so the round-20 input-button rule does not cover them.
  assert.ok(app.includes("qs('#pf-dir-pick').addEventListener('click', async () => {")
    && app.includes('K.pickDir()'), 'the platform picker must open the folder dialog');
  assert.ok(app.includes("qs('#s-dir-pick').addEventListener('click', pickDownloadsDir);"),
    'the settings picker must open the folder dialog');
});

// --- item 5: BBB button sizes -----------------------------------------

function vfmt(over) {
  return {
    format_id: 'f', vcodec: 'avc1', acodec: 'none', height: 720,
    fps: 30, ext: 'mp4', video_ext: 'mp4', dynamic_range: 'SDR',
    ...over,
  };
}
function afmt(over) {
  return {
    format_id: 'a', vcodec: 'none', acodec: 'mp4a', height: 0,
    fps: 0, ext: 'm4a', ...over,
  };
}
// The display rule (renderer/app.js mkQ): a muxed row shows its own
// size, a video-only row shows video + best-audio size.
function displaySize(q, audioSize) {
  return q.muxed ? q.size : q.size + audioSize;
}

test('r21 item 5: with the complete format list the BBB buttons are monotonic', () => {
  // Values from a live yt-dlp -J fetch of aqz-KE-bpKQ on the VM,
  // 2026-12-08 (no muxed formats, no opus 258 in this list).
  const shape = svc._videoShape({
    id: 'aqz-KE-bpKQ', title: 'Big Buck Bunny 60fps 4K - Official Blender Foundation Short Film',
    webpage_url: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ', duration: 635,
    formats: [
      vfmt({ format_id: '602', height: 144, fps: 15, vcodec: 'vp09.00.10.08', tbr: 95 }),
      vfmt({ format_id: '269', height: 144, fps: 30, vcodec: 'avc1.4D400C', tbr: 170 }),
      vfmt({ format_id: '160', height: 144, fps: 30, vcodec: 'avc1.4D400C', filesize: 4541422, tbr: 57 }),
      vfmt({ format_id: '603', height: 144, fps: 30, vcodec: 'vp09.00.11.08', tbr: 164 }),
      vfmt({ format_id: '278', height: 144, fps: 30, vcodec: 'vp9', filesize: 5475167, tbr: 69 }),
      vfmt({ format_id: '394', height: 144, fps: 30, vcodec: 'av01.0.00M.08', filesize: 4479962, tbr: 56 }),
      vfmt({ format_id: '242', height: 240, fps: 30, vcodec: 'vp9', filesize: 10529818, tbr: 133 }),
      vfmt({ format_id: '243', height: 360, fps: 30, vcodec: 'vp9', filesize: 25547214, tbr: 322 }),
      afmt({ format_id: '140', acodec: 'mp4a.40.2', abr: 129, filesize: 10271496, tbr: 129 }),
      afmt({ format_id: '251', acodec: 'opus', abr: 129, filesize: 10206682, tbr: 129 }),
      afmt({ format_id: '139', acodec: 'mp4a.40.5', abr: 49, filesize: 3871021, tbr: 49 }),
    ],
    subtitles: {},
  });
  const byHeight = Object.fromEntries(shape.qualities.map((q) => [q.height, q]));
  assert.equal(byHeight[144].formatId, '278', 'the sized 144p format with the top bitrate wins the row');
  assert.equal(shape.audio.formatId, '140', 'the best audio is the 10.3 MB m4a track');
  const d144 = displaySize(byHeight[144], shape.audio.size) / MIB;
  const d240 = displaySize(byHeight[240], shape.audio.size) / MIB;
  const d360 = displaySize(byHeight[360], shape.audio.size) / MIB;
  assert.ok(d144 < d240 && d240 < d360,
    `complete list: buttons must rise with height (144p ${d144.toFixed(1)} < 240p ${d240.toFixed(1)} < 360p ${d360.toFixed(1)} MiB)`);
  assert.ok(Math.abs(d144 - 15.0) < 0.1 && Math.abs(d360 - 34.2) < 0.1,
    'the display sums must match video + audio exactly');
});

test('r21 item 5: with muxed 18 + opus 258 the inversion is the faithful sum, not a bug', () => {
  // The list behind the round-20 live numbers: format 18 (muxed
  // 360p, low-bitrate audio inside, 28.7 MiB total) plus
  // video-only 144p/240p merged with the 30.7 MB opus 258 track
  // (abr 387.9 x 634 s, e11-info 2026-12-08). The 144p/240p
  // downloads genuinely land bigger files than the 360p one,
  // because the audio track dwarfs the low-height video.
  const shape = svc._videoShape({
    id: 'aqz-KE-bpKQ', title: 'Big Buck Bunny 60fps 4K - Official Blender Foundation Short Film',
    webpage_url: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ', duration: 634,
    formats: [
      vfmt({ format_id: '18', height: 360, fps: 30, vcodec: 'avc1.42001E', acodec: 'mp4a.40.2', filesize: 30094131, tbr: 550 }),
      vfmt({ format_id: '278', height: 144, fps: 30, vcodec: 'vp9', filesize: 5475167, tbr: 69 }),
      vfmt({ format_id: '242', height: 240, fps: 30, vcodec: 'vp9', filesize: 10529818, tbr: 133 }),
      afmt({ format_id: '258', acodec: 'opus', abr: 388, filesize: 30767611, tbr: 388 }),
    ],
    subtitles: {},
  });
  const byHeight = Object.fromEntries(shape.qualities.map((q) => [q.height, q]));
  assert.equal(byHeight[360].muxed, true, 'format 18 carries its own audio');
  assert.equal(byHeight[144].muxed, false);
  assert.equal(shape.audio.size, 30767611, 'the best audio is the 30.7 MB opus track');
  const d144 = displaySize(byHeight[144], shape.audio.size) / MIB;
  const d240 = displaySize(byHeight[240], shape.audio.size) / MIB;
  const d360 = displaySize(byHeight[360], shape.audio.size) / MIB;
  assert.ok(Math.abs(d144 - 34.6) < 0.1, `144p display must reproduce the live 34.6 MiB (got ${d144.toFixed(1)})`);
  assert.ok(Math.abs(d240 - 39.4) < 0.1, `240p display must reproduce the live 39.4 MiB (got ${d240.toFixed(1)})`);
  assert.ok(Math.abs(d360 - 28.7) < 0.1, `360p display must reproduce the live 28.7 MiB (got ${d360.toFixed(1)})`);
  assert.ok(d144 > d360 && d240 > d360,
    'the inversion is real and faithful: low heights merge the big audio track, 360p is muxed with small audio');
});

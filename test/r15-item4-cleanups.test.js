'use strict';
/**
 * Round 15, item 4 tests (v6.1.15): the small cleanups.
 *
 * 4a - the queue row's "X / X" sizes counted the video stream
 * only: progress events are sent per 10% bucket, and the audio
 * part joins after the video is done, so the total moves ~10.7
 * MB to ~11.5 MB inside one bucket and the row never learns
 * the audio exists (Sintel: 10.7 MB shown, 12,051,617 bytes on
 * disk). A total that moved by more than 2% earns a send too.
 * 4b - About said "up to 3 at once" while Settings offers 1-6
 * and Automatic picks up to 5: the code truth is default 3,
 * auto 2-5 by solo speed, manual 1-6, and About now says so.
 * 4c - the row's speed was one raw per-line sample ("17 KB/s"
 * next to a ~450 KB/s average): an exponential moving average
 * smooths it; the concurrency sampler still reads raw samples.
 * 4d - the duplicate searchFailed keys in de/ar/es/ru/zh are
 * gone (ru keeps the winning second value, so behaviour is
 * unchanged). 4e - the two re-download checks probed the same
 * file with two sequential ffprobe spawns; one shared probe
 * feeds both now.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { YtdlpService } = require('../src/yt');
const queue = require('../src/queue');
const i18n = require('../src/i18n');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const app = read('renderer/app.js');
const ytSrc = read('src/yt.js');
const i18nSrc = read('src/i18n.js');
const indexHtml = read('renderer/index.html');

const WATCH = 'https://www.youtube.com/watch?v=jNQXAC9IVRw';
const VID = 'jNQXAC9IVRw';

// --- 4a: video + audio totals (end to end, fake yt-dlp) ----------

function installFakeYtDlp(vendorDir, stdoutLines, argsFile) {
  const dir = path.join(vendorDir, 'yt-dlp');
  fs.mkdirSync(dir, { recursive: true });
  const fake = path.join(dir, 'yt-dlp.exe');
  const script = '#!/bin/sh\n'
    + `echo "$@" >> ${JSON.stringify(argsFile)}\n`
    + stdoutLines.map((l) => `printf '%s\\n' ${JSON.stringify(l)}`).join('\n')
    + '\nexit 0\n';
  fs.writeFileSync(fake, script, { mode: 0o755 });
  return fake;
}

function waitForDone(svc, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('no done event within timeout')), timeoutMs);
    const onEv = (e) => {
      if (!e) return;
      if (e.type === 'done') { clearTimeout(timer); svc.off('event', onEv); resolve(e); }
      if (e.type === 'error') { clearTimeout(timer); svc.off('event', onEv); reject(new Error(`unexpected error event: ${e.message}`)); }
    };
    svc.on('event', onEv);
  });
}

test('r15 item 4a: the row total counts video + audio, not the video stream alone', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r15-sizes-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r15-vendor-'));
  try {
    const folder = path.join(outDir, `Me at the zoo [${VID}]`);
    fs.mkdirSync(folder, { recursive: true });
    // Video 10.70 MiB + audio 800 KiB = 11,756.8 KiB on disk.
    const videoKb = 10.70 * 1024;
    const audioKb = 800;
    const merged = path.join(folder, `Me at the zoo [${VID}].mp4`);
    fs.writeFileSync(merged, Buffer.alloc(Math.round((videoKb + audioKb) * 1024), 0));
    const argsFile = path.join(outDir, 'argv.txt');
    installFakeYtDlp(vendor, [
      `[download] Destination: ${path.join(folder, `Me at the zoo [${VID}].f251.mp4`)}`,
      '[download] 100% of  10.70MiB at    1.00MiB/s ETA 00:00',
      `[download] Destination: ${path.join(folder, `Me at the zoo [${VID}].f140.m4a`)}`,
      '[download]  50% of 800.00KiB at  500.00KiB/s ETA 00:01',
      '[download] 100% of 800.00KiB at  500.00KiB/s ETA 00:00',
      `[Merger] Merging formats into "${merged}"`,
    ], argsFile);
    const svc = new YtdlpService(vendor, { jsRuntime: '' });
    svc._probeMedia = async () => ({ streams: 2, duration: 19, hasVideo: true, hasAudio: true, height: 1080 });
    const totals = [];
    svc.on('event', (e) => { if (e && e.type === 'progress') totals.push(e.total); });
    const doneP = waitForDone(svc);
    svc.download({
      id: `r15-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      url: WATCH, title: 'Me at the zoo', kind: 'video',
      formatId: 'best', outDir, subsMode: 'disabled', thumbMode: 'separate',
      sourceId: VID, duration: 19,
    });
    const ev = await doneP;
    assert.equal(ev.skipped, false, 'a real merged download');
    assert.ok(totals.length > 0, 'progress events arrived');
    const maxTotal = Math.max(...totals);
    assert.ok(maxTotal >= (videoKb + audioKb) * 0.99,
      `the largest reported total is ${maxTotal} KiB, video + audio is ${videoKb + audioKb} KiB`);
    assert.ok(totals.some((t) => t > videoKb * 1.02),
      'some progress event carries a total past the video stream alone');
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});

// --- 4b: About matches the real concurrency -----------------------

test('r15 item 4b: About names the true concurrency (default 3, up to 6)', () => {
  for (const lang of i18n.langs) {
    const text = i18n.getI18n(lang).aboutText;
    assert.match(text, /6|۶/, `${lang}: About must name the 6 maximum`);
    assert.doesNotMatch(text,
      /up to 3 run at once|bis zu 3 laufen|حتى 3 تنزيلات|hasta 3 a la vez|до 3 одновременно|最多同时进行 3|تا ۳ دانلود هم‌زمان انجام می‌شود/,
      `${lang}: the old "up to 3" claim must be gone`);
  }
  assert.match(i18n.getI18n('fa').aboutText, /پیش‌فرض ۳، حداکثر ۶/);
  assert.match(i18n.getI18n('en').aboutText, /3 by default, up to 6/);
  // The code truth behind the text: default 3, auto 2-5 by solo
  // speed, manual 1-6 in Settings.
  assert.equal(queue.autoConcurrencyForSpeed(0), 3, 'no sample yet: the default is 3');
  assert.equal(queue.autoConcurrencyForSpeed(100), 5, 'a slow line: auto picks 5');
  assert.equal(queue.autoConcurrencyForSpeed(400), 4);
  assert.equal(queue.autoConcurrencyForSpeed(1500), 3);
  assert.equal(queue.autoConcurrencyForSpeed(6000), 2, 'a fast line: auto picks 2');
  for (const n of [1, 2, 3, 4, 5, 6]) {
    assert.ok(indexHtml.includes(`<option value="${n}">${n}</option>`),
      `Settings offers ${n} as a manual concurrency`);
  }
  assert.ok(app.includes('concurrency: 3,'), 'the renderer default is 3');
});

// --- 4c: speed smoothing ------------------------------------------

test('r15 item 4c: the row speed is a moving average, the sampler still reads raw', () => {
  assert.ok(app.includes('j.speedEma = j.speedEma ? Math.round(j.speedEma * 0.7 + rawSpeed * 0.3) : rawSpeed;'),
    'the progress handler smooths with an exponential moving average');
  assert.ok(app.includes('j.speedKb = j.speedEma;'),
    'the row shows the smoothed speed, not the raw sample');
  assert.ok(app.includes('if (e.speed > 0 && activeCount() === 1) noteSoloSpeed(e.speed);'),
    'the concurrency sampler still reads the raw per-line speed');
  assert.ok(app.includes('j.speedEma = 0;'),
    'a fresh run resets the average instead of inheriting the last run');
  // The formula as written: a quiet 17 KB/s line next to a
  // ~450 KB/s average must not drag the row down to 17 - the
  // smoothed value stays an order above the quiet samples.
  let ema = 0;
  const shown = [];
  for (const s of [450, 17, 450, 17, 450, 450]) {
    ema = ema ? Math.round(ema * 0.7 + s * 0.3) : s;
    shown.push(ema);
  }
  assert.ok(shown.every((v) => v > 200),
    `smoothed speeds stay above 200 KB/s across the noisy samples: ${shown.join(', ')}`);
  assert.ok(!shown.includes(17), 'no single quiet sample ever shows as the row speed');
  assert.ok(shown[shown.length - 1] > 300, 'the average recovers past 300 KB/s');
});

// --- 4d: duplicate searchFailed keys ------------------------------

test('r15 item 4d: searchFailed appears exactly once per language', () => {
  const count = (i18nSrc.match(/searchFailed:/g) || []).length;
  assert.equal(count, 7, `one searchFailed per language block, found ${count}`);
  const expected = {
    fa: 'جست‌وجو ناموفق بود. اتصال را بررسی و دوباره تلاش کنید.',
    en: 'Search failed. Check your connection and try again.',
    de: 'Suche fehlgeschlagen. Verbindung prüfen und erneut versuchen.',
    ar: 'فشل البحث. تحقق من الاتصال وحاول مجددًا.',
    es: 'La búsqueda falló. Comprueba la conexión e inténtalo de nuevo.',
    // ru had two different values; the second one won, so it is
    // the value that must survive the dedupe.
    ru: 'Поиск не удался. Проверьте соединение и повторите.',
    zh: '搜索失败。请检查连接后重试。',
  };
  for (const lang of i18n.langs) {
    assert.equal(i18n.getI18n(lang).searchFailed, expected[lang],
      `${lang}.searchFailed changed by the dedupe`);
  }
});

// --- 4e: one shared probe for both re-download checks -------------

test('r15 item 4e: the two re-download checks share one probe', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r15-probe-'));
  try {
    const folder = path.join(outDir, `Me at the zoo [${VID}]`);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, `Me at the zoo [${VID}].mp4`), Buffer.alloc(23040, 0));
    const svc = new YtdlpService('/nonexistent-vendor-dir');
    let calls = 0;
    svc._probeMedia = async () => {
      calls += 1;
      return { streams: 1, duration: 19, hasVideo: true, hasAudio: true, height: 1080 };
    };
    const job = { kind: 'video', url: WATCH, requestedHeight: 144, sourceId: VID };
    const shared = await svc._existingMediaProbe(job, outDir);
    assert.ok(shared && shared.probe.height === 1080, 'the shared probe answers');
    assert.equal(calls, 1, 'one ffprobe spawn for the probe');
    assert.equal(await svc._needsForceOverwrite(job, outDir, shared), false,
      '1080p on disk is not lower than the 144p ask');
    assert.equal(await svc._lowerQualityVariant(job, outDir, shared), 144,
      'the 144p ask is a variant over the 1080p file');
    assert.equal(calls, 1, 'neither check probed again');
    // Called directly, each check still probes on its own - the
    // old callers (and their tests) are unaffected.
    await svc._needsForceOverwrite(job, outDir);
    await svc._lowerQualityVariant(job, outDir);
    assert.equal(calls, 3, 'direct calls probe per check, as before');
  } finally { fs.rmSync(outDir, { recursive: true, force: true }); }
});

test('r15 item 4e: a full download run probes once before the spawn, not twice', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r15-probe-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r15-vendor-'));
  try {
    const folder = path.join(outDir, `Me at the zoo [${VID}]`);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, `Me at the zoo [${VID}].mp4`), Buffer.alloc(1024, 0));
    const variant = path.join(folder, `Me at the zoo [${VID}] [144p].mp4`);
    fs.writeFileSync(variant, Buffer.alloc(23040, 0));
    const argsFile = path.join(outDir, 'argv.txt');
    installFakeYtDlp(vendor, [
      `[download] Destination: ${variant}`,
      '[download] 100% of  22.50KiB at    1.00MiB/s ETA 00:00',
    ], argsFile);
    const svc = new YtdlpService(vendor, { jsRuntime: '' });
    let calls = 0;
    // Round 20, item 8: the probe answers per file, as ffprobe
    // would - a constant height for every file would make the
    // [144p] variant "lie" about its tag and earn a second probe
    // from the lying-tag fallback.
    svc._probeMedia = async (file) => {
      calls += 1;
      const h = /\[144p\]/.test(String(file || '')) ? 144 : 1080;
      return { streams: 1, duration: 19, hasVideo: true, hasAudio: true, height: h };
    };
    const doneP = waitForDone(svc);
    svc.download({
      id: `r15-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      url: WATCH, title: 'Me at the zoo', kind: 'video',
      formatId: 'best', outDir, subsMode: 'disabled', thumbMode: 'separate',
      sourceId: VID, requestedHeight: 144,
    });
    await doneP;
    // One shared pre-spawn probe + one verifier probe. Before the
    // sharing the pre-spawn phase alone spent two probes.
    assert.equal(calls, 2, `expected 2 probe calls in the run, got ${calls}`);
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(vendor, { recursive: true, force: true });
  }
});

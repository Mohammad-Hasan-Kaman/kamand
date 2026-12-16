'use strict';
/**
 * 6.1.47 regressions - the owner's final-test finds of 2026-12-12.
 *
 * 1. Open folder: a TikTok download into a per-platform folder
 *    with a Persian segment (E:\OneDrive\<Persian>\test) landed
 *    fine, but the done event's dir came from yt-dlp's console
 *    output, which lost the Persian segment, so the job-row and
 *    history folder buttons pointed at a path that does not
 *    exist. The done dir must be the verified file's real folder,
 *    a stored broken path must repair by searching the confined
 *    roots, and the platform page / Settings need their own
 *    open-folder buttons (the sidebar one opens the general
 *    folder, which is not where a platform download landed).
 *
 * 2. Pinterest: --http-chunk-size 10M corrupts byte-range HLS -
 *    every fragment conflicts, each retry appends the segment
 *    again, and the landed pin carried every segment six times
 *    (45,872,990 bytes, 4,440 frames, stopped at ~8 s of 24.667).
 *    Chunked reads must be omitted for Pinterest/HLS, the format
 *    selector must not fail once first, a walled run must earn
 *    the route ladder before a same-route downloader retry, and
 *    recovery/verification must not accept duplicated segments.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { YtdlpService, isPinterestUrl, shouldOmitHttpChunkSize } = require('../src/yt');

const root = path.join(__dirname, '..');
const ytSrc = fs.readFileSync(path.join(root, 'src', 'yt.js'), 'utf8');
const mainSrc = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
const appSrc = fs.readFileSync(path.join(root, 'renderer', 'app.js'), 'utf8');
const htmlSrc = fs.readFileSync(path.join(root, 'renderer', 'index.html'), 'utf8');

const plain = new YtdlpService('/nonexistent-vendor-dir');
const PIN = 'https://www.pinterest.com/pin/1138566349548464988/';
const PINIMG = 'https://i.pinimg.com/originals/02/93/c7/0293c7403a320721e80f3e5a60461159.jpg';

test('pinterest hosts are recognised, others are not', () => {
  assert.equal(isPinterestUrl(PIN), true);
  assert.equal(isPinterestUrl('https://www.pinterest.co.uk/pin/1/'), true);
  assert.equal(isPinterestUrl(PINIMG), true);
  assert.equal(isPinterestUrl('https://www.youtube.com/watch?v=x'), false);
  assert.equal(isPinterestUrl('https://notpinterest.example/pin/1'), false);
  assert.equal(isPinterestUrl(''), false);
});

test('chunk size is omitted for Pinterest and HLS, kept for plain HTTP', () => {
  assert.equal(shouldOmitHttpChunkSize({ url: PIN }, null), true);
  assert.equal(shouldOmitHttpChunkSize({ url: PINIMG }, null), true);
  assert.equal(shouldOmitHttpChunkSize({ url: 'https://v.example/watch', formatId: 'V_HLSV3_MOBILE-2412' }, null), true);
  assert.equal(shouldOmitHttpChunkSize({ url: 'https://v.example/watch' }, 'https://cdn.example/v.m3u8?x=1'), true);
  assert.equal(shouldOmitHttpChunkSize({ url: 'https://www.youtube.com/watch?v=x', formatId: 'best' }, null), false);
  assert.equal(shouldOmitHttpChunkSize(null, null), false);

  const pinArgs = plain._downloadArgs({ kind: 'video', url: PIN, formatId: 'best', outDir: '/tmp/dl' }, '', false, null);
  assert.ok(!pinArgs.includes('--http-chunk-size'), 'no chunked reads for a pin');
  assert.ok(pinArgs.includes('bestvideo+bestaudio/best'),
    'the relaxed selector runs first - the pinned mp4+m4a one matches nothing on Pinterest');
  const ytArgs = plain._downloadArgs({ kind: 'video', url: 'https://www.youtube.com/watch?v=x', formatId: 'best', outDir: '/tmp/dl' }, '', false, null);
  assert.ok(ytArgs.includes('--http-chunk-size'), 'plain downloads keep chunked reads');
  // 6.2.8: the pinned selector gained filesize>0 fallbacks ahead
  // of the plain pinned pair, so a sized format wins the row.
  assert.ok(ytArgs.includes('bestvideo[ext=mp4][filesize>0]+bestaudio[ext=m4a]/bestvideo[filesize>0]+bestaudio[ext=m4a]/bestvideo[ext=mp4]+bestaudio[ext=m4a]/best'),
    'plain downloads keep the pinned mp4+m4a selector with its filesize fallbacks');
});

test('a walled run earns the route ladder before the aria retry', () => {
  assert.match(ytSrc, /if \(useAria && !ariaRetried && !wall && !egressRej\)/,
    'the same-route downloader retry must not burn an attempt on a dead route');
});

test('done events carry the verified file folder, not the console path', () => {
  assert.match(ytSrc, /dir: verdict\.file \? path\.dirname\(verdict\.file\)/,
    'main done event uses the verified file');
  assert.match(ytSrc, /dir: rec\.file \? path\.dirname\(rec\.file\)/,
    'HLS-recovery done event uses the recovered file');
});

test('fragment recovery keeps one copy of a repeated segment', () => {
  const unit = Buffer.alloc(1024, 7);
  const six = Buffer.concat([unit, unit, unit, unit, unit, unit]);
  assert.equal(plain._dedupeRepeatedFragment(six).length, 1024);
  const normal = Buffer.from(Array.from({ length: 2048 }, (_, i) => i % 251));
  assert.equal(plain._dedupeRepeatedFragment(normal).length, 2048, 'a real segment passes untouched');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-frag-'));
  const f1 = path.join(dir, 'a.part-Frag1.part');
  const f2 = path.join(dir, 'a.part-Frag2.part');
  fs.writeFileSync(f1, six);
  fs.writeFileSync(f2, normal);
  const out = path.join(dir, 'out.mp4');
  const bytes = plain._concatFragments([f1, f2], out);
  assert.equal(bytes, 1024 + 2048);
  assert.equal(fs.statSync(out).size, 1024 + 2048);
});

test('verification rejects duplicated HLS segments', () => {
  assert.match(ytSrc, /probe\.avgFps > probe\.rFps \* 2/,
    'average rate doubling the nominal rate means repeated segments');
  assert.match(ytSrc, /avgFps: parseFrameRate\(video && video\.avg_frame_rate\)/);
  assert.match(ytSrc, /rFps: parseFrameRate\(video && video\.r_frame_rate\)/);
});

test('opening a stored path searches the confined roots for the real folder', () => {
  const at = mainSrc.indexOf('function findFolderByBracketId');
  assert.notEqual(at, -1);
  const body = mainSrc.slice(at, at + 4000);
  assert.match(body, /for \(const root of downloadsRoots\(\)\)/,
    'the repair searches global + per-platform roots, not only the stored parent');
  assert.match(body, /unique\.length === 1/, 'only a unique hit opens');
  assert.match(mainSrc, /path\.resolve\(p\) === path\.resolve\(app\.getPath\('userData'\)\)/,
    'the Settings app-data button opens exactly the userData folder');
});

test('platform page and Settings have open-folder buttons for the shown path', () => {
  assert.match(htmlSrc, /id="pf-dir-open"/);
  assert.match(htmlSrc, /id="s-dir-open"/);
  assert.match(appSrc, /qs\('#pf-dir-open'\)\.addEventListener\('click'/);
  assert.match(appSrc, /K\.openFolder\(cfg\.platformDirs\[curPlatform\.id\] \|\| downloadsDir\)/,
    'the platform button opens the effective platform folder');
  assert.match(appSrc, /qs\('#s-dir-open'\)\.addEventListener\('click', \(\) => K\.openFolder\(downloadsDir\)\)/);
});

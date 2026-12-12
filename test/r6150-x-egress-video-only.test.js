'use strict';
/**
 * 6.1.49 regressions - the owner's final-test asks of 2026-12-12.
 *
 * 1. X download error: "Unable to download JSON metadata: HTTP
 *    Error 403" on tweet 2131687745214914763. Probed live: the
 *    direct route serves the tweet, the WARP-IR tunnel egress
 *    403s it - and the bare 403 was terminal in the route
 *    ladder, so the working route was never tried. An X 403 is
 *    an egress refusal now, like Reddit's.
 *
 * 2. "Only audio" and "only picture" on every popular video
 *    platform: both buttons on the unified detail page (and
 *    the pick-list cards / playlist toolbar), a separate
 *    stream when served, ffmpeg separation from the muxed
 *    file when not. The silent picture lands [video]-tagged
 *    and never answers for the plain download.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { YtdlpService, isEgressRejection } = require('../src/yt');
const providers = require('../src/providers');
const i18n = require('../src/i18n');

const root = path.join(__dirname, '..');
const appSrc = fs.readFileSync(path.join(root, 'renderer', 'app.js'), 'utf8');
const plain = new YtdlpService('/nonexistent-vendor-dir');
const X = 'https://x.com/i/status/2131687745214914763';
const X403 = 'ERROR: [twitter] 2131687745214914763: Unable to download JSON metadata: HTTP Error 403: Forbidden (caused by <HTTPError 403: Forbidden>)';

test('X metadata 403 is an egress refusal, so the ladder keeps going', () => {
  assert.equal(isEgressRejection(X403, X), true);
  assert.equal(isEgressRejection(X403, 'https://twitter.com/sep/status/2131687745214914763'), true);
  // A bare 403 elsewhere stays terminal (TikTok bot/private rule).
  assert.equal(isEgressRejection('HTTP Error 403: Forbidden', 'https://www.tiktok.com/@a/video/1'), false);
  assert.equal(isEgressRejection('HTTP Error 404: Not Found', X), false);
});

test('every popular video platform declares audio + video-only', () => {
  for (const id of ['youtube', 'instagram', 'tiktok', 'pinterest', 'x',
    'linkedin', 'facebook', 'twitch', 'aparat', 'telegram', 'reddit']) {
    const p = providers.getProvider(id);
    assert.equal(p.capabilities.audioExtract, true, `${id} audioExtract`);
    assert.equal(p.capabilities.videoOnly, true, `${id} videoOnly`);
    assert.ok(p.features.includes('featAudio'), `${id} featAudio`);
    assert.ok(p.features.includes('featVideoOnly'), `${id} featVideoOnly`);
  }
});

test('videoOnly / featVideoOnly strings exist in all seven languages', () => {
  assert.deepEqual([...i18n.langs].sort(), ['ar', 'de', 'en', 'es', 'fa', 'ru', 'zh']);
  for (const lang of i18n.langs) {
    i18n.setLang(lang);
    assert.ok(i18n.t('videoOnly') && i18n.t('videoOnly') !== 'videoOnly', `${lang} videoOnly`);
    assert.ok(i18n.t('featVideoOnly') && i18n.t('featVideoOnly') !== 'featVideoOnly', `${lang} featVideoOnly`);
  }
});

test('video-only job: separate stream first, muxed fallback, [video] tag', () => {
  const args = plain._downloadArgs(
    { kind: 'video', videoOnly: true, url: X, formatId: 'video-only', outDir: '/tmp/dl' }, '', false, null);
  assert.ok(args.includes('bestvideo[ext=mp4]/bestvideo/best'),
    'separate video stream first, muxed format as the strip source');
  assert.equal(args[args.indexOf('--remux-video') + 1], 'mp4');
  assert.equal(args[args.indexOf('--postprocessor-args') + 1], 'ffmpeg:-an');
  const tmpl = args[args.indexOf('-o') + 1];
  assert.match(tmpl, /\[video\]\.%\(ext\)s$/,
    'the silent picture is tagged so it cannot eat the full download');
  // Playlist height cap rides the selector.
  const capped = plain._downloadArgs(
    { kind: 'video', videoOnly: true, url: X, formatId: 'video-only', maxHeight: 720, outDir: '/tmp/dl' }, '', false, null);
  assert.ok(capped.includes('bestvideo[height<=720][ext=mp4]/bestvideo[height<=720]/best[height<=720]/best'));
  // A plain video job is untouched by the video-only branch.
  const vArgs = plain._downloadArgs(
    { kind: 'video', url: X, formatId: 'best', outDir: '/tmp/dl' }, '', false, null);
  assert.ok(!vArgs.includes('--remux-video'));
  assert.doesNotMatch(vArgs[vArgs.indexOf('-o') + 1], /\[video\]/);
});

test('video-only job never skips on the plain file', async () => {
  const job = { kind: 'video', videoOnly: true, url: X, requestedHeight: 1080, sourceId: '2131687745214914763' };
  assert.equal(await plain._existingMediaProbe(job, '/tmp/dl'), null);
  assert.equal(await plain._qualityVariantForDownload(job, '/tmp/dl', null), 0);
});

test('detail page, playlist, IG and pin cards carry the video-only button', () => {
  const buttons = appSrc.match(/data-role="video"/g) || [];
  assert.ok(buttons.length >= 4, `video buttons: ${buttons.length}`);
  assert.ok(appSrc.includes("formatId: 'video-only'"), 'video-only job shape');
  assert.ok(appSrc.includes('videoOnly: j.videoOnly || undefined'),
    'the flag rides the pump IPC payload');
  assert.ok(appSrc.includes('...(input.videoOnly ? { videoOnly: true } : {})'),
    'the flag rides enqueue');
});

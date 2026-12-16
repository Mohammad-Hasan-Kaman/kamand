'use strict';
/**
 * 6.1.50 regression - owner's correction of 2026-12-12: "only
 * audio" and "only picture" on ALL curated popular platforms
 * (16 then, 21 since the 6.2.10 TubeGrab-list tiles),
 * not just the 11 video ones of 6.1.49.
 *
 * The matrix, honestly:
 * - 11 video platforms: both buttons (6.1.49).
 * - Spotify / Apple Music: both - the download is a matched
 *   YouTube video, so its picture can be taken silent too.
 * - SoundCloud: audio only - a track has no picture track.
 * - Google Play / GitHub: neither - an APK / release files are
 *   not media; there is no sound or picture to separate.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const providers = require('../src/providers');
const services = require('../src/services');

const root = path.join(__dirname, '..');
const appSrc = fs.readFileSync(path.join(root, 'renderer', 'app.js'), 'utf8');

const BOTH = ['youtube', 'instagram', 'tiktok', 'pinterest', 'x',
  'spotify', 'applemusic', 'linkedin', 'facebook', 'twitch',
  'aparat', 'telegram', 'reddit',
  'vimeo', 'dailymotion', 'bilibili', 'ted', 'archive'];
const AUDIO_ONLY = ['soundcloud'];
const NEITHER = ['play', 'github'];

test('the curated grid is exactly the 21 popular platforms', () => {
  assert.equal(services.SERVICES.length, 21);
  assert.deepEqual(
    services.SERVICES.map((s) => s.id).sort(),
    [...BOTH, ...AUDIO_ONLY, ...NEITHER].sort());
});

test('18 of 21 declare audio + video-only; SoundCloud audio; Play/GitHub neither', () => {
  for (const id of BOTH) {
    const p = providers.getProvider(id);
    assert.equal(p.capabilities.audioExtract, true, `${id} audioExtract`);
    assert.equal(p.capabilities.videoOnly, true, `${id} videoOnly`);
    assert.ok(p.features.includes('featAudio'), `${id} featAudio`);
    assert.ok(p.features.includes('featVideoOnly'), `${id} featVideoOnly`);
  }
  for (const id of AUDIO_ONLY) {
    const p = providers.getProvider(id);
    assert.equal(p.capabilities.audioExtract, true, `${id} audioExtract`);
    assert.ok(!p.capabilities.videoOnly, `${id} no videoOnly`);
    assert.ok(p.features.includes('featAudio'), `${id} featAudio`);
  }
  for (const id of NEITHER) {
    const p = providers.getProvider(id);
    assert.ok(!p.capabilities.audioExtract, `${id} no audioExtract`);
    assert.ok(!p.capabilities.videoOnly, `${id} no videoOnly`);
  }
});

test('detail page shows the picture button except for SoundCloud tracks', () => {
  assert.ok(appSrc.includes("const hasVideoContent = !scKind && platform !== 'soundcloud';"));
  assert.ok(!appSrc.includes("['soundcloud', 'spotify', 'applemusic']"));
});

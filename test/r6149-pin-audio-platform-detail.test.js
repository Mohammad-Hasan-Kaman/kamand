'use strict';
/**
 * 6.1.48 regressions - the owner's final-test asks of 2026-12-12.
 *
 * 1. Pinterest audio-only: the pin card was the one preview with
 *    no way to take just the sound (the plain preview's audio
 *    button never rendered for a video pin, whose info shape is
 *    the pick-list card). The video row carries an audio-only
 *    button now, Instagram video slides too, and an audio job's
 *    file is tagged [audio] so extracting the sound from a muxed
 *    source can never eat a video file already on disk.
 *
 * 2. A platform page takes only its own links: a Pinterest link
 *    on the YouTube page is refused with a clear message in all
 *    seven languages; Home stays the general input.
 *
 * 3. One content detail page for every platform, shaped like the
 *    YouTube one: shared head (cover, title, specs, description),
 *    quality choice, audio-only, the save-folder row and the
 *    download button on every card; pick-lists keep their items
 *    under the same head.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { YtdlpService } = require('../src/yt');
const providers = require('../src/providers');
const services = require('../src/services');
const i18n = require('../src/i18n');

const root = path.join(__dirname, '..');
const appSrc = fs.readFileSync(path.join(root, 'renderer', 'app.js'), 'utf8');
const plain = new YtdlpService('/nonexistent-vendor-dir');
const PIN = 'https://www.pinterest.com/pin/1138566349548464988/';
const YT = 'https://www.youtube.com/watch?v=jNQXAC9IVRw';

test('pinterest and instagram declare audio extraction', () => {
  for (const id of ['pinterest', 'instagram']) {
    const p = providers.getProvider(id);
    assert.equal(p.capabilities.audioExtract, true, id);
    assert.ok(p.features.includes('featAudio'), id);
  }
});

test('pin audio job: separate track or muxed fallback, extracted to m4a, tagged file', () => {
  const args = plain._downloadArgs(
    { kind: 'audio', url: PIN, formatId: 'audio', outDir: '/tmp/dl' }, '', false, null);
  assert.ok(args.includes('bestaudio[ext=m4a]/bestaudio/best'),
    'separate audio track first, muxed format as the extraction source');
  assert.ok(args.includes('--extract-audio'));
  assert.equal(args[args.indexOf('--audio-format') + 1], 'm4a');
  assert.ok(!args.includes('--http-chunk-size'), 'Pinterest HLS stays unchunked');
  const tmpl = args[args.indexOf('-o') + 1];
  assert.match(tmpl, /\[audio\]\.%\(ext\)s$/,
    'the audio file is tagged so extraction cannot eat the video file');
  const vArgs = plain._downloadArgs(
    { kind: 'video', url: PIN, formatId: 'best', outDir: '/tmp/dl' }, '', false, null);
  const vTmpl = vArgs[vArgs.indexOf('-o') + 1];
  assert.doesNotMatch(vTmpl, /\[audio\]/, 'video keeps the plain name');
});

test('instagram direct-file audio job extracts from the muxed file', () => {
  const args = plain._downloadArgs(
    { kind: 'audio', url: 'https://scontent.cdninstagram.com/v/t50.2886-16/clip.mp4', formatId: 'audio', outDir: '/tmp/dl' },
    '', false, null);
  assert.ok(args.includes('bestaudio[ext=m4a]/bestaudio/best'));
  assert.ok(args.includes('--extract-audio'));
});

test('pin and instagram cards carry an audio-only button wired to an audio job', () => {
  const pinAt = appSrc.indexOf('function mountPin');
  const igAt = appSrc.indexOf('function mountIg');
  const ghAt = appSrc.indexOf('function mountGithub');
  assert.ok(pinAt > 0 && igAt > 0 && ghAt > pinAt);
  const pinBody = appSrc.slice(pinAt, ghAt);
  assert.match(pinBody, /data-role="audio"/, 'pin video row has the button');
  assert.match(pinBody, /kind: 'audio', formatId: 'audio'/, 'pin button enqueues audio');
  const igBody = appSrc.slice(igAt, pinAt);
  assert.match(igBody, /data-role="audio"/, 'instagram video row has the button');
  assert.match(igBody, /kind: 'audio', formatId: 'audio'/, 'instagram button enqueues audio');
});

test('a platform page accepts only its own links', () => {
  const yt = providers.getProvider('youtube');
  const pin = providers.getProvider('pinterest');
  assert.equal(providers.canHandle(yt, YT), true);
  assert.equal(providers.canHandle(yt, 'https://youtu.be/jNQXAC9IVRw'), true);
  assert.equal(providers.canHandle(yt, PIN), false, 'pinterest link refused on the youtube page');
  assert.equal(providers.canHandle(pin, PIN), true);
  assert.equal(providers.canHandle(pin, 'https://pin.it/abc123'), true);
  assert.equal(providers.canHandle(pin, YT), false, 'youtube link refused on the pinterest page');
  // Site pages: the service's own hosts, short links included.
  assert.equal(services.serviceForUrl('https://fb.watch/abc/').id, 'facebook');
  assert.equal(services.serviceForUrl('https://redd.it/abc').id, 'reddit');
  assert.equal(services.svcHostMatches('open.spotify.com', 'spotify.com'), true);
  assert.equal(services.svcHostMatches('youtube.com', 'spotify.com'), false);
  // The refusal lives in startFetch, before the detail page opens,
  // and Home (from 'home') is never refused.
  const at = appSrc.indexOf('function platformLinkRejection');
  assert.ok(at > 0);
  const fetchAt = appSrc.indexOf('async function startFetch');
  const body = appSrc.slice(fetchAt, fetchAt + 1600);
  assert.ok(body.indexOf('platformLinkRejection(url, from)') < body.indexOf("go('detail')"),
    'a foreign link is refused before navigating');
  assert.match(appSrc.slice(at, fetchAt), /from === 'platform'/);
  assert.match(appSrc.slice(at, fetchAt), /from === 'site'/);
});

test('the refusal message exists in all seven languages', () => {
  assert.deepEqual([...i18n.langs].sort(), ['ar', 'de', 'en', 'es', 'fa', 'ru', 'zh']);
  for (const lang of i18n.langs) {
    i18n.setLang(lang);
    const s = i18n.t('wrongPlatformLink');
    assert.ok(s && s !== 'wrongPlatformLink', lang);
    assert.equal((s.match(/\{platform\}/g) || []).length, 2, lang);
  }
});

test('one detail head and save-folder row on every card', () => {
  assert.doesNotMatch(appSrc, /class="pl-head/, 'the old small pick-list head is gone');
  for (const fn of ['mountPlaylist', 'mountIg', 'mountPin', 'mountGithub', 'mountScanResults']) {
    const at = appSrc.indexOf(`function ${fn}(`);
    assert.ok(at > 0, fn);
    assert.match(appSrc.slice(at, at + 2600), /detailHeadHtml\(/, `${fn} uses the shared head`);
  }
  // The save-folder row rides the shared head and the plain cards.
  assert.match(appSrc, /function saveDirRowHtml\(\)/);
  assert.match(appSrc, /function wireSaveDirRow\(wrap, platform\)/);
  const headAt = appSrc.indexOf('function detailHeadHtml');
  assert.match(appSrc.slice(headAt, headAt + 2200), /saveDirRowHtml\(\)/,
    'the shared head carries the save folder');
  for (const fn of ['mountPreview', 'mountFile', 'mountImage', 'mountPlay']) {
    const at = appSrc.indexOf(`function ${fn}(`);
    assert.ok(at > 0, fn);
    assert.match(appSrc.slice(at, at + 9000), /saveDirRowHtml\(\)/, `${fn} carries the save folder`);
    assert.match(appSrc.slice(at, at + 9000), /wireSaveDirRow\(/, `${fn} wires the save folder`);
  }
  // Playlist selected entries can come down as audio only too.
  const plAt = appSrc.indexOf('function mountPlaylist');
  const plBody = appSrc.slice(plAt, appSrc.indexOf('function mountPlay('));
  assert.match(plBody, /data-role="audio"/);
  assert.match(plBody, /kind: audioOnly \? 'audio' : 'video'/);
});

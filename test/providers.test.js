'use strict';
/**
 * Unit tests for src/providers.js - URL detection, capabilities,
 * listing kind, and the site blocklist. Pure logic, no Electron.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const P = require('../src/providers');

/* ------------------------------------------------------------ detect -- */

test('detect: YouTube URL forms', () => {
  assert.equal(P.detect('https://www.youtube.com/watch?v=jNQXAC9IVRw'), 'youtube');
  assert.equal(P.detect('https://youtube.com/watch?v=jNQXAC9IVRw'), 'youtube');
  assert.equal(P.detect('https://youtu.be/jNQXAC9IVRw'), 'youtube');
  assert.equal(P.detect('https://music.youtube.com/watch?v=jNQXAC9IVRw'), 'youtube');
  assert.equal(P.detect('https://www.youtube-nocookie.com/embed/jNQXAC9IVRw'), 'youtube');
  assert.equal(P.detect('https://m.youtube.com/watch?v=jNQXAC9IVRw'), 'youtube');
});

test('detect: Pinterest URL forms, incl. pin.it short links and regional domains', () => {
  assert.equal(P.detect('https://www.pinterest.com/pin/123456789/'), 'pinterest');
  assert.equal(P.detect('https://pinterest.co.uk/pin/123456789/'), 'pinterest');
  assert.equal(P.detect('https://www.pinterest.de/pin/123456789/'), 'pinterest');
  assert.equal(P.detect('https://pin.it/AbCdEfG'), 'pinterest');
});

test('detect: Instagram URL forms', () => {
  assert.equal(P.detect('https://www.instagram.com/reel/ABC123/'), 'instagram');
  assert.equal(P.detect('https://instagram.com/p/ABC123/'), 'instagram');
});

test('detect: TikTok URL forms, incl. short-link hosts', () => {
  assert.equal(P.detect('https://www.tiktok.com/@user/video/123456'), 'tiktok');
  assert.equal(P.detect('https://vm.tiktok.com/AbCdEf/'), 'tiktok');
  assert.equal(P.detect('https://vt.tiktok.com/AbCdEf/'), 'tiktok');
});

test('detect: X and legacy Twitter URL forms', () => {
  assert.equal(P.detect('https://x.com/user/status/123456'), 'x');
  assert.equal(P.detect('https://twitter.com/user/status/123456'), 'x');
  assert.equal(P.detect('https://www.x.com/user/status/123456'), 'x');
});

test('detect: unknown hosts fall back to the generic web provider', () => {
  assert.equal(P.detect('https://example.com/some/video'), 'web');
  // lookalike hosts must not match a platform
  assert.equal(P.detect('https://notyoutube.com/watch?v=x'), 'web');
  assert.equal(P.detect('https://youtube.com.evil.example/watch?v=x'), 'web');
});

test('detect: non-URLs and non-http(s) input return null', () => {
  assert.equal(P.detect(''), null);
  assert.equal(P.detect('   '), null);
  assert.equal(P.detect('not a url'), null);
  assert.equal(P.detect(null), null);
  assert.equal(P.detect(undefined), null);
  assert.equal(P.detect('ftp://youtube.com/watch?v=x'), null);
});

/* --------------------------------------------------------- providers -- */

test('detect: Vimeo is its own provider (round 8 login platform)', () => {
  assert.equal(P.detect('https://vimeo.com/76979871'), 'vimeo');
  assert.equal(P.detect('https://www.vimeo.com/ondemand/theriver2/99249041'), 'vimeo');
  assert.equal(P.detect('https://player.vimeo.com/video/76979871'), 'vimeo');
  assert.equal(P.detect('https://notvimeo.com/76979871'), 'web');
});

test('registry: exactly the twenty-one platforms plus the web fallback', () => {
  assert.deepEqual(P.PROVIDERS.map((p) => p.id),
    ['youtube', 'pinterest', 'instagram', 'tiktok', 'x', 'play',
     'github', 'spotify', 'applemusic', 'linkedin', 'facebook',
     'twitch', 'soundcloud', 'aparat', 'telegram', 'reddit', 'vimeo',
     'dailymotion', 'bilibili', 'ted', 'archive']);
  assert.equal(P.FALLBACK.id, 'web');
  assert.equal(P.getProvider('nope').id, 'web');
  assert.equal(P.getProvider('youtube').id, 'youtube');
});

test('google play: play.google.com detects as the play platform (v4.2)', () => {
  assert.equal(P.detect('https://play.google.com/store/apps/details?id=com.whatsapp'), 'play');
  assert.equal(P.getProvider('play').nameKey, 'platformPlay');
});

test('capabilities: flags match what the extractors really offer', () => {
  const yt = P.getCapabilities('youtube');
  assert.equal(yt.search, true);
  assert.equal(yt.subtitles, true);
  assert.equal(yt.audioExtract, true);

  for (const id of ['pinterest', 'instagram', 'tiktok', 'x']) {
    assert.equal(P.getCapabilities(id).search, false, `${id} has no in-app search`);
  }
  assert.equal(P.getCapabilities('instagram').loginMayBeRequired, true);
  assert.equal(P.getCapabilities('reddit').loginMayBeRequired, true);
  assert.equal(P.getCapabilities('vimeo').loginMayBeRequired, true);
  assert.equal(P.getCapabilities('vimeo').audioExtract, true);
  assert.equal(P.getProvider('vimeo').nameKey, 'svcVimeo');
  assert.equal(P.getCapabilities('instagram').qualities, false);
  assert.equal(P.getCapabilities('pinterest').images, true);
  assert.equal(P.getCapabilities('tiktok').audioExtract, true);
  assert.equal(P.getCapabilities('x').qualities, true);
});

test('hostOf: strips www, lowercases, rejects garbage', () => {
  assert.equal(P.hostOf('https://WWW.YouTube.COM/watch?v=x'), 'youtube.com');
  assert.equal(P.hostOf('https://youtu.be/abc'), 'youtu.be');
  assert.equal(P.hostOf('not a url'), '');
  assert.equal(P.hostOf(''), '');
});

/* ------------------------------------------------------------ kindOf -- */

test('kindOf: YouTube playlists vs channels', () => {
  assert.equal(P.kindOf('https://www.youtube.com/playlist?list=PLabc'), 'kindPlaylist');
  assert.equal(P.kindOf('https://www.youtube.com/watch?v=x&list=PLabc'), 'kindPlaylist');
  assert.equal(P.kindOf('https://www.youtube.com/@SomeChannel'), 'kindChannel');
  assert.equal(P.kindOf('https://www.youtube.com/channel/UCabc'), 'kindChannel');
});

test('kindOf: Pinterest boards vs profiles vs single pins', () => {
  assert.equal(P.kindOf('https://www.pinterest.com/user/my-board/'), 'kindBoard');
  assert.equal(P.kindOf('https://www.pinterest.com/user/'), 'kindProfile');
  assert.equal(P.kindOf('https://www.pinterest.com/pin/123/'), 'kindProfile');
});

test('kindOf: profile-based platforms and fallback', () => {
  assert.equal(P.kindOf('https://www.tiktok.com/@user'), 'kindProfile');
  assert.equal(P.kindOf('https://www.instagram.com/user/'), 'kindProfile');
  assert.equal(P.kindOf('https://x.com/user'), 'kindProfile');
  assert.equal(P.kindOf('https://vimeo.com/showcase/1'), 'kindPlaylist');
});

/* ---------------------------------------------------------- blocking -- */

test('blocklist: built-in list is comprehensive and ON by default', () => {
  assert.ok(P.ADULT_HOSTS.length >= 100, `expected 100+ hosts, got ${P.ADULT_HOSTS.length}`);
  assert.equal(P.isBlocked('https://pornhub.com/view_video.php?viewkey=x', {}), true);
  assert.equal(P.isBlocked('https://www.xvideos.com/video123/x', {}), true);
  assert.equal(P.isBlocked('https://pornhub.com/x'), true); // opts omitted entirely
});

test('blocklist: subdomains of blocked hosts match, lookalikes do not', () => {
  assert.equal(P.isBlocked('https://de.xhamster.com/videos/x', {}), true);
  assert.equal(P.isBlocked('https://notpornhub.com/x', {}), false);
  assert.equal(P.isBlocked('https://pornhub.com.evil.example/x', {}), false);
});

test('blocklist: filter is always on - no opt-out, no user lists (v3.1)', () => {
  assert.equal(P.isBlocked('https://pornhub.com/x', { adult: false }), true);
  assert.equal(P.isBlocked('https://example.org/x', { extra: 'example.org' }), false);
});

test('blocklist: ordinary sites are never blocked by default', () => {
  assert.equal(P.isBlocked('https://www.youtube.com/watch?v=x', {}), false);
  assert.equal(P.isBlocked('https://www.tiktok.com/@u/video/1', {}), false);
  assert.equal(P.isBlocked('not a url', {}), false);
  assert.equal(P.isBlocked('', {}), false);
});

test('blocklist: coverage spans tubes, cams, studios and hentai', () => {
  for (const u of [
    'https://www.nhentai.net/g/1', 'https://camsoda.com/x',
    'https://bangbros.com/x', 'https://fansly.com/x',
    'https://hanime.tv/x', 'https://www.motherless.com/x',
  ]) assert.equal(P.isBlocked(u), true, u);
});

test('blocklist: v3.3 directory-audit hosts block too', () => {
  for (const u of [
    'https://www.cam4.com/x', 'https://rule34video.com/x',
    'https://www.pornbox.com/x', 'https://hellporno.com/x',
  ]) assert.equal(P.isBlocked(u), true, u);
});

/* ------------------------------------------------------- site list -- */

test('site list: variants fold into their main site', () => {
  const out = P.cleanSiteList(['youtube', 'youtube:tab', 'youtube:search', 'vimeo', 'vimeo:album']);
  assert.deepEqual(out, ['vimeo', 'youtube']);
});

test('site list: broken entries and the generic fallback are dropped', () => {
  const out = P.cleanSiteList(['20min (CURRENTLY BROKEN)', 'generic', 'generic:quoted-html', 'acast']);
  assert.deepEqual(out, ['acast']);
});

test('site list: adult sites never appear, whatever their form', () => {
  const out = P.cleanSiteList(['PornHub', 'PornHubUser', 'YouPorn', 'youporn:category', 'XHamster', 'Rule34Video', 'twitch']);
  assert.deepEqual(out, ['twitch']);
});

test('site list: colon-only sites keep their prefix as the site name', () => {
  const out = P.cleanSiteList(['AcademicEarth:Course', 'abc.net.au:iview']);
  assert.deepEqual(out, ['abc.net.au', 'AcademicEarth']);
});

test('site list: lookalikes that are not adult survive', () => {
  const out = P.cleanSiteList(['AdultSwim', 'Bandcamp']);
  assert.deepEqual(out, ['AdultSwim', 'Bandcamp']);
});

test('site list: non-site extractors dropped by the v4.5 audit', () => {
  // CamtasiaEmbed is embed technology, not a destination site:
  // the v4.5 canonical-site audit (src/sitedata.js) drops it and
  // its kind from the directory. Downloads via such URLs still
  // work through the generic extractor.
  const out = P.cleanSiteList(['AdultSwim', 'Bandcamp', 'CamtasiaEmbed']);
  assert.deepEqual(out, ['AdultSwim', 'Bandcamp']);
});

test('blocklist: a trailing-dot FQDN is the same host and stays blocked (v5.0.3)', () => {
  assert.equal(P.isBlocked('https://pornhub.com./video'), true);
  assert.equal(P.isBlocked('https://www.pornhub.com./video'), true);
  assert.equal(P.isBlocked('https://sub.xvideos.com./x'), true);
  assert.equal(P.isBlocked('https://example.com./x'), false);
  assert.equal(P.hostOf('https://YouTube.com./watch'), 'youtube.com');
});

/* ------------------------------------------- v5.0.4 review fixes -- */

test('blocklist: catalogue adult sites are blocked too (team review P1)', () => {
  // These three sat in the app's own supported-site catalogue
  // while missing from the blocklist entirely.
  for (const u of [
    'https://redgifs.com/watch/abc',
    'https://www.redgifs.com/watch/abc',
    'https://4tube.com/videos/1',
    'https://fux.com/video/1',
    'https://redgifs.com./watch/abc',
  ]) {
    assert.equal(P.isBlocked(u, {}), true, u);
  }
});

test('blocklist: repeated trailing dots cannot slip past normalization', () => {
  assert.equal(P.isBlocked('https://pornhub.com../video', {}), true);
  assert.equal(P.hostOf('https://pornhub.com../video'), 'pornhub.com');
});

test('providers: pinterest lookalike hosts are not pinterest', () => {
  // detect() falls back to the generic 'web' platform for unknown
  // hosts; the property that matters is that a lookalike never
  // resolves AS pinterest (which would hand it the saved sign-in).
  assert.equal(P.detect('https://pinterest.com.evil.com/pin/123'), 'web');
  assert.equal(P.detect('https://pinterest.example.com/pin/123'), 'web');
  assert.equal(P.detect('https://www.pinterest.com/pin/123'), 'pinterest');
  assert.equal(P.detect('https://www.pinterest.co.uk/pin/123'), 'pinterest');
});

/* --------------------------------------- isSoundCloudPlaylistUrl (r9) -- */

test('isSoundCloudPlaylistUrl: profile and set are playlist-shaped, a track is not', () => {
  assert.equal(P.isSoundCloudPlaylistUrl('https://soundcloud.com/marshmellomusic'), true);
  assert.equal(P.isSoundCloudPlaylistUrl('https://soundcloud.com/marshmellomusic/'), true);
  assert.equal(P.isSoundCloudPlaylistUrl('https://www.soundcloud.com/marshmellomusic'), true);
  assert.equal(P.isSoundCloudPlaylistUrl('https://soundcloud.com/marshmellomusic/sets/shockwave'), true);
  assert.equal(P.isSoundCloudPlaylistUrl('https://soundcloud.com/marshmellomusic/sets/shockwave?si=abc'), true);
  assert.equal(P.isSoundCloudPlaylistUrl('https://soundcloud.com/marshmellomusic/alone'), false);
  assert.equal(P.isSoundCloudPlaylistUrl('https://soundcloud.com/marshmellomusic/alone?si=abc'), false);
  assert.equal(P.isSoundCloudPlaylistUrl('https://soundcloud.com/marshmellomusic/likes'), false);
  assert.equal(P.isSoundCloudPlaylistUrl('https://soundcloud.com/'), false);
  assert.equal(P.isSoundCloudPlaylistUrl('https://soundcloud.com'), false);
  assert.equal(P.isSoundCloudPlaylistUrl('https://example.com/marshmellomusic'), false);
  assert.equal(P.isSoundCloudPlaylistUrl('https://soundcloud.evil.com/marshmellomusic'), false);
  assert.equal(P.isSoundCloudPlaylistUrl('not a url'), false);
  assert.equal(P.isSoundCloudPlaylistUrl(''), false);
  assert.equal(P.isSoundCloudPlaylistUrl(null), false);
});

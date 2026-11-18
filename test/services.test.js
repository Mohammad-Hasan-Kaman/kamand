'use strict';
/* v4.6 popular-services catalogue + link support decisions. */
const test = require('node:test');
const assert = require('node:assert');
const S = require('../src/services');

test('catalogue: 16 services, unique ids, providers first', () => {
  assert.equal(S.SERVICES.length, 16);
  const ids = new Set(S.SERVICES.map((s) => s.id));
  assert.equal(ids.size, 16);
  for (const s of S.SERVICES) {
    assert.ok(s.name && s.domain, `service ${s.id} needs name+domain`);
  }
  assert.deepEqual(
    S.SERVICES.filter((s) => s.provider).map((s) => s.id),
    ['youtube', 'instagram', 'tiktok', 'pinterest', 'x', 'play']);
});

test('catalogue v4.7: only mainstream tiles; LinkedIn and Aparat stay (owner call)', () => {
  const ids = S.SERVICES.map((s) => s.id);
  for (const keep of ['linkedin', 'aparat', 'github', 'spotify', 'applemusic',
    'facebook', 'twitch', 'soundcloud', 'telegram', 'reddit']) {
    assert.ok(ids.includes(keep), `${keep} must keep its tile`);
  }
  for (const gone of ['vimeo', 'dailymotion', 'bilibili', 'vk',
    'archive', 'bandcamp', 'rumble', 'streamable']) {
    assert.ok(!ids.includes(gone), `${gone} tile pruned in v4.7`);
    assert.equal(S.serviceById(gone), null);
  }
  // Pruned is not unsupported: a pasted link from a pruned host
  // is still engine-known and still opens its own site page.
  for (const url of ['https://vimeo.com/123', 'https://www.dailymotion.com/video/x',
    'https://www.bilibili.com/video/BV1', 'https://vk.com/video1',
    'https://archive.org/details/x', 'https://bandcamp.com/track/x',
    'https://rumble.com/x', 'https://streamable.com/x']) {
    assert.equal(S.isKnownHost(url), true, `${url} stays supported`);
    assert.equal(S.serviceForUrl(url), null, `${url} has no tile anymore`);
  }
});

test('serviceForUrl: popular hosts resolve, subdomains included', () => {
  assert.equal(S.serviceForUrl('https://www.youtube.com/watch?v=x').id, 'youtube');
  assert.equal(S.serviceForUrl('https://youtu.be/x').id, 'youtube');
  assert.equal(S.serviceForUrl('https://github.com/a/b/releases').id, 'github');
  assert.equal(S.serviceForUrl('https://open.spotify.com/track/x').id, 'spotify');
  assert.equal(S.serviceForUrl('https://www.linkedin.com/posts/x').id, 'linkedin');
  assert.equal(S.serviceForUrl('https://music.youtube.com/watch?v=x').id, 'youtube');
  assert.equal(S.serviceForUrl('https://example.com/x'), null);
  assert.equal(S.serviceForUrl('not a url'), null);
});

test('isKnownHost: engine-known sites count, strangers do not', () => {
  assert.equal(S.isKnownHost('https://www.ardmediathek.de/video/x'), true);
  assert.equal(S.isKnownHost('https://vimeo.com/123'), true);
  assert.equal(S.isKnownHost('https://totally-unknown-host-xyz.example/page'), false);
});

test('isDirectFileUrl: media and document files on any host', () => {
  assert.equal(S.isDirectFileUrl('https://example.com/movie.mp4'), true);
  assert.equal(S.isDirectFileUrl('https://example.com/book.pdf?x=1'), true);
  assert.equal(S.isDirectFileUrl('https://example.com/page.html'), false);
  assert.equal(S.isSupportedUrl('https://example.com/movie.mp4'), true);
  assert.equal(S.isSupportedUrl('https://example.com/page'), false);
});

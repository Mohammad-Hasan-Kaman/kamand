'use strict';
/* v4.6 popular-services catalogue + link support decisions. */
const test = require('node:test');
const assert = require('node:assert');
const S = require('../src/services');

test('catalogue: 24 services, unique ids, providers first', () => {
  assert.equal(S.SERVICES.length, 24);
  const ids = new Set(S.SERVICES.map((s) => s.id));
  assert.equal(ids.size, 24);
  for (const s of S.SERVICES) {
    assert.ok(s.name && s.domain, `service ${s.id} needs name+domain`);
  }
  assert.deepEqual(
    S.SERVICES.filter((s) => s.provider).map((s) => s.id),
    ['youtube', 'instagram', 'tiktok', 'pinterest', 'x', 'play']);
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

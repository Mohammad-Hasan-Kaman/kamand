'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const sm = require('../src/streammatch');
const TunnelManager = require('../src/tunnel');

test('6.2.9 spotify album/playlist/episode/show/artist and short links match', () => {
  for (const kind of ['track', 'album', 'playlist', 'episode', 'show', 'artist']) {
    assert.equal(sm.isSpotifyUrl(`https://open.spotify.com/${kind}/abc123`), true, kind);
    assert.equal(sm.isSpotifyUrl(`https://open.spotify.com/intl-fa/${kind}/abc123?si=x`), true, kind);
  }
  assert.equal(sm.isSpotifyUrl('https://spotify.link/abc123'), true);
  assert.equal(sm.isSpotifyUrl('https://example.com/album/abc123'), false);
  assert.equal(sm.isSpotifyUrl('https://open.spotify.com/search/x'), false);
});

test('6.2.9 SNI rotation: grok.com is the second name tried', () => {
  const list = TunnelManager.masqueSniList();
  assert.equal(list[0], 'chatgpt.com');
  assert.equal(list[1], 'grok.com');
  assert.deepEqual(TunnelManager.masqueSnisFor('1.2.3.4'),
    ['chatgpt.com', 'grok.com', 'scopus.com']);
});

test('6.2.9 queue tag: github assets and scan picks name their platform', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8');
  assert.match(app, /url: asset\.url, title: asset\.name, platform: 'github'/);
  assert.match(app, /platform: P\.detect\(pageUrl\) \|\| 'web', originUrl: pageUrl/);
  assert.doesNotMatch(app, /platform: 'web', kind: 'file'/);
});

test('6.2.9 raw DRM error is mapped to the plain message', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8');
  assert.match(app, /known to use DRM\/i\.test\(m\)\) return T\.streamMatchFailed/);
  assert.match(app, /known to use DRM\/i\.test\(em\)\) return T\.streamMatchFailed/);
});

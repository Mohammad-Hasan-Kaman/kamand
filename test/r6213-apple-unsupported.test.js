'use strict';
// 6.2.13: Apple Music playlist links, Unsupported URL wording,
// fetch-tier site note removed.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const sm = require('../src/streammatch');

test('apple music playlist/album/artist links are stream-match', () => {
  assert.ok(sm.isAppleMusicUrl('https://music.apple.com/us/playlist/rap-life/pl.abe8ba42278f4ef490e3a9fc5ec8e8c5'));
  assert.ok(sm.isAppleMusicUrl('https://music.apple.com/us/album/x/123'));
  assert.ok(sm.isAppleMusicUrl('https://music.apple.com/us/artist/x/123'));
  assert.strictEqual(sm.appleEntity('https://music.apple.com/us/playlist/rap-life/pl.x'), 'playlist');
  assert.deepStrictEqual(sm.searchQueries('Rap Life', 'playlist')[0], 'Rap Life playlist');
});

test('apple playlist page title becomes a clean query', () => {
  const html = '<title>Rap Life Playlist - Apple Music</title>';
  assert.strictEqual(sm.appleQuery(html), 'Rap Life');
  const ld = '<script type="application/ld+json">{"@type":"MusicPlaylist","name":"Rap Life"}</script>';
  assert.strictEqual(sm.appleQuery(ld), 'Rap Life');
});

test('unsupported url maps to plain words; fetch note is gone', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8');
  const i18n = fs.readFileSync(path.join(__dirname, '..', 'src', 'i18n.js'), 'utf8');
  assert.ok((app.match(/errUnsupportedUrl/g) || []).length >= 2);
  assert.ok(!app.includes('siteStatusFetch'));
  assert.ok(!i18n.includes('siteStatusFetch'));
  assert.strictEqual((i18n.match(/errUnsupportedUrl:/g) || []).length, 7);
});

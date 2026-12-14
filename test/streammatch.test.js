'use strict';
/**
 * Unit tests for src/streammatch.js - Spotify / Apple Music URL
 * detection and the metadata parsers behind the YouTube match.
 * Fixtures mirror the live oEmbed answer captured 2026-11-09.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const sm = require('../src/streammatch');

test('detection: spotify track URLs only', () => {
  assert.equal(sm.isSpotifyUrl('https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT'), true);
  assert.equal(sm.isSpotifyUrl('https://open.spotify.com/intl-de/track/4cOdK2wGLETKBW3PvgPWqT?si=x'), true);
  assert.equal(sm.isSpotifyUrl('https://open.spotify.com/album/4LH4d3cOWNNsVw41Gqt2kv'), true);
  assert.equal(sm.isSpotifyUrl('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M'), true);
  assert.equal(sm.isSpotifyUrl('https://example.com/track/4cOdK2wGLETKBW3PvgPWqT'), false);
});

test('detection: apple music song/album/playlist URLs', () => {
  assert.equal(sm.isAppleMusicUrl('https://music.apple.com/us/song/never-gonna-give-you-up/1558533900'), true);
  assert.equal(sm.isAppleMusicUrl('https://music.apple.com/us/album/x/1558533899?i=1558533900'), true);
  assert.equal(sm.isAppleMusicUrl('https://music.apple.com/us/album/x/1558533899'), true);
  assert.equal(sm.isAppleMusicUrl('https://music.apple.com/us/playlist/pl.123'), true);
  assert.equal(sm.streamSource('https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT'), 'spotify');
  assert.equal(sm.streamSource('https://music.apple.com/us/song/a/1'), 'apple');
  assert.equal(sm.streamSource('https://www.youtube.com/watch?v=1'), null);
});

test('spotifyQuery: title + author; author may be absent (live answer had none)', () => {
  assert.equal(sm.spotifyQuery({ title: 'Never Gonna Give You Up', author_name: 'Rick Astley' }),
    'Never Gonna Give You Up Rick Astley');
  assert.equal(sm.spotifyQuery({ title: 'Never Gonna Give You Up' }), 'Never Gonna Give You Up');
  assert.equal(sm.spotifyQuery({}), '');
  assert.equal(sm.spotifyQuery(null), '');
});

test('appleQuery: JSON-LD MusicRecording wins', () => {
  const html = `<html><head><title>Never Gonna Give You Up - Song by Rick Astley - Apple Music</title>
<script type="application/ld+json">{"@type":"MusicRecording","name":"Never Gonna Give You Up","byArtist":{"@type":"MusicGroup","name":"Rick Astley"}}</script>
</head></html>`;
  assert.equal(sm.appleQuery(html), 'Never Gonna Give You Up Rick Astley');
});

test('appleQuery: <title> fallback strips the Apple Music suffix', () => {
  const html = '<html><head><title>Some Song – Apple Music</title></head></html>';
  assert.equal(sm.appleQuery(html), 'Some Song');
  assert.equal(sm.appleQuery('<html></html>'), '');
});

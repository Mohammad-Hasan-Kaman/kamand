'use strict';
/**
 * r7c (agent C) unit tests for the new src/files.js helpers:
 * content/playlist folder names (#2/#26), slug titles (#25/#26),
 * stream-URL detection, SoundCloud kind (#25), bracket-id folder
 * repair (#4). Plus regression pins for the helpers they build on.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const F = require('../src/files');

test('contentFolderName: readable "<title> [<id>]"', () => {
  assert.equal(F.contentFolderName('Me at the zoo', 'jNQXAC9IVRw'), 'Me at the zoo [jNQXAC9IVRw]');
  assert.equal(F.contentFolderName('Worlds', ''), 'Worlds');
  assert.equal(F.contentFolderName('', '254013842'), '[254013842]');
  assert.equal(F.contentFolderName('', ''), 'download');
});

test('contentFolderName: illegal Windows chars go, tail survives a long title', () => {
  const name = F.contentFolderName('A: B/C? D* E" F<G> H|I', 'abc123');
  assert.doesNotMatch(name, /[<>:\"/\\|?*]/, 'no illegal characters remain');
  assert.ok(name.endsWith('[abc123]'), 'the id tail survives: ' + name);
  const long = F.contentFolderName('x'.repeat(200), 'id9');
  assert.ok(long.length <= 120, 'capped at 120: ' + long.length);
  assert.ok(long.endsWith('[id9]'), 'the id tail survives the cap');
});

test('contentFolderName: reserved device names and trailing dots are neutralised', () => {
  assert.ok(F.contentFolderName('CON', 'x1').startsWith('_'), 'CON is prefixed out');
  assert.equal(F.contentFolderName('Title...', 'x2'), 'Title [x2]', 'trailing dots are stripped before the id');
});

test('playlistFolderName: same "<title> [<id>]" shape as a content folder', () => {
  assert.equal(F.playlistFolderName('Worlds', ''), 'Worlds');
  assert.equal(F.playlistFolderName('Select Lectures', 'PLrAX'), 'Select Lectures [PLrAX]');
});

test('titleFromSlug: flat-playlist entries get a readable title from the URL', () => {
  assert.equal(F.titleFromSlug('https://soundcloud.com/porter-robinson/lionhearted-feat-urban-cone'), 'lionhearted feat urban cone');
  assert.equal(F.titleFromSlug('https://soundcloud.com/porter-robinson/flicker'), 'flicker');
  assert.equal(F.titleFromSlug('https://soundcloud.com/porter-robinson/divinity-feat-amy-millan'), 'divinity feat amy millan');
  assert.equal(F.titleFromSlug('https://example.com/track/123456'), '', 'a bare numeric id is not a title');
  assert.equal(F.titleFromSlug('not a url'), '');
  assert.equal(F.titleFromSlug(''), '');
});

test('isStreamUrl: bare HLS/DASH playlists only', () => {
  assert.equal(F.isStreamUrl('https://cf-hls-media.sndcdn.com/playlist/0/30/x/playlist.m3u8?Policy=1'), true);
  assert.equal(F.isStreamUrl('https://example.com/stream/manifest.mpd'), true);
  assert.equal(F.isStreamUrl('https://soundcloud.com/porter-robinson/flicker'), false);
  assert.equal(F.isStreamUrl('https://example.com/video.mp4'), false);
});

test('soundCloudKind: track vs playlist from the origin URL', () => {
  assert.equal(F.soundCloudKind('https://soundcloud.com/deadmau5/strobe-club-edit'), 'track');
  assert.equal(F.soundCloudKind('https://soundcloud.com/porter-robinson/sets/worlds'), 'playlist');
  assert.equal(F.soundCloudKind('https://soundcloud.com/porter-robinson/sets/worlds', 'video'), 'playlist', 'a set stays a playlist even when the info shape says video');
  assert.equal(F.soundCloudKind('https://soundcloud.com/porter-robinson/flicker', 'playlist'), 'playlist', 'an info shape of type playlist wins');
  assert.equal(F.soundCloudKind('https://soundcloud.com/porter-robinson/sets/worlds', 'track'), 'track', 'a set item is a track even when its origin URL is the set URL');
  assert.equal(F.soundCloudKind('https://soundcloud.com/deadmau5/strobe-club-edit', 'track'), 'track', 'an explicit track kind wins');
  assert.equal(F.soundCloudKind('https://www.youtube.com/watch?v=x'), null, 'not SoundCloud');
  assert.equal(F.soundCloudKind('https://playback.media-streaming.soundcloud.cloud/x/playlist.m3u8'), null, 'a CDN stream URL names no service - the origin page must be passed');
  assert.equal(F.soundCloudKind(''), null);
});

test('matchFolderById: the "[<id>]" tail finds the folder under its real title', () => {
  const names = [
    'ساخت ویدیو با هوش مصنوعی [nCzRqbZ2Pvc]',
    'Ella Langley - Choosin\' Texas (Official Lyric Video) [hLOheGDwD_0]',
  ];
  assert.equal(F.matchFolderById(names, '         (     !) [nCzRqbZ2Pvc]'), 'ساخت ویدیو با هوش مصنوعی [nCzRqbZ2Pvc]');
  assert.equal(F.matchFolderById(names, 'No bracket here'), null);
  assert.equal(F.matchFolderById(names, 'Something [missing-id]'), null);
  assert.equal(F.matchFolderById(['A [x1]', 'B [x1]'], 'C [x1]'), null, 'two matches is no match - never guess');
  assert.equal(F.matchFolderById([], 'A [x1]'), null);
});

test('regression: sanitizeFileName + composeJobDir keep their old behaviour', () => {
  assert.equal(F.sanitizeFileName('a/b:c*d'), 'a_b_c_d');
  assert.equal(F.composeJobDir('D:\\Videos', 'YouTube', ''), 'D:\\Videos\\YouTube');
  assert.equal(F.composeJobDir('D:\\Videos', 'YouTube', 'Worlds'), 'D:\\Videos\\YouTube\\Worlds');
  assert.equal(F.composeJobDir('/home/x/Videos', 'YouTube', 'Worlds'), '/home/x/Videos/YouTube/Worlds');
});

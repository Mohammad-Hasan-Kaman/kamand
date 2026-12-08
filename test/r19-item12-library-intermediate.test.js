'use strict';
// Round 19, item 12: download intermediates must not list in
// the library as finished videos. After killed downloads the
// library showed "[720p].f311.mp4 | video | 159.9 MB" for a
// 167,627,944-byte yt-dlp fragment stream, while the matching
// ".f258.m4a.part" audio was already hidden. The fragment,
// every .part form and .ytdl are intermediates; a finished
// file with a media extension is not.
const test = require('node:test');
const assert = require('node:assert/strict');
const { isLibraryIntermediate } = require('../src/files');

test('item 12: the hunt\'s orphan fragment is intermediate', () => {
  assert.equal(isLibraryIntermediate('Big Buck Bunny 60fps 4K [aqz-KE-bpKQ] [720p].f311.mp4'), true);
  assert.equal(isLibraryIntermediate('Big Buck Bunny 60fps 4K [aqz-KE-bpKQ] [240p].f604.mp4'), true);
});

test('item 12: every .part form is intermediate', () => {
  assert.equal(isLibraryIntermediate('video.mp4.part'), true);
  assert.equal(isLibraryIntermediate('video.f258.m4a.part'), true);
  assert.equal(isLibraryIntermediate('video.mp4.part-Frag3'), true);
  assert.equal(isLibraryIntermediate('video.mp4.part-Frag24'), true);
  assert.equal(isLibraryIntermediate('video.mp4.ytdl'), true);
});

test('item 12: finished media still lists', () => {
  assert.equal(isLibraryIntermediate('Big Buck Bunny 60fps 4K [aqz-KE-bpKQ] [720p].mp4'), false);
  assert.equal(isLibraryIntermediate('Rick Astley [dQw4w9WgXcQ].mp4'), false);
  assert.equal(isLibraryIntermediate('audio.m4a'), false);
  assert.equal(isLibraryIntermediate('thumb.webp'), false);
  assert.equal(isLibraryIntermediate('notes.txt'), false);
  assert.equal(isLibraryIntermediate(''), false);
});

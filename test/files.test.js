'use strict';
/**
 * Unit tests for src/files.js - direct file URL classification.
 * Only non-media extensions classify as plain files; media files and
 * page URLs stay with yt-dlp.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const F = require('../src/files');

test('classify: non-media file extensions -> file', () => {
  for (const u of [
    'https://example.com/releases/app.zip',
    'https://example.com/docs/manual.pdf',
    'https://example.com/app-release.apk',
    'https://example.com/movie.torrent',
    'https://example.com/disc.iso?token=abc',
    'https://example.com/fonts/Vazirmatn.ttf',
    'https://example.com/book.epub',
    'https://example.com/setup.EXE',
    'https://example.com/archive.tar.gz',
  ]) {
    assert.equal(F.classifyFileUrl(u), 'file', u);
  }
});

test('classify: media files and pages -> null (yt-dlp territory)', () => {
  for (const u of [
    'https://example.com/video.mp4',
    'https://example.com/song.mp3',
    'https://example.com/photo.jpg',
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://example.com/watch/12345',
    'https://example.com/download?id=7',
    'not a url',
  ]) {
    assert.equal(F.classifyFileUrl(u), null, u);
  }
});

test('fileNameFromUrl: decoded last segment, windows-safe', () => {
  assert.equal(F.fileNameFromUrl('https://example.com/files/My%20Book.pdf'), 'My Book.pdf');
  assert.equal(F.fileNameFromUrl('https://example.com/a/b/app.zip?x=1'), 'app.zip');
  assert.equal(F.fileNameFromUrl('https://example.com/'), 'download');
  assert.equal(F.fileNameFromUrl('https://example.com/weird%3Fname.zip'), 'weird_name.zip');
});

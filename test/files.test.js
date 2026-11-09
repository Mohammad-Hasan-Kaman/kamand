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

test('sanitizeFileName: strips windows-forbidden characters only', () => {
  assert.equal(F.sanitizeFileName('a<b>c:d"e/f\\g|h?i*j.apk'), 'a_b_c_d_e_f_g_h_i_j.apk');
  assert.equal(F.sanitizeFileName('  spaced name.mp4  '), 'spaced name.mp4');
  assert.equal(F.sanitizeFileName(''), '');
});

test('extractUrls: every link in pasted text, in order, no duplicates', () => {
  const text = 'watch https://www.youtube.com/watch?v=aaa and\n'
    + 'https://www.tiktok.com/@x/video/123 plus (https://example.com/a.mp4)\n'
    + 'again https://www.youtube.com/watch?v=aaa — and this one: https://aparat.com/v/zz9.';
  assert.deepEqual(F.extractUrls(text), [
    'https://www.youtube.com/watch?v=aaa',
    'https://www.tiktok.com/@x/video/123',
    'https://example.com/a.mp4',
    'https://aparat.com/v/zz9',
  ]);
});

test('extractUrls: no links -> empty list', () => {
  assert.deepEqual(F.extractUrls('just words, no links'), []);
  assert.deepEqual(F.extractUrls(''), []);
  assert.deepEqual(F.extractUrls(null), []);
});

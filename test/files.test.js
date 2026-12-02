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

test('pasteAction: newline-separated links route to the batch path, in order', () => {
  // Clipboard text as copied from a notes app / chat: one link per
  // line. The single-line input would glue these together; the
  // paste-time decision must see them as two.
  const route = F.pasteAction('https://www.youtube.com/watch?v=aaa\nhttps://example.com/files/pack.zip\n');
  assert.equal(route.type, 'batch');
  assert.deepEqual(route.urls, [
    'https://www.youtube.com/watch?v=aaa',
    'https://example.com/files/pack.zip',
  ]);
});

test('pasteAction: links inside prose still batch; one link or none passes through', () => {
  const prose = F.pasteAction('first https://a.example/1 then\nhttps://b.example/2 ok');
  assert.equal(prose.type, 'batch');
  assert.deepEqual(prose.urls, ['https://a.example/1', 'https://b.example/2']);
  const single = F.pasteAction('https://www.youtube.com/watch?v=aaa');
  assert.equal(single.type, 'pass');
  assert.deepEqual(single.urls, ['https://www.youtube.com/watch?v=aaa']);
  assert.equal(F.pasteAction('just words').type, 'pass');
  assert.equal(F.pasteAction('').type, 'pass');
  assert.equal(F.pasteAction(null).type, 'pass');
  // Duplicates collapse before the decision: the same link twice
  // is a single-link paste, not a batch.
  assert.equal(F.pasteAction('https://a.example/1\nhttps://a.example/1').type, 'pass');
});

test('sanitizeFileName: windows device names are prefixed out of the device namespace (v5.0.3)', () => {
  for (const n of ['CON', 'CON.mp4', 'con.zip', 'PRN', 'AUX.txt', 'NUL', 'COM1', 'LPT9.log']) {
    assert.ok(F.sanitizeFileName(n).startsWith('_'), n);
  }
  assert.equal(F.sanitizeFileName('console.mp4'), 'console.mp4');
  assert.equal(F.sanitizeFileName('contact.zip'), 'contact.zip');
});

test('sanitizeFileName: trailing dots/spaces, control chars, length cap (v5.0.3)', () => {
  assert.equal(F.sanitizeFileName('file.'), 'file');
  assert.equal(F.sanitizeFileName('file. '), 'file');
  assert.equal(F.sanitizeFileName('name. '), 'name');
  assert.equal(F.sanitizeFileName('ab.mp4'), 'a_b.mp4');
  assert.equal(F.sanitizeFileName('..'), '');
  assert.equal(F.sanitizeFileName('.'), '');
  const long = F.sanitizeFileName(`${'x'.repeat(300)}.mp4`);
  assert.equal(long.length, 255);
  assert.ok(long.endsWith('.mp4'));
  assert.equal(F.fileNameFromUrl('https://example.com/CON.zip'), '_CON.zip');
});

test('extractUrls: persian sentence punctuation does not glue to links (v5.0.3)', () => {
  assert.deepEqual(
    F.extractUrls('این لینک رو ببین: https://example.com/v.mp4، و این یکی https://a.b/x.mp4؛'),
    ['https://example.com/v.mp4', 'https://a.b/x.mp4']);
});

test('subDirPath: separator follows the base path style (v6.1.1)', () => {
  assert.equal(F.subDirPath('/home/user/Videos', 'Aparat'), '/home/user/Videos/Aparat');
  assert.equal(F.subDirPath('/home/user/Videos/', 'Aparat'), '/home/user/Videos/Aparat');
  assert.equal(F.subDirPath('D:\\Downloads', 'YouTube'), 'D:\\Downloads\\YouTube');
  assert.equal(F.subDirPath('D:\\Downloads\\', 'Instagram'), 'D:\\Downloads\\Instagram');
  assert.equal(F.subDirPath('', 'Aparat'), 'Aparat');
  assert.equal(F.subDirPath('/home/user/Videos', ''), '/home/user/Videos');
  assert.equal(F.composeJobDir('/tmp/base', 'YouTube', ''), '/tmp/base/YouTube');
  assert.equal(F.composeJobDir('/tmp/base', 'YouTube', 'uploader'), '/tmp/base/YouTube/uploader');
});

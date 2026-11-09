'use strict';
/**
 * Unit tests for src/media.js - file:// URL building for local
 * thumbnails and the same-stem thumbnail lookup. The fixture uses a
 * folder named exactly like a real per-video download folder
 * ("Some Title [dQw4w9WgXcQ]") because spaces and brackets in the
 * path are what broke naive file URLs.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const media = require('../src/media');

test('fileUrl: windows path with spaces and brackets is encoded per segment', () => {
  const url = media.fileUrl('C:\\Users\\Nik\\Videos\\Some Title [dQw4w9WgXcQ]\\Some Title [dQw4w9WgXcQ].webp');
  assert.equal(url,
    'file:///C:/Users/Nik/Videos/Some%20Title%20%5BdQw4w9WgXcQ%5D/Some%20Title%20%5BdQw4w9WgXcQ%5D.webp');
  assert.ok(!url.includes(' '));
  assert.ok(!url.includes('['));
});

test('fileUrl: posix path and non-ASCII segments', () => {
  const url = media.fileUrl('/home/u/Videos/نماهنگ ای مادر [abc]/x.jpg');
  assert.ok(url.startsWith('file:///home/u/Videos/'));
  assert.ok(!url.includes(' '));
  // decoding the URL path returns the original path
  assert.equal(decodeURIComponent(new URL(url).pathname),
    '/home/u/Videos/نماهنگ ای مادر [abc]/x.jpg');
});

test('fileUrl: empty input -> empty string', () => {
  assert.equal(media.fileUrl(''), '');
  assert.equal(media.fileUrl(null), '');
});

test('thumb lookup: fixture folder resolves the same-stem .webp', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-media-'));
  const folder = path.join(dir, 'Some Title [dQw4w9WgXcQ]');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, 'Some Title [dQw4w9WgXcQ].mp4'), 'x');
  fs.writeFileSync(path.join(folder, 'Some Title [dQw4w9WgXcQ].webp'), 'x');
  fs.writeFileSync(path.join(folder, 'Some Title [dQw4w9WgXcQ].en.srt'), 'x');
  const names = fs.readdirSync(folder);
  // library-style: same stem as the media file
  assert.equal(media.pickThumbName(names, 'Some Title [dQw4w9WgXcQ].mp4'),
    'Some Title [dQw4w9WgXcQ].webp');
  // history-style: stem equals the folder name
  assert.equal(media.pickFolderThumbName(names, 'Some Title [dQw4w9WgXcQ]'),
    'Some Title [dQw4w9WgXcQ].webp');
  // and the URL built for it is fetchable shape: file:/// + encoded
  const url = media.fileUrl(path.join(folder, 'Some Title [dQw4w9WgXcQ].webp'));
  assert.ok(url.startsWith('file:///'));
  assert.ok(url.endsWith('Some%20Title%20%5BdQw4w9WgXcQ%5D.webp'));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('thumb lookup: no same-stem image -> null (no guessing)', () => {
  assert.equal(media.pickThumbName(['a.mp4', 'b.webp'], 'a.mp4'), null);
  assert.equal(media.pickFolderThumbName(['x.mp4', 'y.webp'], 'Some Title [id]'), null);
  assert.equal(media.pickThumbName([], 'a.mp4'), null);
});

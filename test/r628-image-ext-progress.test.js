'use strict';
// Kamand 6.2.8: TikTok cover sidecar landed as ".image" (JPEG bytes,
// extension nothing opens); YouTube progress denominator was the
// picker's promised total while the fetched format was a different
// size, and the ETA was yt-dlp's per-part instant figure next to a
// smoothed speed. Fixes: sniff+rename bogus image extensions,
// prefer sized formats in the selector, raw part totals as the
// denominator, ETA from remaining / EMA speed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ytSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'yt.js'), 'utf8');
const { sniffImageExt, fixBogusImageExt, isThumbnailDest } = require('../src/yt.js');

test('sniffImageExt reads magic bytes', () => {
  assert.equal(sniffImageExt(Buffer.from([0xff, 0xd8, 0xff, 0xfe, 0x00, 0x11])), 'jpg');
  assert.equal(sniffImageExt(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'png');
  assert.equal(sniffImageExt(Buffer.from('GIF89a', 'ascii')), 'gif');
  assert.equal(sniffImageExt(Buffer.concat([Buffer.from('RIFF', 'ascii'), Buffer.alloc(4), Buffer.from('WEBP', 'ascii')])), 'webp');
  assert.equal(sniffImageExt(Buffer.from('not an image at all', 'ascii')), '');
});

test('fixBogusImageExt renames .image to .jpg, never overwrites', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kamand628-'));
  const f = path.join(dir, 'cover [123].image');
  fs.writeFileSync(f, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]));
  const out = fixBogusImageExt(f);
  assert.equal(path.basename(out), 'cover [123].jpg');
  assert.ok(fs.existsSync(out));
  const f2 = path.join(dir, 'cover [123].image');
  fs.writeFileSync(f2, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 4, 5, 6]));
  assert.equal(path.basename(fixBogusImageExt(f2)), 'cover [123] (2).jpg');
  const ok = path.join(dir, 'photo.png');
  fs.writeFileSync(ok, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  assert.equal(fixBogusImageExt(ok), ok);
});

test('.image sidecar counts as thumbnail, not media', () => {
  assert.equal(isThumbnailDest('C:\\x\\Title [1].image', 'video'), true);
  assert.equal(isThumbnailDest('C:\\x\\Title [1].image', 'image'), false);
});

test('selector prefers sized formats; no promised-total floor; EMA ETA', () => {
  assert.ok(ytSrc.includes('[ext=mp4][filesize>0]'));
  assert.ok(!ytSrc.includes('tot = Math.max(tot, expectedTotalKb)'));
  assert.ok(ytSrc.includes('speedEmaKb'));
  assert.ok(ytSrc.includes('eta: etaText'));
});

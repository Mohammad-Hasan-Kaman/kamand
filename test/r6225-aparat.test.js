'use strict';
/**
 * 6.2.25: Aparat download timeline, thumbnail, freeze (owner
 * report 2026-12-15).
 *
 * Root causes pinned here:
 *  1. Timeline: a resolved direct file (Aparat) rode aria2c on
 *     the direct route. yt-dlp buffers the external
 *     downloader's console readout (aria2c separates readouts
 *     with \r and its stdout is fully buffered through the
 *     pipe), so the whole readout blob arrived at the END of
 *     the transfer and the app's \n-only split left it in the
 *     tail buffer: the row sat at 0% for the whole download
 *     (reproduced live in the installed app: 42 MB, pct
 *     0 -> merging 0 -> 100). Direct-file jobs now use the
 *     native downloader (live [download] % lines, same speed),
 *     stdout splits on \r too, the disk ticker discovers the
 *     run folder by its [vid] tail (a fresh folder does not
 *     exist when runFolder is computed, and the Destination
 *     path's Persian title mangles in console output), and the
 *     ticker denominator seeds from the promised total.
 *  2. Thumbnail: yt-dlp got the direct mp4 URL, its generic
 *     extractor has no thumbnail metadata, and
 *     --write-thumbnail wrote nothing ("There are no video
 *     thumbnails to download"). The engine now fetches the
 *     job's poster URL itself and lands it next to the media
 *     under the media's stem - direct for an Iranian host in
 *     every mode, the job's route otherwise.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const { YtdlpService } = require('../src/yt');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');

test('r6225: direct-file jobs never ride aria2c', () => {
  const yt = read('src/yt.js');
  assert.match(yt, /run\(!proxy && !!this\.aria2Path\(\) && !dlUrl, null\)/);
});

test('r6225: stdout splits on carriage returns too', () => {
  const yt = read('src/yt.js');
  assert.match(yt, /split\(\/\\r\\n\|\\r\|\\n\/\)/);
});

test('r6225: disk ticker discovers the run folder by video id', () => {
  const yt = read('src/yt.js');
  assert.match(yt, /e\.name\.includes\(`\[\$\{vid\}\]`\)/);
  assert.match(yt, /let lastTotalKb = \(job && job\.expectedTotal/);
});

test('r6225: thumbnail sidecar is fetched for direct-file jobs', () => {
  const yt = read('src/yt.js');
  assert.match(yt, /_fetchThumbnailSidecar\(job, mediaFile, routeProxy\)/);
  assert.match(yt, /routes\.isIranianHost\(thumbUrl\)/);
  const app = read('renderer/app.js');
  assert.match(app, /thumb: j\.thumb \|\| undefined/);
});

test('r6225: sidecar lands next to the media under its stem, once', async () => {
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2000, 7)]);
  const server = http.createServer((req, res) => {
    if (req.url === '/text') { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<html>nope</html>'); return; }
    res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': jpeg.length });
    res.end(jpeg);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt6225-'));
    const media = path.join(dir, 'Title [123].mp4');
    fs.writeFileSync(media, Buffer.alloc(10));
    const svc = new YtdlpService(dir, {});
    const job = { thumb: `http://127.0.0.1:${server.address().port}/poster.jpg` };
    const landed = await svc._fetchThumbnailSidecar(job, media, '');
    assert.equal(landed, path.join(dir, 'Title [123].jpg'));
    assert.equal(fs.statSync(landed).size, jpeg.length);
    // Second call: the existing sidecar is returned, never rewritten.
    const again = await svc._fetchThumbnailSidecar(job, media, '');
    assert.equal(again, landed);
    // A non-image answer never lands a fake sidecar.
    const media2 = path.join(dir, 'Other [456].mp4');
    fs.writeFileSync(media2, Buffer.alloc(10));
    const bad = await svc._fetchThumbnailSidecar({ thumb: `http://127.0.0.1:${server.address().port}/text` }, media2, '');
    assert.equal(bad, '');
    assert.equal(fs.existsSync(path.join(dir, 'Other [456].jpg')), false);
  } finally {
    server.close();
  }
});

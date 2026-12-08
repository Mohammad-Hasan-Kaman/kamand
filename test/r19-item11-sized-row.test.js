'use strict';
// Round 19, item 11 (hunt #11): the quality buttons overstated
// sizes up to ~2x real - Rick 2160p ~485.4 MB against a real
// 243.8 MB file, 1080p ~119 against 84.5, Golden Berry 240p
// ~5.6 against a 3.5 MB video part. Live yt-dlp -j (2026-12-08)
// shows why: at each height the row pick scored on tbr alone,
// so it took a bitrate-only rendition (Rick 2160p: format 625,
// tbr 19117, no filesize) while a sized rendition of the same
// height existed (401, filesize 240,334,643). The button then
// showed the tbr x duration guess. The pick now prefers a
// format whose size is known at the same height, so the button
// shows an exact size - and it is the size of the format the
// button downloads, since the row's format id is the download's.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { YtdlpService } = require('../src/yt');

const svc = new YtdlpService('/nonexistent-vendor-dir');

function fmt(over) {
  return {
    format_id: 'f', vcodec: 'avc1', acodec: 'none', height: 720,
    fps: 25, ext: 'mp4', video_ext: 'mp4', dynamic_range: 'SDR',
    ...over,
  };
}

// Live Rick Astley formats (dQw4w9WgXcQ, yt-dlp -j, 2026-12-08),
// duration 213 s: the tbr-only rendition and the sized ones.
const RICK = {
  id: 'dQw4w9WgXcQ', title: 'Rick Astley', webpage_url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  duration: 213,
  formats: [
    fmt({ format_id: '625', height: 2160, vcodec: 'vp09.00.50.08', tbr: 19117.677 }),
    fmt({ format_id: '313', height: 2160, vcodec: 'vp9', ext: 'webm', filesize: 358608461, filesize_approx: 358608447, tbr: 13466.333 }),
    fmt({ format_id: '401', height: 2160, vcodec: 'av01.0.12M.08', filesize: 240334643, filesize_approx: 240334631, tbr: 9024.958 }),
    fmt({ format_id: '270', height: 1080, vcodec: 'avc1.640028', tbr: 4688.074 }),
    fmt({ format_id: '137', height: 1080, vcodec: 'avc1.640028', filesize: 80911999, filesize_approx: 80911979, tbr: 3038.377 }),
    fmt({ format_id: '248', height: 1080, vcodec: 'vp9', ext: 'webm', filesize: 30846580, filesize_approx: 30846567, tbr: 1158.339 }),
    fmt({ format_id: '135', height: 480, vcodec: 'avc1.4D401E', filesize: 14103519, filesize_approx: 14103514, tbr: 529.61 }),
    fmt({ format_id: '231', height: 480, vcodec: 'avc1.4D401E', tbr: 862.512 }),
  ],
  subtitles: {},
};

test('item 11: Rick rows take the sized rendition, with exact sizes', () => {
  const shape = svc._videoShape(RICK);
  const byHeight = Object.fromEntries(shape.qualities.map((q) => [q.height, q]));
  // 2160p: 313 wins among sized (highest tbr of the sized set),
  // not 625 (tbr-only, 509 MB guess); 1080p: 137, not 270.
  assert.equal(byHeight[2160].formatId, '313');
  assert.equal(byHeight[2160].size, 358608461);
  assert.equal(byHeight[2160].sizeEstimated, false);
  assert.equal(byHeight[1080].formatId, '137');
  assert.equal(byHeight[1080].size, 80911999);
  assert.equal(byHeight[1080].sizeEstimated, false);
  assert.equal(byHeight[480].formatId, '135');
  assert.equal(byHeight[480].size, 14103519);
  assert.equal(byHeight[480].sizeEstimated, false);
});

test('item 11: Golden Berry 240p takes the sized rendition', () => {
  // Live formats (aCpN5Rgx5GE, duration 126 s): 604 is the
  // tbr-only pick the old score took (~5.6 MB guess); 133 is
  // the sized one (3,790,699 bytes).
  const shape = svc._videoShape({
    id: 'aCpN5Rgx5GE', title: 'Golden Berry', webpage_url: 'https://www.youtube.com/watch?v=aCpN5Rgx5GE',
    duration: 126,
    formats: [
      fmt({ format_id: '604', height: 240, vcodec: 'vp09.00.20.08', tbr: 373.671 }),
      fmt({ format_id: '133', height: 240, vcodec: 'avc1.4D4015', filesize: 3790699, filesize_approx: 3790684, tbr: 240.044 }),
      fmt({ format_id: '242', height: 240, vcodec: 'vp9', ext: 'webm', filesize: 3424895, filesize_approx: 3424887, tbr: 216.88 }),
    ],
    subtitles: {},
  });
  assert.equal(shape.qualities[0].formatId, '133');
  assert.equal(shape.qualities[0].size, 3790699);
  assert.equal(shape.qualities[0].sizeEstimated, false);
});

test('item 11: with no sized rendition the old tbr pick stands, marked estimated', () => {
  const shape = svc._videoShape({
    id: 'x', title: 'T', webpage_url: 'https://example.com/x',
    duration: 100,
    formats: [
      fmt({ format_id: 'hi', height: 720, tbr: 2000 }),
      fmt({ format_id: 'lo', height: 720, tbr: 1000 }),
    ],
    subtitles: {},
  });
  assert.equal(shape.qualities[0].formatId, 'hi');
  assert.equal(shape.qualities[0].sizeEstimated, true);
  assert.equal(shape.qualities[0].size, Math.round((2000 * 1000 / 8) * 100));
});

test('item 11: a muxed format still beats a sized video-only one', () => {
  const shape = svc._videoShape({
    id: 'x', title: 'T', webpage_url: 'https://example.com/x',
    duration: 100,
    formats: [
      fmt({ format_id: 'v', height: 720, filesize: 5000000, tbr: 1000 }),
      fmt({ format_id: 'm', height: 720, acodec: 'mp4a', tbr: 500 }),
    ],
    subtitles: {},
  });
  assert.equal(shape.qualities[0].formatId, 'm');
});

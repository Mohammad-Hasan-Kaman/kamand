'use strict';
// Round 20, item 11 (hunt #11, second half): the buttons showed
// the VIDEO-ONLY size, but the download merges the best audio
// track too - and at low heights the audio dwarfs the video.
// Big Buck Bunny 144p, live: video 5.2 MB, audio 30.6 MB (386
// kbps AAC x 634 s), file 36.6 MB - the button read 0.14x the
// file. With video + audio the labels land within ~5% at every
// BBB height (144p 35.8/36.6, 480p 69.7/72.2, 720p 183.2/191.1,
// 1080p 299.7/313.3, 1440p 528.3/553.2) and at every Rick height
// except 2160p, whose picked format overstates on its own. The
// button now shows video + audio for video-only rows; a muxed
// row already holds its audio and shows as-is. chosen.size stays
// video-only - videoSizeCap adds the audio itself, and a display
// sum stored there would count it twice.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { YtdlpService } = require('../src/yt');

const svc = new YtdlpService('/nonexistent-vendor-dir');

function fmt(over) {
  return {
    format_id: 'f', vcodec: 'avc1', acodec: 'none', height: 720,
    fps: 25, ext: 'mp4', video_ext: 'mp4', dynamic_range: 'SDR',
    ...over,
  };
}

test('item 11: quality rows carry the muxed flag the button needs', () => {
  const shape = svc._videoShape({
    id: 'x', title: 'T', webpage_url: 'https://example.com/x',
    duration: 100,
    formats: [
      fmt({ format_id: 'v', height: 720, filesize: 5000000, tbr: 1000 }),
      fmt({ format_id: 'm', height: 480, acodec: 'mp4a', filesize: 4000000, tbr: 500 }),
      fmt({ format_id: 'a', vcodec: 'none', acodec: 'mp4a', filesize: 3000000, abr: 128 }),
    ],
    subtitles: {},
  });
  const byHeight = Object.fromEntries(shape.qualities.map((q) => [q.height, q]));
  assert.equal(byHeight[720].muxed, false, 'a video-only row is not muxed');
  assert.equal(byHeight[480].muxed, true, 'a row with an audio codec is muxed');
  assert.equal(shape.audio.size, 3000000, 'the best audio track rides the shape');
});

test('item 11: the button shows video + audio for video-only rows, as-is for muxed', () => {
  const appSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8');
  assert.ok(appSrc.includes('const displaySize = size ? (muxed ? size : size + audioSize) : 0;'),
    'the button must add the audio size for video-only rows and not for muxed rows');
  assert.ok(appSrc.includes('const audioSize = (info.audio && info.audio.size) || 0;'),
    'the audio size must come from the info shape');
  assert.ok(appSrc.includes('mkQ(q.formatId,') && appSrc.includes('q.muxed'),
    'the quality loop must pass the muxed flag to the button');
  assert.ok(appSrc.includes('chosen = { formatId, label, height, size, fps, hdr, codec };'),
    'chosen.size must stay video-only so videoSizeCap does not double-count the audio');
});

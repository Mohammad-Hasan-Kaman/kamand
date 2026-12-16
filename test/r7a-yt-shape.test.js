'use strict';
/**
 * r7a yt.js shape tests (round 7): the video-format filter admits
 * Facebook sd/hd (no vcodec, no height) and Twitch clips (height,
 * no vcodec) while keeping audio-only formats out of the quality
 * list; the streamscharts aggregator resolves to the real Twitch
 * clip; guessed heights cover Facebook's named renditions.
 * Pure logic, no yt-dlp binary is invoked.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { YtdlpService, streamschartsClipUrl, guessedHeightFor } = require('../src/yt');

const svc = new YtdlpService('/nonexistent-vendor-dir');

function fmt(over) {
  return {
    format_id: 'f', vcodec: 'avc1', acodec: 'none', height: 720,
    fps: 30, tbr: 1000, ext: 'mp4', video_ext: 'mp4', dynamic_range: 'SDR',
    ...over,
  };
}

/* --------------------------------------------------------- _videoShape */

test('video shape: Facebook sd/hd (no vcodec, no height) become qualities', () => {
  const shape = svc._videoShape({
    id: '267770804789936', title: 'T', webpage_url: 'https://www.facebook.com/watch/?v=267770804789936',
    formats: [
      { format_id: 'sd', ext: 'mp4', protocol: 'https' },
      { format_id: 'hd', ext: 'mp4', protocol: 'https' },
    ],
    subtitles: {},
  });
  assert.equal(shape.type, 'video');
  assert.deepEqual(shape.qualities.map((q) => [q.formatId, q.height]), [['hd', 720], ['sd', 360]]);
});

test('video shape: Twitch clip formats (height, no vcodec) become qualities', () => {
  const shape = svc._videoShape({
    id: '2900910618', title: 'T', webpage_url: 'https://clips.twitch.tv/x',
    formats: [
      { format_id: 'portrait-360', ext: 'mp4', height: 360, fps: 30, protocol: 'https' },
      { format_id: 'portrait-720', ext: 'mp4', height: 720, fps: 60, protocol: 'https' },
      { format_id: '1080', ext: 'mp4', height: 1080, fps: 60, protocol: 'https' },
    ],
    subtitles: {},
  });
  assert.deepEqual(shape.qualities.map((q) => q.height), [1080, 720, 360]);
});

test('video shape: an audio-only format never becomes a quality row', () => {
  const shape = svc._videoShape({
    id: '10414642883216189', title: 'T', webpage_url: 'https://www.pinterest.com/pin/1/',
    formats: [
      { format_id: 'V_HLSV3_MOBILE-audio1-1', ext: 'mp4', vcodec: 'none', protocol: 'm3u8_native' },
      fmt({ format_id: 'V_HLSV3_MOBILE-1025', height: 1280, tbr: 1000 }),
      fmt({ format_id: 'V_HLSV3_MOBILE-263', height: 416, tbr: 200 }),
      { format_id: 'a1', vcodec: 'none', acodec: 'mp4a', abr: 128, ext: 'm4a' },
    ],
    subtitles: {},
  });
  assert.deepEqual(shape.qualities.map((q) => q.formatId),
    ['V_HLSV3_MOBILE-1025', 'V_HLSV3_MOBILE-263']);
  assert.equal(shape.audio.formatId, 'a1');
});

test('video shape: TikTok download format (no height) is not a duplicate Best row (6.2.32)', () => {
  const shape = svc._videoShape({
    id: '7610531417658871070', title: 'T', webpage_url: 'https://www.tiktok.com/@x/video/1',
    formats: [
      fmt({ format_id: 'bytevc1_1080p_1674770-0', height: 1920, tbr: 1674 }),
      { format_id: 'download', ext: 'mp4', vcodec: 'h264', acodec: 'aac', protocol: 'https' },
    ],
    subtitles: {},
  });
  assert.ok(shape.qualities.some((q) => q.formatId === 'bytevc1_1080p_1674770-0'));
  // 6.2.32: next to a real height the height-less 'download'
  // rendition rendered as an extra "Best quality" button with
  // no height (live TikTok/Instagram/TED cards, 2026-12-16);
  // the download itself still resolves 'best' in the engine.
  assert.ok(!shape.qualities.some((q) => q.formatId === 'download'));
});

/* ------------------------------------------------- streamscharts + heights */

test('streamschartsClipUrl: aggregator clip links resolve to the real Twitch clip', () => {
  assert.equal(
    streamschartsClipUrl('https://streamscharts.com/clips?clip=OpenFitFlyAliens-LmKLK5nXO3J6kLFp&channel=stylishnoob4&platform=twitch'),
    'https://clips.twitch.tv/OpenFitFlyAliens-LmKLK5nXO3J6kLFp');
  assert.equal(streamschartsClipUrl('https://www.streamscharts.com/clips?clip=AbC-123_x'), 'https://clips.twitch.tv/AbC-123_x');
  assert.equal(streamschartsClipUrl('https://streamscharts.com/clips?channel=x'), null);
  assert.equal(streamschartsClipUrl('https://streamscharts.com/clips?clip=bad%20slug'), null);
  assert.equal(streamschartsClipUrl('https://clips.twitch.tv/OpenFitFlyAliens-LmKLK5nXO3J6kLFp'), null);
  assert.equal(streamschartsClipUrl('not a url'), null);
});

test('guessedHeightFor: Facebook sd/hd map to 360/720, anything else is 0', () => {
  assert.equal(guessedHeightFor('sd'), 360);
  assert.equal(guessedHeightFor('hd'), 720);
  assert.equal(guessedHeightFor('SD'), 360);
  assert.equal(guessedHeightFor('download'), 0);
  assert.equal(guessedHeightFor(''), 0);
  assert.equal(guessedHeightFor(null), 0);
});

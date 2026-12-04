'use strict';
/**
 * Round 7 merge fixes (r7m): the _videoShape media-kind
 * discriminator - an image format is never a video format,
 * whatever dimensions it carries - while the round-7 FB/Twitch
 * fix (formats with a height but no vcodec ARE video in a video
 * container) is kept. Pure logic, no yt-dlp binary is invoked.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { YtdlpService } = require('../src/yt');

const svc = new YtdlpService('/nonexistent-vendor-dir');

test('r7m shape: an image format with width/height maps to type image, not video', () => {
  for (const ext of ['jpg', 'png', 'webp']) {
    const shape = svc._videoShape({
      id: 'pin1', title: 'Pin', webpage_url: 'https://www.pinterest.com/pin/1/',
      formats: [
        { format_id: 'img', vcodec: 'none', acodec: 'none', ext, width: 1200, height: 800, filesize: 12345, url: 'https://i.pinimg.com/x.' + ext },
      ],
    });
    assert.equal(shape.type, 'image', ext + ' must map to image');
    assert.equal(shape.image.ext, ext);
    assert.deepEqual(shape.qualities, []);
  }
});

test('r7m shape: height without a vcodec is still video in a video container (FB/Twitch fix kept)', () => {
  const shape = svc._videoShape({
    id: 'c1', title: 'Clip', webpage_url: 'https://clips.twitch.tv/x',
    formats: [
      { format_id: '720', ext: 'mp4', height: 720, fps: 60, protocol: 'https' },
      { format_id: 'sd', ext: 'mp4', protocol: 'https' },
    ],
    subtitles: {},
  });
  assert.equal(shape.type, 'video');
  assert.equal(shape.qualities.length, 2);
});

test('r7m shape: explicit vcodec none with a height never becomes a quality row', () => {
  const shape = svc._videoShape({
    id: 'p1', title: 'P', webpage_url: 'https://www.pinterest.com/pin/1/',
    formats: [
      { format_id: 'aud', ext: 'mp4', vcodec: 'none', height: 720, protocol: 'm3u8_native' },
      { format_id: 'v720', vcodec: 'avc1', acodec: 'none', height: 720, ext: 'mp4' },
    ],
    subtitles: {},
  });
  assert.deepEqual(shape.qualities.map((q) => q.formatId), ['v720']);
});

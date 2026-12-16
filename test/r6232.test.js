'use strict';
/* 6.2.32: YouTube empty quality list, duplicate height-less
 * "Best quality" rows, Apple Music ?i= song, copy button on
 * image/pin/IG cards. */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const yt = require('../src/yt');
const streammatch = require('../src/streammatch');

function shape(formats) {
  const svc = new yt.YtdlpService('vendor', {});
  return svc._videoShape({
    id: 'x1', title: 'T', duration: 100, webpage_url: 'https://example.com/v',
    formats,
  }, 'https://example.com/v');
}
const vf = (id, height, extra) => ({
  format_id: id, height, vcodec: 'avc1.640028', acodec: 'none',
  ext: 'mp4', filesize: 1000000, tbr: 1000, fps: 30, ...(extra || {}),
});

test('height-less renditions do not duplicate Best quality (Instagram/TED/TikTok)', () => {
  const s = shape([
    vf('a', 1080), vf('b', 720),
    vf('c', 0), vf('d', null), vf('e', 0),
    { format_id: 'audio', vcodec: 'none', acodec: 'mp4a.40.2', ext: 'm4a', abr: 128 },
  ]);
  assert.deepEqual(s.qualities.map((q) => q.height), [1080, 720]);
});

test('a fixed stream with only height-less formats keeps one row', () => {
  const s = shape([vf('only', 0), vf('other', null)]);
  assert.equal(s.qualities.length, 1);
  assert.equal(s.qualities[0].height, 0);
});

test('apple album link naming one song is a song, not an album', () => {
  assert.equal(
    streammatch.appleEntity('https://music.apple.com/us/album/never-gonna-give-you-up/1559885420?i=1559885421'),
    'song');
  assert.equal(
    streammatch.appleEntity('https://music.apple.com/us/album/never-gonna-give-you-up/1559885420'),
    'album');
  assert.deepEqual(
    streammatch.searchQueries('Never Gonna Give You Up Rick Astley', 'song'),
    ['Never Gonna Give You Up Rick Astley audio', 'Never Gonna Give You Up Rick Astley']);
});

test('a long playlist hit does not outrank the chosen track', () => {
  const hits = [
    { title: 'Pop Song Playlist From "Never Gonna Give You Up" by Rick Astley', duration: 947 },
    { title: 'Rick Astley - Never Gonna Give You Up (Official Video)', duration: 213 },
  ];
  const ranked = streammatch.rankHits('Never Gonna Give You Up Rick Astley', hits, 'song');
  assert.match(ranked[0].title, /Official Video/);
  // Shows keep the long-hit bonus: the book itself is long.
  const book = streammatch.rankHits('Carrie Stephen King', [
    { title: 'Carrie Stephen King trailer', duration: 120 },
    { title: 'Carrie Stephen King audiobook', duration: 36000 },
  ], 'show');
  assert.match(book[0].title, /audiobook/);
});

test('youtube empty list retries other clients; copy buttons exist on image/pin/IG cards', () => {
  const ytSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'yt.js'), 'utf8');
  assert.match(ytSrc, /wasEmpty = top === 0/);
  assert.match(ytSrc, /if \(top <= 1080\) \{\s*\n\s*const others/);
  const app = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8');
  assert.match(app, /function wireCopyDirect/);
  // mountImage, mountIg rows and mountPin rows each carry copyurl.
  assert.ok((app.match(/data-role="copyurl"/g) || []).length >= 4);
});

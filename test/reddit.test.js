'use strict';
/**
 * Unit tests for src/reddit.js - the anonymous v.redd.it media
 * path (round 8). The manifest fixture is the real DASHPlaylist.mpd
 * captured 2026-12-04 for v.redd.it/61j51qvwkgwc1 (43 s, vertical
 * 720p), trimmed to two video renditions and the audio set.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const reddit = require('../src/reddit');

test('redditVideoId: bare media links yield the id, post links do not', () => {
  assert.equal(reddit.redditVideoId('https://v.redd.it/61j51qvwkgwc1'), '61j51qvwkgwc1');
  assert.equal(reddit.redditVideoId('https://v.redd.it/61j51qvwkgwc1/DASH_720.mp4?source=fallback'), '61j51qvwkgwc1');
  assert.equal(reddit.redditVideoId('https://v.redd.it/61j51qvwkgwc1/DASHPlaylist.mpd'), '61j51qvwkgwc1');
  assert.equal(reddit.redditVideoId('https://www.reddit.com/r/HumansBeingBros/comments/1xkav20/guy_saving_the_deer/'), null);
  assert.equal(reddit.redditVideoId('https://redd.it/1xkav20'), null);
  assert.equal(reddit.redditVideoId('https://v.redd.it/'), null);
  assert.equal(reddit.redditVideoId('not a url'), null);
  assert.equal(reddit.isRedditMediaUrl('https://v.redd.it/61j51qvwkgwc1'), true);
  assert.equal(reddit.isRedditMediaUrl('https://www.reddit.com/r/videos/'), false);
  assert.equal(reddit.redditMpdUrl('61j51qvwkgwc1'), 'https://v.redd.it/61j51qvwkgwc1/DASHPlaylist.mpd');
});

const MPD = `<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" mediaPresentationDuration="PT43S" minBufferTime="PT4S" profiles="urn:mpeg:dash:profile:isoff-on-demand:2011" type="static">
  <Period duration="PT43S" id="0">
    <AdaptationSet contentType="video" id="0" maxHeight="1276" maxWidth="720" par="9:16" sar="1:1" segmentAlignment="true" startWithSAP="1">
      <Representation bandwidth="267200" codecs="avc1.4d401e" frameRate="15360/512" height="390" id="1" mimeType="video/mp4" width="220">
        <BaseURL>DASH_220.mp4</BaseURL>
      </Representation>
      <Representation bandwidth="2523798" codecs="avc1.4d401f" frameRate="15360/512" height="1276" id="5" mimeType="video/mp4" width="720">
        <BaseURL>DASH_720.mp4</BaseURL>
      </Representation>
    </AdaptationSet>
    <AdaptationSet contentType="audio" id="1" segmentAlignment="true" startWithSAP="1">
      <Representation audioSamplingRate="48000" bandwidth="131016" codecs="mp4a.40.2" id="7" mimeType="audio/mp4">
        <BaseURL>DASH_AUDIO_128.mp4</BaseURL>
      </Representation>
    </AdaptationSet>
  </Period>
</MPD>`;

test('parseRedditMpd: duration and video heights, highest first, audio excluded', () => {
  const parsed = reddit.parseRedditMpd(MPD);
  assert.equal(parsed.duration, 43);
  assert.deepEqual(parsed.heights, [1276, 390]);
  assert.equal(reddit.parseRedditMpd('<html>Blocked</html>'), null);
  assert.equal(reddit.parseRedditMpd(''), null);
  assert.equal(reddit.parseRedditMpd(null), null);
  // A manifest with no video renditions is not usable.
  assert.equal(reddit.parseRedditMpd('<MPD mediaPresentationDuration="PT10S"></MPD>'), null);
});

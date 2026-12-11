'use strict';
// 6.1.41, video-after-audio false skip (probe-6141 step B):
// an audio-only (.m4a) download of a video made a later VIDEO download
// of the same video skip as "already downloaded" with the audio's size
// and no video file on disk. _findExistingMedia falls back to the
// audio-only pool when no video file exists, so the probe must refuse
// a file with no video stream as the video job's existing media.
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');

const ytSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'yt.js'), 'utf8');

function probeBody() {
  const m = ytSrc.match(/async _existingMediaProbe\(job, outDir\) \{([\s\S]*?)\n  \/\*\*/);
  assert.ok(m, '_existingMediaProbe body not found');
  return m[1];
}

test('audio-skip: probe refuses a file with no video stream', () => {
  const body = probeBody();
  assert.ok(/const noVideo = \(p\) => p && p\.hasVideo === false && \(p\.streams \|\| 0\) > 0;/.test(body),
    'no fail-open noVideo helper in _existingMediaProbe');
  assert.ok(/if \(noVideo\(probe\)\) \{/.test(body), 'no noVideo gate in _existingMediaProbe');
});

test('audio-skip: audio-only candidate falls through to the next file', () => {
  const body = probeBody();
  assert.ok(/const second = this\._findExistingMedia\(outDir, vid, job, want, existing\);/.test(body),
    'no second-candidate lookup excluding the audio file');
  assert.ok(/if \(!probe2 \|\| noVideo\(probe2\)\) return null;/.test(body),
    'second candidate is not required to have a video stream');
  assert.ok(/existing = second; probe = probe2;/.test(body),
    'second candidate does not replace the audio-only one');
});

test('audio-skip: no video stream anywhere means no existing video', () => {
  const body = probeBody();
  assert.ok(/if \(!second\) return null;/.test(body), 'missing second candidate does not return null');
});

// The rule itself: a video job's existing-media answer must carry a
// video stream; an audio-only file (or nothing) is not an answer.
// Fail open: a probe that says nothing about streams (a bare mock,
// or an unparsed probe with streams 0) keeps the old answer.
test('audio-skip: answer rule', () => {
  const noVideo = (p) => p && p.hasVideo === false && (p.streams || 0) > 0;
  const answer = (first, second) => {
    if (!first) return null;
    if (!noVideo(first)) return first;
    if (!second) return null;
    return noVideo(second) ? null : second;
  };
  assert.deepEqual(answer({ hasVideo: true, streams: 1 }, null), { hasVideo: true, streams: 1 }, 'video file answers');
  assert.equal(answer({ hasVideo: false, streams: 1 }, null), null, 'audio-only file alone must not answer');
  assert.deepEqual(answer({ hasVideo: false, streams: 1 }, { hasVideo: true, streams: 1 }), { hasVideo: true, streams: 1 }, 'audio file falls through to the video file');
  assert.equal(answer({ hasVideo: false, streams: 1 }, { hasVideo: false, streams: 1 }), null, 'two audio files must not answer');
  assert.equal(answer(null, null), null, 'nothing on disk must not answer');
  assert.deepEqual(answer({ hasVideo: false, streams: 0 }, null), { hasVideo: false, streams: 0 }, 'unparsed probe keeps the old answer');
  assert.deepEqual(answer({ height: 2160 }, null), { height: 2160 }, 'bare mock probe keeps the old answer');
});

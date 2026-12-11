'use strict';
// 6.1.41, Bug 1 (VK row wrongly labelled "already downloaded"):
// a job that moved media bytes in an earlier attempt must never be
// reported as a skip when a retry finds the file on disk - the row
// must read "done", not "already downloaded".
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');

const ytSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'yt.js'), 'utf8');

// The per-job flag exists in the download() scope (next to
// attemptCount, with the same "spans every run" rule as sawWall).
test('vk-skip: per-job moved-media flag is declared', () => {
  assert.ok(/let jobMovedMedia = false;/.test(ytSrc), 'jobMovedMedia declaration missing');
});

// Both media-byte sites (aria2c and native yt-dlp progress) set it.
test('vk-skip: both progress paths record moved media', () => {
  const sites = ytSrc.match(/mediaDownloaded = true; jobMovedMedia = true;/g) || [];
  assert.equal(sites.length, 2, `expected 2 set-sites, found ${sites.length}`);
});

// The done event's skip flag is gated on the per-job flag.
test('vk-skip: skippedRun requires the job to have moved no media', () => {
  assert.ok(/const skippedRun = mediaAlready && !mediaDownloaded && !jobMovedMedia;/.test(ytSrc),
    'skippedRun is not gated on jobMovedMedia');
});

// The rule itself, as a truth table - the VK case is row 2: the
// file was already on disk at this attempt AND this job moved
// bytes in an earlier attempt, so it is done, not skipped.
test('vk-skip: skip truth table', () => {
  const skippedRun = (mediaAlready, mediaDownloaded, jobMovedMedia) =>
    mediaAlready && !mediaDownloaded && !jobMovedMedia;
  assert.equal(skippedRun(true, false, false), true, 'genuine pre-existing file still skips');
  assert.equal(skippedRun(true, false, true), false, 'VK case: job moved bytes, must not skip');
  assert.equal(skippedRun(true, true, false), false, 'this attempt downloaded, must not skip');
  assert.equal(skippedRun(false, false, false), false, 'nothing on disk, must not skip');
  assert.equal(skippedRun(false, false, true), false, 'job moved bytes, nothing pre-existing');
});

'use strict';
// Round 19, hunt item 5 (critical): a download with no quality
// choice landed a 2160p file named [360p]. The info fetch for
// Big Buck Bunny resolved with a degraded format list (top
// height 360p on a 2160p video), so the picker labelled the job
// "Best (360p)" and requestedHeight was 360 - but the 'best'
// format selector ignored requestedHeight and downloaded the
// true best (2160p av1, 732,500,502 bytes) into the [360p]
// file, with a 35.9 MB ceiling (28.7 x 1.25) that froze the row
// at 99% for four minutes. 'best' now downloads what the
// picker showed: the selector is capped at the requested
// height, in both the normal and the relaxed-retry form. For a
// complete info list the cap equals the true top height, so a
// normal download is unchanged.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { YtdlpService } = require('../src/yt');

function makeSvc() {
  return new YtdlpService('/nonexistent-vendor-dir');
}

function formatArg(svc, job, relaxedFormat = false) {
  const args = svc._downloadArgs(job, '', false, null, null,
    relaxedFormat, false, false, false, 0);
  const i = args.indexOf('-f');
  assert.notEqual(i, -1, 'a -f selector must be present');
  return args[i + 1];
}

const BASE_JOB = {
  kind: 'video',
  url: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ',
  outDir: '/tmp',
  formatId: 'best',
};

test('item 5: a degraded best (360p shown) downloads at most 360p', () => {
  const svc = makeSvc();
  const sel = formatArg(svc, { ...BASE_JOB, requestedHeight: 360 });
  assert.ok(sel.includes('bestvideo[height<=360]'),
    `selector must cap the video at 360p, got: ${sel}`);
  assert.ok(!sel.includes('bestvideo[ext=mp4]+bestaudio'),
    `selector must not carry the uncapped best form, got: ${sel}`);
});

test('item 5: the relaxed retry of a degraded best stays capped', () => {
  const svc = makeSvc();
  const sel = formatArg(svc, { ...BASE_JOB, requestedHeight: 360 }, true);
  assert.ok(sel.includes('bestvideo[height<=360]+bestaudio'),
    `relaxed selector must stay capped at 360p, got: ${sel}`);
  assert.ok(!sel.includes('bestvideo+bestaudio/best'),
    `relaxed selector must not fall back to uncapped best, got: ${sel}`);
});

test('item 5: a complete best (2160p shown) is unchanged', () => {
  const svc = makeSvc();
  const sel = formatArg(svc, { ...BASE_JOB, requestedHeight: 2160 });
  assert.ok(sel.includes('bestvideo[height<=2160][ext=mp4]'),
    `selector must cap at the true top height, got: ${sel}`);
});

test('item 5: a best job with no requested height keeps the sized default', () => {
  const svc = makeSvc();
  const sel = formatArg(svc, { ...BASE_JOB });
  // 6.2.8 (c213b40): sized formats first ([filesize>0]) so the
  // progress denominator is honest; the old plain form remains
  // as the last fallback before /best.
  assert.equal(sel, 'bestvideo[ext=mp4][filesize>0]+bestaudio[ext=m4a]'
    + '/bestvideo[filesize>0]+bestaudio[ext=m4a]'
    + '/bestvideo[ext=mp4]+bestaudio[ext=m4a]/best');
});

test('item 5: an explicit format pick still wins over the cap', () => {
  const svc = makeSvc();
  const sel = formatArg(svc, {
    ...BASE_JOB, formatId: '136', requestedHeight: 360,
  });
  assert.ok(sel.startsWith('136+bestaudio[ext=m4a]/136+bestaudio/best'),
    `explicit pick must win, got: ${sel}`);
});

test('item 5: the playlist maxHeight cap still wins over requestedHeight', () => {
  const svc = makeSvc();
  const sel = formatArg(svc, {
    ...BASE_JOB, requestedHeight: 2160, maxHeight: 720,
  });
  assert.ok(sel.includes('bestvideo[height<=720][ext=mp4]'),
    `playlist cap must win, got: ${sel}`);
});

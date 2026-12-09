'use strict';
// Round 20, item 2 (hunt #2, final-row half): the finished row
// showed the last progress estimate, not the file on disk.
// Golden Berry best ended "201.9 MB / 210.1 MB" with the file at
// 215,884,923 bytes (215.9 MB); the Pinterest video row ended on
// its 21 KB thumbnail-part total. The engine verified the landed
// file before completing, so the done event now carries that
// verified size and the renderer sets downloaded = total = the
// real file size when the job finishes (or is skipped).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const appSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8');
const ytSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'yt.js'), 'utf8');

test('item 2: the engine puts the verified size on every done event', () => {
  // Round 22, N10: the base is still recovered first, then the
  // verifier's size - but a run that skipped on a file yt-dlp
  // found reports the ASKED file's size, not the found one's,
  // so the done size is computed in a doneSize variable the
  // N10 override can reach, not inline. Round 27 refines the
  // rule: yt-dlp's found file wins when it carries the asked
  // quality tag (pin 498: the run folder's [1152p] file), and
  // the probe's file wins otherwise (N10: yt-dlp found the
  // 2160p base while the asked 240p file sits elsewhere).
  assert.ok(ytSrc.includes("let doneSize = recoveredSize || verdict.size || 0;"),
    'the main done event must carry the verified file size (recovered size first)');
  assert.ok(ytSrc.includes("const alreadyMatches = want > 0 && !!alreadyPath"),
    'a skipped run prefers the found file only when it matches the asked quality');
  assert.ok(ytSrc.includes("const skippedFile = (alreadyMatches && fs.existsSync(alreadyPath) ? alreadyPath : (preProbe && preProbe.existing)) || '';"),
    'a skipped run reports the asked-quality file: the found one when tagged, the probe one otherwise');
  assert.ok(ytSrc.includes("skipped: true, size: verdict.size || 0"),
    'the video skip shortcut must carry the existing file size');
  assert.ok(ytSrc.includes("skipped: true, size: imgSize"),
    'the image skip shortcut must carry the existing picture size');
});

test('item 2: the renderer reconciles the finished row to the real size', () => {
  assert.ok(appSrc.includes("if (e.size > 0) { j.totalKb = Math.round(e.size / 1024); j.downloadedKb = j.totalKb; }"),
    'on done, downloaded and total must both become the verified file size');
});

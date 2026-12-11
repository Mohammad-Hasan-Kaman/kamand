'use strict';
// 6.1.41, quality selection inert (probe-6141q, Dailymotion):
// the 288p button was clicked (selected: true) and the engine passed
// the right format id (-f hls-380+...), but the landed file was
// 32,447,955 bytes (30.9 MB = the 720p size). The trailing '/best'
// alternative silently downloaded the best quality whenever the
// picked format id did not resolve at download time. The fallback
// for an explicit pick must be the height-capped best, never bare
// best - a failed pick degrades to the same height.
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');

const ytSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'yt.js'), 'utf8');

test('quality: explicit-format selector has no bare /best tail', () => {
  assert.ok(!/\$\{job\.formatId\}\+bestaudio\/best`/.test(ytSrc),
    'explicit-format selector still ends in bare /best');
  assert.ok(/const capSel = capH > 0/.test(ytSrc), 'height-capped fallback missing');
  assert.ok(/bestvideo\[height<=\$\{capH\}\]\+bestaudio\/best\[height<=\$\{capH\}\]/.test(ytSrc),
    'capped fallback selector missing');
});

test('quality: cap height comes from the pick, then the playlist cap', () => {
  assert.ok(/const capH = parseInt\(job\.requestedHeight, 10\) \|\| parseInt\(job\.maxHeight, 10\) \|\| 0;/.test(ytSrc),
    'cap height source is not requestedHeight || maxHeight');
});

test('quality: directUrl primary has no bare /best tail for a pick', () => {
  assert.ok(!/\$\{formatId\}\+bestaudio\/best`/.test(ytSrc),
    'directUrl primary still ends in bare /best');
  assert.ok(/const capSel = h > 0 \? `bestvideo\[height<=\$\{h\}\]\+bestaudio\/best\[height<=\$\{h\}\]/ .test(ytSrc),
    'directUrl capped fallback missing');
});

// The rule itself: the selector for an explicit pick.
test('quality: selector rule', () => {
  const selector = (formatId, requestedHeight, maxHeight) => {
    const capH = parseInt(requestedHeight, 10) || parseInt(maxHeight, 10) || 0;
    const capSel = capH > 0
      ? `bestvideo[height<=${capH}]+bestaudio/best[height<=${capH}]`
      : 'bestvideo+bestaudio/best';
    return `${formatId}+bestaudio[ext=m4a]/${formatId}+bestaudio/${capSel}`;
  };
  assert.equal(selector('hls-380', 288, 0),
    'hls-380+bestaudio[ext=m4a]/hls-380+bestaudio/bestvideo[height<=288]+bestaudio/best[height<=288]',
    'Dailymotion 288p case must cap at 288');
  assert.ok(!selector('hls-380', 288, 0).endsWith('/best'), 'selector must not end in bare best');
  assert.equal(selector('136', 0, 720),
    '136+bestaudio[ext=m4a]/136+bestaudio/bestvideo[height<=720]+bestaudio/best[height<=720]',
    'playlist cap (maxHeight) must cap when no pick height');
});

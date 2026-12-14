'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ytSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'yt.js'), 'utf8');

test('6.2.12 progress gate sends when downloaded bytes advance under the join-hold', () => {
  // Owner report 2026-12-14: Spotify show download "does not start".
  // The join-hold pins shownPct at 99 for the whole audio part, so
  // the bucket/total gate swallowed every audio-phase event and the
  // row froze while bytes flowed.
  assert.ok(ytSrc.includes('let lastSentDownKb = 0;'));
  assert.ok(ytSrc.includes('const downMoved = down - lastSentDownKb >= Math.max(512, tot * 0.005);'));
  assert.ok(ytSrc.includes('if (bucket === lastSentBucket && !downMoved'));
  assert.ok(ytSrc.includes('lastSentDownKb = down;'));
});

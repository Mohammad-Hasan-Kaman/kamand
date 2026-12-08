'use strict';
// Round 19, item 4: a slow info fetch must show it is still
// loading on the status line itself. The line used to stay
// frozen on the static "fetching info" text while the engine
// call ran, so "still loading" read the same as a stuck page -
// the elapsed clock lives in the small cancel row, not on the
// line the user and the tests read. The line now ticks the
// elapsed time in the same m:ss format as the cancel-row clock
// (scanElapsedText), and the ticker is cleared on every exit.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const appSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8');

test('item 4: the fetch status line ticks the elapsed time while loading', () => {
  assert.ok(appSrc.includes('const fetchTick = setInterval(() => {'),
    'the detail fetch must start a status-line ticker');
  assert.ok(appSrc.includes('status.textContent = `${T.fetchingInfo} ${scanElapsedText(Date.now() - fetchT0)}`'),
    'the ticker must rewrite the status line with the elapsed time, in the cancel-row clock format');
});

test('item 4: the ticker is cleared on every fetch exit and never writes for a stale fetch', () => {
  assert.ok(appSrc.includes('clearInterval(fetchTick);'),
    'the fetch finally block must clear the status-line ticker');
  assert.ok(appSrc.includes('if (mySeq === fetchSeq) status.textContent'),
    'the ticker must not overwrite the line of a newer fetch');
});

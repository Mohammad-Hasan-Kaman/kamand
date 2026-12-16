'use strict';
// Round 19, item 6: a download stuck at 99% wore frozen numbers.
// Big Buck Bunny [360p] sat from t=20.1s to at least t=62.3s on
// "99% | 35.9 MB / 35.9 MB | 4.2 MB/s | time left: 02:00", identical
// samples every 6 s, and only finished at t=275.3s - the speed and
// ETA implied motion that was not happening. Rick 480p showed the
// other half: the status flipped to "building final file" while the
// row still carried download numbers next to it.
// The row now shows no numbers while merging (the bytes are all in,
// only the final file is being built), and a downloading job that
// has sent no progress line for 15 s drops its speed and ETA - the
// counts stay, they are the last known facts; the rates go, they
// imply motion. A 5 s ticker repaints downloading rows so the
// staleness can actually take effect between progress lines.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const appSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8').replace(/\r\n/g, '\n');

test('item 6: a merging job shows no stale numbers next to the merging status', () => {
  assert.ok(appSrc.includes(`  if (j.status === 'merging') {
    qs('[data-f="pct"]', el).textContent = '';
    qs('[data-f="sizes"]', el).textContent = '';
    qs('[data-f="speed"]', el).textContent = '';
    qs('[data-f="eta"]', el).textContent = '';
    return;
  }`),
  'paintJobProgress must blank pct, sizes, speed and ETA while merging');
});

test('item 6: a downloading job with no progress line for 15 s drops its speed and ETA', () => {
  assert.ok(appSrc.includes('const stale = j.status === \'downloading\' && j.lastProgressAt && (Date.now() - j.lastProgressAt > 15000);'),
    'paintJobProgress must define staleness as 15 s without a progress line');
  // Round 20, item 6 (updated): the same rates also go the moment
  // the engine flags the values frozen (identical for 5 s) - the
  // 15 s staleness alone never fired inside the 8-12 s freeze.
  assert.ok(appSrc.includes('qs(\'[data-f="speed"]\', el).textContent = running && !stale && !frozen && j.speedKb ?'),
    'the speed line must hide when stale or frozen');
  assert.ok(appSrc.includes('qs(\'[data-f="eta"]\', el).textContent = running && !stale && !frozen && j.eta ?'),
    'the ETA line must hide when stale or frozen');
  assert.ok(!appSrc.includes('qs(\'[data-f="speed"]\', el).textContent = running && j.speedKb ?'),
    'no unguarded speed line may remain');
});

test('item 6: a frozen progress event sets the flag, a live one clears it (round 20, item 6)', () => {
  assert.ok(appSrc.includes('j.frozen = !!e.frozen;'),
    'the progress handler must take the frozen flag from the event');
  assert.ok(appSrc.includes("const frozen = j.status === 'downloading' && j.frozen;"),
    'paintJobProgress must define frozen from the flag');
  assert.ok(appSrc.includes('j.startedAt = Date.now();\n        j.lastProgressAt = 0;\n        j.frozen = false;'),
    'the pump must reset the frozen flag per attempt');
});

test('item 6: the progress handler stamps every line, and a ticker repaints between lines', () => {
  assert.ok(appSrc.includes('j.lastProgressAt = Date.now();'),
    'the progress event must stamp the last-progress clock');
  assert.ok(appSrc.includes(`setInterval(() => {
  for (const j of jobs.values()) if (j.status === 'downloading') paintJobProgress(j);
}, 5000);`),
    'a 5 s ticker must repaint downloading rows so staleness takes effect');
  assert.ok(appSrc.includes('j.startedAt = Date.now();\n        j.lastProgressAt = 0;'),
    'the pump must reset both clocks per attempt');
});

test('item 6: the stalled counts stay - only the rates go', () => {
  // 6.2.24/6.2.31: live and unknown-total rows name their state
  // instead of a fake pct; a running job with a total still
  // shows its pct count.
  assert.ok(appSrc.includes("(noTotal ? '' : (running ? Math.floor(j.pct || 0) + '%' : ''))"),
    'the pct count still shows for a running job with a total');
  assert.ok(appSrc.includes('qs(\'[data-f="sizes"]\', el).textContent = j.totalKb ? `${fmtBytes(j.downloadedKb)} / ${fmtBytes(j.totalKb)}` : (j.downloadedKb > 0 ? fmtBytes(j.downloadedKb) : \'\');'),
    'the downloaded/total count still shows for a running job');
});

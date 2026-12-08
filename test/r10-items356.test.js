'use strict';
/* Round 10, agent B (items 3, 5, 6) - renderer tests.
 * Item 5 was reproduced live in the real 6.1.9 app on the PC:
 *   Big Buck Bunny 360p - "00:00" next to "downloading" at 99% for
 *   17 s (t=92..108, no further progress line in the silent tail);
 *   Rick Astley + subs + thumbnail - "00:00" for 27 s (15 s of
 *   "downloading" at 99%, then 12 s of "merging" still showing it).
 * Item 6 was reproduced live: after a YouTube search returned 20
 * results, #pages scrollTop stayed 0 - the header, link box,
 * connection/folder rows and login row all stayed visible above
 * the search area and the results ran off below the fold.
 * Item 3 was NOT reproduced on the three real paths tried
 * (YouTube video plain, YouTube video with subs+thumbnail, direct
 * file download - all 3 flipped to "done" with the file on disk);
 * the completion branch is pinned here so it cannot regress, and
 * the prime untested suspect (the Instagram silent-audio repair
 * in src/yt.js, which re-downloads for up to 300 s with no
 * progress event while the finished file sits on disk) is an
 * engine-side issue reported to the coordinator, not fixed here.
 * Style follows r7b-render.test.js: static presence checks on
 * renderer/app.js, plus a real behavioural check of the pure
 * zeroEta helper extracted from the source. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const app = read('renderer/app.js');

function has(hay, needle, label) {
  assert.ok(hay.includes(needle), `missing: ${label || needle}`);
}

function loadZeroEta() {
  const m = /function zeroEta\(eta\) \{[\s\S]*?\n\}/.exec(app);
  assert.ok(m, 'zeroEta helper present in renderer/app.js');
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(m[0] + '\nthis.__zeroEta = zeroEta;', sandbox);
  return sandbox.__zeroEta;
}

test('item 5: zeroEta - zero remaining times are not ETAs', () => {
  const zeroEta = loadZeroEta();
  for (const z of ['00:00', '0:00', '00:00:00', '0s', '0']) assert.equal(zeroEta(z), true, `${z} is zero`);
  for (const nz of ['', '00:01', '00:10', '01:00', '10:00', '1m5s', '5s', '00:00:01']) assert.equal(zeroEta(nz), false, `${nz} is not zero`);
  assert.equal(zeroEta(null), false, 'null is not zero');
  assert.equal(zeroEta(undefined), false, 'undefined is not zero');
  assert.equal(zeroEta(' 00:00 '), true, 'whitespace is trimmed');
});

test('item 5: progress stores no zero ETA; merging clears ETA and speed', () => {
  has(app, "j.eta = zeroEta(e.eta) ? '' : (e.eta || '');", 'progress branch guards the ETA');
  has(app, "if (e.type === 'merging') { j.status = 'merging'; j.eta = ''; j.speedKb = 0; paintJob(j); return; }",
    'merging branch clears the stale ETA/speed the merge/subs phase has no use for');
});

test('item 6: a search scrolls the search area into view', () => {
  has(app, 'function focusSearch() {', 'focusSearch helper');
  has(app, "qs('#pf-search-section')", 'focusSearch targets the search section');
  has(app, "s.scrollIntoView({ block: 'start' })", 'scrolls the section to the top of the pane');
  // Once when the search starts (skeletons) and once when the
  // results - or the error - land. Round 16, item 4 adds a
  // third: the tunnel-settle retry paints and returns early,
  // so it focuses before returning.
  assert.equal(app.split('focusSearch();').length - 1, 3, 'focusSearch runs at search start, at search end, and on a retry success');
});

test('item 3: the completion branch still flips a finished job to done', () => {
  // Round 14, item 1: a run that moved 0 bytes takes the
  // 'skipped' status instead of borrowing "done" - the row
  // says the file was already downloaded.
  has(app, "j.status = e.skipped ? 'skipped' : 'done'; j.pct = 100; j.eta = ''; j.speedKb = 0;",
    'done branch sets skipped-or-done + clears ETA');
  has(app, 'if (e.type === \'done\') {', 'done event branch present');
  // Round 13, item 2: the toast is conditional now - a run that
  // moved 0 bytes of media says it was already downloaded
  // instead of claiming a finished download.
  has(app, 'paintJob(j); pushHistory(j); toast(e.skipped ? T.downloadSkipped : T.downloadDone);',
    'done paints, records history and toasts (skipped or finished)');
});

test('round 10, Agent A finding 1: the pump passes parts/pkg/directManifest/sourceUrl to the engine', () => {
  // A Play bundle used to reach the engine with no parts, so
  // downloadPlayBundle "finished" at once with zero files; a
  // Reddit DASH job lost its manifest flag; an Instagram file
  // job lost the page URL its silent-audio repair needs.
  has(app, 'parts: j.parts || undefined,', 'pump passes parts');
  has(app, 'pkg: j.pkg || undefined,', 'pump passes pkg');
  has(app, 'directManifest: j.directManifest || undefined,', 'pump passes directManifest');
  has(app, 'sourceUrl: j.sourceUrl || undefined,', 'pump passes sourceUrl');
});

test('round 10, Agent A finding 2: batch-pasted playlist entries land in the playlist folder', () => {
  has(app, "const plDir = FL.playlistFolderName(info.title, info.id || '');", 'batch path derives the playlist folder');
  has(app, 'subDir: plDir,', 'batch playlist entries carry subDir');
});

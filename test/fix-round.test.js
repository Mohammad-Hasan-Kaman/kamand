'use strict';
/**
 * Source-level guards for the v4.1.0 fix round. renderer/app.js
 * needs a full DOM and is not loaded by the vm-based renderer
 * tests, so - like test/favicon.test.js - these pin the wiring by
 * reading the source. Each block names the live bug it guards.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const appJs = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8');

function fnBody(signature) {
  const start = appJs.indexOf(signature);
  assert.notEqual(start, -1, `${signature} not found in renderer/app.js`);
  return appJs.slice(start, appJs.indexOf('\n}', start));
}

/* F1 - the start scheduler is REMOVED (v4.6, owner's order: it
 * was useless as a setting and as a feature). The guard now pins
 * its absence: no tick, no gate in pump, no Settings wiring - a
 * queued job starts when its turn comes, nothing holds it. */
test('F1: no scheduler remains in the renderer (v4.6 core policy)', () => {
  assert.doesNotMatch(appJs, /tickSchedule|isScheduleHolding|KamanSchedule|s-sched/,
    'scheduler wiring must stay out of renderer/app.js');
  const body = fnBody('async function pump()');
  assert.doesNotMatch(body, /[Ss]chedule/, 'pump must not consult a schedule');
});

/* F2b - detail page: when both info probes come back empty the
 * flow must show the localized fetch failure, never call
 * mountPreview with a null info (its property reads leaked
 * "Cannot read properties of null (reading 'type')"). */
test('F2b: startFetch guards a null info before mountPreview', () => {
  const body = fnBody('async function startFetch(');
  assert.match(body, /if \(!info\) \{/, 'startFetch must branch on a null info');
  const guardAt = body.indexOf('if (!info)');
  assert.ok(body.indexOf('mountPreview(mount, info, url)', guardAt) > guardAt,
    'mountPreview must only be reached after the null guard');
  assert.match(body.slice(guardAt), /status\.textContent = [\s\S]{0,200}?T\.fetchFailed/,
    'the null branch must show the localized fetch-failed message');
  // Round 14, item 3: a null result after a timed-out fetch shows
  // the timeout text instead of blaming the link. Round 16,
  // item 1a generalized the branch: it shows the kept error
  // through friendlyError for every error (friendlyError maps
  // info-timeout to the timeout text), and the bare fetch-failed
  // stays only when no error was kept.
  // Round 23, N27: the kept error now goes through timeoutText,
  // which falls back to friendlyError for every error except a
  // direct-route timeout (there it names the route and the fix).
  assert.match(body.slice(guardAt), /status\.textContent = lastInfoErr[\s\S]{0,80}\? timeoutText\(lastInfoErr\) : T\.fetchFailed;/,
    'a timeout behind the null result shows the timeout message');
});

test('F2b: mountPreview itself refuses a null info', () => {
  const body = fnBody('function mountPreview(');
  assert.match(body, /if \(!info\) return;/, 'mountPreview must not deref a null info');
});

test('F2b: friendlyError collapses raw internal errors to the plain message', () => {
  const body = fnBody('function friendlyError(');
  assert.match(body, /Cannot read properties[\s\S]{0,220}?return T\.fetchFailed;/,
    'internal TypeError wording must collapse to T.fetchFailed, not leak');
});

/* F3 - multi-link paste: the batch decision is made at paste
 * time on the clipboard text (the single-line input glues
 * newline-separated links before the value can be read). */
test('F3: the Home input intercepts multi-link pastes via files.pasteAction', () => {
  assert.match(appJs, /qs\('#home-url'\)\.addEventListener\('paste',/,
    'a paste listener must be wired on #home-url');
  assert.match(appJs, /FL\.pasteAction\(e\.clipboardData && e\.clipboardData\.getData\('text'\)\)/,
    'the decision must read the clipboard text through pasteAction');
  assert.match(appJs, /route\.type !== 'batch'\) return;/,
    'non-batch pastes must fall through to the normal flow');
  assert.match(appJs, /e\.preventDefault\(\);\s*\n\s*openBatch\(route\.urls\);/,
    'a batch paste must be prevented and run the batch path');
});

test('F3: homeFetch and the paste path share openBatch', () => {
  assert.match(appJs, /async function openBatch\(urls\) \{/, 'openBatch must exist');
  const body = fnBody('async function homeFetch()');
  assert.match(body, /if \(urls\.length > 1\) \{ openBatch\(urls\); return; \}/,
    'homeFetch must delegate its multi-link branch to openBatch');
});

/* F4 - Play file honesty (v4.3, replacing the v4.1 APKPure
 * mapping): a digest mismatch is a plain integrity answer
 * (playIntegrity), and a transport-stage failure of a Play job
 * surfaces the localized connection note (playRouteHint), not a
 * bare engine error. Both mappings lead terminalErrorText, and
 * the queue's terminal error path goes through it. */
test('F4: terminalErrorText maps Play failures to the localized notes', () => {
  const body = fnBody('function terminalErrorText(');
  assert.match(body, /integrity check failed/, 'the digest-mismatch shape must be matched');
  const integrityAt = body.indexOf('integrity check failed');
  assert.ok(body.indexOf('T.playIntegrity', integrityAt) > integrityAt,
    'a digest mismatch must return T.playIntegrity');
  assert.match(body, /j\.platform === 'play'/, 'the Play platform must scope the route mapping');
  assert.match(body, /aria2c exited\|curl download failed\|curl: \\\(\|HTTP 403/, 'the transport-failure shapes must be matched');
  const playAt = body.indexOf("j.platform === 'play'");
  assert.ok(body.indexOf('T.playRouteHint', playAt) > playAt,
    'a Play transport failure must return T.playRouteHint');
  assert.ok(body.indexOf('blocked-by-user-list') > playAt,
    'the Play branches must win over the generic mappings');
  assert.match(appJs, /j\.error = terminalErrorText\(j, String\(e\.message \|\| ''\)\);/,
    'the queue terminal-error path must use terminalErrorText');
});

/* F5 - RTL anchoring of row text (v4.9, owner's report: the error
 * message and the failed status read as sitting on the LEFT in the
 * Persian UI). Titles carried dir="auto", which flips a title's
 * whole element to LTR whenever the name is Latin, so text-align:
 * start (.bidi) landed on the left. Titles now inherit the app
 * language's direction and .bidi plaintext orders the text itself.
 * The queue error line is a .row-err block, not a flex .row-meta,
 * and the status leads the meta row in both queue and history. */
test('F5: titles inherit app direction, error is a block, status leads', () => {
  assert.doesNotMatch(appJs, /dir="auto"/,
    'no title may flip its element direction with dir="auto"');
  const q = fnBody('function renderQueueItem(');
  assert.match(q, /class="row-err bidi" data-f="err"/,
    'the queue error line must be the .row-err block');
  assert.ok(q.indexOf('data-f="status"') < q.indexOf('kind-badge'),
    'the status must precede the kind badge in the queue meta row');
  const h = fnBody('function historyRow(');
  assert.ok(h.indexOf('class="status') < h.indexOf('kind-badge'),
    'the status must precede the kind badge in the history meta row');
  const css = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'styles.css'), 'utf8');
  assert.match(css, /\.row-err \{ color: var\(--err\)/,
    'styles.css must define the .row-err block');
  assert.doesNotMatch(css, /\.bidi \{[^}]*unicode-bidi/,
    '.bidi must not flip a line to its content direction (owner: anchor follows the app language)');
});

/* F6 (v4.10): the page title («دانلودها» on the Downloads page)
 * was clipped the same way the field text was - stock Vazirmatn
 * ink falls below the line box and .page-title hides overflow.
 * Headings ride the metric-patched Field face with a roomier
 * line box, like the fields. */
test('F6: headings use the metric-patched font and a roomier line box', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'styles.css'), 'utf8');
  assert.match(css, /\.page-title \{[^}]*"Vazirmatn Field"/,
    'the topbar page title must use the metric-patched face');
  assert.match(css, /\.page-title \{[^}]*line-height: 1\.5/,
    'the topbar page title needs the roomier line box');
  assert.match(css, /\.page-h \{[^}]*"Vazirmatn Field"/,
    'in-page headings must use the metric-patched face');
});

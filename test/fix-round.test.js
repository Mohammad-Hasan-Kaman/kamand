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

/* F1 - scheduler disarm: gate returns 'idle' for a disabled
 * schedule and never 'fire', so tickSchedule must pump on idle or
 * jobs held by the gate stay queued forever. */
test('F1: tickSchedule pumps when the gate goes idle (manual disarm releases the queue)', () => {
  const body = fnBody('async function tickSchedule()');
  assert.match(body, /g\.action === 'idle'/, 'tickSchedule must handle the idle outcome');
  const idleAt = body.indexOf("g.action === 'idle'");
  assert.ok(body.indexOf('pump();', idleAt) > idleAt,
    'the idle branch must call pump() so held jobs flow after a disarm');
  assert.match(body, /g\.action === 'fire'[\s\S]*?pump\(\);/, 'the fire branch still pumps');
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
  assert.match(body.slice(guardAt), /status\.textContent = T\.fetchFailed/,
    'the null branch must show the localized fetch-failed message');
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

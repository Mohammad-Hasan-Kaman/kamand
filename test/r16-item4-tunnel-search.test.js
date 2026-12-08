'use strict';
/**
 * Round 16, item 4 tests (v6.1.16): a search fired while the
 * tunnel is still coming up waits for it to settle and retries
 * once instead of failing at once.
 *
 * The mechanism, read from the code: settleRoute (main.js)
 * waits only 2.5 s for the tunnel to settle, then routeOrder
 * hands out the direct route - which is walled for YouTube on
 * the owner's network - and yt.search has no ladder at all, so
 * runSearch painted the plain searchFailed for a search that
 * only ran too early. The renderer now watches the tunnel
 * snapshot it already keeps (net.state === 'checking') and,
 * on a failed search, waits for the settle (capped at ~30 s)
 * and tries once more; only a failure after settle is a real
 * search failure. The human check in phase 3: search in the
 * first seconds after launch, while the tunnel is coming up.
 *
 * The renderer runs in Electron, so these are source-level
 * checks in the style of the r14/r15 renderer tests, plus a
 * pin on settleRoute's current 2.5 s behaviour.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const app = read('renderer/app.js');
const main = read('main.js');

test('r16 item 4: a failed search waits for the tunnel to settle and retries once', () => {
  assert.ok(app.includes("if (net.state === 'checking') {"),
    'the search catch distinguishes a tunnel still coming up');
  assert.ok(app.includes('const settled = await waitForTunnelSettle(30000);'),
    'the wait is capped at ~30 s');
  assert.ok(app.includes('if (settled) {'),
    'the retry runs only after the tunnel settled');
  assert.ok(app.includes('try { paint(await doSearch()); focusSearch(); return; }'),
    'the retry re-runs the same search and paints its results');
  assert.ok(app.includes("status.textContent = T.searchFailed;"),
    'a failure after settle still shows searchFailed');
  // Exactly one retry: the retry's own failure falls through
  // to searchFailed instead of looping.
  const retryBlock = app.slice(app.indexOf("if (net.state === 'checking') {"));
  assert.ok(!/waitForTunnelSettle\(30000\)/.test(retryBlock.slice(retryBlock.indexOf('catch (_)'))),
    'the retry does not wait-and-retry again');
});

test('r16 item 4: waitForTunnelSettle polls the tunnel snapshot until it leaves checking', () => {
  assert.ok(app.includes('function waitForTunnelSettle(capMs = 30000) {'),
    'the settle waiter exists with a 30 s cap');
  assert.ok(app.includes("if (net.state !== 'checking') { resolve(true); return; }"),
    'an already-settled tunnel resolves at once');
  assert.ok(app.includes("if (net.state !== 'checking' || Date.now() - t0 >= capMs) {"),
    'the poll ends when the state leaves checking or the cap runs out');
  assert.ok(app.includes("resolve(net.state !== 'checking');"),
    'a timeout resolves false so the caller shows the failure');
  assert.ok(app.includes('net = { ...net, ...s };'),
    'the snapshot the waiter polls is the live tunnel status');
});

test('r16 item 4: the retry does not change the success path or the skeleton cleanup', () => {
  assert.ok(app.includes('const paint = (items) => {'),
    'success painting is shared by the first try and the retry');
  assert.ok(app.includes('paint(await doSearch());'),
    'the first try still paints through the shared path');
  assert.ok(app.includes("grid.innerHTML = '';\n    status.textContent = T.searchFailed;"),
    'the failure path still clears the skeleton cards before the error text');
});

test('r16 item 4: settleRoute still waits only 2.5 s and proceeds on the current route', () => {
  assert.ok(main.includes('new Promise((r) => setTimeout(r, 2500))'),
    'settleRoute gives the tunnel 2.5 s to settle (pinned current behaviour)');
  assert.ok(main.includes('} catch (_) { /* proceed on current route */ }'),
    'an unsettled tunnel falls back to the current route instead of failing');
});

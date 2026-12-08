'use strict';
/**
 * Round 17, item 3 tests (v6.1.17): the search retry branch
 * (round 16, item 4) gets a live unit test, not just source pins.
 *
 * The branch only fires on a real first-search failure while
 * the tunnel is still coming up (net.state === 'checking') - on
 * a healthy network the first search succeeds and the branch
 * never runs, which is why it had no executable test. The
 * waiter it depends on, waitForTunnelSettle, is exercised here
 * against a fake tunnel snapshot: it resolves true when the
 * state leaves 'checking', false when the cap runs out, and at
 * once when the tunnel already settled. The retry structure
 * itself (one retry, then the failure line) stays a source
 * pin, in the style of the r16 item-4 tests, because runSearch
 * lives in the renderer's DOM.
 *
 * LIVE CHECK (phase 3): on the owner's network, where the
 * direct route to YouTube is walled, launch the app and search
 * in the first seconds, while the connection card still says
 * the tunnel is coming up. The first search must fail on the
 * walled direct route, the status line must keep saying
 * "searching" while the tunnel settles, and the retry must
 * then paint results through the tunnel - not the plain
 * search-failed line. If the first search succeeds (the
 * tunnel was already up), quit and relaunch and try again:
 * the window is the first seconds after launch, and the
 * retry only waits up to 30 s for the settle.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const app = read('renderer/app.js');

/** Extract one top-level `function name(...) {...}` from source
 *  text and return it as a live function, run against the given
 *  globals. Brace-counts while skipping strings and comments, so
 *  the extracted code is the shipped code, not a copy of it. */
function extractFunction(src, name, globals) {
  let start = src.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${name} exists in the shipped source`);
  if (src.slice(Math.max(0, start - 6), start) === 'async ') start -= 6;
  const open = src.indexOf('{', start);
  let i = open;
  let depth = 0;
  let quote = null;
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  for (; i < src.length; i++) {
    const c = src[i];
    const next = src[i + 1];
    if (lineComment) { if (c === '\n') lineComment = false; continue; }
    if (blockComment) { if (c === '*' && next === '/') { blockComment = false; i++; } continue; }
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (c === '\\') { escaped = true; continue; }
      if (c === quote) quote = null;
      continue;
    }
    if (c === '/' && next === '/') { lineComment = true; continue; }
    if (c === '/' && next === '*') { blockComment = true; continue; }
    if (c === "'" || c === '"' || c === '`') { quote = c; continue; }
    if (c === '{') depth++;
    if (c === '}') { depth--; if (depth === 0) break; }
  }
  assert.ok(depth === 0, `${name} has balanced braces`);
  const code = src.slice(start, i + 1);
  const ctx = vm.createContext({ ...globals, setTimeout, clearTimeout, setInterval, clearInterval, Date });
  vm.runInContext(`${code};globalThis.__fn = ${name};`, ctx);
  return ctx.__fn;
}

test('r17 item 3: waitForTunnelSettle resolves true when the tunnel settles mid-wait', async () => {
  const net = { state: 'checking' };
  const waitForTunnelSettle = extractFunction(app, 'waitForTunnelSettle', { net });
  setTimeout(() => { net.state = 'tunnel'; }, 100);
  assert.equal(await waitForTunnelSettle(30000), true, 'settling to tunnel resolves true');
});

test('r17 item 3: waitForTunnelSettle resolves at once when already settled, false on timeout', async () => {
  const netSettled = { state: 'tunnel' };
  const waitSettled = extractFunction(app, 'waitForTunnelSettle', { net: netSettled });
  const t0 = Date.now();
  assert.equal(await waitSettled(30000), true, 'an already-settled tunnel resolves true');
  assert.ok(Date.now() - t0 < 1000, 'it resolves at once instead of polling');
  // Never settles: the cap ends the wait with false. The poll
  // ticks every 500 ms, so a 100 ms cap still costs one tick.
  const netStuck = { state: 'checking' };
  const waitStuck = extractFunction(app, 'waitForTunnelSettle', { net: netStuck });
  assert.equal(await waitStuck(100), false, 'a never-settling tunnel resolves false on the cap');
});

test('r17 item 3: the search retry runs once after settle, then shows the failure', () => {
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
  // The retry keeps the searching line up while it waits, so
  // the user does not read a failure that is not final yet.
  assert.ok(app.includes('status.textContent = T.searching;'),
    'the status line stays on searching through the wait');
});

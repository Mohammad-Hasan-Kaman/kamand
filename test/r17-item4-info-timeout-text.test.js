'use strict';
/**
 * Round 17, item 4 tests (v6.1.17): the info-timeout message
 * is covered as far as a unit test can reach it.
 *
 * The timeout text only appears on a genuinely slow route (a
 * live network that answers too slowly to finish inside the
 * 180 s info budget) - never on a dead route, which fails fast
 * with a transport error instead. No unit test can fake a slow
 * route, so phase 1 covers the display path itself: the
 * timeout error still maps to its own localized text (not the
 * generic fetch-failed), it maps even when the error arrives
 * with Electron's IPC prefix on it, and the IPC strip runs
 * before the mapping, so the prefix cannot eat the message.
 * The i18n strings and the ladder's budget are pinned in the
 * r14 item-3 tests and are not re-pinned here.
 *
 * LIVE CHECK (phase 3): fetch a valid video URL over a
 * genuinely slow (not broken) route - e.g. throttled network
 * or a slow proxy - and watch the detail page. It must sit on
 * "fetching info" until the 180 s budget ends, then show the
 * timeout text ("دریافت اطلاعات بیش از حد طول کشید..."), never
 * the bare fetch-failed line and never a spinner past the
 * budget. A dead route does NOT exercise this: it fails fast
 * with its own error. Do not test with a broken route and
 * call the timeout missing.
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

const T = {
  fetchFailed: 'FETCH FAILED',
  blockedMsg: '', igAccountNeeded: '', playPaid: '', playNotFound: '',
  playNotSupported: '', playServiceDown: '', ghNotFound: '', noMediaFound: '',
  infoTimeout: 'TIMEOUT TEXT', fetchCancelled: '', githubRateLimited: '',
  igAudioMissing: '', streamMatchFailed: '', botCheckHint: '',
  loginNeededHint: '', redditLoginNeeded: '', vimeoLoginNeeded: '',
  aparatChannelNotFound: '',
};

test('r17 item 4: the timeout error shows the timeout text, not fetch-failed', () => {
  const friendlyError = extractFunction(app, 'friendlyError', { T, accountOpts: () => null });
  assert.equal(friendlyError('info-timeout', 'https://www.youtube.com/watch?v=jNQXAC9IVRw'), 'TIMEOUT TEXT',
    'a plain info-timeout maps to its own message');
  assert.equal(
    friendlyError("Error invoking remote method 'yt:info': info-timeout", 'https://www.youtube.com/watch?v=jNQXAC9IVRw'),
    'TIMEOUT TEXT',
    'the same mapping holds when the error arrives with the IPC prefix');
  assert.notEqual(
    friendlyError('info-timeout', 'https://www.youtube.com/watch?v=jNQXAC9IVRw'), 'FETCH FAILED',
    'the timeout never reads as a generic fetch failure');
});

test('r17 item 4: the IPC strip runs before the timeout mapping', () => {
  // The strip must sit above the mapping in friendlyError: the
  // mapping is unanchored so it would match anyway, but the
  // 500-char cut below it runs on the stripped message - a
  // prefix left in place would eat the budget of a long error.
  const stripAt = app.indexOf("replace(/^Error invoking remote method '[^']+':\\s*/, '')");
  const mapAt = app.indexOf("if (/info-timeout/.test(m)) return T.infoTimeout || m;");
  assert.ok(stripAt >= 0, 'the strip exists');
  assert.ok(mapAt >= 0, 'the timeout mapping exists');
  assert.ok(stripAt < mapAt, 'the strip runs before the mapping');
  // The detail page still treats a timeout as terminal: no
  // playlist probe runs after it, and the kept error is shown
  // through friendlyError instead of the bare line.
  // Round 23, N27: the kept error now goes through timeoutText,
  // which falls back to friendlyError for every error except a
  // direct-route timeout (there it names the route and the fix).
  assert.ok(app.includes('status.textContent = lastInfoErr\n        ? timeoutText(lastInfoErr) : T.fetchFailed;'),
    'an empty result after a timeout shows the kept error through friendlyError');
});

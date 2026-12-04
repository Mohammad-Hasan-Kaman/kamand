'use strict';
/* r8b: GitHub rate limit must reach the user as itself (round 8,
 * agent B re-verification). The main process throws
 * 'github-rate-limited' when every route answers 403 rate-limited,
 * and friendlyError maps it to the rate-limit message - but
 * startFetch's tryInfo only re-threw a fixed list of terminal
 * errors, and 'github-rate-limited' was not in it, so the detail
 * page showed the generic fetch-failed text instead. Static guard
 * (same style as r7b-render.test.js); the live retest ran in the
 * headless-Electron app on :98. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const app = read('renderer/app.js');

test('startFetch re-throws github-rate-limited as a terminal error', () => {
  assert.ok(
    app.includes('github-not-found|github-rate-limited|play-paid'),
    'terminal-error list in startFetch tryInfo must include github-rate-limited',
  );
  assert.ok(
    app.includes("if (/github-rate-limited/.test(m)) return T.githubRateLimited || m;"),
    'friendlyError must map github-rate-limited to the rate-limit message',
  );
});

'use strict';
/**
 * Regression test for the v3.0.0 "queue never downloads" bug.
 *
 * renderer/index.html loads src/providers.js and src/queue.js as
 * classic scripts before app.js. Classic scripts share one global
 * lexical scope, so a duplicated top-level `const` name makes the
 * later script fail ENTIRELY. Both files declared `const api`:
 * queue.js died, window.KamanQueue stayed undefined, and every
 * pump() call in the renderer threw on Q.takeNext - jobs entered
 * the queue and never started.
 *
 * This test runs both files in one vm context (the browser's
 * shared-scope semantics) and asserts both globals survive.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('renderer scripts: providers + queue globals coexist in one scope', () => {
  const ctx = { window: {}, console };
  ctx.window.window = ctx.window;
  vm.createContext(ctx);
  for (const f of ['providers.js', 'queue.js', 'accounts.js', 'files.js', 'routes.js',
    'schedule.js', 'gplay.js', 'ig.js', 'github.js']) {
    const src = fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8');
    vm.runInContext(src, ctx, { filename: f });
  }
  assert.ok(ctx.window.KamanProviders, 'window.KamanProviders missing');
  assert.ok(ctx.window.KamanQueue, 'window.KamanQueue missing');
  assert.equal(typeof ctx.window.KamanQueue.takeNext, 'function');
  assert.equal(typeof ctx.window.KamanProviders.isBlocked, 'function');
  // v4 additions share the same global scope - a name clash here would
  // kill app.js exactly like the v3.0.0 `const api` bug did.
  assert.ok(ctx.window.KamanAccounts, 'window.KamanAccounts missing');
  assert.equal(typeof ctx.window.KamanAccounts.resolveForUrl, 'function');
  assert.ok(ctx.window.KamanFiles, 'window.KamanFiles missing');
  assert.equal(typeof ctx.window.KamanFiles.classifyFileUrl, 'function');
  // v4.1: the per-platform route policy module shares the scope too.
  assert.ok(ctx.window.KamanRoutes, 'window.KamanRoutes missing');
  assert.equal(typeof ctx.window.KamanRoutes.policyOf, 'function');
  assert.equal(typeof ctx.window.KamanRoutes.routeArg, 'function');
  // v4.1 parity package: scheduler gate + the URL routing modules
  // the detail page's new cards are built on.
  assert.ok(ctx.window.KamanSchedule, 'window.KamanSchedule missing');
  assert.equal(typeof ctx.window.KamanSchedule.nextStart, 'function');
  assert.equal(typeof ctx.window.KamanSchedule.gate, 'function');
  assert.equal(typeof ctx.window.KamanQueue.retryPlan, 'function');
  assert.ok(ctx.window.KamanGplay, 'window.KamanGplay missing');
  assert.equal(typeof ctx.window.KamanGplay.playPackageId, 'function');
  assert.ok(ctx.window.KamanIg, 'window.KamanIg missing');
  assert.equal(typeof ctx.window.KamanIg.classifyIgUrl, 'function');
  assert.ok(ctx.window.KamanGithub, 'window.KamanGithub missing');
  assert.equal(typeof ctx.window.KamanGithub.parseReleaseUrl, 'function');
});

'use strict';
// Kamand 6.2.6: Aether 2.5.0 asks interactive questions (transport,
// scan IP version) for any choice no flag settles. The app spawns it
// with no terminal, so the h3 attempt ('--masque' alone) sat at the
// transport prompt forever and never connected; only the degraded
// h2 route ever came up, passed verify on one target, then failed
// the watchdog and rebuilt onto itself in a loop while the pill
// claimed "connected with your own connection".
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const tunnelSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'tunnel.js'), 'utf8');
const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
const appSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8');

test('every tunnel attempt settles transport and IP version by flag', () => {
  for (const args of [
    "'--masque', '--h2', '-4'",
    "'--masque', '--h3', '-4'",
    "'--wg', '-4'",
    "'--gool', '-4'",
    "'--psiphon', '-4'",
    "'--psiphon-only', '-4'",
  ]) assert.ok(tunnelSrc.includes(args), args);
});

test('main tunnel spawn closes stdin so no prompt can hang it', () => {
  assert.ok(/_spawnAttempt\(attempt, extra, sni\) \{[\s\S]*?stdio: \['ignore', 'pipe', 'pipe'\]/.test(tunnelSrc));
});

test('a route must pass two targets to count as up', () => {
  assert.ok(tunnelSrc.includes('verifyProxy(proxy, VERIFY_TIMEOUT_MS, 2)'));
  assert.ok(mainSrc.includes('verifyProxy(tunnel.proxyUrl(), 12000, 2)'));
});

test('rebuild skips the recipe that just failed, once', () => {
  assert.ok(tunnelSrc.includes('this._skipRecipeOnce = this.recipeKey || null'));
  assert.ok(tunnelSrc.includes('attempt.id === this._skipRecipeOnce'));
});

test('pill does not claim own-connection while tunnel is needed and down', () => {
  assert.ok(appSrc.includes('tunnelNeededDown'));
  assert.ok(appSrc.includes('routeStateTunnelDown || T.routeOwn'));
});

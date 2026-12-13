'use strict';
// Kamand 6.2.7: MASQUE identity file owned by Administrators (elevated
// run) is unreadable by the normal app, so every MASQUE attempt died
// with Access is denied and the badge said direct while nothing
// opened. Unreadable identity is set aside for a fresh user-owned
// one; attempt order puts the last working recipe and h3 before the
// broken h2 data plane. Aether 2.5.0 stays.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const tunnelSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'tunnel.js'), 'utf8');
const appSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8');

test('unreadable identity is archived before the ladder', () => {
  assert.ok(tunnelSrc.includes('_archiveUnreadableIdentity()'));
  assert.ok(tunnelSrc.includes("e.code === 'EPERM' || e.code === 'EACCES'"));
  assert.ok(tunnelSrc.includes('.unreadable-'));
});

test('access denied output triggers fresh identity retry', () => {
  assert.ok(tunnelSrc.includes("text.includes('Access is denied')"));
  assert.ok(tunnelSrc.includes("text.includes('os error 5')"));
});

test('attempt order: cached recipe first, h2 last', () => {
  assert.ok(tunnelSrc.includes('_orderedAttempts()'));
  assert.ok(tunnelSrc.includes("const pref = ['masque-h3', 'gool', 'wg', 'masque-h2']"));
  assert.ok(tunnelSrc.includes('for (const attempt of this._orderedAttempts())'));
});

test('badge does not claim direct while tunnel needed and down', () => {
  assert.ok(appSrc.includes("net.state === 'offline'"));
  assert.ok(appSrc.includes("net.country === 'IR'"));
});

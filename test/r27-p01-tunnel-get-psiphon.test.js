'use strict';
/**
 * Round 27, P0-1 tests: tunnel:get must report the Psiphon chain.
 *
 * The live drivers read tunnel:get (not the pushed tunnel:status
 * event), and the manager's emitStatus already carried the three
 * fields - but tunnel:get did not, so a running Psiphon chain was
 * invisible in every live snapshot (round 25 and 26: 9 snapshots
 * with usingTunnel true and no psiphonUp/psiphonExitIp anywhere).
 * The fields must use the same definition as emitStatus in
 * src/tunnel.js: psiphonUp is _psiphonReady AND a live port.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const main = read('main.js');
const tunnelSrc = read('src/tunnel.js');

test('r27 P0-1: tunnel:get returns the Psiphon fields', () => {
  const handler = main.slice(main.indexOf("ipcMain.handle('tunnel:get'"));
  assert.ok(handler.length > 0, 'tunnel:get handler exists');
  const body = handler.slice(0, handler.indexOf('}));'));
  assert.ok(body.includes('psiphonUp:'), 'tunnel:get returns psiphonUp');
  assert.ok(body.includes('psiphonPort:'), 'tunnel:get returns psiphonPort');
  assert.ok(body.includes('psiphonExitIp:'), 'tunnel:get returns psiphonExitIp');
});

test('r27 P0-1: tunnel:get uses the same psiphonUp definition as emitStatus', () => {
  const def = 'psiphonUp: tunnel._psiphonReady && !!tunnel.psiphonPort,';
  assert.ok(main.includes(def), 'tunnel:get defines psiphonUp from _psiphonReady and the live port');
  assert.ok(tunnelSrc.includes('psiphonUp: this._psiphonReady && !!this.psiphonPort,'),
    'emitStatus uses the same definition');
  assert.ok(main.includes('psiphonPort: tunnel.psiphonPort,'), 'tunnel:get reads the live port');
  assert.ok(main.includes('psiphonExitIp: tunnel.psiphonExitIp,'), 'tunnel:get reads the exit IP');
});

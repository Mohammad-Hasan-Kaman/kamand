'use strict';
/**
 * 6.2.4 regression tests: returning to Automatic must show (and
 * apply) Automatic's real number, not the manual number chosen
 * before it.
 *
 * Owner's report (2026-12-13): Settings, simultaneous downloads.
 * Automatic said "currently 3 at a time"; he picked manual 2,
 * switched back to Automatic, and the hint read "currently 2 at
 * a time". Reproduced live on installed 6.2.3 (isolated profile,
 * CDP): auto hint 3 -> manual 2 -> auto hint 2, effective cap 2.
 *
 * Root cause: Automatic's pick and the effective number shared
 * cfg.concurrency. Choosing a manual number overwrote the pick,
 * so effectiveConcurrency() in Automatic read the stale manual
 * value back. The fix keeps Automatic's pick in its own variable
 * (autoPick), written only by the speed sampler, and re-picks
 * from the live sample the moment Automatic is re-selected. The
 * speed logic itself (queue.autoConcurrencyForSpeed) is untouched.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
// Normalize CRLF: the block slice below keys on '\n}\n',
// which a CRLF checkout never contains - the slice came back
// empty and every name in it read as undefined.
const app = fs.readFileSync(path.join(ROOT, 'renderer', 'app.js'), 'utf8').replace(/\r\n/g, '\n');
const Q = require('../src/queue');

/** Run the renderer's concurrency block with stubbed surroundings. */
function loadBlock() {
  const start = app.indexOf('let soloSpeedKb = 0;');
  assert.ok(start > 0, 'concurrency block exists');
  const endMarker = 'function paintConcurrencyHint() {';
  const fnStart = app.indexOf(endMarker, start);
  const end = app.indexOf('\n}\n', fnStart) + 3;
  const block = app.slice(start, end);
  const hintEl = { textContent: '' };
  const ctx = {
    cfg: { concurrencyMode: 'auto', concurrency: 3 },
    Q,
    T: { concAutoNow: 'Automatic decides; currently {n} at a time' },
    qs: (sel) => (sel === '#s-conc-now' ? hintEl : null),
    pump: () => {},
    Date,
    console,
  };
  vm.createContext(ctx);
  const api = vm.runInContext(
    block + '\n;({ noteSoloSpeed, effectiveConcurrency, applyConcurrencyMode,'
      + ' paintConcurrencyHint, get autoPick() { return autoPick; },'
      + ' set soloSpeedKb(v) { soloSpeedKb = v; },'
      + ' get soloSpeedKb() { return soloSpeedKb; } });',
    ctx,
  );
  return { ctx, api, hintEl };
}

test('auto -> manual 2 -> auto: hint and cap return to the Automatic number', () => {
  const { ctx, api, hintEl } = loadBlock();
  api.applyConcurrencyMode();
  assert.equal(api.effectiveConcurrency(), 3);
  assert.match(hintEl.textContent, /currently 3 at a time/);

  ctx.cfg.concurrencyMode = '2';
  api.applyConcurrencyMode();
  assert.equal(api.effectiveConcurrency(), 2);
  assert.equal(hintEl.textContent, '', 'no Automatic hint in manual mode');

  ctx.cfg.concurrencyMode = 'auto';
  api.applyConcurrencyMode();
  assert.equal(api.effectiveConcurrency(), 3,
    'back on Automatic the cap is Automatic\'s pick, not the stale manual 2');
  assert.match(hintEl.textContent, /currently 3 at a time/,
    'hint names the real Automatic number again');
});

test('speed sample moves the pick; manual detour does not overwrite it', () => {
  const { ctx, api, hintEl } = loadBlock();
  api.noteSoloSpeed(100); // slow solo download -> Automatic picks 5
  assert.equal(api.autoPick, 5);
  assert.equal(api.effectiveConcurrency(), 5);
  assert.match(hintEl.textContent, /currently 5 at a time/);

  ctx.cfg.concurrencyMode = '2';
  api.applyConcurrencyMode();
  assert.equal(api.effectiveConcurrency(), 2);
  assert.equal(api.autoPick, 5, 'manual choice never writes Automatic\'s pick');

  ctx.cfg.concurrencyMode = 'auto';
  api.applyConcurrencyMode();
  assert.equal(api.effectiveConcurrency(), 5);
  assert.match(hintEl.textContent, /currently 5 at a time/);
});

test('returning to Automatic re-picks from the live sample at once', () => {
  const { ctx, api, hintEl } = loadBlock();
  api.noteSoloSpeed(100); // pick 5 on a slow sample
  assert.equal(api.effectiveConcurrency(), 5);

  ctx.cfg.concurrencyMode = '2';
  api.applyConcurrencyMode();
  // Connection got faster while on manual; the sample is live.
  api.soloSpeedKb = 2000; // >= 1500 KB/s -> Automatic picks 3
  ctx.cfg.concurrencyMode = 'auto';
  api.applyConcurrencyMode();
  assert.equal(api.effectiveConcurrency(), 3,
    're-selecting Automatic applies the number for the current speed');
  assert.match(hintEl.textContent, /currently 3 at a time/);
});

test('Automatic speed logic itself is untouched', () => {
  assert.equal(Q.autoConcurrencyForSpeed(0), 3);
  assert.equal(Q.autoConcurrencyForSpeed(100), 5);
  assert.equal(Q.autoConcurrencyForSpeed(400), 4);
  assert.equal(Q.autoConcurrencyForSpeed(1500), 3);
  assert.equal(Q.autoConcurrencyForSpeed(6000), 2);
  assert.match(app, /let autoPick = 3;/,
    'Automatic pick lives apart from the effective number');
});

'use strict';
/**
 * 6.2.3 regression tests: downloads added beside a running Play
 * bundle must start, not sit queued until the bundle finishes.
 *
 * Owner's report (2026-12-13): Settings said three at a time
 * (Automatic), but two downloads added mid-download of a big file
 * stayed queued until it finished, then ran together. Reproduced
 * live on 6.2.2: a Play bundle downloading, cap 3, two small
 * downloads queued for the whole observation window.
 *
 * Root cause: downloadPlayBundle's promise resolves only when the
 * bundle finishes, the renderer pump awaited K.download(...), and
 * the pump re-entrancy guard dropped every enqueue during that
 * await. The fix keeps the Automatic speed-based choice exactly
 * as it was; it only stops the pump from blocking on a download
 * and stops the guard from dropping calls.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const { YtdlpService } = require('../src/yt');
const i18n = require('../src/i18n');

const app = fs.readFileSync(path.join(ROOT, 'renderer', 'app.js'), 'utf8');
const preload = fs.readFileSync(path.join(ROOT, 'preload.js'), 'utf8');
const main = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');

function pumpBody() {
  const start = app.indexOf('async function pump()');
  assert.ok(start > 0, 'pump exists');
  const end = app.indexOf('\n}\n', start);
  return app.slice(start, end);
}

test('engine: download() returns the bundle id at spawn, not at completion', async () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  let releasePart = null;
  svc._downloadFile = (partJob) => {
    // The part stays in flight until the test releases it.
    releasePart = () => svc.emit('event', { id: partJob.id, type: 'done' });
    return partJob.id;
  };
  const seen = [];
  svc.on('event', (e) => { if (e.id === 'bundle-623') seen.push(e.type); });
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r623-bundle-'));
  const idPromise = svc.download({
    id: 'bundle-623', kind: 'play-bundle', title: 'App', pkg: 'com.example.app',
    url: 'https://play.google.com/store/apps/details?id=com.example.app',
    outDir,
    parts: [{ url: 'https://example.com/base.apk', name: 'com.example.app-1.apk', size: 1000 }],
  }, '');
  // Must resolve while the part is still downloading: this is the
  // exact await that used to hold the queue pump for the whole
  // bundle. A timeout here is the bug coming back.
  const id = await Promise.race([
    idPromise,
    new Promise((_, rej) => setTimeout(() => rej(new Error('download() blocked until bundle completion')), 3000)),
  ]);
  assert.equal(id, 'bundle-623');
  assert.ok(!seen.includes('done'), 'bundle still running when download() returned');
  releasePart();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(seen[seen.length - 1], 'done');
});

test('pump: spawns without awaiting a download, guard never drops a call', () => {
  const body = pumpBody();
  assert.ok(!/^\s*await\s+K\.download\(/m.test(body),
    'pump must not await K.download (a bundle promise resolves at completion)');
  assert.match(body, /K\.download\(\{[\s\S]*?\}, j\.route\)\.catch\(/,
    'spawn failure lands in a .catch');
  assert.match(body, /if \(pumping\) \{ pumpAgain = true; return; \}/,
    'a pump call mid-pass is remembered, not dropped');
  assert.match(body, /if \(pumpAgain\) \{ pumpAgain = false; pump\(\); \}/,
    'the remembered call runs when the pass ends');
  assert.match(app, /let pumpAgain = false;/);
});

test('pump: Automatic choice is untouched and is the applied cap', () => {
  // The speed-based Automatic pick stays (owner's constraint):
  // solo-speed sampling feeds autoConcurrencyForSpeed, and the
  // number it picks is both the Settings hint and the pump cap.
  assert.match(app, /Q\.autoConcurrencyForSpeed\(soloSpeedKb\)/);
  assert.match(app, /if \(e\.speed > 0 && activeCount\(\) === 1\) noteSoloSpeed\(e\.speed\);/);
  assert.match(pumpBody(), /const free = Math\.max\(1, effectiveConcurrency\(\)\) - activeCount\(\);/);
  assert.match(app, /replace\('\{n\}', effectiveConcurrency\(\)\)/,
    'hint shows the same effective number the pump applies');
});

test('queue decision log: renderer, preload and main are wired', () => {
  assert.match(app, /function logQueueDecision\(free, batch\)/);
  assert.match(app, /logQueueDecision\(free, batch\);/);
  assert.match(app, /'pump cap=' \+ effectiveConcurrency\(\)/);
  assert.match(app, /held=\[/);
  assert.match(preload, /queueLog: \(line\) => ipcRenderer\.send\('queue:log', line\)/);
  assert.match(main, /ipcMain\.on\('queue:log'/);
  assert.match(main, /'queue\.log'/);
});

test('hint wording: Automatic decides by speed, current number named, all languages', () => {
  assert.equal(i18n.langs.length, 7);
  for (const lang of i18n.langs) {
    const s = i18n.getI18n(lang).concAutoNow || '';
    assert.ok(s.includes('{n}'), lang + ' hint names the current number');
    assert.ok(s.length > 10, lang + ' hint explains the Automatic choice');
  }
});

'use strict';
/* v6.1.46 regression: choosing a per-platform folder (the
 * owner's Instagram flow) must not move the app-wide download
 * folder, and resetting the platform folder must leave the
 * global folder exactly as it was. The shared paths:pick
 * handler used to save every pick as downloadDir, so the
 * global default silently became the Instagram pick and
 * "Open download folder" stopped working. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const main = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
const preload = fs.readFileSync(path.join(root, 'preload.js'), 'utf8');
const app = fs.readFileSync(path.join(root, 'renderer', 'app.js'), 'utf8');

function handlerBody(src, channel) {
  const start = src.indexOf(`ipcMain.handle('${channel}'`);
  assert.ok(start >= 0, `handler ${channel} exists`);
  const next = src.indexOf('ipcMain.handle(', start + 1);
  return src.slice(start, next > start ? next : start + 800);
}

test('the plain folder picker persists nothing', () => {
  const body = handlerBody(main, 'paths:pick');
  assert.ok(!body.includes('state.set'),
    'paths:pick must not write any setting - the per-platform row shares it');
  assert.ok(!body.includes('downloadDir'),
    'paths:pick must not touch the global download folder');
});

test('only the Settings picker writes the global folder', () => {
  const body = handlerBody(main, 'paths:pickDownloads');
  assert.ok(body.includes("state.set('downloadDir', d)"),
    'paths:pickDownloads saves the global folder');
  assert.match(preload, /pickDir: \(\) => ipcRenderer\.invoke\('paths:pick'\)/);
  assert.match(preload, /pickDownloadsDir: \(\) => ipcRenderer\.invoke\('paths:pickDownloads'\)/);
  const fn = app.slice(app.indexOf('async function pickDownloadsDir()'));
  assert.ok(fn.slice(0, 600).includes('K.pickDownloadsDir()'),
    'the Settings row uses the global picker');
});

test('platform pick and reset touch platformDirs only', () => {
  const pick = app.slice(app.indexOf("qs('#pf-dir-pick')"));
  const pickBody = pick.slice(0, pick.indexOf("qs('#pf-dir-reset')"));
  assert.ok(pickBody.includes('K.pickDir()'), 'platform row uses the plain picker');
  assert.ok(pickBody.includes("settingSet('platformDirs'"), 'platform pick persists platformDirs');
  assert.ok(!pickBody.includes('downloadsDir ='), 'platform pick never assigns the global folder');
  const reset = app.slice(app.indexOf("qs('#pf-dir-reset').addEventListener"));
  const resetBody = reset.slice(0, 400);
  assert.ok(resetBody.includes('delete cfg.platformDirs[curPlatform.id]'),
    'reset removes only the platform entry');
  assert.ok(!resetBody.includes('downloadsDir'), 'reset never touches the global folder');
});

test('confinement accepts per-platform folders too', () => {
  assert.ok(main.includes('function downloadsRoots()'),
    'all download roots are enumerated');
  const roots = main.slice(main.indexOf('function downloadsRoots()'));
  assert.ok(roots.slice(0, 700).includes("state.get('platformDirs')"),
    'platform folders count as download roots for open/delete guards');
});

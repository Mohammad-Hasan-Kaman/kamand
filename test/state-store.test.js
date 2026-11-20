'use strict';
/**
 * Regression tests for src/state.js against hostile settings.json
 * contents (v5.0.3, fuzz findings). The store resolves its file
 * from the home directory at require time, so each scenario runs
 * in a child process with HOME pointed at a fresh temp dir.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const STATE = path.join(__dirname, '..', 'src', 'state.js');

function runWithSettings(contents) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-state-'));
  const dir = path.join(home, 'AppData', 'Roaming', 'KamanTube');
  fs.mkdirSync(dir, { recursive: true });
  if (contents !== null) fs.writeFileSync(path.join(dir, 'settings.json'), contents, 'utf8');
  const script = `
    const s = require(${JSON.stringify(STATE)});
    const out = {};
    out.get = s.get('lang', 'fa');
    s.set('lang', 'en');
    out.after = s.get('lang', 'fa');
    out.disk = JSON.parse(require('fs').readFileSync(s.file(), 'utf8'));
    console.log(JSON.stringify(out));
  `;
  const raw = execFileSync(process.execPath, ['-e', script], {
    env: { ...process.env, HOME: home, USERPROFILE: home },
    encoding: 'utf8',
  });
  return JSON.parse(raw.trim());
}

test('state: valid-JSON scalars reset to defaults instead of throwing', () => {
  for (const bad of ['null', '42', '"hello"', 'true']) {
    const out = runWithSettings(bad);
    assert.equal(out.get, 'fa', bad);
    assert.equal(out.after, 'en', bad);
    assert.equal(out.disk.lang, 'en', bad);
  }
});

test('state: a top-level array does not silently swallow writes', () => {
  const out = runWithSettings('[1,2,3]');
  assert.equal(out.after, 'en');
  assert.equal(out.disk.lang, 'en');
});

test('state: a normal object round-trips untouched keys', () => {
  const out = runWithSettings('{"theme":"dark","lang":"de"}');
  assert.equal(out.get, 'de');
  assert.equal(out.disk.theme, 'dark');
  assert.equal(out.disk.lang, 'en');
});

test('state: prototype keys are refused, not stored (v5.0.4)', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-state-'));
  const dir = path.join(home, 'AppData', 'Roaming', 'KamanTube');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'settings.json'), '{}', 'utf8');
  const script = `
    const s = require(${JSON.stringify(STATE)});
    s.set('__proto__', { polluted: 'yes' });
    s.set('constructor', { polluted: 'yes' });
    const out = {
      polluted: s.get('polluted', 'clean'),
      protoPolluted: ({}).polluted || 'clean',
      disk: JSON.parse(require('fs').readFileSync(s.file(), 'utf8')),
    };
    console.log(JSON.stringify(out));
  `;
  const raw = execFileSync(process.execPath, ['-e', script], {
    env: { ...process.env, HOME: home, USERPROFILE: home },
    encoding: 'utf8',
  });
  const out = JSON.parse(raw.trim());
  assert.equal(out.polluted, 'clean');
  assert.equal(out.protoPolluted, 'clean');
  assert.equal(out.disk.polluted, undefined);
});

test('state: a complete leftover .tmp store is read when the main file is broken (v5.0.4)', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-state-'));
  const dir = path.join(home, 'AppData', 'Roaming', 'KamanTube');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'settings.json'), '{broken json', 'utf8');
  fs.writeFileSync(path.join(dir, 'settings.json.tmp'), '{"lang":"de"}', 'utf8');
  const script = `
    const s = require(${JSON.stringify(STATE)});
    console.log(JSON.stringify({ lang: s.get('lang', 'fa') }));
  `;
  const raw = execFileSync(process.execPath, ['-e', script], {
    env: { ...process.env, HOME: home, USERPROFILE: home },
    encoding: 'utf8',
  });
  assert.equal(JSON.parse(raw.trim()).lang, 'de');
});

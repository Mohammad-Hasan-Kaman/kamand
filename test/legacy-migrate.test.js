'use strict';
/**
 * v6.1.39, legacy userData recovery: settings + history stranded
 * in the Electron-default folders (Kamand / Kemand / kamantube)
 * merge into the pinned folder once.
 *
 * Settings merge deep: the first (newest) folder wins per leaf,
 * plain objects recurse (per-platform login modes survive), the
 * first non-empty array wins (a fresh dir's empty queue must not
 * erase the real one). History merges by (url, when), newest
 * first, capped at 200. A second run is a no-op (flag).
 * main.js's pin must stay before the first src require, or
 * src/tunnel.js reads state at load time and caches settings.json
 * under the then-current (wrong) folder again.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { mergeSettings, mergeHistories, runLegacyMigration, FLAG_KEY } = require('../src/legacyMigrate');

test('mergeSettings: first folder wins per leaf, objects recurse', () => {
  const live = { theme: 'dark', platformAccounts: { youtube: { mode: 'weblogin', browser: 'chrome' } } };
  const old = {
    theme: 'light', language: 'fa',
    platformAccounts: {
      youtube: { mode: 'off', browser: 'chrome' },
      instagram: { mode: 'weblogin', browser: 'chrome' },
    },
    vpnSeparation: 'auto',
  };
  const merged = mergeSettings(live, old);
  assert.equal(merged.theme, 'dark');
  assert.equal(merged.language, 'fa');
  assert.equal(merged.vpnSeparation, 'auto');
  // youtube keeps the live mode; instagram survives from the old folder.
  assert.equal(merged.platformAccounts.youtube.mode, 'weblogin');
  assert.equal(merged.platformAccounts.instagram.mode, 'weblogin');
});

test('mergeSettings: first non-empty array wins, null falls through', () => {
  assert.deepEqual(
    mergeSettings({ queueV3: [] }, { queueV3: [{ id: 'q1' }] }, { queueV3: [{ id: 'q2' }] }).queueV3,
    [{ id: 'q1' }],
  );
  assert.deepEqual(mergeSettings({ queueV3: [{ id: 'q0' }] }, { queueV3: [{ id: 'q1' }] }).queueV3, [{ id: 'q0' }]);
  assert.equal(mergeSettings({ a: null }, { a: 'x' }).a, 'x');
  assert.equal(mergeSettings({}, { a: 'x' }).a, 'x');
  assert.equal(mergeSettings({ a: false }, { a: true }).a, false);
});

test('mergeHistories: dedupes by url+when, newest first, capped at 200', () => {
  const live = [{ url: 'u1', when: 100, title: 'A' }];
  const old = [
    { url: 'u1', when: 100, title: 'A' },
    { url: 'u1', when: 50, title: 'A-old' },
    { url: 'u2', when: 200, title: 'B' },
  ];
  const merged = mergeHistories(live, old);
  assert.equal(merged.length, 3);
  assert.equal(merged[0].url, 'u2');
  assert.equal(merged[1].when, 100);
  assert.equal(merged[2].when, 50);
  const many = Array.from({ length: 250 }, (_, i) => ({ url: `u${i}`, when: i, title: `T${i}` }));
  assert.equal(mergeHistories([], many).length, 200);
  assert.equal(mergeHistories([], many)[0].when, 249);
  // A live entry survives the cap even when it is the oldest row.
  const kept = mergeHistories([{ url: 'u-live', when: 0, title: 'Live' }], many);
  assert.equal(kept.length, 200);
  assert.ok(kept.some((h) => h.url === 'u-live'), 'live entry kept');
  assert.equal(kept[kept.length - 1].url, 'u-live', 'live entry sorts last by age');
});

test('runLegacyMigration: merges legacy folders once, then skips', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kamand-legacy-'));
  try {
    const liveDir = path.join(root, 'live');
    fs.mkdirSync(liveDir, { recursive: true });
    const appData = path.join(root, 'appdata');
    const mkLegacy = (name, settings, history) => {
      const d = path.join(appData, name);
      fs.mkdirSync(d, { recursive: true });
      if (settings) fs.writeFileSync(path.join(d, 'settings.json'), JSON.stringify(settings), 'utf8');
      if (history) fs.writeFileSync(path.join(d, 'history.json'), JSON.stringify(history), 'utf8');
    };
    mkLegacy('Kamand',
      { platformAccounts: { youtube: { mode: 'weblogin' } }, queueV3: [] },
      [{ url: 'u-new', when: 300, title: 'New' }]);
    mkLegacy('Kemand',
      { platformAccounts: { instagram: { mode: 'weblogin' } }, vpnSeparation: 'auto', queueV3: [{ id: 'q1' }] },
      [{ url: 'u-old', when: 100, title: 'Old' }, { url: 'u-new', when: 300, title: 'New' }]);
    // A corrupt legacy file must not break the run.
    const badDir = path.join(appData, 'kamantube');
    fs.mkdirSync(badDir, { recursive: true });
    fs.writeFileSync(path.join(badDir, 'settings.json'), '{not json', 'utf8');
    fs.writeFileSync(path.join(badDir, 'history.json'), '[{broken', 'utf8');

    const liveSettings = { theme: 'dark', queueV3: [], platformAccounts: { youtube: { mode: 'off' } } };
    const liveHistory = [{ url: 'u-live', when: 200, title: 'Live' }];
    const state = {
      _d: { ...liveSettings },
      get(k) { return this._d[k]; },
      set(k, v) { this._d[k] = v; },
      data() { return this._d; },
    };
    const hist = {
      _a: liveHistory.slice(),
      get() { return this._a.slice(); },
      set(items) { this._a = items.slice(); },
    };
    const s1 = runLegacyMigration({ appDataDir: appData, liveDir, state, historyStore: hist });
    assert.equal(s1.skipped, false);
    assert.equal(s1.historyBefore, 1);
    assert.equal(s1.historyAfter, 3);
    assert.equal(state.get(FLAG_KEY), true);
    assert.equal(state.get('theme'), 'dark');
    assert.equal(state.get('vpnSeparation'), 'auto');
    // Legacy folders beat the live file: the pinned folder was
    // never live before v6.1.39, so the live 'off' must not win
    // over the legacy weblogin.
    assert.equal(state.get('platformAccounts').youtube.mode, 'weblogin');
    assert.equal(state.get('platformAccounts').instagram.mode, 'weblogin');
    assert.deepEqual(state.get('queueV3'), [{ id: 'q1' }]);
    assert.deepEqual(hist.get().map((h) => h.url), ['u-new', 'u-live', 'u-old']);
    // Second run: no-op.
    const s2 = runLegacyMigration({ appDataDir: appData, liveDir, state, historyStore: hist });
    assert.equal(s2.skipped, true);
    assert.equal(hist.get().length, 3);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('runLegacyMigration: missing args and missing folders skip safely', () => {
  assert.equal(runLegacyMigration({}).skipped, true);
  const st = { _d: {}, get(k) { return this._d[k]; }, set(k, v) { this._d[k] = v; }, data() { return this._d; } };
  const r = runLegacyMigration({ appDataDir: '/nonexistent', liveDir: '/nonexistent/live', state: st, historyStore: { get: () => [], set: () => {} } });
  assert.equal(r.skipped, false);
  assert.equal(r.historyBefore, 0);
  assert.equal(r.historyAfter, 0);
  assert.equal(st.get(FLAG_KEY), true);
});

test('main.js: the userData pin runs before the first src require', () => {
  const mainJs = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const pinAt = mainJs.indexOf("app.setPath('userData'");
  assert.ok(pinAt > -1, 'pin exists');
  const firstSrcRequire = mainJs.search(/require\('\.\/src\//);
  assert.ok(firstSrcRequire > -1, 'a src require exists');
  assert.ok(pinAt < firstSrcRequire, 'pin must precede the first src require, or tunnel.js caches state under the wrong folder');
});

'use strict';
/**
 * Round 25, settings hunt, defect 2: "reset all settings" never
 * logged anybody out. The settings file (platformAccounts,
 * scanLoginCreds, the encrypted igWebSession) was deleted while
 * the login sessions survived in their persistent partitions
 * and were rebuilt on the next boot. The reset handler now
 * clears every login partition through src/logout.js before
 * clearing the stored Instagram session - these tests pin that
 * module's behaviour with a fake Electron session object, plus
 * the handler wiring in main.js (which cannot run under plain
 * node: it requires Electron).
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const mainJs = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
const logout = require('../src/logout');
const weblogin = require('../src/weblogin');

/* A fake Electron session module: one cookie store per
 * partition, recording every removal and clearStorageData. */
function fakeSessionApi(partitionsWithCookies, failingPartitions = new Set()) {
  const stores = new Map();
  const removed = [];
  const cleared = [];
  for (const [partition, cookies] of Object.entries(partitionsWithCookies)) {
    stores.set(partition, {
      cookies: {
        get: async () => {
          if (failingPartitions.has(partition)) throw new Error('partition unreadable');
          return cookies.map((c) => ({ ...c }));
        },
        remove: async (url, name) => { removed.push({ partition, url, name }); },
      },
      clearStorageData: async (opts) => { cleared.push({ partition, storages: opts.storages }); },
    });
  }
  return {
    fromPartition: (partition) => {
      if (!stores.has(partition)) throw new Error(`no such partition ${partition}`);
      return stores.get(partition);
    },
    removed,
    cleared,
    partitionsSeen: () => [...stores.keys()],
  };
}

const SAMPLE_COOKIES = [
  { domain: '.instagram.com', path: '/', name: 'sessionid', value: 'abc' },
  { domain: 'www.instagram.com', path: '/', name: 'csrftoken', value: 'x' },
];

test('r25 reset-logout: the partition list covers IG, every weblogin platform and the page scan', () => {
  const parts = logout.loginPartitions();
  assert.equal(parts[0], 'persist:kaman-ig');
  for (const id of weblogin.PLATFORM_IDS) {
    assert.ok(parts.includes(`persist:kaman-${id}`), `missing ${id}`);
  }
  assert.ok(parts.includes('persist:pagescan'), 'page-scan partition missing');
  assert.equal(parts.length, 1 + weblogin.PLATFORM_IDS.length + 1, 'no extra partitions');
  assert.ok(!parts.includes('kaman-probe'), 'probe partition holds no login and stays out');
  assert.ok(!parts.includes('default'), 'default session holds no login and stays out');
});

test('r25 reset-logout: clearPartition removes every cookie and clears the login storage buckets', async () => {
  const api = fakeSessionApi({ 'persist:kaman-ig': SAMPLE_COOKIES });
  await logout.clearPartition(api, 'persist:kaman-ig');
  assert.deepEqual(api.removed, [
    { partition: 'persist:kaman-ig', url: 'https://instagram.com/', name: 'sessionid' },
    { partition: 'persist:kaman-ig', url: 'https://www.instagram.com/', name: 'csrftoken' },
  ], 'leading dot stripped, domain + path form the removal url');
  assert.deepEqual(api.cleared, [
    { partition: 'persist:kaman-ig', storages: ['localstorage', 'indexdb', 'serviceworkers'] },
  ]);
});

test('r25 reset-logout: clearAllLoginPartitions logs every partition out and survives a failing one', async () => {
  const perPartition = {};
  for (const p of logout.loginPartitions()) {
    perPartition[p] = [{ domain: '.example.com', path: '/', name: 'sess', value: '1' }];
  }
  const failing = new Set(['persist:kaman-tiktok']);
  const api = fakeSessionApi(perPartition, failing);
  await logout.clearAllLoginPartitions(api);
  const clearedPartitions = new Set(api.cleared.map((c) => c.partition));
  for (const p of logout.loginPartitions()) {
    if (p === 'persist:kaman-tiktok') continue;
    assert.ok(clearedPartitions.has(p), `${p} was not cleared`);
    assert.ok(api.removed.some((r) => r.partition === p), `${p} cookies were not removed`);
  }
  // The failing partition still gets its storage cleared (the
  // read failed, the wipe did not) - only its cookie removals
  // are missing, and the failure never stops the other
  // partitions.
  assert.ok(clearedPartitions.has('persist:kaman-tiktok'), 'failing partition still gets its storage cleared');
  assert.ok(!api.removed.some((r) => r.partition === 'persist:kaman-tiktok'), 'failing partition reports no cookie removals');
});

test('r25 reset-logout: clearAllLoginPartitions never throws, even with no session module', async () => {
  await logout.clearAllLoginPartitions(null);
  await logout.clearAllLoginPartitions({});
  await logout.clearAllLoginPartitions({ fromPartition: () => { throw new Error('no electron'); } });
});

test('r25 reset-logout: removeDerivedCookieFiles deletes only the .txt exports', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-logout-'));
  const cookieDir = path.join(dir, 'weblogin-cookies');
  fs.mkdirSync(cookieDir);
  for (const f of ['youtube.txt', 'tiktok.txt', 'pagescan.txt']) {
    fs.writeFileSync(path.join(cookieDir, f), 'stale', 'utf8');
  }
  fs.writeFileSync(path.join(cookieDir, 'keep.json'), '{}', 'utf8');
  logout.removeDerivedCookieFiles(dir);
  assert.deepEqual(fs.readdirSync(cookieDir), ['keep.json']);
  // Missing directory: no throw.
  logout.removeDerivedCookieFiles(path.join(os.tmpdir(), 'kt-logout-no-such-dir'));
});

test('r25 reset-logout: the reset handler clears the partitions, then the stored IG session, then the files', () => {
  assert.match(mainJs, /ipcMain\.handle\('settings:reset', async \(\) => \{/, 'handler is async so the clears are awaited');
  // Only the handler's own body: slice from its start to its
  // closing '});' line (the file is CRLF).
  const handlerStart = mainJs.indexOf("ipcMain.handle('settings:reset'");
  const handlerEnd = mainJs.indexOf('\r\n});', handlerStart);
  const handler = mainJs.slice(handlerStart, handlerEnd);
  const clearAt = handler.indexOf('clearAllLoginPartitions');
  const storeNullAt = handler.indexOf('igStoreSession(null)');
  const filesAt = handler.indexOf('removeDerivedCookieFiles');
  const stopAt = handler.indexOf('tunnel.stop()');
  assert.ok(clearAt > 0 && storeNullAt > 0 && filesAt > 0 && stopAt > 0, 'all four steps present in the handler');
  assert.ok(clearAt < storeNullAt, 'partitions are emptied BEFORE the stored session is cleared - a late login-window poll then finds nothing to rebuild from');
  assert.ok(storeNullAt < filesAt, 'stored session cleared before the derived files are dropped');
  assert.ok(filesAt < stopAt, 'files dropped before the tunnel stops');
  assert.match(handler, /igLoginWin\.close\(\)/, 'open IG login window is closed so its poll cannot re-capture');
  assert.match(handler, /wlWins\.values\(\)/, 'open weblogin windows are closed too');
  assert.match(handler, /igSessionEvent\(\{ loggedIn: false, challenge: false \}\)/, 'renderer is told IG is logged out');
  assert.match(handler, /wlSessionEvent\(\{ platform: id, loggedIn: false, challenge: false \}\)/, 'renderer is told every platform is logged out');
  assert.doesNotMatch(handler, /readdirSync\(dir\)/, 'the old inline file-only wipe is gone - the module owns it now');
});

test('r25 reset-logout: the per-platform logouts are untouched - reset only adds to them', () => {
  assert.match(mainJs, /ipcMain\.handle\('ig:logout'/);
  assert.match(mainJs, /ipcMain\.handle\('wl:logout'/);
  assert.match(mainJs, /require\('\.\/src\/logout'\)/);
});

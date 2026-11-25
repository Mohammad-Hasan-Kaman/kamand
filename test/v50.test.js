'use strict';
/**
 * v5.0 fix-round tests.
 *
 * The centrepiece is new: main.js is loaded for real, with the
 * 'electron' module stubbed, and its handlers are FIRED - the
 * before-quit handler (whose stale clipTimer reference threw on
 * every quit in v4.10 while the shape pins stayed green) and the
 * page:scan / page:scan-cancel pair. Source pins alone could not
 * catch that class of bug; these can.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const mainJs = read('main.js');
const appJs = read('renderer/app.js');
const indexHtml = read('renderer/index.html');
const preloadJs = read('preload.js');
const i18n = require('../src/i18n');

/* ------------------------------------------- stubbed main load -- */

/** Load main.js with a stubbed electron module. `sessionFetch`
 * becomes the scan session's fetch. Returns the captured IPC
 * handlers, app event handlers and setPath calls. */
function loadMain(sessionFetch) {
  const handlers = {};
  const appEvents = {};
  const setPathCalls = [];
  const fakeSession = {
    setProxy: () => Promise.resolve(),
    fetch: sessionFetch || (async () => { throw new Error('no fetch stubbed'); }),
    cookies: { get: async () => [] },
  };
  class FakeWindow {
    constructor() {
      this.webContents = {
        setUserAgent() {},
        getURL: () => 'https://site.example/page',
        executeJavaScript: async () => '',
      };
    }
    loadURL() { return Promise.resolve(); }
    isDestroyed() { return false; }
    destroy() {}
    on() {}
    once() {}
    focus() {}
  }
  const electronStub = {
    app: {
      requestSingleInstanceLock: () => true,
      on: (ev, cb) => { appEvents[ev] = cb; },
      whenReady: () => new Promise(() => {}), // startup never runs
      getPath: (n) => '/fake/' + n,
      setPath: (n, p) => { setPathCalls.push([n, p]); },
      commandLine: { hasSwitch: () => false },
      quit() {},
      isReady: () => false,
    },
    BrowserWindow: FakeWindow,
    ipcMain: { handle: (ch, fn) => { handlers[ch] = fn; }, on() {} },
    shell: {},
    dialog: {},
    nativeImage: { createFromPath: () => ({}) },
    session: { fromPartition: () => fakeSession },
  };
  const origLoad = Module._load;
  Module._load = function (request, ...rest) {
    if (request === 'electron') return electronStub;
    return origLoad.call(this, request, ...rest);
  };
  try {
    const mainPath = require.resolve(path.join(ROOT, 'main.js'));
    delete require.cache[mainPath];
    require(mainPath);
  } finally {
    Module._load = origLoad;
  }
  return { handlers, appEvents, setPathCalls };
}

/* ------------------------------------------------------ P0-2 ---- */

test('v50 quit: the before-quit handler runs to completion (runtime, stubbed Electron)', () => {
  const { appEvents } = loadMain();
  assert.equal(typeof appEvents['before-quit'], 'function', 'the handler is registered');
  // In v4.10 this threw ReferenceError on the removed clipboard
  // watcher's timer and the cleanup below it never ran.
  assert.doesNotThrow(() => appEvents['before-quit'](),
    'quitting must not throw before the engine/tunnel cleanup');
  assert.doesNotThrow(() => appEvents['before-quit'](),
    'a second before-quit is a guarded no-op');
});

test('v50 quit: no stale clipboard-watcher identifier remains in main.js', () => {
  assert.ok(!/clipTimer/.test(mainJs),
    'the watcher is gone by design; its timer must not be referenced anywhere');
});

/* ------------------------------------------------------ P0-1 ---- */

test('v50 scan: a second concurrent scan is refused, and cancel settles the first', async () => {
  const hangingFetch = (url, opts) => new Promise((_, reject) => {
    const sig = opts && opts.signal;
    if (!sig) return; // never settles: the wedge this round kills
    if (sig.aborted) { reject(new Error('AbortError')); return; }
    sig.addEventListener('abort', () => reject(new Error('AbortError')), { once: true });
  });
  const { handlers } = loadMain(hangingFetch);
  const scan = handlers['page:scan'];
  const cancel = handlers['page:scan-cancel'];
  assert.equal(typeof scan, 'function');
  assert.equal(typeof cancel, 'function', 'the cancel handler exists');

  const first = scan(null, 'https://site.example/page', '');
  first.catch(() => {}); // observed below; silence the interim warning
  await new Promise((r) => setTimeout(r, 50));
  await assert.rejects(
    scan(null, 'https://site.example/page', ''),
    /scan-busy/,
    'a concurrent scan is refused instead of racing the first');
  await cancel(null);
  await assert.rejects(first, /scan-cancelled/,
    'the cancelled scan settles as cancelled, promptly');
});

test('v50 scan: a page that only links to its login page offers the login (runtime)', async () => {
  const html = '<html><head><title>Academy</title></head><body>'
    + '<a href="/login/index.php">Log in</a></body></html>';
  const okFetch = async (url) => ({
    ok: true, url,
    headers: { get: (h) => (/content-type/i.test(h) ? 'text/html' : null) },
    text: async () => html,
  });
  const { handlers } = loadMain(okFetch);
  const r = await handlers['page:scan'](null, 'https://site.example/page', '');
  assert.deepEqual(r.items, []);
  assert.equal(r.needsLogin, true,
    'no files + a same-host login link means the login offer, not "no files here"');
});

test('v50 scan: every wait in the scan path is bounded (source pins)', () => {
  assert.match(mainJs, /function raceTimeout\(/, 'the timeout-race helper exists');
  assert.ok((mainJs.match(/raceTimeout\(\s*\n?\s*w\.webContents\.executeJavaScript/g) || []).length >= 1
    || /raceTimeout\([\s\S]{0,120}?executeJavaScript/.test(mainJs),
    'the render script calls are raced');
  assert.match(mainJs, /Math\.min\(10000, left\(\)\)/, 'script calls cap at ~10 s of remaining budget');
  assert.match(mainJs, /const attemptDeadline = \(i === modes\.length - 1\)/,
    'the last attempt may spend the whole remaining budget (v6.1.0: the flat ~60 s cap starved the follow phase of single-mode scans)');
  assert.match(mainJs, /Math\.min\(Date\.now\(\) \+ 60000, overallDeadline\)/,
    'an attempt with a sibling coming keeps the ~60 s cap (v5.0.1)');
  assert.match(mainJs, /const deadline = attemptDeadline \|\| Infinity;/,
    'attemptScan runs on the deadline its caller hands in');
  assert.match(mainJs, /ipcMain\.handle\('page:scan-cancel'/, 'the cancel handler is registered');
  assert.match(mainJs, /if \(scanCtl\) throw new Error\('scan-busy'\)/, 'the concurrency guard is in the handler');
});

test('v50 scan UX: the renderer guards, disables, clocks and cancels (source pins)', () => {
  assert.match(appJs, /if \(scanBusy\) return;/, 'runScan refuses to start a second scan');
  assert.match(appJs, /qs\('#scan-go'\)\.disabled = on;/, 'the scan button disables while scanning');
  assert.match(appJs, /qs\('#scan-url'\)\.disabled = on;/, 'the URL field disables while scanning');
  assert.match(appJs, /scanElapsedText/, 'an elapsed clock ticks while scanning');
  assert.match(appJs, /await K\.scanCancel\(\)/, 'the cancel button reaches the main process');
  assert.match(preloadJs, /scanCancel: \(\) => ipcRenderer\.invoke\('page:scan-cancel'\)/,
    'the bridge exposes the cancel');
  assert.match(indexHtml, /id="scan-cancel"/, 'the cancel button exists');
  assert.match(indexHtml, /id="scan-elapsed"/, 'the elapsed readout exists');
});

/* ------------------------------------------------------- P1 ----- */

test('v50 hints: bot-check and login hints point at the in-app login, in every language', () => {
  const settingsWord = /Settings|تنظیمات|Einstellungen|الإعدادات|Ajustes|Настройки|设置/;
  for (const lang of i18n.langs) {
    const d = i18n.getI18n(lang);
    assert.ok(!settingsWord.test(d.botCheckHint), `${lang}.botCheckHint names no Settings screen`);
    assert.ok(!settingsWord.test(d.loginNeededHint), `${lang}.loginNeededHint names no Settings screen`);
    assert.ok(!/Sign in with your browser|ورود با مرورگر خودتان/.test(d.botCheckHint),
      `${lang}.botCheckHint no longer names the removed browser-session option`);
  }
});

test('v50 downloads: the session fetch has an overall progress deadline (source pins)', () => {
  assert.match(mainJs, /floorWindowBytes < 8192/, 'a rolling byte-rate floor aborts a trickle');
  assert.match(mainJs, /setTimeout\(onAbort, 6 \* 3600 \* 1000\)/, 'a hard overall cap backs it up');
  // v6.0.0: the status classification moved into the pure
  // pagescan.webFileShouldRetry (unit-tested there); the rule
  // is unchanged - only transient HTTP statuses earn the
  // session retry; permanent ones fail at once.
  const pagescanJs = read('src/pagescan.js');
  assert.match(pagescanJs, /status === 408 \|\| status === 429 \|\| status >= 500/,
    'only transient HTTP statuses earn the session retry; permanent ones fail at once');
  assert.match(mainJs, /pagescan\.runResumable\(/,
    'the session download runs the resumable loop');
});

test('v50 downloads: a failed rename maps to a plain-language hint (source pins)', () => {
  assert.match(appJs, /\/\^rename-failed\/\.test\(em\)\) return T\.renameFailedHint/,
    'the queue error line translates the engine token');
  for (const lang of i18n.langs) {
    assert.ok(i18n.getI18n(lang).renameFailedHint, `renameFailedHint present in ${lang}`);
    assert.ok(i18n.getI18n(lang).scanCancelBtn, `scanCancelBtn present in ${lang}`);
    assert.ok(i18n.getI18n(lang).scanCancelled, `scanCancelled present in ${lang}`);
  }
});

/* ------------------------------------------------------- P2 ----- */

test('v50 i18n: the removed account UI\'s strings are pruned in every language', () => {
  const pruned = [
    'cookiesTitle', 'cookiesOff', 'cookiesNote',
    'secAccount', 'accountNote', 'accountOff', 'accountBrowserOpt',
    'accountFileOpt', 'accountFilePick', 'accountFileNone', 'accountFileHint',
    'accountWebLogin', 'accountFileAdv', 'acctInherit', 'acctForPlatform',
    'connNormal', 'connAccount', 'connAdvanced', 'connSecure', 'connDirect', 'connDetails',
  ];
  for (const lang of i18n.langs) {
    const d = i18n.getI18n(lang);
    for (const k of pruned) assert.ok(!(k in d), `${k} pruned in ${lang}`);
    assert.ok(d.connTitle, `connTitle stays in ${lang} (the site pages' card uses it)`);
  }
});

test('v50 home: the connection line lives on Home too (P2)', () => {
  assert.match(indexHtml, /id="home-conn-state"/, 'Home carries the quiet status line');
  assert.match(appJs, /qs\('#home-conn-state'\)/, 'the connection painter fills it');
});

/* ---------------------------------------------------- rename ---- */

test('v50 rename: Kemand is the display name; the data folder keeps its name', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.match(pkg.version, /^6\.1\.\d+$/, 'the 6.1.x line (v6.0.0 was a major bump at the owner\'s order; v6.1.0 is its fix-and-feature successor; patch bumps do not re-pin this test)');
  assert.equal(pkg.productName, 'Kemand', 'the display name changed');
  assert.equal(pkg.build.productName, 'Kemand');
  assert.equal(pkg.name, 'kamantube', 'the package name did NOT change');
  assert.equal(pkg.author, 'MohammadHasan Kaman', 'no leading space');
  assert.ok(!('dist:portable' in pkg.scripts), 'installer-only releases: the portable script is gone');
  assert.ok(!/—/.test(pkg.description), 'no em dash in the description');

  // Electron derives the default userData folder from
  // productName; main.js must pin the legacy folder BEFORE the
  // single-instance lock, or settings and logins would strand.
  const pinAt = mainJs.indexOf("app.setPath('userData'");
  assert.ok(pinAt > -1, 'main.js pins the userData folder');
  assert.match(mainJs.slice(pinAt, pinAt + 120), /'KamanTube'/, 'the pinned folder is the legacy one');
  assert.ok(pinAt < mainJs.indexOf('requestSingleInstanceLock'),
    'the pin lands before the single-instance lock');

  const { setPathCalls } = loadMain();
  assert.deepEqual(setPathCalls, [['userData', path.join('/fake/appData', 'KamanTube')]],
    'at runtime the pin resolves to the legacy folder under appData');

  assert.equal(i18n.getI18n('fa').appName, 'کمند');
  assert.equal(i18n.getI18n('en').appName, 'Kemand');
  assert.match(indexHtml, /<title>Kemand<\/title>/);
  assert.match(indexHtml, /data-i18n="appName"/, 'the brand and About names follow the language');
  assert.ok(!/KamanTube/.test(indexHtml), 'no old brand text remains in the renderer shell');
});

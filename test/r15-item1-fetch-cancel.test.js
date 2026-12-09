'use strict';
/**
 * Round 15, item 1 tests (v6.1.15): cancelling the detail-page
 * check ends the engine call and paints a cancelled state.
 *
 * Round 14 left the cancel half-done: the renderer's detail
 * button only left the page (go(detailFrom)) while the status
 * line kept its frozen "fetching info" text and stopped clock
 * with no cancelled state anywhere, and the in-flight K.info
 * kept running in the main process for up to 180 s with no way
 * to stop it - there was no cancel IPC for info at all, only
 * for download jobs. Now the button stays on the detail page
 * and paints the new fetchCancelled state (all seven languages,
 * distinct from scanCancelled and statusCanceled), stops the
 * clock, clears the skeleton, and stops the engine call through
 * yt:info-cancel -> YtdlpService.cancelInfo, which aborts the
 * rotation's _exec calls (and the playlist probe's). A later
 * check builds fresh controllers, so it is unaffected.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { YtdlpService } = require('../src/yt');
const i18n = require('../src/i18n');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const app = read('renderer/app.js');
const main = read('main.js');
const preload = read('preload.js');
const ytSrc = read('src/yt.js');

const TIKTOK = 'https://www.tiktok.com/@someone/video/1234567890123456789';

// A stand-in yt-dlp that hangs: the check it serves only ends
// when the process is aborted (or its own 90 s timeout kills
// it), so a cancel that works must surface in ~1 s, not ~90 s.
function installHangingFake(vendorDir) {
  const dir = path.join(vendorDir, 'yt-dlp');
  fs.mkdirSync(dir, { recursive: true });
  const fake = path.join(dir, 'yt-dlp.exe');
  fs.writeFileSync(fake, '#!/bin/sh\nsleep 30\n', { mode: 0o755 });
  return fake;
}

// A stand-in yt-dlp that answers at once with one video shape.
function installAnsweringFake(vendorDir) {
  const dir = path.join(vendorDir, 'yt-dlp');
  fs.mkdirSync(dir, { recursive: true });
  const fake = path.join(dir, 'yt-dlp.exe');
  const json = JSON.stringify({
    id: '1234567890123456789', title: 'tiktok clip',
    webpage_url: TIKTOK,
    formats: [{ format_id: '18', ext: 'mp4', vcodec: 'avc1', height: 360 }],
  });
  fs.writeFileSync(fake, '#!/bin/sh\n'
    + `printf '%s\\n' ${JSON.stringify(json)}\n`, { mode: 0o755 });
  return fake;
}

test('r15 item 1: cancelInfo aborts a hanging info() at once', async () => {
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r15-cancel-'));
  try {
    installHangingFake(vendor);
    const svc = new YtdlpService(vendor, { jsRuntime: '' });
    const t0 = Date.now();
    const p = svc.info(TIKTOK, '');
    setTimeout(() => svc.cancelInfo(), 500);
    await assert.rejects(p, (e) => e.message === 'info-cancelled');
    assert.ok(Date.now() - t0 < 10000,
      `cancel ended the check in ${Date.now() - t0} ms, not after its 90 s timeout`);
  } finally { fs.rmSync(vendor, { recursive: true, force: true }); }
});

test('r15 item 1: cancelInfo aborts a hanging playlist() at once', async () => {
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r15-cancel-'));
  try {
    installHangingFake(vendor);
    const svc = new YtdlpService(vendor, { jsRuntime: '' });
    const t0 = Date.now();
    const p = svc.playlist(TIKTOK, '');
    setTimeout(() => svc.cancelInfo(), 500);
    await assert.rejects(p, (e) => e.message === 'info-cancelled');
    assert.ok(Date.now() - t0 < 10000,
      `cancel ended the playlist probe in ${Date.now() - t0} ms`);
  } finally { fs.rmSync(vendor, { recursive: true, force: true }); }
});

test('r15 item 1: a fresh check works after a cancel', async () => {
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r15-cancel-'));
  try {
    installHangingFake(vendor);
    const svc = new YtdlpService(vendor, { jsRuntime: '' });
    const p = svc.info(TIKTOK, '');
    setTimeout(() => svc.cancelInfo(), 300);
    await assert.rejects(p, (e) => e.message === 'info-cancelled');
    installAnsweringFake(vendor);
    const shape = await svc.info(TIKTOK, '');
    assert.equal(shape.type, 'video', 'the next check runs normally');
    assert.equal(shape.title, 'tiktok clip');
  } finally { fs.rmSync(vendor, { recursive: true, force: true }); }
});

test('r15 item 1: the engine exposes cancelInfo and aborts via _exec signals', () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  assert.equal(typeof svc.cancelInfo, 'function', 'cancelInfo exists');
  assert.ok(svc._infoCtls instanceof Set, 'a controller registry exists');
  svc.cancelInfo(); // nothing in flight: a no-op, never an error
  assert.ok(ytSrc.includes("err.code === 'ABORT_ERR'"),
    '_exec names an abort as info-cancelled');
  assert.ok(ytSrc.includes('cancelInfo()'),
    'the service carries the cancel entry point');
});

test('r15 item 1: main stops the second route on a cancel and offers the IPC', () => {
  assert.ok(main.includes("if (/info-timeout|info-cancelled/.test(String(e && e.message || ''))) throw e;"),
    'withRouteFallback spends no second budget on a cancelled check');
  assert.ok(main.includes("ipcMain.handle('yt:info-cancel'"),
    'the main process offers yt:info-cancel');
  assert.ok(main.includes('yt.cancelInfo()'), 'the handler calls cancelInfo');
  assert.ok(preload.includes("infoCancel: () => ipcRenderer.invoke('yt:info-cancel')"),
    'the preload bridge exposes K.infoCancel');
});

test('r15 item 1: the detail cancel paints a cancelled state and stops the engine', () => {
  assert.ok(app.includes('status.textContent = T.fetchCancelled'),
    'the cancel handler paints the cancelled state on the detail page');
  assert.ok(app.includes('K.infoCancel().catch'),
    'the cancel handler stops the engine call');
  assert.ok(!app.includes("qs('#detail-elapsed')"),
    'no separate elapsed element is touched on cancel - the clock lives in the status line now (r25)');
  assert.ok(app.includes("qs('#detail-preview').innerHTML = '';"),
    'the skeleton is cleared on cancel');
  assert.ok(!/qs\('#detail-cancel'\)\.addEventListener\('click', \(\) => \{\n\s+fetchSeq\+\+;\n\s+setFetchRunningUi\(false\);\n\s+go\(detailFrom\);\n\}\);/.test(app),
    'the old leave-the-page-only handler is gone');
});

test('r15 item 1: a cancelled probe is terminal and maps to the cancelled text', () => {
  assert.ok(app.includes('info-timeout|info-cancelled|Sign in to confirm'),
    'a cancelled info probe does not fall through to the playlist probe');
  assert.ok(app.includes("/info-timeout|info-cancelled/.test(String(e.message || e))"),
    'a cancelled playlist probe is terminal too');
  assert.ok(app.includes("if (/info-cancelled/.test(m)) return T.fetchCancelled || m;"),
    'friendlyError maps the cancel to its own message');
  // Round 16, item 1a: the regex-gated branch is gone - the
  // empty-info branch now shows the kept error through
  // friendlyError for every error, and friendlyError maps the
  // cancel to the cancelled text, so a cancelled fetch still
  // reads cancelled, never fetch-failed.
  // Round 23, N27: the kept error now goes through timeoutText,
  // which falls back to friendlyError for every error except a
  // direct-route timeout (there it names the route and the fix).
  assert.ok(app.includes('status.textContent = lastInfoErr\n        ? timeoutText(lastInfoErr) : T.fetchFailed;'),
    'an empty result after a cancel shows the cancelled text, not fetch-failed');
});

test('r15 item 1: fetchCancelled exists in every language and differs from the neighbours', () => {
  for (const lang of i18n.langs) {
    const dict = i18n.getI18n(lang);
    assert.equal(typeof dict.fetchCancelled, 'string', `${lang}.fetchCancelled missing`);
    assert.ok(dict.fetchCancelled.trim().length > 0, `${lang}.fetchCancelled empty`);
    assert.notEqual(dict.fetchCancelled, dict.fetchFailed,
      `${lang}: cancelled text must differ from fetch-failed`);
    assert.notEqual(dict.fetchCancelled, dict.scanCancelled,
      `${lang}: cancelled text must differ from the scan-cancelled text`);
    assert.notEqual(dict.fetchCancelled, dict.statusCanceled,
      `${lang}: cancelled text must differ from the queue-row cancelled text`);
    assert.notEqual(dict.fetchCancelled, dict.infoTimeout,
      `${lang}: cancelled text must differ from the timeout text`);
  }
  assert.equal(i18n.getI18n('fa').fetchCancelled, 'دریافت اطلاعات لغو شد.');
  assert.equal(i18n.getI18n('en').fetchCancelled, 'Fetching info cancelled.');
});

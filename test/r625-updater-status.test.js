'use strict';
// Kamand 6.2.5: updater status must be live and final.
// Owner report 2026-12-13: clicking update disabled the button with
// no visible progress (looked finished), tab-switching revealed the
// install stages, and after the install the update button came back
// until a manual re-check. Causes: the click handler's row text was
// wiped by the async re-render, progress lived only in the DOM, and
// the stored check kept updateAvailable=true after a successful swap.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const { CoreUpdater } = require('../src/updater');

const MZ = Buffer.concat([Buffer.from([0x4d, 0x5a]), Buffer.alloc(2000, 0x41)]);

function memStore() {
  const m = new Map();
  return { get: (k) => (m.has(k) ? m.get(k) : null), set: (k, v) => { m.set(k, v); } };
}

function makeStub(hooks) {
  const run = async (cmd, args) => {
    const argv = args.join(' ');
    if (String(cmd).includes('curl') && argv.includes('api.github.com')) {
      const body = JSON.stringify({
        tag_name: hooks.apiTag,
        assets: [{ name: 'yt-dlp.exe', size: 100, browser_download_url: 'https://example.invalid/yt-dlp.exe' }],
      });
      return { code: 0, stdout: `HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n${body}`, stderr: '' };
    }
    if (String(cmd).includes('curl') && args.includes('-o')) {
      const dest = args[args.indexOf('-o') + 1];
      const url = args[args.length - 1];
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, url.includes('SHA2-256SUMS') ? hooks.sumsContent : hooks.downloadContent);
      return { code: 0, stdout: '', stderr: '' };
    }
    const base = path.basename(String(cmd));
    if (hooks.versions && hooks.versions[base] !== undefined) {
      return { code: 0, stdout: hooks.versions[base], stderr: '' };
    }
    return { code: 0, stdout: '', stderr: '' };
  };
  return { run };
}

test('successful update marks the stored check up-to-date at once', async () => {
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'upd625-vendor-'));
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'upd625-userdata-'));
  const oldBin = Buffer.concat([MZ, Buffer.from('OLD-YTDLP')]);
  fs.mkdirSync(path.join(vendor, 'yt-dlp'), { recursive: true });
  fs.writeFileSync(path.join(vendor, 'yt-dlp/yt-dlp.exe'), oldBin);
  const manifest = {
    appVersion: '6.2.5', generatedBy: 'test', fetchedAt: new Date().toISOString(),
    engines: [{ name: 'yt-dlp', repo: 'yt-dlp/yt-dlp', tag: '2026.12.06', asset: 'yt-dlp.exe', url: 'https://example.invalid/old', files: [{ path: 'yt-dlp/yt-dlp.exe', sha256: crypto.createHash('sha256').update(oldBin).digest('hex') }] }],
  };
  fs.writeFileSync(path.join(vendor, 'vendor-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  const newBin = Buffer.concat([MZ, Buffer.from('NEW-YTDLP-2027')]);
  const newHash = crypto.createHash('sha256').update(newBin).digest('hex');
  const { run } = makeStub({
    apiTag: '2027.01.01',
    downloadContent: newBin,
    sumsContent: `${newHash}  yt-dlp.exe\n`,
    versions: { 'yt-dlp.exe': '2026.12.06\n' },
  });
  const store = memStore();
  const phases = [];
  const up = new CoreUpdater({
    vendorDir: vendor, userDataDir: userData, run, store,
    onProgress: (ev) => phases.push(ev.phase),
  });
  up.healthCheck = async () => true;
  const res = await up.update('yt-dlp');
  assert.equal(res.changed, true);
  // The stored check the Settings card renders from: no update is
  // offered again for the engine that was just installed.
  const last = JSON.parse(store.get('updaterLastCheck'));
  const row = last.engines.find((r) => r.id === 'yt-dlp');
  assert.equal(row.updateAvailable, false);
  assert.equal(row.currentTag, '2027.01.01');
  assert.equal(row.latestTag, '2027.01.01');
  assert.deepEqual(phases, ['checking', 'downloading', 'verifying', 'backing-up', 'swapping', 'health', 'done']);
  fs.rmSync(vendor, { recursive: true, force: true });
  fs.rmSync(userData, { recursive: true, force: true });
});

test('_markUpToDate is a safe no-op without a stored check', () => {
  const up = new CoreUpdater({ vendorDir: '/nonexistent', userDataDir: '/nonexistent', store: memStore() });
  up._markUpToDate('yt-dlp', '2027.01.01');
  assert.equal(up.getStatus().lastCheck, null);
});

test('renderer: live progress state is painted by every render', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8');
  // Progress events land in persistent state, not only in the DOM.
  assert.match(src, /updaterProgress\[ev\.engine\] = \{ phase: ev\.phase/);
  // Every row render paints the live phase (tab switch / re-render
  // shows the same state instead of a blank row).
  assert.match(src, /const progText = prog \? updPhaseText\(prog\.phase, prog\.detail\) : '';/);
  assert.match(src, /upd-row-status">\$\{progText\}/);
  // Clicking update shows the checking phase immediately, before the
  // async refresh re-renders the rows.
  assert.match(src, /updaterProgress\[b\.dataset\.updId\] = \{ phase: 'checking', detail: '' \};/);
  assert.match(src, /rowNow\.textContent = updPhaseText\('checking', ''\);/);
  // A stale stored check cannot offer an update for the version that
  // is already installed.
  assert.match(src, /normTag\(e\.version\) === normTag\(l\.latestTag\)/);
});

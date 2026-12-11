'use strict';
// Kamand 6.1.43: core updater unit tests (VM suite, node --test).
// The updater module is Electron-free; the PC-only parts (real curl,
// real binaries, PowerShell unzip, the tunnel) are injected fakes here.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const {
  CoreUpdater, ENGINES, engineById, parseChecksumFile,
  parseVersionOutput, pickAsset, compareVersions,
} = require('../src/updater');

function tmpdir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function memStore() {
  const m = new Map();
  return { get: (k) => (m.has(k) ? m.get(k) : null), set: (k, v) => { m.set(k, v); } };
}

const MZ = Buffer.concat([Buffer.from([0x4d, 0x5a]), Buffer.alloc(2000, 0x41)]);

test('parseChecksumFile: space, star, bare-hash and CRLF forms', () => {
  assert.equal(parseChecksumFile('abc123  yt-dlp.exe\n', 'yt-dlp.exe'), 'abc123');
  assert.equal(parseChecksumFile('ABC123 *yt-dlp.exe\r\n', 'yt-dlp.exe'), 'abc123');
  assert.equal(parseChecksumFile('0123456789abcdef'.repeat(4) + '\n', null), '0123456789abcdef'.repeat(4).toLowerCase());
  assert.equal(parseChecksumFile('deadbeef  other.exe\n', 'yt-dlp.exe'), null);
  assert.equal(parseChecksumFile('', 'yt-dlp.exe'), null);
});

test('pickAsset: exact name, versioned pattern, missing', () => {
  const rel = { tag_name: '9.1', assets: [
    { name: 'ffmpeg-9.1-essentials_build.zip', size: 10, browser_download_url: 'https://example.invalid/ff.zip' },
    { name: 'ffmpeg-9.1-full_build.zip', size: 11, browser_download_url: 'https://example.invalid/full.zip' },
  ] };
  const ff = engineById('ffmpeg');
  assert.equal(pickAsset(rel, ff).name, 'ffmpeg-9.1-essentials_build.zip');
  const ydl = engineById('yt-dlp');
  assert.equal(pickAsset(rel, ydl), null);
  assert.equal(pickAsset({ tag_name: 'x', assets: [] }, ydl), null);
});

test('parseVersionOutput: all four engines + garbage', () => {
  assert.equal(parseVersionOutput(engineById('yt-dlp'), '2026.12.06\n'), '2026.12.06');
  assert.equal(parseVersionOutput(engineById('aether'), 'aether 2.4.0\n'), '2.4.0');
  assert.equal(parseVersionOutput(engineById('ffmpeg'), 'ffmpeg version 9.1-essentials_build-www.gyan.dev Copyright (c) 2000-2026 the FFmpeg developers\n'), '9.1');
  assert.equal(parseVersionOutput(engineById('aria2'), 'aria2 version 1.37.0\nCopyright (C) 2006, 2019 Tatsuhiro Tsujikawa\n'), '1.37.0');
  assert.equal(parseVersionOutput(engineById('yt-dlp'), 'hello\n'), null);
  assert.equal(parseVersionOutput(engineById('yt-dlp'), ''), null);
});

test('compareVersions: dates, v-prefix, release-prefix', () => {
  assert.equal(compareVersions('2026.12.06', '2026.11.23'), 1);
  assert.equal(compareVersions('2026.12.06', '2026.12.06'), 0);
  assert.equal(compareVersions('v2.4.0', 'v2.3.1'), 1);
  assert.equal(compareVersions('release-1.37.0', 'release-1.36.0'), 1);
  assert.equal(compareVersions('9.1', '9.0'), 1);
  assert.equal(compareVersions('9.1', '10.0'), -1);
});

test('tagFromVersion: per-engine mapping', () => {
  assert.equal(engineById('yt-dlp').tagFromVersion('2026.12.06'), '2026.12.06');
  assert.equal(engineById('aether').tagFromVersion('2.4.0'), 'v2.4.0');
  assert.equal(engineById('ffmpeg').tagFromVersion('9.1'), '9.1');
  assert.equal(engineById('aria2').tagFromVersion('1.37.0'), 'release-1.37.0');
});

test('ENGINES: four engines, all with a repo and a health test', () => {
  assert.equal(ENGINES.length, 4);
  for (const e of ENGINES) {
    assert.ok(e.repo.includes('/'), e.id);
    assert.ok(e.files.length >= 1, e.id);
    assert.ok(['ytdlp', 'aether', 'ffmpeg', 'aria2'].includes(e.health), e.id);
  }
});

// --- flow tests with a fake runner ---------------------------------------
// The stub answers by argv: GitHub API JSON, curl -o file writes, and
// version commands by binary basename. `hooks` lets each test steer it.
function makeStub(hooks) {
  const calls = [];
  const run = async (cmd, args, opts) => {
    calls.push({ cmd, args });
    const argv = args.join(' ');
    if (hooks && hooks.onCall) {
      const r = await hooks.onCall(cmd, args, opts);
      if (r) return r;
    }
    if (String(cmd).includes('curl') && argv.includes('api.github.com')) {
      const repo = (hooks && hooks.apiRepo) || '';
      const tag = (hooks && hooks.apiTag) || '2026.12.06';
      const assets = (hooks && hooks.apiAssets) || [{ name: 'yt-dlp.exe', size: 100, browser_download_url: 'https://example.invalid/yt-dlp.exe' }];
      void repo;
      const body = JSON.stringify({ tag_name: tag, assets });
      return { code: 0, stdout: `HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n${body}`, stderr: '' };
    }
    if (String(cmd).includes('curl') && args.includes('-o')) {
      const dest = args[args.indexOf('-o') + 1];
      const url = args[args.length - 1];
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      if (url.includes('SHA2-256SUMS') && hooks && hooks.sumsContent !== undefined) {
        fs.writeFileSync(dest, hooks.sumsContent);
      } else if (hooks && hooks.downloadContent !== undefined) {
        fs.writeFileSync(dest, hooks.downloadContent);
      } else {
        fs.writeFileSync(dest, 'downloaded-bytes');
      }
      return { code: 0, stdout: '', stderr: '' };
    }
    const base = path.basename(String(cmd));
    if (hooks && hooks.versions && hooks.versions[base] !== undefined) {
      return { code: 0, stdout: hooks.versions[base], stderr: '' };
    }
    return { code: 0, stdout: '', stderr: '' };
  };
  return { run, calls };
}

function makeVendor(files) {
  // files: { 'yt-dlp/yt-dlp.exe': Buffer|string, ... } + manifest tag map.
  const vendor = tmpdir('upd-vendor-');
  const userData = tmpdir('upd-userdata-');
  const manifest = { appVersion: '6.1.43', generatedBy: 'test', fetchedAt: new Date().toISOString(), engines: [] };
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(vendor, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
  return { vendor, userData, manifest };
}

function writeManifest(vendor, manifest) {
  fs.writeFileSync(path.join(vendor, 'vendor-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
}

test('update yt-dlp: sha256-verified swap, backup, manifest', async () => {
  const { vendor, userData, manifest } = makeVendor({ 'yt-dlp/yt-dlp.exe': Buffer.concat([MZ, Buffer.from('OLD-YTDLP')]) });
  manifest.engines.push({ name: 'yt-dlp', repo: 'yt-dlp/yt-dlp', tag: '2026.12.06', asset: 'yt-dlp.exe', url: 'https://example.invalid/old', files: [{ path: 'yt-dlp/yt-dlp.exe', sha256: crypto.createHash('sha256').update(Buffer.concat([MZ, Buffer.from('OLD-YTDLP')])).digest('hex') }] });
  writeManifest(vendor, manifest);
  const newBin = Buffer.concat([MZ, Buffer.from('NEW-YTDLP-2027')]);
  const newHash = crypto.createHash('sha256').update(newBin).digest('hex');
  const { run } = makeStub({
    apiTag: '2027.01.01',
    downloadContent: newBin,
    sumsContent: `${newHash}  yt-dlp.exe\n`,
    versions: { 'yt-dlp.exe': '2026.12.06\n' },
  });
  const store = memStore();
  const dialogs = [];
  const up = new CoreUpdater({
    vendorDir: vendor, userDataDir: userData, run, store,
    showDisruptionDialog: async () => { dialogs.push(1); },
  });
  up.healthCheck = async () => true; // canary covered by the live probe
  const res = await up.update('yt-dlp');
  assert.equal(res.ok, true);
  assert.equal(res.changed, true);
  assert.equal(res.from, '2026.12.06');
  assert.equal(res.to, '2027.01.01');
  assert.equal(res.verification, 'sha256');
  assert.deepEqual(fs.readFileSync(path.join(vendor, 'yt-dlp/yt-dlp.exe')), newBin);
  const backupRoot = path.join(userData, 'vendor-backup');
  const backups = fs.readdirSync(backupRoot);
  assert.equal(backups.length, 1);
  assert.match(backups[0], /^yt-dlp-2026\.12\.06-/);
  const kept = JSON.parse(fs.readFileSync(path.join(vendor, 'vendor-manifest.json'), 'utf8'));
  assert.equal(kept.engines[0].tag, '2027.01.01');
  assert.equal(kept.engines[0].files[0].sha256, newHash);
  assert.equal(dialogs.length, 0);
  fs.rmSync(vendor, { recursive: true, force: true });
  fs.rmSync(userData, { recursive: true, force: true });
});

test('update yt-dlp: checksum mismatch refuses, vendor untouched', async () => {
  const oldBin = Buffer.concat([MZ, Buffer.from('OLD-YTDLP')]);
  const { vendor, userData, manifest } = makeVendor({ 'yt-dlp/yt-dlp.exe': oldBin });
  manifest.engines.push({ name: 'yt-dlp', repo: 'yt-dlp/yt-dlp', tag: '2026.12.06', asset: 'yt-dlp.exe', url: 'https://example.invalid/old', files: [{ path: 'yt-dlp/yt-dlp.exe', sha256: crypto.createHash('sha256').update(oldBin).digest('hex') }] });
  writeManifest(vendor, manifest);
  const { run } = makeStub({
    apiTag: '2027.01.01',
    downloadContent: Buffer.concat([MZ, Buffer.from('TAMPERED')]),
    sumsContent: `${'0'.repeat(64)}  yt-dlp.exe\n`, // wrong hash on purpose
    versions: { 'yt-dlp.exe': '2026.12.06\n' },
  });
  const up = new CoreUpdater({ vendorDir: vendor, userDataDir: userData, run, store: memStore() });
  up.healthCheck = async () => true;
  await assert.rejects(() => up.update('yt-dlp'), /checksum-mismatch/);
  assert.deepEqual(fs.readFileSync(path.join(vendor, 'yt-dlp/yt-dlp.exe')), oldBin);
  assert.equal(fs.existsSync(path.join(userData, 'vendor-backup')), false);
  fs.rmSync(vendor, { recursive: true, force: true });
  fs.rmSync(userData, { recursive: true, force: true });
});

test('update yt-dlp: health failure restores backup, stores failure, shows dialog', async () => {
  const oldBin = Buffer.concat([MZ, Buffer.from('OLD-YTDLP')]);
  const { vendor, userData, manifest } = makeVendor({ 'yt-dlp/yt-dlp.exe': oldBin });
  manifest.engines.push({ name: 'yt-dlp', repo: 'yt-dlp/yt-dlp', tag: '2026.12.06', asset: 'yt-dlp.exe', url: 'https://example.invalid/old', files: [{ path: 'yt-dlp/yt-dlp.exe', sha256: crypto.createHash('sha256').update(oldBin).digest('hex') }] });
  writeManifest(vendor, manifest);
  const newBin = Buffer.concat([MZ, Buffer.from('NEW-YTDLP-2027')]);
  const newHash = crypto.createHash('sha256').update(newBin).digest('hex');
  const { run } = makeStub({
    apiTag: '2027.01.01',
    downloadContent: newBin,
    sumsContent: `${newHash}  yt-dlp.exe\n`,
    versions: { 'yt-dlp.exe': '2026.12.06\n' },
  });
  const store = memStore();
  const dialogs = [];
  const up = new CoreUpdater({
    vendorDir: vendor, userDataDir: userData, run, store,
    showDisruptionDialog: async (name, restored) => { dialogs.push({ name, restored }); },
  });
  up.healthCheck = async () => { throw new Error('health-canary-failed'); };
  await assert.rejects(() => up.update('yt-dlp'), /health-canary-failed/);
  assert.deepEqual(fs.readFileSync(path.join(vendor, 'yt-dlp/yt-dlp.exe')), oldBin);
  assert.equal(dialogs.length, 1);
  assert.equal(dialogs[0].name, 'yt-dlp');
  assert.equal(dialogs[0].restored, true);
  const failure = JSON.parse(store.get('updaterLastFailure'));
  assert.equal(failure.engineId, 'yt-dlp');
  assert.equal(failure.restored, true);
  assert.equal(failure.toTag, '2027.01.01');
  fs.rmSync(vendor, { recursive: true, force: true });
  fs.rmSync(userData, { recursive: true, force: true });
});

test('update ffmpeg: zip without checksum file, contents-verified swap', async () => {
  const oldFfmpeg = Buffer.concat([MZ, Buffer.from('OLD-FFMPEG')]);
  const oldProbe = Buffer.concat([MZ, Buffer.from('OLD-FFPROBE')]);
  const { vendor, userData, manifest } = makeVendor({
    'ffmpeg/ffmpeg.exe': oldFfmpeg,
    'ffmpeg/ffprobe.exe': oldProbe,
  });
  manifest.engines.push({ name: 'ffmpeg', repo: 'GyanD/codexffmpeg', tag: '9.1', asset: 'ffmpeg-9.1-essentials_build.zip', url: 'https://example.invalid/old', files: [
    { path: 'ffmpeg/ffmpeg.exe', sha256: crypto.createHash('sha256').update(oldFfmpeg).digest('hex') },
    { path: 'ffmpeg/ffprobe.exe', sha256: crypto.createHash('sha256').update(oldProbe).digest('hex') },
  ] });
  writeManifest(vendor, manifest);
  const newFfmpeg = Buffer.concat([MZ, Buffer.from('NEW-FFMPEG-9.2')]);
  const newProbe = Buffer.concat([MZ, Buffer.from('NEW-FFPROBE-9.2')]);
  const { run } = makeStub({
    apiTag: '9.2',
    apiAssets: [{ name: 'ffmpeg-9.2-essentials_build.zip', size: 100, browser_download_url: 'https://example.invalid/ff.zip' }],
    downloadContent: Buffer.from('FAKE-ZIP-BYTES'),
    versions: { 'ffmpeg.exe': 'ffmpeg version 9.1-essentials_build-www.gyan.dev\n' },
  });
  const up = new CoreUpdater({ vendorDir: vendor, userDataDir: userData, run, store: memStore() });
  // Fake the unzip: build the layout fetch-binaries expects.
  up.extractZip = async (zipPath, destDir) => {
    const inner = path.join(destDir, 'ffmpeg-9.2-essentials_build');
    fs.mkdirSync(path.join(inner, 'bin'), { recursive: true });
    fs.writeFileSync(path.join(inner, 'bin', 'ffmpeg.exe'), newFfmpeg);
    fs.writeFileSync(path.join(inner, 'bin', 'ffprobe.exe'), newProbe);
  };
  up.healthCheck = async () => true;
  const res = await up.update('ffmpeg');
  assert.equal(res.ok, true);
  assert.equal(res.verification, 'contents');
  assert.deepEqual(fs.readFileSync(path.join(vendor, 'ffmpeg/ffmpeg.exe')), newFfmpeg);
  assert.deepEqual(fs.readFileSync(path.join(vendor, 'ffmpeg/ffprobe.exe')), newProbe);
  fs.rmSync(vendor, { recursive: true, force: true });
  fs.rmSync(userData, { recursive: true, force: true });
});

test('checkLatest: update offered only when latest is newer', async () => {
  const { vendor, userData } = makeVendor({ 'yt-dlp/yt-dlp.exe': Buffer.concat([MZ, Buffer.from('X')]) });
  const { run } = makeStub({
    apiTag: '2026.12.06', // same as installed
    versions: { 'yt-dlp.exe': '2026.12.06\n', 'aether.exe': 'aether 2.4.0\n', 'ffmpeg.exe': 'ffmpeg version 9.1\n', 'aria2c.exe': 'aria2 version 1.37.0\n' },
  });
  const up = new CoreUpdater({ vendorDir: vendor, userDataDir: userData, run, store: memStore() });
  const rows = await up.checkLatest();
  const ydl = rows.find((r) => r.id === 'yt-dlp');
  assert.equal(ydl.currentTag, '2026.12.06');
  assert.equal(ydl.latestTag, '2026.12.06');
  assert.equal(ydl.updateAvailable, false);
  fs.rmSync(vendor, { recursive: true, force: true });
  fs.rmSync(userData, { recursive: true, force: true });
});

test('getStatus/dismissFailure round-trip through the store', () => {
  const store = memStore();
  const up = new CoreUpdater({ vendorDir: '/nonexistent', userDataDir: '/nonexistent', store });
  store.set('updaterLastFailure', JSON.stringify({ engineId: 'yt-dlp', restored: true }));
  assert.equal(up.getStatus().lastFailure.engineId, 'yt-dlp');
  up.dismissFailure();
  assert.equal(up.getStatus().lastFailure, null);
});

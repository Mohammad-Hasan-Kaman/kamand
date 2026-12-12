'use strict';
/**
 * 6.2.0 regression tests: GitHub repository links, the Google
 * Play .apks bundle, and the hang watchdog wiring.
 *
 * Owner's final-test reports (2026-12-12): a repo page link
 * (github.com/lilawmir09/TubeGrab) died with yt-dlp's raw
 * "Unsupported URL"; a Play split app landed as two loose APKs
 * with nothing saying they belong together; the new version
 * froze for a few seconds once and nothing recorded why.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const GH = require('../src/github');
const apks = require('../src/apks');
const i18n = require('../src/i18n');

/* ---------------------------------------------------------- GitHub */

test('repo page link parses (the exact reported link)', () => {
  assert.deepEqual(GH.parseRepoUrl('https://github.com/lilawmir09/TubeGrab'),
    { owner: 'lilawmir09', repo: 'TubeGrab' });
  assert.deepEqual(GH.parseGithubUrl('https://github.com/lilawmir09/TubeGrab'),
    { kind: 'repo', owner: 'lilawmir09', repo: 'TubeGrab' });
  assert.deepEqual(GH.parseRepoUrl('https://github.com/lilawmir09/TubeGrab/'),
    { owner: 'lilawmir09', repo: 'TubeGrab' });
  assert.deepEqual(GH.parseRepoUrl('https://github.com/lilawmir09/TubeGrab.git'),
    { owner: 'lilawmir09', repo: 'TubeGrab' });
  assert.equal(GH.isGithubUrl('https://github.com/lilawmir09/TubeGrab'), true);
});

test('non-repo GitHub pages stay out of the repo parser', () => {
  assert.equal(GH.parseRepoUrl('https://github.com/lilawmir09'), null);
  assert.equal(GH.parseRepoUrl('https://github.com/settings/profile'), null);
  assert.equal(GH.parseRepoUrl('https://github.com/explore'), null);
  assert.equal(GH.parseRepoUrl('https://github.com/lilawmir09/TubeGrab/issues'), null);
  assert.equal(GH.parseGithubUrl('https://github.com/lilawmir09/TubeGrab/issues/3'), null);
  assert.equal(GH.parseGithubUrl('https://example.com/a/b'), null);
});

test('repo page resolves to the latest release, list tells no-releases apart', () => {
  const parsed = GH.parseGithubUrl('https://github.com/lilawmir09/TubeGrab');
  assert.equal(GH.apiUrlFor(parsed),
    'https://api.github.com/repos/lilawmir09/TubeGrab/releases/latest');
  assert.equal(GH.releasesListUrlFor(parsed),
    'https://api.github.com/repos/lilawmir09/TubeGrab/releases?per_page=1');
  assert.equal(GH.parseReleaseList([], 'u', parsed), null);
  const info = GH.parseReleaseList([{
    name: 'TubeGrab v1.2.1', tag_name: 'v1.2.1',
    assets: [{ name: 'TubeGrab-Setup.exe', size: 123, browser_download_url: 'https://x/y.exe' }],
  }], 'u', parsed);
  assert.equal(info.type, 'github');
  assert.equal(info.title, 'lilawmir09/TubeGrab');
  // 6.2.2: the release file plus the tag's source zip.
  assert.equal(info.assets.length, 2);
  assert.equal(info.assets[1].name, 'TubeGrab-v1.2.1-source.zip');
});

test('direct release-file link parses and shapes, with and without the API', () => {
  const url = 'https://github.com/lilawmir09/TubeGrab/releases/download/v1.2.1/TubeGrab-linux';
  const parsed = GH.parseGithubUrl(url);
  assert.deepEqual(parsed, {
    kind: 'asset', owner: 'lilawmir09', repo: 'TubeGrab',
    tag: 'v1.2.1', file: 'TubeGrab-linux',
  });
  assert.equal(GH.apiUrlFor(parsed),
    'https://api.github.com/repos/lilawmir09/TubeGrab/releases/tags/v1.2.1');
  const bare = GH.parseAssetInfo(parsed, url, null);
  // 6.2.2: the named file plus the tag's source zip.
  assert.equal(bare.assets.length, 2);
  assert.equal(bare.assets[1].name, 'TubeGrab-v1.2.1-source.zip');
  assert.equal(bare.assets[0].name, 'TubeGrab-linux');
  assert.equal(bare.assets[0].size, 0);
  assert.equal(bare.assets[0].url, url);
  const rich = GH.parseAssetInfo(parsed, url, {
    name: 'TubeGrab v1.2.1', tag_name: 'v1.2.1',
    assets: [{ name: 'TubeGrab-linux', size: 456, browser_download_url: 'https://cdn.example/TubeGrab-linux' }],
  });
  assert.equal(rich.assets[0].size, 456);
  assert.equal(rich.assets[0].url, 'https://cdn.example/TubeGrab-linux');
});

test('release page links keep their old shapes', () => {
  assert.deepEqual(GH.parseGithubUrl('https://github.com/a/b/releases'),
    { kind: 'release', owner: 'a', repo: 'b', tag: null });
  assert.deepEqual(GH.parseGithubUrl('https://github.com/a/b/releases/tag/v2'),
    { kind: 'release', owner: 'a', repo: 'b', tag: 'v2' });
});

/* ------------------------------------------------------------ .apks */

function readBundleEntries(bundlePath) {
  const buf = fs.readFileSync(bundlePath);
  // End of central directory: last 22 bytes (no comment).
  const eocd = buf.length - 22;
  assert.equal(buf.readUInt32LE(eocd), 0x06054b50, 'EOCD signature');
  const count = buf.readUInt16LE(eocd + 10);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  const entries = [];
  let p = cdOffset;
  for (let i = 0; i < count; i++) {
    assert.equal(buf.readUInt32LE(p), 0x02014b50, 'central signature');
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const compSize = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nameLen).toString('utf8');
    // Local header at the recorded offset, data right after it.
    assert.equal(buf.readUInt32LE(localOffset), 0x04034b50, 'local signature');
    assert.equal(buf.readUInt32LE(localOffset + 14), crc, 'local crc matches central');
    const lNameLen = buf.readUInt16LE(localOffset + 26);
    const lExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const data = buf.slice(dataStart, dataStart + compSize);
    entries.push({ name, method, crc, size, compSize, data });
    p += 46 + nameLen + extraLen + commentLen;
  }
  assert.equal(p, eocd, 'central directory ends where EOCD begins');
  return entries;
}

test('planBundle: splits pack, single APK and OBB do not', () => {
  const parts = [
    { name: 'com.miniclip.soccerstars-1043.apk', size: 100 },
    { name: 'com.miniclip.soccerstars-1043-config.arm64_v8a.apk', size: 50 },
  ];
  const plan = apks.planBundle(parts, 'com.miniclip.soccerstars');
  assert.equal(plan.bundleName, 'com.miniclip.soccerstars-1043.apks');
  assert.equal(plan.apkParts.length, 2);
  assert.equal(plan.otherParts.length, 0);
  assert.equal(apks.planBundle([parts[0]], 'x'), null);
  const withObb = apks.planBundle(
    [...parts, { name: 'main.1043.com.miniclip.soccerstars.obb', size: 9 }], 'x');
  assert.equal(withObb.apkParts.length, 2);
  assert.equal(withObb.otherParts.length, 1);
});

test('writeApksBundle: stored entries, real CRCs, byte-identical parts', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kamand-apks-'));
  try {
    const base = crypto.randomBytes(300000);
    const split = crypto.randomBytes(123457);
    const basePath = path.join(dir, 'com.example.app-7.apk');
    const splitPath = path.join(dir, 'com.example.app-7-config.arm64_v8a.apk');
    fs.writeFileSync(basePath, base);
    fs.writeFileSync(splitPath, split);
    const out = path.join(dir, 'com.example.app-7.apks');
    const packed = await apks.writeApksBundle([
      { name: 'com.example.app-7.apk', filePath: basePath },
      { name: 'com.example.app-7-config.arm64_v8a.apk', filePath: splitPath },
    ], out);
    assert.equal(packed.size, fs.statSync(out).size);
    assert.equal(fs.existsSync(out + '.part'), false, 'no .part left behind');
    const entries = readBundleEntries(out);
    assert.deepEqual(entries.map((e) => e.name), [
      'com.example.app-7.apk',
      'com.example.app-7-config.arm64_v8a.apk',
    ]);
    for (const [entry, original] of [[entries[0], base], [entries[1], split]]) {
      assert.equal(entry.method, 0, 'stored');
      assert.equal(entry.size, original.length);
      assert.equal(entry.compSize, original.length);
      assert.ok(entry.data.equals(original), 'part bytes identical inside the bundle');
      assert.equal(entry.crc, apks.crc32Update(0, original), 'crc matches the part');
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('writeApksBundle: cancel leaves no bundle and no .part', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kamand-apks-'));
  try {
    const p = path.join(dir, 'a.apk');
    fs.writeFileSync(p, Buffer.alloc(1024, 1));
    const out = path.join(dir, 'a.apks');
    await assert.rejects(
      apks.writeApksBundle([{ name: 'a.apk', filePath: p }], out, { isCanceled: () => true }),
      /canceled/);
    assert.equal(fs.existsSync(out), false);
    assert.equal(fs.existsSync(out + '.part'), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/* ------------------------------------------------- strings + wiring */

test('new strings exist in all 7 languages; Play note matches the bundle', () => {
  for (const lang of i18n.langs) {
    const T = i18n.getI18n(lang);
    assert.ok(T.ghNoReleases && T.ghNoReleases.length > 5, `${lang} ghNoReleases`);
    assert.ok(T.ghNoAssets && T.ghNoAssets.length > 5, `${lang} ghNoAssets`);
    assert.ok(T.playPartsNote.includes('.apks'), `${lang} playPartsNote names the bundle`);
    assert.ok(T.playPartsNote.includes('SAI'), `${lang} playPartsNote names the installer`);
  }
  assert.ok(i18n.getI18n('fa').playPartsNote.includes('یک مورد'));
  assert.ok(i18n.getI18n('en').playPartsNote.includes('one item'));
});

test('wiring: main resolves repo links, renderer words the errors', () => {
  const main = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
  assert.ok(main.includes('github.parseGithubUrl(url)'));
  assert.ok(main.includes('github.isGithubUrl(url)'));
  // 6.2.2: no releases is a note on a source-only card, not a
  // blocking error - the throw this line used to pin is gone.
  assert.ok(!main.includes("throw new Error('github-no-releases')"));
  assert.ok(main.includes('github.parseSourceInfo(parsed, url'));
  const app = fs.readFileSync(path.join(ROOT, 'renderer', 'app.js'), 'utf8');
  assert.ok(app.includes('T.ghNoReleases'));
  assert.ok(app.includes('T.ghNoAssets'));
});

test('wiring: Play bundle packing rides the bundle job only', () => {
  const yt = fs.readFileSync(path.join(ROOT, 'src', 'yt.js'), 'utf8');
  assert.ok(yt.includes("require('./apks')"));
  assert.ok(yt.includes('apks.planBundle(parts'));
  assert.ok(yt.includes('apks.writeApksBundle('));
  // The bundle packs the files the parts actually landed as
  // (a " (2)" duplicate when canonical parts already existed),
  // never the assumed canonical names.
  assert.ok(yt.includes('landed[i] = e.file'));
  assert.ok(yt.includes('filePath: landed[parts.indexOf(p)]'));
});

test('hang watchdog wiring: lag log, heartbeat, streamed updater hash', () => {
  const main = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
  assert.ok(main.includes('startHangWatchdog()'));
  assert.ok(main.includes("ipcMain.on('hang:ping'"));
  assert.ok(main.includes('main-lag'));
  assert.ok(main.includes('renderer-quiet'));
  const preload = fs.readFileSync(path.join(ROOT, 'preload.js'), 'utf8');
  assert.ok(preload.includes('hangPing'));
  const app = fs.readFileSync(path.join(ROOT, 'renderer', 'app.js'), 'utf8');
  assert.ok(app.includes('K.hangPing'));
  const updater = fs.readFileSync(path.join(ROOT, 'src', 'updater.js'), 'utf8');
  const shaFn = updater.slice(updater.indexOf('function sha256Of'));
  assert.ok(!shaFn.slice(0, 400).includes('readFileSync'),
    'updater checksum must stream, not read whole on the main thread');
  assert.ok(updater.includes('await sha256Of(assetPath)'));
});

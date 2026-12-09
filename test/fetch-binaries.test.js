'use strict';
/**
 * Pinned engine fetches (MAJOR-1, round 25): the installer must be
 * reproducible from one source commit, so fetch-binaries.js may
 * only download fixed upstream release tags (scripts/vendor-pins.json)
 * and must verify every download's SHA-256 before it reaches vendor/.
 * These tests pin the pins themselves and the checksum helpers;
 * the actual downloads (curl.exe, PowerShell) only run on Windows
 * and are covered by the live fetch, not here.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const {
  PINS,
  releaseDownloadUrl,
  parseChecksumFile,
  verifyFileSha256,
  sha256Of,
  buildManifest,
  manifestEngine,
} = require('../scripts/fetch-binaries');

const HEX64 = /^[0-9a-f]{64}$/;

test('pins: all four engines are pinned to a fixed tag and asset', () => {
  for (const name of ['aether', 'yt-dlp', 'ffmpeg', 'aria2']) {
    const pin = PINS[name];
    assert.ok(pin, `no pin for ${name}`);
    assert.ok(typeof pin.repo === 'string' && pin.repo.includes('/'), `${name}: bad repo`);
    assert.ok(typeof pin.tag === 'string' && pin.tag.length > 0, `${name}: no tag`);
    assert.ok(!/latest/i.test(pin.tag), `${name}: tag must not be "latest"`);
    assert.ok(typeof pin.asset === 'string' && pin.asset.length > 0, `${name}: no asset`);
  }
});

test('pins: the pinned versions are the ones this release ships', () => {
  assert.equal(PINS.aether.tag, 'v2.4.0');
  assert.equal(PINS.aether.asset, 'aether-windows-x86_64.zip');
  assert.equal(PINS['yt-dlp'].tag, '2026.12.06');
  assert.equal(PINS.ffmpeg.tag, '9.1');
  assert.equal(PINS.aria2.tag, 'release-1.37.0');
});

test('pins: ffmpeg and aria2 carry a pinned asset SHA-256', () => {
  // They publish no checksum file, so the asset hash itself is the pin.
  for (const name of ['ffmpeg', 'aria2']) {
    assert.ok(HEX64.test(PINS[name].sha256 || ''), `${name}: sha256 is not a 64-hex digest`);
  }
  assert.equal(PINS.ffmpeg.sha256, 'b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd');
  assert.equal(PINS.aria2.sha256, '67d015301eef0b612191212d564c5bb0a14b5b9c4796b76454276a4d28d9b288');
});

test('pins: aether and yt-dlp verify against their own published checksum file', () => {
  assert.equal(PINS.aether.checksumAsset, 'aether-windows-x86_64.zip.sha256');
  assert.equal(PINS['yt-dlp'].checksumAsset, 'SHA2-256SUMS');
  for (const name of ['aether', 'yt-dlp']) {
    assert.ok(!PINS[name].sha256, `${name}: must not pin an asset hash, it verifies against the published checksum file`);
  }
});

test('releaseDownloadUrl builds pinned release URLs, never latest', () => {
  assert.equal(
    releaseDownloadUrl('yt-dlp/yt-dlp', '2026.12.06', 'yt-dlp.exe'),
    'https://github.com/yt-dlp/yt-dlp/releases/download/2026.12.06/yt-dlp.exe');
  assert.equal(
    releaseDownloadUrl('GyanD/codexffmpeg', '9.1', 'ffmpeg-9.1-essentials_build.zip'),
    'https://github.com/GyanD/codexffmpeg/releases/download/9.1/ffmpeg-9.1-essentials_build.zip');
  for (const pin of Object.values(PINS)) {
    const url = releaseDownloadUrl(pin.repo, pin.tag, pin.asset);
    assert.ok(!url.includes('latest'), url);
    assert.ok(url.includes(`/releases/download/${pin.tag}/`), url);
  }
});

test('parseChecksumFile: SHA2-256SUMS style, binary-mode star and CRLF', () => {
  const sums = 'ac8abef21e2c2a6a341cff7969b05497aad40390b22beb5ab1bd1cdcf8792df5  yt-dlp.exe\r\n'
    + 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef  other.exe\r\n';
  assert.equal(parseChecksumFile(sums, 'yt-dlp.exe'), 'ac8abef21e2c2a6a341cff7969b05497aad40390b22beb5ab1bd1cdcf8792df5');
  const starred = '21b1444628d37121e873878e2eddd7932215418af1a2a12470caee5809026f1a *aether-windows-x86_64.zip\n';
  assert.equal(parseChecksumFile(starred, 'aether-windows-x86_64.zip'), '21b1444628d37121e873878e2eddd7932215418af1a2a12470caee5809026f1a');
  assert.equal(parseChecksumFile(sums, 'missing.exe'), null);
});

test('parseChecksumFile: bare-hash .sha256 file (Aether style)', () => {
  const bare = '21b1444628d37121e873878e2eddd7932215418af1a2a12470caee5809026f1a  aether-windows-x86_64.zip\n';
  assert.equal(parseChecksumFile(bare, 'aether-windows-x86_64.zip'), '21b1444628d37121e873878e2eddd7932215418af1a2a12470caee5809026f1a');
  assert.equal(parseChecksumFile('21b1444628d37121e873878e2eddd7932215418af1a2a12470caee5809026f1a\n'), '21b1444628d37121e873878e2eddd7932215418af1a2a12470caee5809026f1a');
  assert.equal(parseChecksumFile('not a checksum\n'), null);
});

function tmpFile(body) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-fetch-'));
  const full = path.join(dir, 'f.bin');
  fs.writeFileSync(full, body);
  return full;
}

test('verifyFileSha256: a matching file passes, a tampered file throws', () => {
  const body = Buffer.from('MZ fake binary');
  const file = tmpFile(body);
  const expected = crypto.createHash('sha256').update(body).digest('hex');
  assert.equal(sha256Of(file), expected);
  assert.equal(verifyFileSha256(file, expected, 'f.bin'), expected);
  assert.equal(verifyFileSha256(file, expected.toUpperCase(), 'f.bin'), expected);
  fs.writeFileSync(file, Buffer.from('MZ fake binary!'));
  assert.throws(() => verifyFileSha256(file, expected, 'f.bin'), /checksum mismatch/);
});

test('manifest: buildManifest/manifestEngine record tag, URL and real hashes', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-manifest-'));
  const exe = path.join(dir, 'aether.exe');
  fs.writeFileSync(exe, Buffer.from('MZfake'));
  const engines = [manifestEngine('aether', PINS.aether, [{ rel: 'aether/aether.exe', full: exe }])];
  const manifest = buildManifest('6.1.28', '2026-12-09T00:00:00.000Z', engines);
  assert.equal(manifest.appVersion, '6.1.28');
  assert.equal(manifest.engines[0].tag, 'v2.4.0');
  assert.equal(manifest.engines[0].url, 'https://github.com/CluvexStudio/Aether/releases/download/v2.4.0/aether-windows-x86_64.zip');
  assert.equal(manifest.engines[0].files[0].path, 'aether/aether.exe');
  assert.equal(manifest.engines[0].files[0].sha256, crypto.createHash('sha256').update('MZfake').digest('hex'));
  // Round-trips as JSON: this is what check-vendor.js reads back.
  assert.deepEqual(JSON.parse(JSON.stringify(manifest)), manifest);
});

'use strict';
/**
 * Packaging integrity (v5.0.4, team review report 06): the class
 * of bug where the code is right and the shipped installer is
 * wrong - a build with no engines inside, or a runtime-loaded
 * file that never made it into the packaged file set. These
 * tests pin the guard script's behaviour and the icon path the
 * main process loads at runtime.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const { checkVendor, REQUIRED, REQUIRED_TEXT, REQUIRED_LOCAL } = require('../scripts/check-vendor');

const _vendorDirs = [];
function fakeVendor(files) {
  // The fake binaries are tens of MB (the REQUIRED minimums); drop
  // the previous temp dir so a full run never fills the tmpfs.
  while (_vendorDirs.length) fs.rmSync(_vendorDirs.shift(), { recursive: true, force: true });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-vendor-'));
  _vendorDirs.push(dir);
  for (const [rel, body] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, body);
  }
  // vendor-manifest.json as fetch-binaries.js writes it: one engine
  // entry per binary, with the real SHA-256 of each fake file.
  const crypto = require('crypto');
  const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
  const manifest = {
    appVersion: '6.1.28',
    generatedBy: 'scripts/fetch-binaries.js',
    fetchedAt: '2026-12-09T00:00:00.000Z',
    // 6.2.20: locally built files (the guardian) are never in
    // the fetch manifest.
    engines: Object.entries(files).filter(([rel]) => !REQUIRED_LOCAL.some(([r]) => r === rel)).map(([rel, body]) => ({
      name: rel.split('/')[0],
      repo: 'x/y',
      tag: 'v0',
      asset: 'x.zip',
      url: 'https://example.invalid/x.zip',
      files: [{ path: rel, sha256: sha(body) }],
    })),
  };
  fs.writeFileSync(path.join(dir, 'vendor-manifest.json'), JSON.stringify(manifest));
  return dir;
}
function mzFile(size) {
  const buf = Buffer.alloc(size, 0);
  buf[0] = 0x4d; buf[1] = 0x5a; // 'MZ'
  return buf;
}
// 6.1.45: the bundled Psiphon list must verify against Psiphon's
// key, which no test can sign with - the fixture signs its list
// with a throwaway key and injects it into the guard.
const _psiphonTestKeys = (() => {
  const crypto = require('crypto');
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    publicText: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
    privateKey,
  };
})();
function fakePsiphonList() {
  const crypto = require('crypto');
  const zlib = require('zlib');
  const lines = [];
  // Enough incompressible entries to clear the guard's size floor
  // for the real (325 KB) list.
  for (let i = 0; i < 2000; i++) {
    const secret = crypto.randomBytes(24).toString('hex');
    lines.push(Buffer.from(`10.0.0.${i % 250} 443 ${secret} cert {"region":"DE"}`).toString('hex'));
  }
  const data = lines.join('\n');
  const doc = {
    data,
    signature: crypto.sign('sha256', Buffer.from(data, 'utf8'),
      { key: _psiphonTestKeys.privateKey, padding: crypto.constants.RSA_PKCS1_PADDING }).toString('base64'),
    signingPublicKeyDigest: crypto.createHash('sha256')
      .update(_psiphonTestKeys.publicText, 'ascii').digest('base64'),
  };
  return zlib.deflateSync(Buffer.from(JSON.stringify(doc), 'utf8'));
}
function fullSet() {
  const files = {};
  for (const [rel, min] of REQUIRED) files[rel] = mzFile(min + 16);
  // 6.2.20: the locally built guardian is required too.
  for (const [rel, min] of REQUIRED_LOCAL) files[rel] = mzFile(min + 16);
  // Round 25: the license texts are required too (plain text, not MZ).
  for (const [rel, min] of REQUIRED_TEXT) files[rel] = Buffer.alloc(min + 16, 'x');
  files['psiphon_servers.dat'] = fakePsiphonList();
  files['psiphon_servers.stamp'] = Buffer.from('1797002155\n');
  return files;
}
function checkFake(dir) {
  return checkVendor(dir, { psiphonSigningKey: _psiphonTestKeys.publicText });
}

test('vendor guard: a complete, sane vendor dir passes', () => {
  assert.deepEqual(checkFake(fakeVendor(fullSet())), []);
});

test('vendor guard: a missing binary is named', () => {
  const files = fullSet();
  delete files['yt-dlp/yt-dlp.exe'];
  const problems = checkFake(fakeVendor(files));
  assert.ok(problems.some((p) => p.includes('yt-dlp/yt-dlp.exe') && p.includes('missing')), problems.join('; '));
});

test('vendor guard: an error page saved as .exe is refused', () => {
  const files = fullSet();
  files['ffmpeg/ffmpeg.exe'] = Buffer.from('<html><body>404 Not Found</body></html>'.padEnd(20000000, ' '));
  const problems = checkFake(fakeVendor(files));
  assert.ok(problems.some((p) => p.includes('ffmpeg/ffmpeg.exe') && p.includes('MZ')), problems.join('; '));
});

test('vendor guard: a truncated binary is refused', () => {
  const files = fullSet();
  files['aria2/aria2c.exe'] = mzFile(120);
  const problems = checkFake(fakeVendor(files));
  assert.ok(problems.some((p) => p.includes('aria2/aria2c.exe') && p.includes('bytes')), problems.join('; '));
});

test('vendor guard: a vendor dir without a manifest is refused', () => {
  const dir = fakeVendor(fullSet());
  fs.rmSync(path.join(dir, 'vendor-manifest.json'));
  const problems = checkFake(dir);
  assert.ok(problems.some((p) => p.includes('vendor-manifest.json') && p.includes('missing')), problems.join('; '));
});

test('vendor guard: a binary swapped after the manifest was written is refused', () => {
  const dir = fakeVendor(fullSet());
  // Same size and MZ header, different bytes: the old size/MZ guard
  // would pass, the manifest hash must catch it.
  const swapped = mzFile(REQUIRED.find(([r]) => r === 'yt-dlp/yt-dlp.exe')[1] + 16);
  swapped.fill(0x41, 2);
  fs.writeFileSync(path.join(dir, 'yt-dlp', 'yt-dlp.exe'), swapped);
  const problems = checkFake(dir);
  assert.ok(problems.some((p) => p.includes('yt-dlp/yt-dlp.exe') && p.includes('sha256 mismatch')), problems.join('; '));
});

test('packaging: the window/splash icon lives inside the shipped file set', () => {
  const main = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
  // assets/** is NOT in electron-builder's files; the icon the
  // main process loads must come from a shipped path.
  assert.ok(!main.includes("path.join(__dirname, 'assets', 'icon.png')"),
    'main.js still loads the unpackaged assets/icon.png');
  assert.ok(main.includes("path.join(__dirname, 'renderer', 'assets', 'app-icon.png')"));
  assert.ok(fs.existsSync(path.join(ROOT, 'renderer', 'assets', 'app-icon.png')));
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.ok(pkg.build.files.some((f) => f.startsWith('renderer/')), 'renderer tree is shipped');
  assert.ok(pkg.build.files.includes('!renderer/assets/site-icons/harvest-report.json'),
    'harvest bookkeeping must not ship');
  // 6.2.20: the guardian is built first, then the vendor guard
  // verifies it shipped-ready.
  assert.equal(pkg.scripts.predist, 'node scripts/build-guardian.js && node scripts/check-vendor.js');
});
test('packaging: license and notice files ship inside the packaged app', () => {
  // MAJOR-2 (round 25): AGPL/GPL binaries ship in the installer, so the
  // license files must ship too - they used to live in the repo only.
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  for (const f of ['LICENSE', 'NOTICE', 'THIRD_PARTY_NOTICES.md']) {
    assert.ok(pkg.build.files.includes(f), `${f} missing from build.files`);
    assert.ok(fs.existsSync(path.join(ROOT, f)), `${f} missing from repo`);
  }
});

test('packaging: license files also ship as loose files in resources/', () => {
  // Inside app.asar alone they are invisible to a user browsing the
  // install folder; extraResources puts plain copies at resources/.
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  for (const f of ['LICENSE', 'NOTICE', 'THIRD_PARTY_NOTICES.md']) {
    assert.ok(pkg.build.extraResources.some((r) => r.from === f && r.to === f),
      `${f} missing from extraResources`);
  }
});

test('packaging: the NSIS installer shows a license page', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const licenseFile = pkg.build.nsis && pkg.build.nsis.license;
  assert.ok(licenseFile, 'nsis.license is not set');
  const full = path.join(ROOT, licenseFile);
  assert.ok(fs.existsSync(full), `nsis license file missing: ${licenseFile}`);
  const text = fs.readFileSync(full, 'utf8');
  // GPL-3.0 since the owner's decision of 2026-12-13 (608dad7);
  // MIT survives only as a bundled-component line (Electron).
  assert.ok(text.includes('GNU General Public License'), 'installer license must carry the GPL text');
  assert.ok(text.includes('version 3 of the License'), 'installer license must name GPL version 3');
  assert.ok(text.includes('Copyright (c) 2026 Mohammad Hasan Kaman'), 'installer license must carry the copyright line');
  assert.ok(text.includes('AGPL-3.0'), 'installer license must name the bundled AGPL component');
  assert.ok(text.includes('THIRD_PARTY_NOTICES.md'), 'installer license must point at the full notices');
});

test('packaging: third-party notices do not claim full texts they do not carry', () => {
  const notices = fs.readFileSync(path.join(ROOT, 'THIRD_PARTY_NOTICES.md'), 'utf8');
  assert.ok(!notices.includes('reproduced below'),
    'notices must not claim the licenses are reproduced below - only excerpts are in the file');
  assert.ok(notices.includes('summaries only') || notices.includes('summarised below'),
    'notices must say the entries are summaries');
  assert.ok(notices.includes('https://www.gnu.org/licenses/'), 'notices must link the complete license texts');
  for (const name of ['Aether', 'FFmpeg', 'aria2', 'yt-dlp']) {
    assert.ok(notices.includes(name), `notices must still cover ${name}`);
  }
});

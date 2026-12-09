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
const { checkVendor, REQUIRED, REQUIRED_TEXT } = require('../scripts/check-vendor');

function fakeVendor(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-vendor-'));
  for (const [rel, body] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, body);
  }
  return dir;
}
function mzFile(size) {
  const buf = Buffer.alloc(size, 0);
  buf[0] = 0x4d; buf[1] = 0x5a; // 'MZ'
  return buf;
}
function fullSet() {
  const files = {};
  for (const [rel, min] of REQUIRED) files[rel] = mzFile(min + 16);
  // Round 25: the license texts are required too (plain text, not MZ).
  for (const [rel, min] of REQUIRED_TEXT) files[rel] = Buffer.alloc(min + 16, 'x');
  return files;
}

test('vendor guard: a complete, sane vendor dir passes', () => {
  assert.deepEqual(checkVendor(fakeVendor(fullSet())), []);
});

test('vendor guard: a missing binary is named', () => {
  const files = fullSet();
  delete files['yt-dlp/yt-dlp.exe'];
  const problems = checkVendor(fakeVendor(files));
  assert.ok(problems.some((p) => p.includes('yt-dlp/yt-dlp.exe') && p.includes('missing')), problems.join('; '));
});

test('vendor guard: an error page saved as .exe is refused', () => {
  const files = fullSet();
  files['ffmpeg/ffmpeg.exe'] = Buffer.from('<html><body>404 Not Found</body></html>'.padEnd(20000000, ' '));
  const problems = checkVendor(fakeVendor(files));
  assert.ok(problems.some((p) => p.includes('ffmpeg/ffmpeg.exe') && p.includes('MZ')), problems.join('; '));
});

test('vendor guard: a truncated binary is refused', () => {
  const files = fullSet();
  files['aria2/aria2c.exe'] = mzFile(120);
  const problems = checkVendor(fakeVendor(files));
  assert.ok(problems.some((p) => p.includes('aria2/aria2c.exe') && p.includes('bytes')), problems.join('; '));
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
  assert.equal(pkg.scripts.predist, 'node scripts/check-vendor.js');
});

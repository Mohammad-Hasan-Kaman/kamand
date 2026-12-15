'use strict';
/* 6.2.26: Reddit dedicated-section button removed (owner's
 * order), Google sign-in identity fixed (UA/client-hints
 * mismatch measured live), hang watchdog occlusion-aware. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const weblogin = require('../src/weblogin');
const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

test('login UA names the shipped Chromium major', () => {
  assert.match(weblogin.chromeUaFor('144.0.7559.236'), /Chrome\/144\.0\.0\.0/);
  assert.doesNotMatch(weblogin.chromeUaFor('144.0.7559.236'), /Electron|Kamand/);
});

test('client-hints metadata agrees with the UA, Google Chrome brand included', () => {
  const md = weblogin.userAgentMetadataFor('144.0.7559.236');
  const brands = Object.fromEntries(md.brands.map((b) => [b.brand, b.version]));
  assert.strictEqual(brands['Google Chrome'], '144');
  assert.strictEqual(brands.Chromium, '144');
  const full = Object.fromEntries(md.fullVersionList.map((b) => [b.brand, b.version]));
  assert.strictEqual(full['Google Chrome'], '144.0.7559.236');
  assert.strictEqual(md.platform, 'Windows');
  assert.strictEqual(md.mobile, false);
});

test('every login window presents as Chrome, popups included', () => {
  const main = read('main.js');
  assert.match(main, /app\.userAgentFallback = LOGIN_CHROME_UA/);
  assert.match(main, /Emulation\.setUserAgentOverride/);
  assert.match(main, /setWindowOpenHandler/);
  assert.match(main, /did-create-window/);
  // IG, yt-dlp platforms and scan sign-in all hook in.
  assert.strictEqual((main.match(/hookLoginWindow\(/g) || []).length >= 4, true);
  assert.doesNotMatch(main, /userAgent: spec\.userAgent/);
});

test('no dedicated-section button on any major platform page', () => {
  const app = read('renderer/app.js');
  assert.doesNotMatch(app, /openPlatformSection/);
});

test('watchdog heartbeat carries visibility and hidden quiet is not a freeze', () => {
  const main = read('main.js');
  assert.match(main, /hangRendererHidden = !!\(payload && payload\.hidden\)/);
  assert.match(main, /&& !hangRendererHidden/);
  assert.match(read('preload.js'), /hangPing: \(payload\)/);
  assert.match(read('renderer/app.js'), /K\.hangPing\(\{ hidden: !!document\.hidden \}\)/);
});

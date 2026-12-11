'use strict';
/**
 * v4.7.0 guards for the owner's v4.6.0 test report:
 *  1. Settings Downloads section gone; quality is per platform
 *     (remembered on the platform page) and per download (preview)
 *  2. Settings keeps two cards (General, About), same design
 *  3. close -> reopen hang: lifecycle cleanup in main + killAll
 *  4. startup splash until the main window is ready
 *  5. Library and History are one section with an internal toggle
 *  6. popular services pruned (behavior pinned in services.test.js)
 *  7. connection monitoring is continuous (TunnelManager.refresh)
 *  8. page scan is a Home card with a plain name in all languages
 *  9. input text clipping: explicit line-height on the shared rule
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const indexHtml = read('renderer/index.html');
const appJs = read('renderer/app.js');
const styles = read('renderer/styles.css');
const mainJs = read('main.js');
const ytJs = read('src/yt.js');
const i18n = require('../src/i18n');

/* ------------------------------------------------------------ items 1+2 -- */

test('v47 settings: no Downloads section, no global quality anywhere', () => {
  assert.doesNotMatch(indexHtml, /id="s-quality"/, 'global quality select removed');
  assert.doesNotMatch(indexHtml, /data-i18n="secDownloads"/, 'downloads section removed');
  assert.doesNotMatch(appJs, /cfg\.defaultQuality/, 'renderer never reads a global quality');
  assert.doesNotMatch(appJs, /settingGet\('defaultQuality'\)|settingSet\('defaultQuality'/,
    'the stored global quality is never read or written');
  for (const key of ['secGeneral', 'secAboutCard']) {
    assert.match(indexHtml, new RegExp(`data-i18n="${key}"`), `settings keeps ${key}`);
  }
});

test('v410 quality: per content only - the per-platform memory is gone (owner order)', () => {
  // v4.7 introduced a per-platform remembered cap; the owner
  // rejected it in v4.10: "quality must be specified for each
  // content, not each platform". These pins replaced the v47 ones.
  assert.ok(!/id="pf-quality"/.test(indexHtml), 'no quality select on the platform page');
  assert.ok(!/function qualityCapFor/.test(appJs), 'no cap reader');
  assert.ok(!/function rememberQuality/.test(appJs), 'no cap writer');
  assert.ok(!/cfg\.platformQuality|settingSet\('platformQuality'|settingGet\('platformQuality'\)/.test(appJs),
    'no platform quality state is read or written');
  assert.ok(!/maxHeight: qualityCapFor/.test(appJs), 'no flow caps by platform');
});

/* -------------------------------------------------------------- item 3 -- */

test('v47 lifecycle: startup work is gated on the single-instance lock', () => {
  assert.match(mainJs, /if \(!gotLock\) \{\s*\n\s*\/\/ Another instance owns the app\.[\s\S]{0,300}?app\.quit\(\);\s*\n\} else \{/,
    'a lock loser quits without registering startup work');
  assert.match(mainJs, /app\.on\('second-instance', \(\) => \{\s*\n\s*\/\/ The stored window may be gone[\s\S]{0,400}?win\.isDestroyed\(\)/,
    'second-instance guards a destroyed window');
  assert.match(mainJs, /else if \(app\.isReady\(\)\) \{\s*\n\s*createWindow\(isDevRun\);/,
    'second-instance recreates the window when there is none');
});

test('v47 lifecycle: quit leaves nothing behind', () => {
  assert.match(mainJs, /app\.on\('before-quit', \(\) => \{[\s\S]{0,700}?yt\.killAll\(\)/,
    'before-quit kills the engine children');
  assert.match(mainJs, /app\.on\('before-quit', \(\) => \{[\s\S]{0,700}?tunnel\.stop\(\)/,
    'before-quit stops the tunnel');
  assert.match(mainJs, /win\.on\('closed', \(\) => \{\s*\n\s*\/\/ The main window owns the login windows[\s\S]{0,400}?closeLoginWindows\(\);\s*\n\s*win = null;/,
    'main window close clears win and closes the login windows');
  assert.match(ytJs, /killAll\(\) \{\s*\n\s*for \(const c of this\._jobs\.values\(\)\) this\._killChild\(c\);/,
    'YtdlpService.killAll kills every tracked child');
});

test('v47 lifecycle: killAll really kills and empties the job map', () => {
  const { YtdlpService } = require('../src/yt');
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  let killed = 0;
  svc._jobs.set('a', { kill: () => { killed++; } });
  svc._jobs.set('b', { kill: () => { killed++; } });
  svc.killAll();
  assert.equal(killed, 2);
  assert.equal(svc._jobs.size, 0);
});

/* -------------------------------------------------------------- item 4 -- */

test('v47 splash: shown at launch, main window hidden until ready', () => {
  assert.ok(fs.existsSync(path.join(ROOT, 'renderer', 'splash.html')), 'splash page exists');
  const splash = read('renderer/splash.html');
  assert.match(splash, /Kamand/, 'splash carries the brand (v5.0 display rename)');
  assert.match(mainJs, /function showSplash\(\)/, 'main creates the splash');
  assert.match(mainJs, /appLoading/, 'the loading word is localized');
  assert.match(mainJs, /show: false,\s*\n\s*title: 'Kamand'/, 'main window starts hidden');
  assert.match(mainJs, /win\.once\('ready-to-show', \(\) => \{ mainReady = true;/, 'hand-over is gated on ready-to-show');
  assert.match(mainJs, /!mainReady \|\| !rendererReady/, 'hand-over also waits for the renderer boot (v6.1.3: first paint is an empty shell)');
  assert.match(mainJs, /const MIN_SPLASH_MS = 1200;/, 'the splash has a minimum on-screen time (v4.8: it raced its own first paint in v4.7)');
  assert.match(mainJs, /splashPaintedAt/, 'the minimum is counted from the splash\u2019s own first paint');
  assert.match(mainJs, /setTimeout\(handOver, 15000\)/, 'hand-over has a safety timeout');
  for (const lang of i18n.langs) {
    assert.ok(i18n.getI18n(lang).appLoading, `${lang}.appLoading present`);
  }
});

/* -------------------------------------------------------------- item 5 -- */

test('v47 library: one nav item, files and history inside one panel', () => {
  assert.doesNotMatch(indexHtml, /data-page="history"/, 'no separate history nav item');
  assert.equal((indexHtml.match(/data-page="library"/g) || []).length, 1, 'one library nav item');
  assert.match(indexHtml, /id="lib-tabs"/, 'the merged page carries the toggle');
  assert.match(indexHtml, /data-lib-tab="files"/, 'files tab present');
  assert.match(indexHtml, /data-lib-tab="history"/, 'history tab present');
  const panelAt = indexHtml.indexOf('data-page-panel="library"');
  const histAt = indexHtml.indexOf('id="history-list"');
  const settingsAt = indexHtml.indexOf('data-page-panel="settings"');
  assert.ok(panelAt > -1 && histAt > panelAt && histAt < settingsAt,
    'the history list lives inside the library panel');
  assert.match(appJs, /function setLibTab\(tab\)/, 'the toggle is wired');
  assert.doesNotMatch(appJs, /go\('history'\)/, 'nothing routes to a history page anymore');
});

/* -------------------------------------------------------------- item 7 -- */

const TunnelManager = require('../src/tunnel');
const state = require('../src/state');

/**
 * Run fn with the VPN-separation mode forced, restoring the real
 * store after. The monitor tests below pin the country rule, so
 * they run with separation 'off': with the v6.1.39 default
 * ('separate') the tunnel would stay up for separation, not for
 * the country change under test - and a stored 'auto' on the
 * machine would do the same after migrating to 'separate'.
 */
async function withVpnMode(mode, fn) {
  const d = state.data();
  const had = Object.prototype.hasOwnProperty.call(d, 'vpnSeparation');
  const prev = d.vpnSeparation;
  state.set('vpnSeparation', mode);
  try {
    await fn();
  } finally {
    if (had) d.vpnSeparation = prev; else delete d.vpnSeparation;
    fs.writeFileSync(state.file(), JSON.stringify(state.data(), null, 2), 'utf8');
  }
}

function refreshManager(detectResult, seed) {
  const t = new TunnelManager('/nonexistent-vendor');
  t.detectIp = async () => detectResult;
  t.findBinary = () => '/bin/true';
  t.adoptExisting = async () => { t.usingTunnel = true; t.port = 1819; return true; };
  t._fetchExitIp = async () => {};
  Object.assign(t, seed || {});
  // Round 25, VPN separation: the refresh decision now also reads
  // the system VPN, so stub the probe off here - otherwise the
  // machine's real VPN (Tailscale) leaks in and the tunnel stays
  // up for separation, not for the country change under test.
  t._detectSystemVpn = async () => ({ on: false, adapters: [], source: 'stub', checkedAt: 0 });
  return t;
}

test('v47 monitor: VPN up (IR -> DE) takes our tunnel down and goes direct', async () => {
  await withVpnMode('off', async () => {
    const t = refreshManager({ ip: '198.51.100.9', country: 'DE' },
      { lastIp: '203.0.113.7', lastCountry: 'IR', isActive: true, usingTunnel: true, port: 1819 });
    const states = [];
    t.on('status', (s) => states.push(s.state));
    await t.refresh();
    assert.equal(t.usingTunnel, false);
    assert.equal(t.lastCountry, 'DE');
    assert.equal(states[states.length - 1], 'direct');
  });
});

test('v47 monitor: VPN drop (DE -> IR) brings the tunnel up without a restart', async () => {
  await withVpnMode('off', async () => {
    const t = refreshManager({ ip: '203.0.113.7', country: 'IR' },
      { lastIp: '198.51.100.9', lastCountry: 'DE', isActive: true, usingTunnel: false });
    await t.refresh();
    assert.equal(t.usingTunnel, true, 'refresh re-evaluates into ensure()');
  });
});

test('v47 monitor: an unchanged connection stays quiet', async () => {
  await withVpnMode('off', async () => {
    const t = refreshManager({ ip: '198.51.100.9', country: 'DE' },
      { lastIp: '198.51.100.9', lastCountry: 'DE', isActive: true, usingTunnel: false });
    let emitted = 0;
    t.on('status', () => { emitted++; });
    await t.refresh();
    assert.equal(emitted, 0, 'no status churn when nothing changed');
    assert.equal(t.usingTunnel, false);
  });
});

test('v47 monitor: main runs refresh on an interval', () => {
  assert.match(mainJs, /monitorTimer = setInterval\(\(\) => \{\s*\n\s*if \(tunnel && typeof tunnel\.refresh === 'function'\)/,
    'the connection monitor interval exists');
});

/* -------------------------------------------------------------- item 8 -- */

test('v47 scan: a Home card with a plain name; the paste-box button is gone', () => {
  assert.doesNotMatch(indexHtml, /id="home-scan-btn"/, 'old button removed');
  assert.match(indexHtml, /id="home-scan-open"/, 'the card action exists');
  assert.match(indexHtml, /data-i18n="scanCardSub"/, 'the card explains itself');
  assert.match(appJs, /qs\('#home-scan-open'\)\.addEventListener\('click'/, 'the card is wired');
  assert.equal(i18n.getI18n('fa').scanBtn, 'پیدا کردن فایل‌های صفحه',
    'the fa name says what it does');
  assert.equal(i18n.getI18n('en').scanBtn, 'Find files on a page',
    'the en name says what it does');
  for (const lang of i18n.langs) {
    assert.ok(i18n.getI18n(lang).scanCardSub, `${lang}.scanCardSub present`);
  }
});

/* -------------------------------------------------------------- item 9 -- */

test('v48 inputs: fixed field height and the bundled font (was v47 line-height)', () => {
  const rule = styles.match(/\.url-input, input\[type="text"\][^{]*\{([^}]*)\}/);
  assert.ok(rule, 'shared input rule found');
  assert.match(rule[1], /height: 42px;/, 'single-line fields have a fixed height, so text and placeholder center vertically');
  assert.match(styles, /@font-face \{\s*\n\s*font-family: "Vazirmatn";\s*\n\s*src: url\("assets\/fonts\/Vazirmatn-Regular\.woff2"\)/,
    'Vazirmatn is bundled and loaded, not just named in the stack');
  assert.ok(fs.existsSync(path.join(ROOT, 'renderer', 'assets', 'fonts', 'Vazirmatn-Regular.woff2')), 'regular font file ships');
  assert.ok(fs.existsSync(path.join(ROOT, 'renderer', 'assets', 'fonts', 'Vazirmatn-Bold.woff2')), 'bold font file ships');
  assert.doesNotMatch(styles, /line-height: 2;/, 'the v4.7 RTL line-height inflation is gone');
});

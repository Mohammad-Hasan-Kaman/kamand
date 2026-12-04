'use strict';
/**
 * v4.5.0 guards for the owner's v4.4.0 test report:
 *  1. directory icons broken at the root (domains were guessed
 *     from extractor names) -> canonical site audit table
 *  2. personalization in Settings -> removed
 *  3. app data location visible in Settings, not editable
 *  4. History completely empty in the new version -> history gets
 *     its own store that a settings reset cannot wipe
 *  5. junk entries inflating the directory -> audit drop list
 *  6/8. platform/site pages crammed and bare -> roomy connection
 *     card on both, site page gains the card + real address
 *  7. show the live route (own connection vs Aether) beside the
 *     connection mode
 *  9. clipboard toast button far from its text -> label no longer
 *     stretches the toast
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const indexHtml = read('renderer/index.html');
const appJs = read('renderer/app.js');
const styles = read('renderer/styles.css');
const mainJs = read('main.js');
const preloadJs = read('preload.js');

const SD = require('../src/sitedata');
const SI = require('../src/siteicons');
const P = require('../src/providers');
const { createHistoryStore } = require('../src/history');

/* --------------------------------------------------------- items 1+5 -- */

test('v45 sites: every directory entry has a real audited domain', () => {
  const keys = Object.keys(SD.SITE_DOMAINS);
  assert.ok(keys.length >= 1100, `expected 1100+ mapped sites, got ${keys.length}`);
  for (const [k, v] of Object.entries(SD.SITE_DOMAINS)) {
    assert.match(v, /^[a-z0-9-]+(\.[a-z0-9-]+)+$/, `${k} -> ${v} is a plausible domain`);
    assert.ok(!SD.SITE_DROP.includes(k), `${k} is both mapped and dropped`);
  }
});

test('v45 sites: the guessed-.com failures are fixed at the root', () => {
  assert.equal(SD.domainFor('ardmediathek'), 'ardmediathek.de');
  assert.equal(SD.domainFor('ZDF'), 'zdf.de');
  assert.equal(SD.domainFor('10play'), '10play.com.au');
  assert.equal(SD.domainFor('TheSun'), 'thesun.co.uk');
  assert.equal(SD.domainFor('TikTok'), 'tiktok.com');
  assert.equal(SD.domainFor('YouTube'), 'youtube.com');
  assert.equal(SI.siteDomain('ardmediathek'), 'ardmediathek.de', 'harvest uses the same table');
  assert.equal(SD.domainFor('definitely-not-a-site-xyz'), null);
});

test('v45 sites: junk entries are dropped from the directory', () => {
  for (const k of ['camtasiaembed', 'testurl', 'commonmistakes', 'brightcove', 'peertube', 'wordpress']) {
    assert.ok(SD.SITE_DROP.includes(k), `${k} on the drop list`);
  }
  const out = P.cleanSiteList(['youtube', 'CamtasiaEmbed', 'TestURL', 'vimeo']);
  assert.deepEqual(out, ['vimeo', 'youtube']);
});

/* ------------------------------------------------------------ item 4 -- */

test('v45 history: the store round-trips and persists across instances', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-hist-'));
  const rows = [{ title: 'a', url: 'https://x' }, { title: 'b', url: 'https://y' }];
  const s1 = createHistoryStore({ dir, legacyGet: () => null });
  s1.set(rows);
  assert.deepEqual(s1.get(), rows);
  const s2 = createHistoryStore({ dir, legacyGet: () => null });
  assert.deepEqual(s2.get(), rows, 'a fresh instance reads the file');
  assert.ok(!fs.existsSync(path.join(dir, 'history.json.tmp')), 'no tmp file left behind');
});

test('v45 history: legacy settings array migrates once, then the file rules', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-hist-'));
  const legacy = [{ title: 'old', url: 'https://old' }];
  const s1 = createHistoryStore({ dir, legacyGet: () => legacy });
  assert.deepEqual(s1.get(), legacy, 'first read migrates historyV3');
  assert.ok(fs.existsSync(path.join(dir, 'history.json')), 'migration wrote the store file');
  s1.set([]);
  const s2 = createHistoryStore({ dir, legacyGet: () => legacy });
  assert.deepEqual(s2.get(), [], 'an existing store file is never re-migrated over');
});

test('v45 history: renderer and main use the dedicated store, not settings', () => {
  assert.match(appJs, /K\.historySet\(history\.slice\(0, 200\)\)/);
  assert.match(appJs, /await K\.historyGet\(\)/);
  assert.doesNotMatch(appJs, /settingSet\('historyV3'|settingGet\('historyV3'\)/);
  assert.match(preloadJs, /historyGet: \(\) => ipcRenderer\.invoke\('history:get'\)/);
  assert.match(mainJs, /ipcMain\.handle\('history:get'/);
  assert.match(mainJs, /createHistoryStore/);
});

test('v45 state: settings writes are atomic (tmp + rename)', () => {
  const stateJs = read('src/state.js');
  assert.match(stateJs, /writeFileSync\(tmp/);
  assert.match(stateJs, /renameSync\(tmp, file\(\)\)/);
});

/* --------------------------------------------------------- items 2+3 -- */

test('v45 settings: personalization is gone, data location is shown read-only', () => {
  assert.doesNotMatch(indexHtml, /secAppearance|id="s-accent"|id="s-density"|id="s-startpage"|id="s-thumbsize"|id="s-home-platforms"|id="s-home-sites"/);
  assert.doesNotMatch(appJs, /applyPersonalization|const ACCENTS|applyThumbSize|applyDensity/);
  assert.doesNotMatch(styles, /data-density|\\.swatch/);
  assert.match(indexHtml, /id="s-data-path"/, 'data path shown');
  assert.match(indexHtml, /id="s-data-open"/, 'open-folder button for it');
  assert.doesNotMatch(indexHtml, /id="s-data-pick"|id="s-data-change"/, 'no way to change the location');
  assert.match(mainJs, /ipcMain\.handle\('app:dataDir'/);
  assert.match(preloadJs, /dataDir: \(\) => ipcRenderer\.invoke\('app:dataDir'\)/);
  assert.match(appJs, /go\('home'\);/, 'app always starts on Home');
});

/* ------------------------------------------------------- items 6+7+8 -- */

test('v45 pages: roomy connection card on SITE pages, live route stated; platform page carries the one-line row (v6.1.5)', () => {
  // v4.10 removed the platform page's card; the site pages keep
  // theirs, with the same live-route painter. v6.1.5 (round 5,
  // the owner's order) adds the route back to the platform page
  // as one quiet line - badge + sentence, no card.
  assert.doesNotMatch(indexHtml, /id="pf-account-card"/, 'platform connection card removed in v4.10');
  assert.match(indexHtml, /class="card conn-card" id="site-conn-card"/);
  assert.doesNotMatch(indexHtml, /<fieldset class="card pf-account"/, 'crammed fieldset gone');
  for (const id of ['site-route-badge', 'site-conn-state', 'site-open-btn', 'site-domain']) {
    assert.match(indexHtml, new RegExp(`id="${id}"`), `#${id} present`);
  }
  assert.match(indexHtml, /id="pf-route-badge"/, 'platform route badge present (v6.1.5 line)');
  assert.match(indexHtml, /id="pf-conn-state"/, 'platform route sentence present (v6.1.5 line)');
  assert.match(styles, /\.conn-card \{[^}]*padding: 20px/, 'card has roomy padding');
  assert.match(styles, /\.route-badge\.via-aether/, 'Aether state is visually distinct');
  assert.match(appJs, /const renderConnCards = renderPfConnState;/, 'one painter for the remaining cards');
  assert.match(appJs, /viaTunnel \? 'Aether' : \(T\.routeBadgeOwn/, 'badge names Aether when the tunnel is up');
  assert.match(appJs, /T\.routeAether/, 'full Aether sentence exists');
  assert.match(appJs, /T\.routeOwn/, 'full own-connection sentence exists');
  // Round 7, item 22 (owner's order): the site page's button is
  // the account login on the five login-capable platforms
  // (instagram, youtube, tiktok, x, pinterest) and hidden on
  // every other site - the old "open site in a browser" is gone.
  assert.match(appJs, /youtube: 'youtube', pinterest: 'pinterest', instagram: 'instagram', tiktok: 'tiktok', twitter: 'x'/,
    'the five login-capable platforms are named');
  assert.match(appJs, /if \(!curSiteMajor\) \{ btn\.hidden = true/, 'the button is hidden on any other site');
  assert.match(appJs, /K\.wlLogin\(curSiteMajor\)/, 'the button signs in through the web login flow');
  assert.match(appJs, /K\.igLogin\(\)/, 'Instagram signs in through its own login flow');
  assert.match(preloadJs, /openExternal: \(url\) => ipcRenderer\.invoke\('shell:openExternal', url\)/);
});

/* ------------------------------------------------------------ item 9 -- */

test('v45 toast: the clipboard toast button hugs its label', () => {
  assert.match(styles, /\.toast-action span \{ flex: 0 1 auto;/, 'label no longer stretches');
  assert.doesNotMatch(styles, /\.toast-action span \{ flex: 1;/, 'old stretching rule gone');
});

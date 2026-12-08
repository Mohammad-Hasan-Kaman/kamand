'use strict';
/**
 * v4.2.0 source-level guards. Each item of the owner's v4.1.0 test
 * report gets at least one guard here (or in its own module test) so
 * the regression it names cannot silently come back.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const appJs = read('renderer/app.js');
const indexHtml = read('renderer/index.html');
const styles = read('renderer/styles.css');
const i18n = require('../src/i18n.js');
const DICTS = {};
for (const l of i18n.langs) DICTS[l] = i18n.getI18n(l);

/* ---------------------------------------------------------- item 7 ------
 * The Home merged box doubles as search + fetch, so its button says
 * "Go" (new key goBtn, Home only). The platform and site fetch
 * buttons keep fetchBtn ("Fetch info"). */
test('v42 item7: #home-fetch uses goBtn; platform/site fetch keep fetchBtn', () => {
  assert.match(indexHtml, /id="home-fetch"[^>]*data-i18n="goBtn"/);
  assert.match(indexHtml, /id="pf-fetch"[^>]*data-i18n="fetchBtn"/);
  assert.match(indexHtml, /id="site-fetch"[^>]*data-i18n="fetchBtn"/);
  assert.ok(!/id="home-fetch"[^>]*data-i18n="fetchBtn"/.test(indexHtml));
});

test('v42 item7: goBtn exists in all 7 languages with the Go wording', () => {
  const langs = Object.keys(DICTS);
  assert.equal(langs.length, 7);
  for (const l of langs) assert.equal(typeof DICTS[l].goBtn, 'string', l);
  assert.equal(DICTS.fa.goBtn, 'برو');
  assert.equal(DICTS.en.goBtn, 'Go');
});

/* ---------------------------------------------------------- item 1 ------ */
test('v42 item1: history rows keep the remote thumb as a fallback for the local swap', () => {
  assert.match(appJs, /img\.dataset\.fb = h\.thumb/,
    'historyRow must stash the remote thumb in data-fb before swapping to the local file');
  assert.match(appJs, /img\.src = u/,
    'historyRow must still prefer the local thumbnail file when the folder has one');
});
test('v42 item1: the tunnel coming up re-renders history once', () => {
  assert.match(appJs, /s\.usingTunnel && !wasUsingTunnel && history\.length\) renderHistory\(\)/,
    'onTunnelStatus must re-run renderHistory when the tunnel flips to up');
});

/* ---------------------------------------------------------- item 2 ------ */
test('v42 item2: the six platform logos are bundled locally and used by the strip', () => {
  for (const id of ['youtube', 'pinterest', 'instagram', 'tiktok', 'x', 'googleplay']) {
    assert.ok(fs.existsSync(path.join(root, 'renderer', 'assets', 'platforms', `${id}.svg`)), `${id}.svg bundled`);
  }
  assert.match(appJs, /PLATFORM_LOGOS/, 'app.js must map platform ids to the bundled logos');
  assert.match(appJs, /assets\/platforms\//, 'logo imgs must point at the local assets');
  assert.match(appJs, /platform-logo/, 'strip tiles use the local platform logo');
});

/* ---------------------------------------------------------- item 3 ------ */
test('v42 item3: input direction is one central CSS rule keyed on html[dir=rtl]', () => {
  assert.match(styles, /html\[dir="rtl"\] input\[type="text"\][\s\S]{0,260}direction: rtl/,
    'RTL text inputs must get direction rtl from the central rule');
  assert.match(styles, /html\[dir="rtl"\] input\.mono/, 'monospace inputs keep LTR');
  assert.match(styles, /input\[type="time"\]/, 'time inputs keep LTR');
});

/* v4.6 (owner's test note): in fa/ar the action button of an input
 * row sat on the RIGHT via row-reverse. SUPERSEDED in v4.8 by the
 * owner's 2026-11-19 report: the buttons must sit on the LEFT, in
 * front of the box - natural flex flow (no reversal) does that.
 * SUPERSEDED AGAIN in round 12 (2026-12-07): the owner's live
 * test of 6.1.11 calls the left-side button a bug - the action
 * belongs at the reading start, on the RIGHT, in RTL - so the
 * row-reverse rule is back, scoped to html[dir="rtl"], and LTR
 * keeps its natural flow. SUPERSEDED AGAIN in round 20
 * (2026-12-08): the owner's direct order, generalized - EVERY
 * button that confirms a link or text typed into an input box
 * sits on the LEFT in RTL («برو» was only the example) - so the
 * row-reverse rule is gone and an explicit flex-direction: row
 * rule records the natural flow for all three input-row classes. */
test('v48: RTL input rows keep natural flow so buttons land on the left (round 20 reverses round 12)', () => {
  assert.match(styles, /html\[dir="rtl"\] \.paste-box,\s*html\[dir="rtl"\] \.search-row,\s*html\[dir="rtl"\] \.scan-login-other \{\s*flex-direction: row;/,
    'paste-box, search-row and scan-login-other MUST keep natural row flow under RTL (round 20 owner order)');
  assert.ok(!/row-reverse/.test(styles.replace(/\/\*[\s\S]*?\*\//g, '')),
    'no row-reverse declaration may remain in the stylesheet');
  assert.match(styles, /\.lib-toolbar \{ flex-wrap: wrap;/,
    'the library toolbar wraps instead of sliding behind the search box');
});

/* ---------------------------------------------------------- item 4 ------ */
test('v42 item4: the library page carries the presence note in all languages', () => {
  assert.match(indexHtml, /data-i18n="libraryNote"/, 'library page must render the note');
  for (const lg of Object.keys(DICTS)) assert.ok(DICTS[lg].libraryNote, `libraryNote ${lg}`);
});

/* ---------------------------------------------------------- item 5 ------ */
test('v42 item5: settings has the designed sections and no network card', () => {
  // v4.4 removed the secSubsThumb section at the owner's order
  // (subtitle/thumbnail choices live in the download preview now).
  // v4.7 removed the secDownloads section the same way (quality
  // lives per platform and per download now); the live guards for
  // the new shape are in test/v47.test.js.
  for (const key of ['secGeneral', 'secAboutCard']) {
    assert.match(indexHtml, new RegExp(`data-i18n="${key}"`), `settings section ${key} present`);
  }
  assert.doesNotMatch(indexHtml, /data-i18n="secDownloads"/, 'downloads section removed in v4.7');
  assert.doesNotMatch(indexHtml, /id="s-quality"/, 'global quality select removed in v4.7');
  assert.doesNotMatch(indexHtml, /id="s-subsmode"|id="s-thumbmode"|id="s-sublang"/, 'global sub/thumb settings removed in v4.4');
  assert.doesNotMatch(indexHtml, /id="page-diagnostics"/, 'diagnostics panel removed');
  assert.doesNotMatch(indexHtml, /secNetwork/, 'global network section removed from settings');
});
test('v42 item5: personalization shipped in v4.2, REMOVED in v4.5 at the owner order', () => {
  // Superseded: the owner tested v4.4 and ordered the whole
  // personalization set out ("امکان شخصی سازی برنامه ... حذفش کن").
  // The live guards for the removal live in test/v45.test.js; this
  // test now only pins that the v4.2 controls are gone.
  for (const id of ['s-accent', 's-density', 's-startpage', 's-thumbsize', 's-home-platforms', 's-home-sites']) {
    assert.doesNotMatch(indexHtml, new RegExp(`id="${id}"`), `#${id} removed in v4.5`);
  }
  assert.doesNotMatch(appJs, /function applyPersonalization\(\)/, 'personalization no longer applied');
  assert.doesNotMatch(appJs, /const ACCENTS/, 'accent presets removed');
});

/* ---------------------------------------------------------- item 6 ------ */
test('v42 item6: no global connection UI remains; the live route shows on site pages, and since v6.1.5 on the platform page too', () => {
  assert.doesNotMatch(indexHtml, /id="net-chip"/, 'topbar connection chip removed');
  assert.doesNotMatch(indexHtml, /id="s-tunnelmode"/, 'global tunnel setting removed');
  assert.doesNotMatch(appJs, /refreshDiagnostics|renderNetChip/, 'removed renderers stay removed');
  // v4.10 superseded the platform connection CARD entirely - but
  // v6.1.5 (round 5, the owner's order) brings the route back to
  // the platform page as ONE quiet line (badge + sentence), not a
  // card: he could not tell which connection a platform's
  // downloads were using. The SITE pages keep their card and its
  // plain line (renderPfConnState).
  assert.match(indexHtml, /id="pf-conn-state"/, 'platform page carries the one-line connection row (v6.1.5)');
  assert.doesNotMatch(indexHtml, /id="pf-conn-card"/, 'no platform connection card - only the line');
  assert.match(indexHtml, /id="site-conn-state"/, 'site pages keep the plain state line');
  assert.match(appJs, /function renderPfConnState\(/, 'state line derives from the live tunnel status only');
});

/* ---------------------------------------------------------- item 8 ------ */
test('v42 item8: google play has a provider, a route default and a strip tile', () => {
  const P = require('../src/providers');
  assert.equal(P.detect('https://play.google.com/store/apps/details?id=x'), 'play');
  const R = require('../src/routes');
  assert.equal(R.policyOf({}, 'play'), 'auto');
  assert.match(appJs, /play: 'googleplay'/, 'the strip maps play to the bundled googleplay logo');
  // v4.10: no account card exists at all; Play simply never shows
  // the login row (it is not a weblogin platform).
  assert.doesNotMatch(indexHtml, /id="pf-account-card"/, 'the account card is gone entirely');
  assert.match(indexHtml, /id="pf-login-row"/, 'the platform page carries only the login row');
});

/* ---------------------------------------------------------- item 9 ------ */
test('v42 item9: the in-app login is wired end to end', () => {
  const main = read('main.js');
  const preload = read('preload.js');
  assert.match(main, /persist:kaman-ig/, 'login window uses its own persistent partition');
  assert.match(main, /accounts\/login/, 'login window opens instagram login');
  assert.match(main, /sessionFromCookies/, 'main builds the session from the partition cookies');
  assert.match(main, /igWebSession/, 'the stored web session feeds igSession');
  assert.match(preload, /igLogin/, 'preload exposes the login controls');
  // v4.10: the advanced select that offered the weblogin method is
  // gone with the connection card; the in-app login is simply the
  // default on restricted platforms, configured nowhere.
  assert.doesNotMatch(indexHtml, /id="pf-account-mode"/, 'no account method select remains');
  assert.match(appJs, /mode: 'weblogin'/, 'a first visit to a restricted platform defaults to the in-app login');
  assert.match(indexHtml, /id="pf-ig-login"/, 'the login block is on the platform page');
});
test('v42 item9b: the in-app login is generalized to every restricted platform', () => {
  const main = read('main.js');
  const preload = read('preload.js');
  const A = require('../src/accounts');
  // The mode is offered on all seven restricted platforms, first in
  // the select, and resolves to the platform flag for the yt-dlp
  // six (Instagram keeps its api/v1 session flag).
  assert.deepEqual(A.WEBLOGIN_PLATFORMS, ['instagram', 'youtube', 'tiktok', 'x', 'pinterest', 'reddit', 'vimeo']);
  for (const id of ['youtube', 'tiktok', 'x', 'pinterest', 'reddit', 'vimeo']) {
    assert.deepEqual(A.resolveForPlatform({ [id]: { mode: 'weblogin' } }, id), { webLogin: id }, id);
  }
  // Main: per-platform partitions + derived cookies file + the
  // opts/job translation at the IPC boundary (so the bot-wall
  // rotation guard in yt.js sees real cookies and stays off).
  assert.match(main, /require\('\.\/src\/weblogin'\)/, 'main uses the weblogin specs');
  assert.match(main, /ipcMain\.handle\('wl:login'/, 'generic login IPC exists');
  assert.match(main, /ipcMain\.handle\('wl:logout'/, 'generic logout IPC exists');
  assert.match(main, /function resolveSessionOpts\(/, 'opts translation exists');
  assert.match(main, /job\.webLogin/, 'download jobs translate the flag too');
  assert.match(preload, /wlLogin/, 'preload exposes the generic login controls');
  assert.match(indexHtml, /id="pf-wl-login"/, 'the generic login block is on the platform page');
  assert.match(appJs, /renderWlLogin/, 'the renderer drives the generic login card');
  // The generic card strings exist in all 7 languages, jargon-free
  // in the primary wording.
  for (const lg of Object.keys(DICTS)) {
    const d = DICTS[lg];
    for (const k of ['webLoginBtn', 'webLogoutBtn', 'webLoggedIn', 'webLoggedOut', 'webLoginNote', 'webChallengeNote']) {
      assert.ok(d[k], `${k} ${lg}`);
    }
  }
  assert.ok(!/کوکی/.test(DICTS.fa.webLoginNote), 'fa login note must not mention cookies');
  assert.ok(!/cookies/i.test(DICTS.en.webLoginNote), 'en login note must not mention cookies');
});
test('v42 item9+directive: the primary instagram message has no jargon and names the next tap', () => {
  const fa = DICTS.fa.igAccountNeeded;
  assert.ok(!/کوکی/.test(fa), 'fa message must not mention cookies');
  assert.match(fa, /ورود به اینستاگرام/, 'fa message points at the Login button');
  const en = DICTS.en.igAccountNeeded;
  assert.ok(!/cookies/i.test(en), 'en message must not mention cookies');
  assert.match(en, /Log in to Instagram/, 'en message points at the Login button');
});

/* --------------------------------------------------------- item 10 ------ */
test('v42 item10: no explore block inside platform pages; search sits below the paste box (round 7, item 5)', () => {
  assert.doesNotMatch(indexHtml, /id="explore-wrap"/, 'explore block removed from the platform page');
  assert.doesNotMatch(appJs, /renderExploreGrid/, 'explore renderer removed');
  // Round 7, item 5 (owner's layout complaint): the YouTube
  // search section moved BELOW the paste box - results used to
  // render between the search box and the link box.
  const searchIdx = indexHtml.indexOf('id="pf-search-section"');
  const pasteIdx = indexHtml.indexOf('id="pf-url"');
  assert.ok(searchIdx > -1 && pasteIdx > -1 && pasteIdx < searchIdx, 'paste box precedes the youtube search section');
  assert.match(appJs, /platformLogoImg\(p\.id\)/, 'platform header uses the bundled logo chip');
});

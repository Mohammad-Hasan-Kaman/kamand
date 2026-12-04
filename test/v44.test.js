'use strict';
/**
 * v4.4.0 guards for the owner's v4.3.0 test report:
 *  1. platform connection is exactly two states (Normal / With my
 *     account) - no user-facing route choice anywhere;
 *  2. no global subtitle/thumbnail settings; the preview asks per
 *     download and only when the content offers subtitles; the
 *     thumbnail choice is gone from the preview too;
 *  3. Library/History thumbnails: loose folder matching + a frame
 *     grabbed from the video itself;
 *  4. directory icons: bundled parent-domain fallback.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const appJs = read('renderer/app.js');
const indexHtml = read('renderer/index.html');
const mainJs = read('main.js');
const i18n = require('../src/i18n.js');
const DICTS = {};
for (const l of i18n.langs) DICTS[l] = i18n.getI18n(l);
const media = require('../src/media');

/* ------------------------------------------------------------- 1 ------ */
test('v44 conn: the platform page has NO connection UI anymore (v4.10)', () => {
  // v4.4 gave the platform page a two-state connection switch;
  // v4.10 removed the whole card at the owner's order. The login
  // row is all that remains. The card's title string stays (the
  // SITE pages' card still uses it); the mode strings were pruned
  // from the dictionaries in v5.0 - nothing renders them anymore.
  assert.doesNotMatch(indexHtml, /id="pf-conn-mode"/);
  assert.doesNotMatch(indexHtml, /data-conn="normal"/);
  assert.doesNotMatch(appJs, /function connUiState\(/);
  assert.match(indexHtml, /id="pf-login-row"/, 'only the login row remains');
  for (const lg of Object.keys(DICTS)) {
    assert.ok(DICTS[lg].connTitle, `connTitle present in ${lg} (site card)`);
    for (const k of ['connNormal', 'connAccount', 'connAdvanced', 'connSecure', 'connDirect', 'connDetails']) {
      assert.ok(!(k in DICTS[lg]), `${k} pruned in ${lg} (v5.0)`);
    }
  }
});

test('v44 conn: no route choice or VPN notice remains in the UI', () => {
  assert.doesNotMatch(indexHtml, /pf-route-mode|pf-vpn-notice|routeForPlatform/);
  assert.doesNotMatch(appJs, /#pf-route-mode|maybeShowVpnNotice|renderPfRouteState/);
  // v6.0.0: routing resolves through the measured per-site
  // policy under the user's one global connection mode - still
  // no PER-PLATFORM route choice anywhere (the v4.4 rule), and
  // the platform defaults live inside routes.policyForUrl.
  assert.match(appJs, /R\.policyForUrl\(url, P\.detect/, 'routing resolves from the per-site policy');
  assert.match(appJs, /R\.effectivePolicy\(cfg\.connMode/, 'the one connection mode applies over it');
});

test('v44 conn: technical account methods are not configured anywhere in the UI (v4.10)', () => {
  // The collapsed advanced block is gone with the card. Stored
  // browser/file entries still resolve in accounts.js; the UI
  // simply offers no editor for them anymore.
  assert.doesNotMatch(indexHtml, /id="pf-conn-advanced"/);
  assert.doesNotMatch(indexHtml, /id="pf-account-mode"/);
  assert.doesNotMatch(appJs, /function savePfAccount|#pf-account-mode'\)\.addEventListener/, 'no account editor wiring remains');
});

/* ------------------------------------------------------------- 2 ------ */
test('v44 settings: global subtitle/thumbnail settings are gone', () => {
  assert.doesNotMatch(indexHtml, /id="s-subsmode"|id="s-thumbmode"|id="s-sublang"|secSubsThumb/);
  assert.doesNotMatch(appJs, /#s-subsmode|#s-thumbmode|#s-sublang/);
  assert.doesNotMatch(appJs, /cfg\.subsMode|cfg\.thumbMode|cfg\.defaultSubLang/);
});

test('v44 preview: subtitle choice only when subtitles exist; thumbnail is opt-in, off by default (round 7, item 1)', () => {
  // Round 7, item 1 (owner's order): thumbnails are opt-in with
  // default OFF - the old always-write thumbMode: 'separate' is
  // gone. The per-content checkbox (data-role="thumb") decides,
  // falling back to the cfg.downloadThumb default (false).
  assert.doesNotMatch(appJs, /data-role="thumbmode"/);
  assert.match(appJs, /downloadThumb: false/, 'thumbnail opt-in defaults to off');
  assert.match(appJs, /data-role="thumb"/, 'the preview offers a per-content thumbnail checkbox');
  assert.match(appJs, /thumbBox \? \(thumbBox\.checked \? 'separate' : 'disabled'\)/, 'the checkbox decides the thumbnail for this download');
  assert.match(appJs, /thumbMode: cfg\.downloadThumb \? 'separate' : 'disabled'/, 'jobs write the thumbnail only when opted in');
  assert.match(appJs, /info\.subtitles && info\.subtitles\.length/, 'subtitle block gated on real subtitles');
});

/* ------------------------------------------------------------- 3 ------ */
test('v44 media: loose folder thumb matches a media stem, not the folder name', () => {
  // The owner's real case: folder keeps "<title> [<id>]", yt-dlp
  // truncated both file stems.
  const names = ['حسین طاهری ｜ گر نگاهی به.mp4', 'حسین طاهری ｜ گر نگاهی به.webp'];
  assert.equal(media.pickFolderThumbLoose(names, 'حسین طاهری ｜ گر نگاهی به ما | Hosein Taheri [g7qttBaXOvo]'),
    'حسین طاهری ｜ گر نگاهی به.webp');
});

test('v44 media: loose folder thumb falls back to the only image; exact match still wins', () => {
  assert.equal(media.pickFolderThumbLoose(['a.mp4', 'cover.jpg'], 'Some Title [x]'), 'cover.jpg');
  assert.equal(media.pickFolderThumbLoose(['Some Title [x].mp4', 'Some Title [x].webp', 'other.jpg'], 'Some Title [x]'),
    'Some Title [x].webp');
  assert.equal(media.pickFolderThumbLoose(['a.mp4', 'b.mkv', 'x.jpg', 'y.jpg'], 'F [z]'), null);
  assert.equal(media.pickFolderThumbLoose([], 'F'), null);
});

test('v44 main: library + history use the loose picker and the frame-grab cache', () => {
  assert.match(mainJs, /pickFolderThumbLoose/);
  assert.match(mainJs, /frameThumb/);
  assert.match(mainJs, /path\.join\(app\.getPath\('userData'\), 'thumbs'\)/);
  const yt = read('src/yt.js');
  assert.match(yt, /frameThumb\(filePath, outPath\)/);
});

/* ------------------------------------------------------------- 4 ------ */
test('v44 icons: faviconImg falls back to a bundled parent domain before the network', () => {
  assert.match(appJs, /Parent-domain fallback \(v4\.4\)/);
  assert.match(appJs, /parts\.slice\(i\)\.join\('\.'\)/);
});

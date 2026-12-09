'use strict';
/**
 * v5.1.0 - measured site tiers (full test 2026-11-22: 1711 extractors,
 * 3573 test URLs, plus the logged retest of the 316 download
 * failures). The site page opens only for catalogued sites
 * (proven / fetch / login); broken, dead, geo-locked and untested
 * hosts fall through to the generic flow, where the download engine
 * still tries them. Nothing here touches the engine itself.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SD = require('../src/sitedata');
const SV = require('../src/services');
const i18n = require('../src/i18n');

test('tiers: measured counts match the truth table (retest upgrades applied)', () => {
  const counts = Object.fromEntries(
    Object.entries(SD.SITE_STATUS).map(([k, v]) => [k, v.length]));
  assert.deepEqual(counts, {
    proven: 467, fetch: 164, login: 31, geo: 8,
    dead: 136, broken: 304, untested: 43,
  });
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  assert.equal(total, 1153);
});

test('tiers: no adult site and no dropped (non-destination) site is listed', () => {
  const P = require('../src/providers');
  const listed = new Set(Object.values(SD.SITE_STATUS).flat());
  // The full test's case list accidentally included three adult
  // extractors (FourTube, RedGifsSearch, RedGifsUser); the
  // generator drops them by the app's own blocklists. Both lists
  // are checked: a key can be missing from ADULT_SITES while its
  // domain is still an adult host (redgifssearch/redgifsuser).
  for (const k of listed) {
    assert.ok(!P.ADULT_SITES.includes(k), `${k} is an adult site`);
    const d = SD.SITE_DOMAINS[k];
    assert.ok(!d || !P.ADULT_HOSTS.some((h) => d === h || d.endsWith('.' + h)),
      `${k} (${d}) is an adult host`);
    assert.ok(!SD.isDroppedSite(k), `${k} is a dropped site`);
  }
});

test('tiers: every tier value is one of the seven known tiers', () => {
  const known = new Set(['proven', 'fetch', 'login', 'geo', 'dead', 'broken', 'untested']);
  for (const [tier, keys] of Object.entries(SD.SITE_STATUS)) {
    assert.ok(known.has(tier), tier);
    assert.ok(keys.length > 0, tier);
    assert.equal(new Set(keys).size, keys.length, `${tier} has duplicates`);
  }
});

test('statusForDomain: proven, fetch and login resolve; geo and unknown do not', () => {
  // r25 V-3: Vimeo is login-gated since yt-dlp 2026.11.23 - it is
  // no longer 'proven' (an anonymous download cannot work).
  assert.equal(SD.statusForDomain('vimeo.com'), 'login');
  assert.equal(SD.statusForDomain('www.vimeo.com'), 'login');
  assert.equal(SD.statusForDomain('www.twitch.tv'), 'proven');
  assert.equal(SD.statusForDomain('france.tv'), 'fetch');
  assert.equal(SD.statusForDomain('reddit.com'), 'login');
  assert.equal(SD.statusForDomain('old.reddit.com'), 'login');
  assert.equal(SD.statusForDomain('mxplayer.in'), 'geo');
  assert.equal(SD.statusForDomain('nebula.tv'), 'proven'); // NebulaClass is free
  assert.equal(SD.statusForDomain('unknown123.example'), null);
  // A subdomain never inherits a stray first-label tier.
  assert.equal(SD.statusForDomain('news.bbc.co.uk'), 'proven');
});

test('statusForDomain: app-own resolvers carry no yt-dlp tier', () => {
  // Aparat's yt-dlp extractor is broken, but the app resolves Aparat
  // through its own API - the measured tier must not describe it.
  assert.equal(SD.statusForDomain('aparat.com'), null);
  assert.equal(SD.statusFor('Aparat'), 'broken');
});

test('catalogue: only proven/fetch/login hosts open a site page', () => {
  assert.equal(SV.isCatalogued('https://vimeo.com/123'), true);
  assert.equal(SV.isCatalogued('https://nebula.tv/video/x'), true); // login tier
  assert.equal(SV.isCatalogued('https://france.tv/x'), true); // fetch tier
  assert.equal(SV.isCatalogued('https://mxplayer.in/x'), false); // geo
  assert.equal(SV.isCatalogued('https://amara.org/videos/x'), false); // dead content
  assert.equal(SV.isCatalogued('https://unknown123.example/x'), false);
  // Curated services keep their pages through the service leg,
  // not the measured table.
  assert.equal(SV.isCatalogued('https://aparat.com/v/x'), false);
  assert.ok(SV.serviceForUrl('https://aparat.com/v/x'));
});

test('catalogue: the generic flow still accepts dropped sites', () => {
  // Leaving the catalogue must not block the engine: a geo-locked
  // or broken site's link is still a supported URL for the fetch
  // flow (the info call gives the real verdict per link).
  assert.equal(SV.isSupportedUrl('https://mxplayer.in/show/x'), true);
  assert.equal(SV.isSupportedUrl('https://www.raisport.rai.it/x'), true);
  assert.equal(SV.isSupportedUrl('https://example.com/video.mp4'), true);
});

test('format: the app never forces the worst format (the retest proved default selection is what fixes the 87)', () => {
  const yt = fs.readFileSync(path.join(__dirname, '..', 'src', 'yt.js'), 'utf8');
  assert.ok(!/['"]worst['"]/.test(yt), 'yt.js must not hard-code -f worst');
});

test('live/ffmpeg: the download builder hands yt-dlp the bundled ffmpeg location (the WinError 2 cluster was the harness running without it)', () => {
  const { YtdlpService } = require('../src/yt');
  // Vendor dir WITH ffmpeg (as the packaged build ships it).
  const vd = fs.mkdtempSync(path.join(os.tmpdir(), 'vd-'));
  fs.mkdirSync(path.join(vd, 'ffmpeg'));
  fs.writeFileSync(path.join(vd, 'ffmpeg', 'ffmpeg.exe'), '');
  const yt = new YtdlpService(vd);
  const args = yt._downloadArgs({ outDir: '/tmp', kind: 'video' }, null, false, null, null);
  const i = args.indexOf('--ffmpeg-location');
  assert.ok(i >= 0, 'ffmpeg-location must be passed when the bundled ffmpeg exists');
  assert.equal(args[i + 1], path.join(vd, 'ffmpeg'));
  assert.ok(!args.includes('worst'), 'the app never forces -f worst');
  // Vendor dir WITHOUT ffmpeg: the flag is simply omitted.
  const vd2 = fs.mkdtempSync(path.join(os.tmpdir(), 'vd2-'));
  const yt2 = new YtdlpService(vd2);
  assert.ok(!yt2._downloadArgs({ outDir: '/tmp', kind: 'video' }, null, false, null, null)
    .includes('--ffmpeg-location'));
  fs.rmSync(vd, { recursive: true, force: true });
  fs.rmSync(vd2, { recursive: true, force: true });
});

test('i18n: the site-status line exists in all seven languages', () => {
  for (const lang of i18n.langs) {
    const L = i18n.getI18n(lang);
    for (const k of ['siteStatusProven', 'siteStatusFetch', 'siteStatusLogin']) {
      assert.ok(typeof L[k] === 'string' && L[k].length > 0, `${lang}.${k}`);
    }
  }
});

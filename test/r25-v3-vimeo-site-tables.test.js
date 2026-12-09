'use strict';
/**
 * Round 25, wave 1, V-3: the measured tables still called Vimeo
 * "tested and working" on a direct route, although since
 * yt-dlp 2026.11.23 every Vimeo video needs a sign-in (live VM
 * probe: `The web client only works when logged-in`, ~3 s) and
 * vimeo.com is filtered in Iran. The status moves proven ->
 * login and the route moves direct -> tunnel, so the site page
 * tells the truth and 'auto' mode fetches through the tunnel
 * instead of hanging on a filtered direct host (r24: a 303,372 ms
 * timeout with no card).
 *
 * The tunnel entry records reachability, not a proven download:
 * no signed-in Vimeo download has been proven yet (V-1 blocks
 * the download path; the live login test is the user's). See the
 * note on SITE_ROUTE in src/sitedata.js.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const SD = require('../src/sitedata');
const R = require('../src/routes');
const P = require('../src/providers');
const SV = require('../src/services');

const routeOf = (u) => SD.routeForUrl(u);
const policy = (u) => R.policyForUrl(u, P.detect, routeOf);

test('vimeo status: login tier, not proven - the site page must ask for a sign-in', () => {
  assert.ok(!SD.SITE_STATUS.proven.includes('vimeo'), 'vimeo must leave proven');
  assert.ok(SD.SITE_STATUS.login.includes('vimeo'), 'vimeo must join login');
  assert.equal(SD.statusFor('vimeo'), 'login');
  assert.equal(SD.statusForDomain('vimeo.com'), 'login');
  assert.equal(SD.statusForDomain('www.vimeo.com'), 'login');
  assert.equal(SD.statusForDomain('player.vimeo.com'), 'login');
  // Login-tier sites are still catalogued: the site page opens,
  // now with the sign-in line instead of "tested and works".
  assert.equal(SV.isCatalogued('https://vimeo.com/76979871'), true);
});

test('vimeo route: tunnel, not direct - auto mode must not pin it to a filtered host', () => {
  assert.ok(!SD.SITE_ROUTE.direct.includes('vimeo'), 'vimeo must leave direct');
  assert.ok(SD.SITE_ROUTE.tunnel.includes('vimeo'), 'vimeo must join tunnel');
  assert.equal(SD.routeForDomain('vimeo.com'), 'tunnel');
  assert.equal(SD.routeForDomain('www.vimeo.com'), 'tunnel');
  assert.equal(SD.routeForDomain('player.vimeo.com'), 'tunnel');
  assert.equal(SD.routeForUrl('https://vimeo.com/76979871'), 'tunnel');
  assert.equal(policy('https://vimeo.com/76979871'), 'tunnel');
  assert.equal(policy('https://player.vimeo.com/video/76979871'), 'tunnel');
});

test('vimeo route: in auto mode the tunnel snapshot is used when it is up', () => {
  const snap = 'http://127.0.0.1:9999';
  assert.equal(R.effectivePolicy('auto', policy('https://vimeo.com/76979871')), 'tunnel');
  assert.equal(R.routeArg('tunnel', snap), snap, 'fetch goes through the tunnel');
  assert.equal(R.routeArg('tunnel', ''), '', 'no tunnel, no invented proxy');
  // The user's explicit connection choice still wins over the
  // per-site policy (direct mode never touches the tunnel).
  assert.equal(R.effectivePolicy('direct', 'tunnel'), 'direct');
  assert.equal(R.effectivePolicy('tunnel', 'tunnel'), 'tunnel');
});

test('vimeo status text: the login line exists in all seven languages', () => {
  const I18N = require('../src/i18n');
  for (const lang of I18N.langs) {
    const L = I18N.getI18n(lang);
    assert.ok(typeof L.siteStatusLogin === 'string' && L.siteStatusLogin.length > 0, `${lang}.siteStatusLogin`);
  }
});

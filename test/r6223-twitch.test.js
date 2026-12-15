'use strict';
/**
 * 6.2.23: Twitch find/download.
 *
 * Root causes pinned here:
 *  1. renderer sitePolicyFor read a bare `SD` no script defines,
 *     so the measured-route lookup threw, was swallowed as "no
 *     measurement", and Twitch (measured direct) silently rode
 *     'auto' - pinned to the tunnel snapshot.
 *  2. A measured-direct site was plain 'direct': one route, no
 *     ladder behind it. It is 'measured-direct' now - direct
 *     first in auto mode, the tunnel behind it on failure, and
 *     an explicit tunnel/direct connection mode still wins.
 *  3. Twitch's bare metadata 403 was terminal in the engine
 *     ladder (not an egress refusal), so the working route
 *     behind it never ran.
 *  4. An offline channel surfaced the raw extractor sentence
 *     and, queued, retried forever. It is a plain localized
 *     message and a hard failure now.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const R = require('../src/routes');
const P = require('../src/providers');
const SD = require('../src/sitedata');
const Q = require('../src/queue');
const I18N = require('../src/i18n');
const { isEgressRejection, isInfoRetryable } = require('../src/yt');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const policy = (u) => R.policyForUrl(u, P.detect, (x) => SD.routeForUrl(x));

test('r6223: Twitch rides auto - tunnel first, ladder behind it', () => {
  // Measured direct, but direct extraction measured ~20 s live
  // against ~3 s through the tunnel (2026-12-15): the platform
  // default wins, and the engine ladder's direct leg covers a
  // tunnel-egress refusal.
  for (const u of [
    'https://clips.twitch.tv/SoftRudeTortoiseBCouch-NcZOwiFh-AF01SVl',
    'https://www.twitch.tv/videos/2950034949',
    'https://www.twitch.tv/rubius',
    'https://www.twitch.tv/rubius/clip/SomeClipSlug-abc',
  ]) {
    assert.equal(policy(u), 'auto', u);
    assert.equal(R.routeArg(R.effectivePolicy('auto', policy(u)), 'socks5h://127.0.0.1:1820'), 'socks5h://127.0.0.1:1820', u);
    assert.equal(R.routeArg(R.effectivePolicy('auto', policy(u)), ''), '', u);
  }
  // Other measured-direct sites keep the direct-first ladder.
  assert.equal(policy('https://www.dailymotion.com/video/x1'), 'auto'); // 6.2.28: direct leg times out live
  assert.equal(R.effectivePolicy('auto', 'measured-direct'), 'direct-first');
});

test('r6223: explicit connection modes still win for measured-direct', () => {
  assert.equal(R.effectivePolicy('tunnel', 'measured-direct'), 'tunnel');
  assert.equal(R.effectivePolicy('direct', 'measured-direct'), 'direct');
  assert.equal(R.effectivePolicy('auto', 'measured-direct'), 'direct-first');
  // The Iranian-host every-mode exception is untouched.
  assert.equal(R.effectivePolicy('tunnel', 'direct-first'), 'direct-first');
  assert.equal(policy('https://www.aparat.com/v/xyz'), 'direct-first');
  // Platforms with their own default keep it.
  assert.equal(policy('https://www.youtube.com/watch?v=x'), 'auto');
});

test('r6223: renderer names the measured table, no bare SD', () => {
  const app = read('renderer/app.js');
  assert.ok(!app.includes('(u) => SD.routeForUrl(u)'),
    'the undefined bare SD lookup must be gone');
  assert.ok(app.includes('window.KamanSiteData'),
    'sitePolicyFor reads window.KamanSiteData');
});

test('r6223: Twitch metadata 403 is an egress refusal', () => {
  const e403 = 'ERROR: Unable to download JSON metadata: HTTP Error 403: Forbidden';
  assert.equal(isEgressRejection(e403, 'https://www.twitch.tv/videos/1'), true);
  assert.equal(isEgressRejection(e403, 'https://clips.twitch.tv/x'), true);
  assert.equal(isInfoRetryable(e403, false, 'https://www.twitch.tv/rubius'), true);
  // A 404 stays terminal; another host's bare 403 is unchanged.
  assert.equal(isEgressRejection('HTTP Error 404', 'https://www.twitch.tv/videos/1'), false);
  assert.equal(isEgressRejection(e403, 'https://www.tiktok.com/@a/video/1'), false);
});

test('r6223: offline channel is terminal, with localized words x7', () => {
  const msg = 'ERROR: [twitch:stream] rubius: The channel is not currently live';
  assert.equal(Q.isRetryableFailure(msg, 'twitch'), false);
  assert.equal(Q.isRetryableFailure('This video is only available to subscribers', 'twitch'), false);
  const app = read('renderer/app.js');
  assert.ok(app.includes('errTwitchOffline'), 'friendly/terminal mapping uses the key');
  assert.ok(app.includes('errTwitchSubOnly'), 'subscriber-only mapping uses the key');
  for (const l of ['fa', 'en', 'de', 'ar', 'es', 'ru', 'zh']) {
    const s = I18N.getI18n(l);
    assert.ok(s.errTwitchOffline && s.errTwitchOffline.length > 10, `${l}.errTwitchOffline`);
    assert.ok(s.errTwitchSubOnly && s.errTwitchSubOnly.length > 10, `${l}.errTwitchSubOnly`);
    assert.ok(!/not currently live|ERROR:/i.test(s.errTwitchOffline), `${l} carries no raw extractor text`);
  }
});

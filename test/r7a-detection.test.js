'use strict';
/**
 * r7a detection tests (round 7, items 14/16/18/21/23/24/28/30/33/34):
 * the ten curated services detect as themselves instead of 'web',
 * lnkd.in resolves to LinkedIn, and the route policy keeps each
 * service's measured route instead of regressing to 'auto'.
 * Pure logic, no network, no Electron.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const P = require('../src/providers');
const S = require('../src/services');
const R = require('../src/routes');
const SD = require('../src/sitedata');

const CASES = [
  ['https://github.com/yt-dlp/yt-dlp/releases/latest', 'github'],
  ['https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT', 'spotify'],
  ['https://music.apple.com/us/album/never-gonna-give-you-up/1559885420?i=1559885421', 'applemusic'],
  ['https://lnkd.in/p/dp3qQrzn', 'linkedin'],
  ['https://www.linkedin.com/posts/innovation-3dprinting-entrepreneurstories-ugcPost-7533487136679899136-q-JU/', 'linkedin'],
  ['https://www.facebook.com/watch/?v=267770804789936', 'facebook'],
  ['https://fb.watch/abc123/', 'facebook'],
  ['https://clips.twitch.tv/OpenFitFlyAliens-LmKLK5nXO3J6kLFp', 'twitch'],
  ['https://soundcloud.com/marshmellomusic/alone', 'soundcloud'],
  ['https://www.aparat.com/v/j96oqjv', 'aparat'],
  ['https://t.me/telegram/451', 'telegram'],
  ['https://www.reddit.com/r/videos/comments/88ll08/x/', 'reddit'],
];

test('detect: the ten curated services detect as themselves, not web', () => {
  for (const [url, id] of CASES) {
    assert.equal(P.detect(url), id, url);
    assert.equal(P.getProvider(id).nameKey, S.serviceById(id).nameKey, url);
    assert.equal(S.serviceForUrl(url).id, id, url);
    assert.equal(S.isSupportedUrl(url), true, url);
  }
});

test('detect: lookalikes and aggregators still fall back to web', () => {
  assert.equal(P.detect('https://github.com.evil.example/yt-dlp/yt-dlp'), 'web');
  assert.equal(P.detect('https://notgithub.com/x'), 'web');
  assert.equal(P.detect('https://streamscharts.com/clips?clip=OpenFitFlyAliens-LmKLK5nXO3J6kLFp&channel=stylishnoob4&platform=twitch'), 'web');
  assert.equal(S.serviceForUrl('https://streamscharts.com/clips?clip=x'), null);
  assert.equal(S.isSupportedUrl('https://streamscharts.com/clips?clip=x'), false);
});

test('routes: a service id without a platform default keeps its measured route', () => {
  const routeOf = (u) => SD.routeForUrl(u);
  // Facebook/Telegram/SoundCloud (and TED) ride 'auto' since
  // 6.2.30 (b8c1b76): direct timed out live while the tunnel
  // answered in ~2 s, so the platform default wins over the
  // measured table - the Twitch/Dailymotion/Bilibili pattern.
  assert.equal(R.policyForUrl('https://www.facebook.com/watch/?v=267770804789936', P.detect, routeOf), 'auto');
  assert.equal(R.policyForUrl('https://clips.twitch.tv/OpenFitFlyAliens-LmKLK5nXO3J6kLFp', P.detect, routeOf), 'auto');
  assert.equal(R.policyForUrl('https://t.me/telegram/451', P.detect, routeOf), 'auto');
  assert.equal(R.policyForUrl('https://soundcloud.com/marshmellomusic/alone', P.detect, routeOf), 'auto');
  // No platform default: the measured route still stands.
  assert.equal(R.policyForUrl('https://www.linkedin.com/posts/x', P.detect, routeOf), 'measured-direct');
  assert.equal(R.policyForUrl('https://archive.org/details/x', P.detect, routeOf), 'measured-direct');
  assert.equal(R.policyForUrl('https://www.aparat.com/v/j96oqjv', P.detect, routeOf), 'direct-first');
  // Platforms with their own default keep it, whatever the table says.
  assert.equal(R.policyForUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ', P.detect, routeOf), 'auto');
  assert.equal(R.policyForUrl('https://www.tiktok.com/@x/video/1', P.detect, routeOf), 'auto');
  assert.equal(R.policyForUrl('https://example.com/video', P.detect, routeOf), 'auto');
});

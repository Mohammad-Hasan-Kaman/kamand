'use strict';
/**
 * Unit tests for src/routes.js - per-platform connection route
 * policy (v4.1): platform defaults, stored overrides, routable-id
 * resolution (Aparat included), and the proxy-argument mapping the
 * renderer hands to the main process.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const R = require('../src/routes');
const { detect } = require('../src/providers');

test('policies are exactly auto/direct/tunnel', () => {
  assert.deepEqual(R.ROUTE_POLICIES, ['auto', 'direct', 'tunnel']);
});

test('defaults: five platforms auto, aparat direct, unknown auto', () => {
  for (const id of ['youtube', 'pinterest', 'instagram', 'tiktok', 'x']) {
    assert.equal(R.policyOf(null, id), 'auto', id);
    assert.equal(R.policyOf({}, id), 'auto', id);
  }
  assert.equal(R.policyOf(null, 'aparat'), 'direct');
  assert.equal(R.policyOf({}, 'aparat'), 'direct');
  assert.equal(R.policyOf(null, 'web'), 'auto');
  assert.equal(R.policyOf(null, 'something-else'), 'auto');
});

test('stored values are NOT read: the default always wins (v5.0.4 review)', () => {
  // v4.1-v4.3 stored a per-platform choice; since v4.4 the route
  // is the app's own decision and the stored map is dead. A stale
  // value in an old settings file must change nothing.
  const routes = { youtube: 'direct', aparat: 'tunnel', tiktok: 'tunnel' };
  assert.equal(R.policyOf(routes, 'youtube'), 'auto');
  assert.equal(R.policyOf(routes, 'aparat'), 'direct');
  assert.equal(R.policyOf(routes, 'tiktok'), 'auto');
  assert.equal(R.policyOf(routes, 'x'), 'auto');
  assert.equal(R.policyOf({ aparat: 'bogus' }, 'aparat'), 'direct');
  assert.equal(R.policyOf({ youtube: '' }, 'youtube'), 'auto');
});

test('routeIdForUrl: aparat, platforms, web fallback', () => {
  assert.equal(R.routeIdForUrl('https://www.aparat.com/v/abc123', detect), 'aparat');
  assert.equal(R.routeIdForUrl('https://aparat.com/v/abc123', detect), 'aparat');
  assert.equal(R.routeIdForUrl('https://www.youtube.com/watch?v=1', detect), 'youtube');
  assert.equal(R.routeIdForUrl('https://www.tiktok.com/@x/video/1', detect), 'tiktok');
  assert.equal(R.routeIdForUrl('https://vimeo.com/123', detect), 'vimeo');
  assert.equal(R.routeIdForUrl('not a url', detect), 'web');
  assert.equal(R.routeIdForUrl('', detect), 'web');
});

test('isAparatHost matches aparat.com and subdomains only', () => {
  assert.equal(R.isAparatHost('https://www.aparat.com/v/x'), true);
  assert.equal(R.isAparatHost('https://m.aparat.com/v/x'), true);
  assert.equal(R.isAparatHost('https://notaparat.com/v/x'), false);
  assert.equal(R.isAparatHost('https://aparat.com.evil.example/v/x'), false);
  assert.equal(R.isAparatHost(''), false);
});

test('routeArg: direct pins the explicit direct route', () => {
  assert.equal(R.routeArg('direct', 'socks5h://127.0.0.1:1080'), 'direct');
  assert.equal(R.routeArg('direct', ''), 'direct');
});

test('routeArg: tunnel and auto follow the live tunnel snapshot', () => {
  const TUN = 'socks5h://127.0.0.1:1080';
  assert.equal(R.routeArg('tunnel', TUN), TUN);
  assert.equal(R.routeArg('auto', TUN), TUN);
  // tunnel down: empty snapshot - the main process ensures/falls back
  assert.equal(R.routeArg('tunnel', ''), '');
  assert.equal(R.routeArg('auto', ''), '');
  assert.equal(R.routeArg('auto', null), '');
});

test('v4.2: google play is a routable platform defaulting to auto', () => {
  assert.equal(R.policyOf({}, 'play'), 'auto');
  assert.equal(R.routeIdForUrl('https://play.google.com/store/apps/details?id=x', detect), 'play');
});

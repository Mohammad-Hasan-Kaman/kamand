'use strict';
// 6.2.30: TED/SoundCloud/Facebook/Telegram measured-direct was stale
// live (TED direct ~320 KiB/s vs tunnel ~3.6 MiB/s; the other three
// direct-timeout at 20 s, tunnel ~2 s, probed 2026-12-16).
const test = require('node:test');
const assert = require('node:assert');
const routes = require('../src/routes');
const providers = require('../src/providers');
const sitedata = require('../src/sitedata');

test('ted/soundcloud/facebook/telegram ride auto, not measured-direct', () => {
  for (const url of [
    'https://www.ted.com/talks/x',
    'https://soundcloud.com/x/y',
    'https://www.facebook.com/x',
    'https://t.me/x',
  ]) {
    assert.strictEqual(routes.policyForUrl(url, providers.detect, sitedata.routeForUrl), 'auto', url);
  }
});

test('linkedin/archive stay measured-direct, aparat direct-first', () => {
  assert.strictEqual(routes.policyForUrl('https://www.linkedin.com/x', providers.detect, sitedata.routeForUrl), 'measured-direct');
  assert.strictEqual(routes.policyForUrl('https://archive.org/details/x', providers.detect, sitedata.routeForUrl), 'measured-direct');
  assert.strictEqual(routes.policyForUrl('https://www.aparat.com/v/x', providers.detect, sitedata.routeForUrl), 'direct-first');
});

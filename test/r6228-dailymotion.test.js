'use strict';
/* 6.2.28 (owner's report): Dailymotion's tag read "other sites"
 * everywhere (queue, link entry, site page) because the 6.2.10
 * tiles (Dailymotion, Bilibili, TED, Archive.org) never got
 * provider entries, so detect() fell back to 'web'. And a removed
 * Dailymotion video leaked the raw extractor sentence
 * ("[dailymotion] xbt11zm: Not found") as the answer. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const P = require('../src/providers');
const S = require('../src/services');
const R = require('../src/routes');
const SD = require('../src/sitedata');
const Q = require('../src/queue');
const app = fs.readFileSync(path.join(root, 'renderer', 'app.js'), 'utf8');
const i18n = fs.readFileSync(path.join(root, 'src', 'i18n.js'), 'utf8');

test('every popular tile detects as itself, never web', () => {
  for (const s of S.SERVICES) {
    const url = 'https://' + s.domain + '/';
    assert.equal(P.detect(url), s.id, s.id + ' via ' + url);
  }
  assert.equal(P.detect('https://www.dailymotion.com/video/xbt11zm'), 'dailymotion');
  assert.equal(P.detect('https://dai.ly/xbt11zm'), 'dailymotion');
  assert.equal(P.detect('https://www.bilibili.com/video/BV1xx'), 'bilibili');
  assert.equal(P.detect('https://b23.tv/abc'), 'bilibili');
  assert.equal(P.detect('https://www.ted.com/talks/x'), 'ted');
  assert.equal(P.detect('https://archive.org/details/x'), 'archive');
});

test('dailymotion route is auto, not measured-direct', () => {
  const policy = R.policyForUrl(
    'https://www.dailymotion.com/video/xbt11zm', P.detect, SD.routeForUrl);
  assert.equal(policy, 'auto');
});

test('not-found errors map to the plain message, raw never stays', () => {
  assert.match(app, /not found[^]*?errNotFound/);
  assert.doesNotMatch(app, /fetchFailed \+ '[^']*' \+ m\.slice/);
  assert.equal((i18n.match(/errNotFound:/g) || []).length, 7);
});

test('a dead link never re-queues forever', () => {
  assert.equal(Q.isRetryableFailure('ERROR: [dailymotion] xbt11zm: Not found.', 'dailymotion'), false);
});

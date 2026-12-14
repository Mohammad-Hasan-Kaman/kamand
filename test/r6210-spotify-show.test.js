'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const sm = require('../src/streammatch');

test('6.2.10 spotify entity kind/id for every link type', () => {
  for (const kind of ['track', 'album', 'playlist', 'episode', 'show', 'artist']) {
    assert.deepEqual(sm.spotifyEntity(`https://open.spotify.com/${kind}/abc123`),
      { kind, id: 'abc123' }, kind);
    assert.deepEqual(sm.spotifyEntity(`https://open.spotify.com/intl-fa/${kind}/abc123?si=x`),
      { kind, id: 'abc123' }, kind);
  }
  assert.equal(sm.spotifyEntity('https://open.spotify.com/search/x'), null);
});

test('6.2.10 embed query carries name + subtitle (show case)', () => {
  const html = '<script id="__NEXT_DATA__" type="application/json">'
    + JSON.stringify({ props: { pageProps: { state: { data: { entity:
      { name: 'Carrie', subtitle: 'Stephen King' } } } } } })
    + '</script>';
  assert.equal(sm.spotifyEmbedQuery(html), 'Carrie Stephen King');
  assert.equal(sm.spotifyEmbedQuery('<html></html>'), '');
  assert.equal(sm.spotifyEmbedQuery(''), '');
});

test('6.2.10 stream match never throws the raw engine error', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(main, /spotifyEmbedQuery/);
  assert.match(main, /return streammatch\.noMatchInfo\(source, query, url\);/);
  const seg = main.slice(main.indexOf('async function streamMatchInfo'), main.indexOf('/* ------------------------------------------------ Google Play'));
  assert.doesNotMatch(seg, /throw lastErr/);
});

test('6.2.10 TubeGrab-list tiles present with 7-language names', () => {
  const { SERVICES, serviceForUrl } = require('../src/services');
  const ids = SERVICES.map((s) => s.id);
  for (const id of ['vimeo', 'dailymotion', 'bilibili', 'ted', 'archive']) {
    assert.ok(ids.includes(id), id);
  }
  assert.equal(serviceForUrl('https://vimeo.com/123').id, 'vimeo');
  assert.equal(serviceForUrl('https://www.dailymotion.com/video/x1').id, 'dailymotion');
  assert.equal(serviceForUrl('https://www.bilibili.com/video/BV1').id, 'bilibili');
  assert.equal(serviceForUrl('https://www.ted.com/talks/x').id, 'ted');
  assert.equal(serviceForUrl('https://archive.org/details/x').id, 'archive');
  const i18n = fs.readFileSync(path.join(__dirname, '..', 'src', 'i18n.js'), 'utf8');
  for (const k of ['svcDailymotion', 'svcBilibili', 'svcTed', 'svcArchive',
    'svcVimeoDesc', 'svcDailymotionDesc', 'svcBilibiliDesc', 'svcTedDesc', 'svcArchiveDesc']) {
    assert.equal((i18n.match(new RegExp(k + ':', 'g')) || []).length, 7, k);
  }
});

test('6.2.10 hit ranking keeps only title-relevant matches', () => {
  const hits = [
    { title: 'Interview with the Vampire Movie CLIP', url: 'a' },
    { title: 'Carrie Audiobook Part 1', url: 'b' },
    { title: 'Stephen King Carrie Audiobook', url: 'c' },
  ];
  assert.deepEqual(sm.rankHits('Carrie Stephen King', hits).map((h) => h.url), ['c', 'b']);
  assert.equal(sm.matchScore('Carrie Stephen King', 'Unrelated clip'), 0);
});


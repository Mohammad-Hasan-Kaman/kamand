'use strict';
/**
 * Unit tests for src/aparat.js - hash extraction from watch URLs and
 * shaping of the /etc/api/video response. The fixture mirrors the
 * real API answer captured 2026-11-09 for aparat.com/v/j96oqjv
 * (signed URLs trimmed).
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const aparat = require('../src/aparat');

test('aparatHash: watch URLs yield the hash, everything else null', () => {
  assert.equal(aparat.aparatHash('https://www.aparat.com/v/j96oqjv'), 'j96oqjv');
  assert.equal(aparat.aparatHash('https://aparat.com/v/V813o/'), 'V813o');
  assert.equal(aparat.aparatHash('https://www.aparat.com/v/g99s321?playlist=1'), 'g99s321');
  assert.equal(aparat.aparatHash('https://www.aparat.com/JavadXML'), null);
  assert.equal(aparat.aparatHash('https://www.youtube.com/watch?v=j96oqjv'), null);
  assert.equal(aparat.aparatHash('not a url'), null);
  assert.equal(aparat.isAparatUrl('https://www.aparat.com/v/sgndj'), true);
  assert.equal(aparat.isAparatUrl('https://example.com/v/sgndj'), false);
});

const FIXTURE = {
  video: {
    id: '10796898',
    title: 'شکار هیجان انگیز فلامینگو توسط میمون',
    username: 'HO3EiN',
    duration: '265',
    visit_cnt: '539',
    big_poster: 'https://static.cdn.asset.aparat.com/avt/10796898-4200-l.jpg',
    small_poster: 'https://static.cdn.asset.aparat.com/avt/10796898-small.jpg',
    description: 'توضیح ویدیو',
    file_link_all: [
      { text: 'با کیفیت 144p', profile: '144p', urls: ['https://cdn.example/v-144p.mp4?sig=1'] },
      { text: 'با کیفیت 720p', profile: '720p', urls: ['https://cdn.example/v-720p.mp4?sig=2'] },
      { text: 'با کیفیت 360p', profile: '360p', urls: ['https://cdn.example/v-360p.mp4?sig=3'] },
      { text: 'بدون کیفیت', profile: '', urls: ['https://cdn.example/v-x.mp4'] },
    ],
    file_link: 'https://cdn.example/v-720p.apt?sig=9',
  },
};

test('parseAparatInfo: quality ladder, direct map and video shape', () => {
  const info = aparat.parseAparatInfo(FIXTURE, 'https://www.aparat.com/v/j96oqjv');
  assert.equal(info.type, 'video');
  assert.equal(info.resolvedFrom, 'aparat');
  assert.equal(info.title, 'شکار هیجان انگیز فلامینگو توسط میمون');
  assert.equal(info.uploader, 'HO3EiN');
  assert.equal(info.duration, 265);
  assert.equal(info.views, 539);
  assert.equal(info.thumb, 'https://static.cdn.asset.aparat.com/avt/10796898-4200-l.jpg');
  assert.deepEqual(info.qualities.map((q) => q.height), [720, 360, 144]);
  assert.deepEqual(info.qualities.map((q) => q.formatId), ['aparat-720', 'aparat-360', 'aparat-144']);
  assert.equal(info.directMap[720], 'https://cdn.example/v-720p.mp4?sig=2');
  assert.equal(info.bestHeight, 720);
  assert.deepEqual(info.subtitles, []);
});

test('parseAparatInfo: no ladder -> single file_link fallback; empty -> null', () => {
  const one = aparat.parseAparatInfo(
    { video: { id: '1', title: 't', file_link_all: [], file_link: 'https://cdn.example/a.mp4' } },
    'https://www.aparat.com/v/abc');
  assert.equal(one.directMap[0], 'https://cdn.example/a.mp4');
  assert.equal(one.qualities[0].formatId, 'aparat-0');
  assert.equal(aparat.parseAparatInfo({ video: { id: '1' } }, 'https://www.aparat.com/v/abc'), null);
  assert.equal(aparat.parseAparatInfo({}, 'https://www.aparat.com/v/abc'), null);
  assert.equal(aparat.parseAparatInfo(null, 'https://www.aparat.com/v/abc'), null);
});

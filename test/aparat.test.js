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

test('aparatChannelUser: channel URLs yield the username, videos and site pages do not', () => {
  assert.equal(aparat.aparatChannelUser('https://www.aparat.com/hosseinnumbera'), 'hosseinnumbera');
  assert.equal(aparat.aparatChannelUser('https://aparat.com/irancell/'), 'irancell');
  assert.equal(aparat.aparatChannelUser('https://www.aparat.com/v/j96oqjv'), null);
  assert.equal(aparat.aparatChannelUser('https://www.aparat.com/home'), null);
  assert.equal(aparat.aparatChannelUser('https://www.aparat.com/search'), null);
  assert.equal(aparat.aparatChannelUser('https://www.aparat.com/hosseinnumbera/video/1'), null);
  assert.equal(aparat.aparatChannelUser('https://www.youtube.com/@someone'), null);
  assert.equal(aparat.isAparatChannelUrl('https://www.aparat.com/hosseinnumbera'), true);
  assert.equal(aparat.isAparatChannelUrl('https://www.aparat.com/v/j96oqjv'), false);
});

/**
 * Channel fixtures: trimmed from the real API answers captured
 * 2026-12-04 for aparat.com/hosseinnumbera (page 1 of
 * /api/fa/v1/user/video/last_videos_more, profile from
 * /api/v0/users/username/hosseinnumbera).
 */
const CHANNEL_PAGE = {
  data: [{
    type: 'Row',
    id: 1,
    attributes: { title: { text: 'آخرین ویدیوها' }, total: 10 },
    relationships: { video: { data: [
      { type: 'Video', id: '14294447' },
      { type: 'Video', id: '14294434' },
    ] } },
  }],
  included: [
    { type: 'channel', id: '4821895', attributes: { username: 'hosseinnumbera' } },
    { type: 'Video', id: '14294434', attributes: {
      uid: 'm23106w', title: 'ویدیو خیلی جالب و دیدنی', duration: '354',
      visit_cnt_int: 562, username: 'hosseinnumbera', sender_name: 'HO3EiN',
      big_poster: 'https://static.cdn.asset.aparat.com/avt/14294434-8357-l.jpg',
    } },
    { type: 'Video', id: '14294447', attributes: {
      uid: 'jzut3', title: 'بهترین ویدیو های جالب و دیدنی', duration: '711',
      visit_cnt_int: 17357, username: 'hosseinnumbera', sender_name: 'HO3EiN',
      big_poster: 'https://static.cdn.asset.aparat.com/avt/14294447-8651-l.jpg',
    } },
  ],
};

test('parseAparatChannelVideos: row order wins, channel item ignored, /v/ links built', () => {
  const videos = aparat.parseAparatChannelVideos(CHANNEL_PAGE);
  assert.equal(videos.length, 2);
  // Row order (14294447 first), not included order.
  assert.equal(videos[0].uid, 'jzut3');
  // Round 25, A3: the numeric video id rides along - the
  // channel pick's sourceId, same as the single-video card.
  assert.equal(videos[0].id, '14294447');
  assert.equal(videos[0].title, 'بهترین ویدیو های جالب و دیدنی');
  assert.equal(videos[0].duration, 711);
  assert.equal(videos[0].views, 17357);
  assert.equal(videos[0].url, 'https://www.aparat.com/v/jzut3');
  assert.equal(videos[1].uid, 'm23106w');
  assert.equal(videos[1].id, '14294434');
  assert.equal(videos[1].duration, 354);
  assert.deepEqual(aparat.parseAparatChannelVideos({ data: [], included: [] }), []);
  assert.deepEqual(aparat.parseAparatChannelVideos({}), []);
  assert.deepEqual(aparat.parseAparatChannelVideos(null), []);
});

test('parseAparatChannelProfile: username, name, counts', () => {
  const prof = aparat.parseAparatChannelProfile({ data: {
    username: 'hosseinnumbera', name: 'HO3EiN', video_cnt: '663',
    follower_cnt_num: 986, description: 'درباره کانال', pic_m: 'https://example/m.jpg',
  } });
  assert.equal(prof.username, 'hosseinnumbera');
  assert.equal(prof.name, 'HO3EiN');
  assert.equal(prof.videoCount, 663);
  assert.equal(prof.followers, 986);
  assert.equal(aparat.parseAparatChannelProfile({ errors: [{ status: 404 }] }), null);
  assert.equal(aparat.parseAparatChannelProfile({}), null);
});

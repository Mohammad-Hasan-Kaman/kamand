'use strict';
/**
 * Round 24, detail view (user order 2026-12-09 ~14:30): the detail
 * card shows the same fields for every platform - thumbnail, title,
 * channel/uploader, duration, views, likes, publish date, short
 * description, available qualities - whatever each platform actually
 * provides. Fixtures mirror the real responses captured live
 * 2026-12-09 on the VM: YouTube Rick Astley (like_count 19534156,
 * upload_date 20091025), Pinterest pin 498140408800084351
 * (upload_date 20230612, description 'Fondos, Pantalla', no
 * view/like counts), Aparat V813o (like_cnt, sdate '11 خرداد 1400
 * 18:04'), FxTwitter NASA 2107237881668313108 (created_timestamp
 * 1791239636, likes 7177, views 2904961) and elonmusk
 * 1770030227390914624 (likes 346392), Reddit MPD 61j51qvwkgwc1
 * (duration PT43S only). No network, no yt-dlp binary: the shapes
 * are called directly with the captured field values.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { YtdlpService } = require('../src/yt');
const aparat = require('../src/aparat');
const x = require('../src/x');
const pinterest = require('../src/pinterest');
const IG = require('../src/ig');

const svc = new YtdlpService('/nonexistent-vendor-dir');

test('detail: yt-dlp video shape carries likes from like_count', () => {
  const shape = svc._videoShape({
    id: 'dQw4w9WgXcQ',
    title: 'Rick Astley - Never Gonna Give You Up (Official Video) (4K Remaster)',
    uploader: 'Rick Astley', duration: 213, view_count: 1845192098,
    like_count: 19534156, upload_date: '20091025',
    description: 'The official video for “Never Gonna Give You Up” by Rick Astley.',
    thumbnail: 'https://i.ytimg.com/vi_webp/dQw4w9WgXcQ/maxresdefault.webp',
    formats: [{ format_id: '18', vcodec: 'avc1', acodec: 'mp4a', height: 360, width: 640, ext: 'mp4', filesize: 1000 }],
  }, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(shape.likes, 19534156);
  assert.equal(shape.uploadDate, '20091025');
  assert.equal(shape.views, 1845192098);
  assert.match(shape.description, /Never Gonna Give You Up/);
});

test('detail: yt-dlp video shape with no like_count reports 0 likes, not undefined', () => {
  const shape = svc._videoShape({
    id: '498140408800084351', title: 'Pinterest video #498140408800084351',
    uploader: 'love is love', duration: 20.533, view_count: null, like_count: null,
    upload_date: '20230612', description: 'Fondos, Pantalla',
    thumbnail: 'https://i.pinimg.com/originals/2a/80/f8/2a80f89aa40179d6c6b81d7258b4d0e6.jpg',
    formats: [{ format_id: 'V_720P', vcodec: null, acodec: null, height: 1920, width: 1080, ext: 'mp4', filesize: 1000 }],
  }, 'https://www.pinterest.com/pin/498140408800084351/');
  assert.equal(shape.likes, 0);
  assert.equal(shape.views, 0);
  assert.equal(shape.uploadDate, '20230612');
  assert.equal(shape.description, 'Fondos, Pantalla');
});

test('detail: playlist shape carries the playlist description', () => {
  const shape = svc._playlistShape({
    title: 'Mix - Rick Astley', uploader: 'YouTube',
    description: 'A mix of Rick Astley videos.',
    webpage_url: 'https://www.youtube.com/playlist?list=PLtest',
    entries: [{ id: 'dQw4w9WgXcQ', title: 'Rick Astley', duration: 213 }],
  });
  assert.equal(shape.type, 'playlist');
  assert.equal(shape.uploader, 'YouTube');
  assert.equal(shape.description, 'A mix of Rick Astley videos.');
  assert.equal(shape.entries.length, 1);
});

test('detail: Aparat shape carries likes and the Persian sdate', () => {
  const info = aparat.parseAparatInfo({
    video: {
      id: 33986274, title: 'دانلود بهترین و پربازدید ترین اسلایم فوتوشاپی !!!!!',
      username: 'Soshyantlovers', sender_name: 'تورنتو', visit_cnt: 103,
      duration: 59, sdate: '11 خرداد 1400 18:04', like_cnt: 12,
      description: 'دانلود برترین اسلایم فوتوشاپی',
      big_poster: 'https://static.cdn.asset.aparat.com/avt/poster.jpg',
      file_link_all: [{ profile: '720p', urls: ['https://cdn.aparat.com/v.mp4'] }],
    },
  }, 'https://www.aparat.com/v/V813o/');
  assert.equal(info.likes, 12);
  assert.equal(info.uploadDate, '11 خرداد 1400 18:04');
  assert.equal(info.views, 103);
  assert.equal(info.duration, 59);
  assert.match(info.description, /اسلایم/);
});

test('detail: FxTwitter parse keeps created/likes/views; fxDateString is YYYYMMDD', () => {
  const shaped = x.parseFxTweet(JSON.stringify({
    tweet: {
      id: '2107237881668313108',
      author: { screen_name: 'NASA' },
      text: 'Time to bring them home',
      created_timestamp: 1791239636, likes: 7177, views: 2904961,
      media: { photos: [{ url: 'https://pbs.twimg.com/media/HT5pcNwXwAAKdoM.jpg?name=orig' }] },
    },
  }));
  assert.equal(shaped.status, 'photos');
  assert.equal(shaped.created, 1791239636);
  assert.equal(shaped.likes, 7177);
  assert.equal(shaped.views, 2904961);
  assert.equal(x.fxDateString(shaped.created), '20261005');
  assert.equal(x.fxDateString(0), '');
  assert.equal(x.fxDateString(null), '');
});

test('detail: X photo shape carries likes/views/date from FxTwitter', () => {
  const shaped = {
    status: 'photos', id: '2107237881668313108', author: 'NASA',
    text: 'Time to bring them home', created: 1791239636, likes: 7177, views: 2904961,
    photos: [{ url: 'https://pbs.twimg.com/media/HT5pcNwXwAAKdoM.jpg?name=orig', thumb: 'https://pbs.twimg.com/media/HT5pcNwXwAAKdoM.jpg?name=small', ext: 'jpg', width: 1200, height: 800 }],
    thumb: 'https://pbs.twimg.com/media/HT5pcNwXwAAKdoM.jpg?name=small',
  };
  const info = svc._xPhotosShape(shaped, 'https://x.com/NASA/status/2107237881668313108');
  assert.equal(info.type, 'image');
  assert.equal(info.likes, 7177);
  assert.equal(info.views, 2904961);
  assert.equal(info.uploadDate, '20261005');
  assert.equal(info.uploader, 'NASA');
});

test('detail: Pinterest pin page carries its description in og:description', () => {
  const pin = pinterest.parsePinterestPin(
    '<html><head>'
    + '<meta content="Fondos, Pantalla" data-app="true" name="og:description" property="og:description"/>'
    + '<meta content="https://i.pinimg.com/originals/2a/80/f8/2a80f89aa40179d6c6b81d7258b4d0e6.jpg" property="og:image"/>'
    + '</head><body></body></html>',
    'https://www.pinterest.com/pin/498140408800084351/');
  assert.ok(pin);
  assert.equal(pin.description, 'Fondos, Pantalla');
  assert.equal(pin.imageUrl, 'https://i.pinimg.com/originals/2a/80/f8/2a80f89aa40179d6c6b81d7258b4d0e6.jpg');
});

test('detail: Instagram media shape carries caption, likes, date and video duration', () => {
  const info = IG.parseMediaInfo({
    items: [{
      id: '3599999999999999999_123456',
      code: 'C9bFlDJv0uH',
      media_type: 2,
      taken_at: 1760000000,
      like_count: 1234,
      video_duration: 21.5,
      caption: { text: 'First line\nSecond line of the caption' },
      user: { username: 'someone' },
      image_versions2: { candidates: [{ url: 'https://cdn.example.com/t.jpg', width: 1080, height: 1080 }] },
      video_versions: [{ url: 'https://cdn.example.com/v.mp4', width: 1080, height: 1080 }],
    }],
  }, 'https://instagram.com/reels/C9bFlDJv0uH/');
  assert.equal(info.type, 'ig');
  assert.equal(info.title, 'First line');
  assert.equal(info.description, 'First line\nSecond line of the caption');
  assert.equal(info.likes, 1234);
  assert.equal(info.uploadDate, '20251009');
  assert.equal(info.duration, 21.5);
  assert.equal(info.uploader, 'someone');
  assert.equal(info.items.length, 1);
});

test('detail: Instagram photo without likes/date reports 0 and empty, never undefined', () => {
  const info = IG.parseMediaInfo({
    items: [{
      id: '111_222', code: 'ABC123', media_type: 1,
      user: { username: 'someone' },
      image_versions2: { candidates: [{ url: 'https://cdn.example.com/p.jpg', width: 800, height: 800 }] },
    }],
  }, 'https://instagram.com/p/ABC123/');
  assert.equal(info.likes, 0);
  assert.equal(info.uploadDate, '');
  assert.equal(info.duration, 0);
  assert.equal(info.description, '');
});

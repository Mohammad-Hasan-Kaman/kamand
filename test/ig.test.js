'use strict';
/**
 * Unit tests for src/ig.js - Instagram api/v1 pure parts: shortcode
 * decoding, URL classification, cookies.txt session parsing and
 * response shaping. Fixtures are built from the api/v1 schema in
 * bot-parity/FINDINGS-2.md; no live Instagram call is made.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const IG = require('../src/ig');

test('shortcodeToMediaId: base-64 alphabet decode', () => {
  assert.equal(IG.shortcodeToMediaId('A'), '0');
  assert.equal(IG.shortcodeToMediaId('B'), '1');
  assert.equal(IG.shortcodeToMediaId('BA'), '64');
  assert.equal(IG.shortcodeToMediaId('_'), '63');
  assert.equal(IG.shortcodeToMediaId('C9bFlDJv0uH'), '3412345678901234567');
  assert.equal(IG.shortcodeToMediaId('not a code!'), null);
  assert.equal(IG.shortcodeToMediaId(''), null);
});

test('classifyIgUrl: posts, reels, stories, profiles', () => {
  const post = IG.classifyIgUrl('https://www.instagram.com/p/C9bFlDJv0uH/');
  assert.equal(post.kind, 'media');
  assert.equal(post.code, 'C9bFlDJv0uH');
  assert.equal(post.mediaId, '3412345678901234567');
  assert.equal(IG.classifyIgUrl('https://www.instagram.com/reel/C9bFlDJv0uH/?igsh=xyz').kind, 'media');
  assert.equal(IG.classifyIgUrl('https://instagram.com/reels/C9bFlDJv0uH/').kind, 'media');
  const story = IG.classifyIgUrl('https://www.instagram.com/stories/some.user/3412345678901234567/');
  assert.deepEqual(story, { kind: 'story', mediaId: '3412345678901234567', username: 'some.user' });
  assert.deepEqual(IG.classifyIgUrl('https://www.instagram.com/natgeo/'), { kind: 'profile', username: 'natgeo' });
});

test('classifyIgUrl: sections, highlights and other hosts -> null', () => {
  assert.equal(IG.classifyIgUrl('https://www.instagram.com/explore/'), null);
  assert.equal(IG.classifyIgUrl('https://www.instagram.com/stories/highlights/17891234567890123/'), null);
  assert.equal(IG.classifyIgUrl('https://www.instagram.com/'), null);
  assert.equal(IG.classifyIgUrl('https://www.youtube.com/watch?v=x'), null);
  assert.equal(IG.classifyIgUrl('not a url'), null);
  assert.equal(IG.isIgUrl('https://www.instagram.com/p/C9bFlDJv0uH/'), true);
  assert.equal(IG.isIgUrl('https://www.instagram.com/explore/'), false);
});

const COOKIES_TXT = [
  '# Netscape HTTP Cookie File',
  '.instagram.com\tTRUE\t/\tTRUE\t1893456000\tsessionid\t12345%3Aabcdef%3A28',
  '.instagram.com\tTRUE\t/\tFALSE\t1893456000\tcsrftoken\ttok123',
  '.instagram.com\tTRUE\t/\tFALSE\t1893456000\tds_user_id\t987654',
  '.google.com\tTRUE\t/\tFALSE\t1893456000\tSID\tnope',
  '',
].join('\n');

test('cookieHeaderFromText: instagram cookies only, session required', () => {
  const s = IG.cookieHeaderFromText(COOKIES_TXT);
  assert.ok(s);
  assert.match(s.header, /sessionid=12345%3Aabcdef%3A28/);
  assert.match(s.header, /csrftoken=tok123/);
  assert.match(s.header, /ds_user_id=987654/);
  assert.ok(!/SID=nope/.test(s.header));
  assert.equal(s.csrf, 'tok123');
  // without a sessionid there is no session at all
  assert.equal(IG.cookieHeaderFromText('.instagram.com\tTRUE\t/\tFALSE\t1893456000\tcsrftoken\tx\n'), null);
  assert.equal(IG.cookieHeaderFromText(''), null);
});

test('igHeaders: app id always; cookie + csrf only with a session', () => {
  const anon = IG.igHeaders(null);
  assert.equal(anon['X-IG-App-ID'], '936619743392459');
  assert.ok(!('Cookie' in anon));
  const authed = IG.igHeaders(IG.cookieHeaderFromText(COOKIES_TXT));
  assert.match(authed.Cookie, /sessionid=/);
  assert.equal(authed['X-CSRFToken'], 'tok123');
});

const PHOTO_POST = {
  items: [{
    id: '3412345678901234567_987654',
    code: 'C9bFlDJv0uH',
    media_type: 1,
    user: { username: 'natgeo' },
    caption: { text: 'A lion at dawn.\nSecond line here.' },
    image_versions2: {
      candidates: [
        { url: 'https://cdn.example/small.jpg', width: 640, height: 640 },
        { url: 'https://cdn.example/big.jpg', width: 1080, height: 1080 },
      ],
    },
  }],
};

test('parseMediaInfo: photo post -> one image item, largest candidate', () => {
  const info = IG.parseMediaInfo(PHOTO_POST, 'https://www.instagram.com/p/C9bFlDJv0uH/');
  assert.equal(info.type, 'ig');
  assert.equal(info.id, '3412345678901234567');
  assert.equal(info.uploader, 'natgeo');
  assert.equal(info.title, 'A lion at dawn.');
  assert.equal(info.items.length, 1);
  assert.deepEqual(info.items[0], {
    kind: 'image', url: 'https://cdn.example/big.jpg',
    thumb: 'https://cdn.example/big.jpg', width: 1080, height: 1080,
  });
});

const CAROUSEL = {
  items: [{
    id: '3412345678901234568_987654',
    code: 'C9car0usel',
    media_type: 8,
    user: { username: 'studio' },
    caption: { text: 'Three slides' },
    carousel_media: [
      {
        media_type: 1,
        image_versions2: { candidates: [{ url: 'https://cdn.example/s1.jpg', width: 1080, height: 1350 }] },
      },
      {
        media_type: 2,
        image_versions2: { candidates: [{ url: 'https://cdn.example/s2-poster.jpg', width: 1080, height: 1080 }] },
        video_versions: [
          { type: 102, url: 'https://cdn.example/s2-low.mp4', width: 640, height: 640 },
          { type: 101, url: 'https://cdn.example/s2.mp4', width: 1080, height: 1080 },
        ],
      },
      {
        media_type: 1,
        image_versions2: { candidates: [{ url: 'https://cdn.example/s3.jpg', width: 1080, height: 1080 }] },
      },
    ],
  }],
};

test('parseMediaInfo: carousel -> ALL slides, images and videos', () => {
  const info = IG.parseMediaInfo(CAROUSEL, 'https://www.instagram.com/p/C9car0usel/');
  assert.equal(info.items.length, 3);
  assert.equal(info.items[0].kind, 'image');
  assert.equal(info.items[1].kind, 'video');
  assert.equal(info.items[1].url, 'https://cdn.example/s2.mp4'); // largest version
  assert.equal(info.items[1].thumb, 'https://cdn.example/s2-poster.jpg');
  assert.equal(info.items[2].kind, 'image');
});

test('parseMediaInfo: empty or malformed responses -> null', () => {
  assert.equal(IG.parseMediaInfo({}, 'u'), null);
  assert.equal(IG.parseMediaInfo({ items: [] }, 'u'), null);
  assert.equal(IG.parseMediaInfo({ items: [{ media_type: 1 }] }, 'u'), null);
  assert.equal(IG.parseMediaInfo(null, 'u'), null);
});

test('parseProfilePic: hd url preferred, missing user -> empty', () => {
  const json = { data: { user: { username: 'natgeo', profile_pic_url: 'https://cdn.example/s.jpg', profile_pic_url_hd: 'https://cdn.example/hd.jpg' } } };
  assert.equal(IG.parseProfilePic(json), 'https://cdn.example/hd.jpg');
  assert.equal(IG.parseProfilePic({ data: {} }), '');
  assert.equal(IG.parseProfilePic(null), '');
});

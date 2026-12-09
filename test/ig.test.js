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
    versions: [
      { url: 'https://cdn.example/big.jpg', width: 1080, height: 1080 },
      { url: 'https://cdn.example/small.jpg', width: 640, height: 640 },
    ],
  });
});

const VIDEO_POST = {
  items: [{
    id: '3412345678901234569_987654',
    code: 'C9reel1234',
    media_type: 2,
    user: { username: 'natgeo' },
    caption: { text: 'Reel caption' },
    like_count: 1200,
    view_count: 45678,
    comment_count: 89,
    taken_at: 1765200000,
    video_duration: 42.5,
    image_versions2: {
      candidates: [{ url: 'https://cdn.example/poster.jpg', width: 1080, height: 1920 }],
    },
    video_versions: [{ url: 'https://cdn.example/reel.mp4', width: 1080, height: 1920 }],
  }],
};

test('parseMediaInfo: F4 reel -> views from view_count, comments from comment_count', () => {
  const info = IG.parseMediaInfo(VIDEO_POST, 'https://www.instagram.com/reel/C9reel1234/');
  assert.equal(info.views, 45678);
  assert.equal(info.comments, 89);
  assert.equal(info.likes, 1200);
  assert.equal(info.duration, 42.5);
  assert.equal(info.items.length, 1);
  assert.equal(info.items[0].kind, 'video');
});

test('parseMediaInfo: F4 play_count backs view_count; null counts stay 0 (card hides them)', () => {
  const playsOnly = JSON.parse(JSON.stringify(VIDEO_POST));
  delete playsOnly.items[0].view_count;
  playsOnly.items[0].play_count = 777;
  assert.equal(IG.parseMediaInfo(playsOnly, 'u').views, 777);
  // Logged-out answers usually carry null counts: no fake zero
  // is shown, the card hides the column instead (views/comments 0).
  const anon = JSON.parse(JSON.stringify(VIDEO_POST));
  anon.items[0].view_count = null;
  anon.items[0].play_count = null;
  anon.items[0].comment_count = null;
  const info = IG.parseMediaInfo(anon, 'u');
  assert.equal(info.views, 0);
  assert.equal(info.comments, 0);
  // A post with no count fields at all (photo fixture) is 0 too.
  const photo = IG.parseMediaInfo(PHOTO_POST, 'u');
  assert.equal(photo.views, 0);
  assert.equal(photo.comments, 0);
});

test('parseMediaInfo: versions are every candidate, largest first', () => {
  const info = IG.parseMediaInfo(CAROUSEL, 'https://www.instagram.com/p/C9car0usel/');
  assert.deepEqual(info.items[1].versions, [
    { url: 'https://cdn.example/s2.mp4', width: 1080, height: 1080 },
    { url: 'https://cdn.example/s2-low.mp4', width: 640, height: 640 },
  ]);
  assert.equal(info.items[1].url, 'https://cdn.example/s2.mp4'); // url stays the largest
  assert.deepEqual(info.items[0].versions, [
    { url: 'https://cdn.example/s1.jpg', width: 1080, height: 1350 },
  ]);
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

test('igResponseVerdict: 2xx is ok; 401/429 are the account refusal', () => {
  assert.equal(IG.igResponseVerdict(200, ''), 'ok');
  assert.equal(IG.igResponseVerdict(204, ''), 'ok');
  assert.equal(IG.igResponseVerdict(401, ''), 'account');
  assert.equal(IG.igResponseVerdict(429, ''), 'account');
});

test('igResponseVerdict: the anonymous 302 login redirect maps to account', () => {
  // The v4.1 live case: anonymously api/v1 answers 302, not 401.
  assert.equal(IG.igResponseVerdict(302,
    'https://www.instagram.com/accounts/login/?next=%2Fapi%2Fv1%2Fmedia%2F3412345678901234567%2Finfo%2F'), 'account');
  // Relative login Location.
  assert.equal(IG.igResponseVerdict(302, '/accounts/login/?next=/api/v1/'), 'account');
  // Any 'login' in the target counts.
  assert.equal(IG.igResponseVerdict(302, 'https://i.instagram.com/accounts/login/'), 'account');
});

test('igResponseVerdict: a redirect away from the api host/path is the login wall too', () => {
  assert.equal(IG.igResponseVerdict(302, 'https://www.instagram.com/'), 'account');
  assert.equal(IG.igResponseVerdict(301, 'https://www.instagram.com/challenge/123/'), 'account');
  // A redirect INSIDE the api path is not a session refusal: it is
  // a plain API failure, and the caller falls back as before.
  assert.equal(IG.igResponseVerdict(302, 'https://i.instagram.com/api/v1/media/123/info/'), 'error');
  assert.equal(IG.igResponseVerdict(302, ''), 'account'); // no Location: not an api answer
});

test('igResponseVerdict: a followed login redirect landing as 200 is still account', () => {
  // Fetch stacks that ignore redirect:'manual' report the login
  // page as a 200; the final URL gives it away.
  assert.equal(IG.igResponseVerdict(200, '',
    'https://www.instagram.com/accounts/login/?next=%2Fapi%2Fv1%2Fmedia%2F1%2Finfo%2F'), 'account');
  // A genuine api answer keeps its api URL - ok.
  assert.equal(IG.igResponseVerdict(200, '',
    'https://i.instagram.com/api/v1/media/3412345678901234567/info/'), 'ok');
});

test('igResponseVerdict: other statuses are plain errors', () => {
  assert.equal(IG.igResponseVerdict(404, ''), 'error');
  assert.equal(IG.igResponseVerdict(500, ''), 'error');
  assert.equal(IG.igResponseVerdict(400, ''), 'error');
  assert.equal(IG.igResponseVerdict(0, ''), 'error');
  assert.equal(IG.igResponseVerdict(undefined, ''), 'error');
});

const API_URL = 'https://i.instagram.com/api/v1/media/3412345678901234567/info/';

test('curlArgsFor: single-stream, no redirects, capped; proxy only when given', () => {
  const direct = IG.curlArgsFor(API_URL, {});
  assert.ok(direct.includes('-i'));
  assert.ok(direct.includes('-sS'));
  assert.equal(direct[direct.indexOf('--max-redirs') + 1], '0');
  assert.equal(direct[direct.indexOf('--max-time') + 1], '30');
  assert.ok(!direct.includes('--proxy'));
  assert.equal(direct[direct.length - 1], API_URL);

  const tunneled = IG.curlArgsFor(API_URL, { proxy: 'socks5h://127.0.0.1:18190' });
  assert.equal(tunneled[tunneled.indexOf('--proxy') + 1], 'socks5h://127.0.0.1:18190');
  const httpProxy = IG.curlArgsFor(API_URL, { proxy: 'http://127.0.0.1:8080' });
  assert.equal(httpProxy[httpProxy.indexOf('--proxy') + 1], 'http://127.0.0.1:8080');
});

test('curlArgsFor: app id and UA always ride; cookie + csrf only with a session', () => {
  const anon = IG.curlArgsFor(API_URL, {}).join('\n');
  assert.ok(anon.includes(`X-IG-App-ID: ${IG.IG_APP_ID}`));
  assert.ok(anon.includes(`User-Agent: ${IG.IG_UA}`));
  assert.ok(!/Cookie:/.test(anon));
  const authed = IG.curlArgsFor(API_URL, {
    session: { header: 'sessionid=abc; csrftoken=xyz', csrf: 'xyz' },
  }).join('\n');
  assert.ok(authed.includes('Cookie: sessionid=abc; csrftoken=xyz'));
  assert.ok(authed.includes('X-CSRFToken: xyz'));
});

test('parseCurlOutput: the anonymous 302 login redirect reaches the verdict', () => {
  // Recorded shape of the live F2 evidence: api/v1 answers 302
  // with the login Location - the response Chromium's fetch hid
  // as an opaque redirect (status 0).
  const raw = 'HTTP/2 302 \r\n'
    + 'content-type: text/html; charset=utf-8\r\n'
    + 'location: https://i.instagram.com/accounts/login/?next=/api/v1/media/3412345678901234567/info/\r\n'
    + 'content-length: 0\r\n\r\n';
  const got = IG.parseCurlOutput(raw);
  assert.equal(got.status, 302);
  assert.equal(got.location,
    'https://i.instagram.com/accounts/login/?next=/api/v1/media/3412345678901234567/info/');
  assert.equal(IG.igResponseVerdict(got.status, got.location, API_URL), 'account');
});

test('parseCurlOutput: a 200 JSON answer parses and verdicts ok', () => {
  const body = JSON.stringify({ items: [{ id: '3412345678901234567_42', media_type: 1 }], status: 'ok' });
  const raw = 'HTTP/2 200 \r\n'
    + 'content-type: application/json; charset=utf-8\r\n'
    + `content-length: ${Buffer.byteLength(body)}\r\n\r\n` + body;
  const got = IG.parseCurlOutput(raw);
  assert.equal(got.status, 200);
  assert.equal(got.location, '');
  assert.equal(got.json.status, 'ok');
  assert.equal(got.json.items[0].id, '3412345678901234567_42');
  assert.equal(IG.igResponseVerdict(got.status, got.location, API_URL), 'ok');
});

test('parseCurlOutput: 401 verdicts account; a proxy CONNECT block is skipped', () => {
  const raw401 = 'HTTP/2 401 \r\ncontent-type: application/json\r\n\r\n'
    + '{"message":"login_required","status":"fail"}';
  const got401 = IG.parseCurlOutput(raw401);
  assert.equal(got401.status, 401);
  assert.equal(got401.json.message, 'login_required');
  assert.equal(IG.igResponseVerdict(got401.status, got401.location, API_URL), 'account');

  const viaProxy = 'HTTP/1.1 200 Connection established\r\n\r\n'
    + 'HTTP/2 302 \r\nlocation: https://i.instagram.com/accounts/login/\r\n\r\n';
  const gotProxy = IG.parseCurlOutput(viaProxy);
  assert.equal(gotProxy.status, 302);
  assert.equal(gotProxy.location, 'https://i.instagram.com/accounts/login/');
});

test('parseCurlOutput: a curl-level failure is status 0, a plain error', () => {
  for (const raw of ['', '\n', 'curl: (7) Failed to connect']) {
    const got = IG.parseCurlOutput(raw);
    assert.equal(got.status, 0);
    assert.equal(got.location, '');
    assert.equal(got.json, null);
    assert.equal(IG.igResponseVerdict(got.status, got.location, API_URL), 'error');
  }
  // A 200 whose body is not JSON: verdict ok, json null (the
  // caller turns that into the plain invalid-json failure).
  const html = IG.parseCurlOutput('HTTP/2 200 \r\ncontent-type: text/html\r\n\r\n<html></html>');
  assert.equal(html.status, 200);
  assert.equal(html.json, null);
});

/* ------------------------------------------------- v4.2 web login -- */
test('sessionFromCookies: builds the file-session shape from login-window cookies', () => {
  const s = IG.sessionFromCookies([
    { name: 'sessionid', value: 'SID123', domain: '.instagram.com' },
    { name: 'csrftoken', value: 'CSRF9', domain: '.instagram.com' },
    { name: 'mid', value: 'M1', domain: '.instagram.com' },
    { name: 'other', value: 'X', domain: '.example.com' },
  ]);
  assert.equal(s.csrf, 'CSRF9');
  assert.match(s.header, /sessionid=SID123/);
  assert.match(s.header, /csrftoken=CSRF9/);
  assert.ok(!/other=X/.test(s.header), 'foreign-domain cookies are excluded');
});

test('sessionFromCookies: no sessionid -> null (not logged in)', () => {
  assert.equal(IG.sessionFromCookies([{ name: 'csrftoken', value: 'C', domain: '.instagram.com' }]), null);
  assert.equal(IG.sessionFromCookies([]), null);
  assert.equal(IG.sessionFromCookies(null), null);
  assert.equal(IG.sessionFromCookies('nope'), null);
});

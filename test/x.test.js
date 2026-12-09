'use strict';
/**
 * Unit tests for src/x.js (X photo-post resolver) and the X wiring
 * in src/yt.js (info fallback after yt-dlp fails, direct-image
 * download args). Fixtures mirror the real FxTwitter responses
 * captured live 2026-12-05 from the owner's PC (direct + system
 * proxy): NASA 1-photo post 2107237881668313108, astro_anil
 * 4-photo post 2127078004064940254, jack text post 20, elonmusk
 * quote-video post 1770030227390914624. No yt-dlp binary is
 * invoked: _exec is stubbed to fail exactly like the bundled
 * yt-dlp 2026.11.23 does on photo/text posts.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const x = require('../src/x');
const { YtdlpService } = require('../src/yt');

const NASA_URL = 'https://x.com/NASA/status/2107237881668313108';
const ANIL4_URL = 'https://x.com/astro_anil/status/2127078004064940254';
const JACK_URL = 'https://x.com/jack/status/20';
const ELON_URL = 'https://x.com/elonmusk/status/1770030227390914624';
const NASA_PHOTO = 'https://pbs.twimg.com/media/HT5pcNwXwAAKdoM.jpg?name=orig';
const ANIL_PHOTOS = [
  'https://pbs.twimg.com/media/HYTmLCJXIAATc_6.jpg?name=orig',
  'https://pbs.twimg.com/media/HYTmLCDXkAAjP8f.jpg?name=orig',
  'https://pbs.twimg.com/media/HYTmLCOWIAA1aqa.jpg?name=orig',
  'https://pbs.twimg.com/media/HYTmLDUXcAAFk_J.jpg?name=orig',
];

// Real FxTwitter payloads, trimmed to the fields the parser reads
// (ids, text, author, media - values verbatim from the live fetch).
const FX_NASA = JSON.stringify({
  code: 200, message: 'OK',
  tweet: {
    url: NASA_URL, id: '2107237881668313108',
    text: 'Time to bring them home 🌎\n\nAfter nearly eight months aboard the @Space_Station, the four members of Crew-12 will soon head back to Earth.',
    author: { screen_name: 'NASA', id: '11348282', name: 'NASA' },
    created_at: 'Mon Oct 05 22:33:56 +0000 2026', likes: 7182,
    media: {
      all: [{ type: 'photo', id: '2107237609105768448', url: NASA_PHOTO, width: 2048, height: 1365 }],
      photos: [{ type: 'photo', id: '2107237609105768448', url: NASA_PHOTO, width: 2048, height: 1365 }],
    },
  },
});
const FX_ANIL4 = JSON.stringify({
  code: 200, message: 'OK',
  tweet: {
    url: ANIL4_URL, id: '2127078004064940254',
    text: 'One of the most beautiful launches we have seen from space station! Congratulations Cygnus and SpaceX on a successful launch.',
    author: { screen_name: 'astro_anil', id: '12345', name: 'Anil Menon' },
    media: {
      all: ANIL_PHOTOS.map((u, i) => ({ type: 'photo', id: `p${i}`, url: u, width: 1600, height: 2000 })),
      photos: ANIL_PHOTOS.map((u, i) => ({ type: 'photo', id: `p${i}`, url: u, width: 1600, height: 2000 })),
    },
  },
});
const FX_JACK = JSON.stringify({
  code: 200, message: 'OK',
  tweet: {
    url: JACK_URL, id: '20', text: 'just setting up my twttr',
    author: { screen_name: 'jack', id: '12', name: 'jack' },
    created_at: 'Tue Mar 21 20:50:14 +0000 2006', likes: 325269,
  },
});
const FX_ELON = JSON.stringify({
  code: 200, message: 'OK',
  tweet: {
    url: ELON_URL, id: '1770030227390914624', text: 'This is actually happening!\n',
    author: { screen_name: 'elonmusk', id: '44196397', name: 'Elon Musk' },
    media: {
      all: [{ type: 'video', id: '1769883221599076352', url: 'https://video.twimg.com/ext_tw_video/1769883221599076352/pu/vid/avc1/1280x720/bWMRtpIbQWP_fCDI.mp4?tag=12', width: 1280, height: 720 }],
      video: { duration: 99.099, width: 1280, height: 720 },
    },
  },
});
const FX_404 = JSON.stringify({ code: 404, message: 'Tweet not found' });
const FX_QUOTE_PHOTO = JSON.stringify({
  code: 200, message: 'OK',
  tweet: {
    url: 'https://x.com/someone/status/999', id: '999', text: 'look at this',
    author: { screen_name: 'someone', id: '77', name: 'Someone' },
    quote: {
      media: {
        photos: [{ type: 'photo', id: 'q1', url: NASA_PHOTO, width: 2048, height: 1365 }],
      },
    },
  },
});

// Real og:image lines from the captured x.com pages (NASA photo
// post vs jack text post), plus the avatar-only case.
const PAGE_NASA = `<html><head><title>NASA on X: &quot;Time to bring them home</title><meta property="og:image" content="https://pbs.twimg.com/media/HT5pcNwXwAAKdoM?format=webp&amp;name=large"/><meta property="og:description" content="Time to bring them home 🌎"/></head><body></body></html>`;
const PAGE_JACK = `<html><head><meta property="og:image" content="https://pbs.twimg.com/profile_images/1661201415899951105/azNjKOSH_400x400.jpg"/><meta property="og:description" content="just setting up my twttr"/></head><body></body></html>`;
const PAGE_EMPTY = '<html><head></head><body>Something went wrong</body></html>';

/* ------------------------------------------------------- URL detection */

test('xStatusParts / isXStatusUrl: status URLs, photo/video permalinks, non-posts', () => {
  assert.deepEqual(x.xStatusParts(NASA_URL), { user: 'NASA', id: '2107237881668313108' });
  assert.deepEqual(x.xStatusParts('https://twitter.com/jack/status/20'), { user: 'jack', id: '20' });
  assert.deepEqual(x.xStatusParts('https://mobile.twitter.com/jack/status/20'), { user: 'jack', id: '20' });
  assert.deepEqual(x.xStatusParts('https://x.com/NASA/status/2107237881668313108/photo/1'), { user: 'NASA', id: '2107237881668313108' });
  assert.deepEqual(x.xStatusParts('https://x.com/elonmusk/status/1770030227390914624/video/1'), { user: 'elonmusk', id: '1770030227390914624' });
  assert.equal(x.isXStatusUrl('https://x.com/NASA'), false);
  assert.equal(x.isXStatusUrl('https://x.com/search?q=nasa'), false);
  assert.equal(x.isXStatusUrl('https://x.com/home'), false);
  assert.equal(x.isXStatusUrl('https://www.youtube.com/watch?v=abc'), false);
  assert.equal(x.isXStatusUrl('not a url'), false);
  assert.equal(x.isXStatusUrl(''), false);
});

test('fxApiUrl: user + id from the status URL; canonicalXUrl strips suffixes', () => {
  assert.equal(x.fxApiUrl(NASA_URL), 'https://api.fxtwitter.com/NASA/status/2107237881668313108');
  assert.equal(x.fxApiUrl('https://x.com/NASA/status/2107237881668313108/photo/1'), 'https://api.fxtwitter.com/NASA/status/2107237881668313108');
  assert.equal(x.fxApiUrl('https://x.com/NASA'), '');
  assert.equal(x.canonicalXUrl('https://x.com/NASA/status/2107237881668313108/photo/1'), NASA_URL);
});

test('origPhotoUrl / thumbPhotoUrl: orig size for download, small for the card', () => {
  assert.equal(x.origPhotoUrl('https://pbs.twimg.com/media/HT5pcNwXwAAKdoM?format=webp&name=large'), 'https://pbs.twimg.com/media/HT5pcNwXwAAKdoM?name=orig');
  assert.equal(x.origPhotoUrl(NASA_PHOTO), NASA_PHOTO);
  assert.equal(x.thumbPhotoUrl(NASA_PHOTO), 'https://pbs.twimg.com/media/HT5pcNwXwAAKdoM.jpg?name=small');
  assert.equal(x.origPhotoUrl('https://example.com/x.jpg'), 'https://example.com/x.jpg');
});

/* ------------------------------------------------------------ parsing */

test('parseFxTweet: 1-photo post -> photos with real URL and dimensions', () => {
  const v = x.parseFxTweet(FX_NASA);
  assert.equal(v.status, 'photos');
  assert.equal(v.id, '2107237881668313108');
  assert.equal(v.author, 'NASA');
  assert.equal(v.photos.length, 1);
  assert.equal(v.photos[0].url, NASA_PHOTO);
  assert.equal(v.photos[0].width, 2048);
  assert.equal(v.photos[0].height, 1365);
  assert.equal(v.photos[0].ext, 'jpg');
  assert.ok(v.text.startsWith('Time to bring them home'));
});

test('parseFxTweet: 4-photo post -> all four photos in order', () => {
  const v = x.parseFxTweet(FX_ANIL4);
  assert.equal(v.status, 'photos');
  assert.deepEqual(v.photos.map((p) => p.url), ANIL_PHOTOS);
});

test('parseFxTweet: text-only post (no media key) -> text', () => {
  const v = x.parseFxTweet(FX_JACK);
  assert.equal(v.status, 'text');
  assert.equal(v.photos.length, 0);
  assert.equal(v.text, 'just setting up my twttr');
});

test('parseFxTweet: quote-video post -> video (yt-dlp owns it)', () => {
  const v = x.parseFxTweet(FX_ELON);
  assert.equal(v.status, 'video');
});

test('parseFxTweet: quoted photo counts when the post itself has none', () => {
  const v = x.parseFxTweet(FX_QUOTE_PHOTO);
  assert.equal(v.status, 'photos');
  assert.equal(v.photos.length, 1);
  assert.equal(v.photos[0].url, NASA_PHOTO);
});

test('parseFxTweet: 404 body, bad JSON, empty input -> null (no verdict on a guess)', () => {
  assert.equal(x.parseFxTweet(FX_404), null);
  assert.equal(x.parseFxTweet('{not json'), null);
  assert.equal(x.parseFxTweet(''), null);
  assert.equal(x.parseFxTweet(null), null);
  assert.equal(x.parseFxTweet(JSON.stringify({ code: 200 })), null);
});

test('parseXPagePhoto: /media/ og:image is the post photo; avatar og:image is not', () => {
  const one = x.parseXPagePhoto(PAGE_NASA, NASA_URL);
  assert.equal(one.imageUrl, 'https://pbs.twimg.com/media/HT5pcNwXwAAKdoM?name=orig');
  assert.equal(one.title, 'Time to bring them home 🌎');
  assert.equal(one.uploader, 'NASA');
  assert.equal(x.parseXPagePhoto(PAGE_JACK, JACK_URL), null);
  assert.equal(x.parseXPagePhoto(PAGE_EMPTY, NASA_URL), null);
  assert.equal(x.parseXPagePhoto('', NASA_URL), null);
});

/* ------------------------------------------------------- yt.js wiring */

function failingYtSvc() {
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  svc._exec = async () => {
    throw new Error('ERROR: [twitter] 2107237881668313108: No video could be found in this tweet');
  };
  return svc;
}

function fxOk(body) {
  return async () => ({ status: 200, body });
}

test('info(): yt-dlp fails on a 1-photo post -> image shape with directMap', async () => {
  const svc = failingYtSvc();
  svc._fetchJsonCurl = fxOk(FX_NASA);
  const info = await svc.info(NASA_URL, '', null);
  assert.equal(info.type, 'image');
  assert.equal(info.id, '2107237881668313108');
  assert.equal(info.url, NASA_URL);
  assert.equal(info.title.startsWith('Time to bring them home'), true);
  assert.equal(info.uploader, 'NASA');
  assert.equal(info.resolvedFrom, 'x');
  assert.equal(info.image.formatId, 'x-0');
  assert.equal(info.image.width, 2048);
  assert.equal(info.directMap[0], NASA_PHOTO);
});

test('info(): 4-photo post -> pin shape, four items, distinct formatIds and sourceIds', async () => {
  const svc = failingYtSvc();
  svc._fetchJsonCurl = fxOk(FX_ANIL4);
  const info = await svc.info(ANIL4_URL, '', null);
  assert.equal(info.type, 'pin');
  assert.equal(info.platform, 'x');
  assert.equal(info.items.length, 4);
  assert.deepEqual(info.items.map((i) => i.url), ANIL_PHOTOS);
  assert.deepEqual(info.items.map((i) => i.formatId), ['x-0', 'x-1', 'x-2', 'x-3']);
  assert.deepEqual(info.items.map((i) => i.sourceId),
    ['2127078004064940254-1', '2127078004064940254-2', '2127078004064940254-3', '2127078004064940254-4']);
  assert.ok(info.items.every((i) => i.kind === 'image'));
  // Round 25, X1: the tweet text appears once - as the card title -
  // and each row carries its own short label.
  assert.equal(info.title, 'One of the most beautiful launches we have seen from space station! Congratulations Cygnus and SpaceX on a successful launch.');
  assert.equal(info.description, '');
  assert.deepEqual(info.items.map((i) => i.title), ['Photo 1', 'Photo 2', 'Photo 3', 'Photo 4']);
  assert.ok(new Set(info.items.map((i) => i.title)).size === 4, 'row titles are distinct');
});

test('info(): text-only post -> the specific no-media-found answer, not the generic error', async () => {
  const svc = failingYtSvc();
  svc._fetchJsonCurl = fxOk(FX_JACK);
  await assert.rejects(() => svc.info(JACK_URL, '', null), /no-media-found/);
});

test('info(): video post -> resolver returns null, the original yt-dlp error stands', async () => {
  const svc = failingYtSvc();
  svc._fetchJsonCurl = fxOk(FX_ELON);
  svc._fetchPinPage = async () => { throw new Error('page fallback must not run for a video post'); };
  await assert.rejects(() => svc.info(ELON_URL, '', null), /No video could be found/);
});

test('info(): FxTwitter 404 (gone post) -> the original yt-dlp error, not a guess', async () => {
  const svc = failingYtSvc();
  svc._fetchJsonCurl = fxOk(FX_404);
  svc._fetchPinPage = async () => { throw new Error('page fallback must not run for a gone post'); };
  await assert.rejects(() => svc.info(NASA_URL, '', null), /No video could be found/);
});

test('info(): FxTwitter down -> x.com page fallback offers the first photo', async () => {
  const svc = failingYtSvc();
  svc._fetchJsonCurl = async () => null; // transport failure on every route
  svc._fetchPinPage = async () => ({ html: PAGE_NASA, finalUrl: NASA_URL });
  const info = await svc.info(NASA_URL, '', null);
  assert.equal(info.type, 'image');
  assert.equal(info.resolvedFrom, 'x-page');
  assert.equal(info.directMap[0], 'https://pbs.twimg.com/media/HT5pcNwXwAAKdoM?name=orig');
});

test('info(): every source fails -> the original yt-dlp error is rethrown, not masked', async () => {
  const svc = failingYtSvc();
  svc._fetchJsonCurl = async () => null;
  svc._fetchPinPage = async () => null;
  await assert.rejects(() => svc.info(NASA_URL, '', null), /No video could be found/);
});

test('info(): a text post whose page fallback shows only an avatar -> still no-media-found, never the avatar', async () => {
  const svc = failingYtSvc();
  svc._fetchJsonCurl = fxOk(FX_JACK);
  svc._fetchPinPage = async () => ({ html: PAGE_JACK, finalUrl: JACK_URL });
  await assert.rejects(() => svc.info(JACK_URL, '', null), /no-media-found/);
});

test('info(): a non-X URL never calls the X resolver', async () => {
  const svc = failingYtSvc();
  svc._fetchJsonCurl = async () => { throw new Error('must not be called'); };
  await assert.rejects(
    () => svc.info('https://www.youtube.com/watch?v=abc', '', null),
    /No video could be found/);
});

test('_downloadArgs: X image job downloads the direct photo URL named [tweet id], not [aparat]', () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  const job = {
    url: NASA_URL, title: 'Time to bring them home', kind: 'image', formatId: 'x-0',
    sourceId: '2107237881668313108', directMap: { 0: NASA_PHOTO }, outDir: '/tmp/out',
  };
  const dlUrl = svc._directUrlFor(job);
  const args = svc._downloadArgs(job, '', false, dlUrl, null);
  assert.equal(args[args.length - 1], NASA_PHOTO);
  assert.ok(args.includes('-f') && args.includes('best'));
  const idIdx = args.indexOf('id');
  assert.ok(idIdx > 0, 'the metadata id override is present');
  assert.equal(args[idIdx + 2], '2107237881668313108');
  assert.ok(!args.includes('aparat'), 'no Aparat id leaks into an X filename');
});

test('_fetchJsonCurl: reports status + body through a real local server', async () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  const server = http.createServer((req, res) => {
    if (req.url === '/ok') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"code":200}'); }
    else if (req.url === '/gone') { res.writeHead(404); res.end('{}'); }
    else { res.writeHead(500); res.end('boom'); }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  try {
    const ok = await svc._fetchJsonCurl(`http://127.0.0.1:${port}/ok`, '');
    assert.equal(ok.status, 200);
    assert.equal(ok.body, '{"code":200}');
    const gone = await svc._fetchJsonCurl(`http://127.0.0.1:${port}/gone`, '');
    assert.equal(gone.status, 404);
    const down = await svc._fetchJsonCurl('http://127.0.0.1:1/nope', '');
    assert.equal(down, null);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

'use strict';
/**
 * Unit tests for src/pinterest.js (pin-page parsing) and the
 * Pinterest image-pin wiring in src/yt.js (info fallback after
 * yt-dlp fails, direct-image download args). Fixtures mirror the
 * real pin page captured 2026-12-02 for pin 244812929739519212
 * (JSON-LD SocialMediaPosting, sized i.pinimg.com URLs, related
 * pins, a one-off CSS asset URL), trimmed to the relevant parts.
 * No yt-dlp binary is invoked: _exec is stubbed to fail exactly
 * like the bundled yt-dlp 2026.11.23 does on image pins.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const pinterest = require('../src/pinterest');
const { YtdlpService } = require('../src/yt');

const PIN_URL = 'https://www.pinterest.com/pin/244812929739519212/';
const PIN_ID = '244812929739519212';
const ORIGINALS = 'https://i.pinimg.com/originals/d2/80/15/d280155c10e603613aefae8a8d1e569e.jpg';
const HASH = 'd2/80/15/d280155c10e603613aefae8a8d1e569e';

// JSON-LD block as the real page serves it (headline/author trimmed).
const HTML_JSONLD = `<!doctype html><html><head>
<script data-test-id="leaf-snippet" type="application/ld+json">{"@type":"SocialMediaPosting","author":{"@type":"Person","name":"SolveForce","alternateName":"solveforce","url":"https://www.pinterest.com/solveforce"},"headline":"That blob is a raw PNG file dumped into the chat.","image":"${ORIGINALS}","datePublished":"2025-08-27T00:00:00.000Z","@context":"http://schema.org/"}</script>
</head><body><img src="https://i.pinimg.com/736x/${HASH}.jpg"><img src="https://i.pinimg.com/236x/${HASH}.jpg"></body></html>`;

// No JSON-LD: the pin's picture in many sizes, a related pin in a
// few, and a one-off originals URL inside a JS bundle (a UI asset).
const HTML_SOUP = `<html><body>
<img src="https://i.pinimg.com/736x/${HASH}.jpg">
<img src="https://i.pinimg.com/736x/${HASH}.jpg">
<img src="https://i.pinimg.com/236x/${HASH}.jpg">
<img src="https://i.pinimg.com/236x/${HASH}.jpg">
<img src="https://i.pinimg.com/474x/${HASH}.jpg">
<img src="https://i.pinimg.com/564x/${HASH}.jpg">
<img src="https://i.pinimg.com/60x60/${HASH}.jpg">
<img src="https://i.pinimg.com/1200x/${HASH}.jpg">
<img src="${ORIGINALS}">
<img src="${ORIGINALS}">
<img src="${ORIGINALS}">
<img src="https://i.pinimg.com/474x/c7/6e/7c/c76e7cd5a6bfe0e73c0b6caa2f330b7e.jpg">
<img src="https://i.pinimg.com/236x/c7/6e/7c/c76e7cd5a6bfe0e73c0b6caa2f330b7e.jpg">
<img src="https://i.pinimg.com/200x150/c7/6e/7c/c76e7cd5a6bfe0e73c0b6caa2f330b7e.jpg">
<script>var css="https://i.pinimg.com/originals/d5/3b/01/d53b014d86a6b6761bf649a0ed813c2b.png";</script>
</body></html>`;

// Only sized URLs, no originals anywhere: the resolver must build one.
const HTML_SIZED_ONLY = `<html><body>
<img src="https://i.pinimg.com/736x/${HASH}.jpg">
<img src="https://i.pinimg.com/736x/${HASH}.jpg">
<img src="https://i.pinimg.com/236x/${HASH}.jpg">
</body></html>`;

const HTML_OG = `<html><head>
<meta property="og:image" content="https://i.pinimg.com/736x/${HASH}.jpg">
<meta property="og:title" content="An airplane pin">
</head><body></body></html>`;

const HTML_LOGIN_WALL = '<html><head><title>Log in | Pinterest</title></head><body>Please log in to continue</body></html>';
const HTML_EMPTY = '<html><head></head><body>Nothing here</body></html>';

/* ------------------------------------------------------- URL detection */

test('pinterestPinId / isPinterestPinUrl: pin URLs, regional hosts, short links, non-pins', () => {
  assert.equal(pinterest.pinterestPinId(PIN_URL), PIN_ID);
  assert.equal(pinterest.pinterestPinId('https://pinterest.de/pin/12345/'), '12345');
  assert.equal(pinterest.pinterestPinId('https://www.pinterest.com/pin/12345/?x=1'), '12345');
  assert.equal(pinterest.pinterestPinId('https://pin.it/abc123'), '');
  assert.equal(pinterest.isPinterestPinUrl(PIN_URL), true);
  assert.equal(pinterest.isPinterestPinUrl('https://pin.it/abc123'), true);
  assert.equal(pinterest.isPinterestPinUrl('https://www.pinterest.com/solveforce/'), false);
  assert.equal(pinterest.isPinterestPinUrl('https://www.pinterest.com/solveforce/board-name/'), false);
  assert.equal(pinterest.isPinterestPinUrl('https://www.youtube.com/watch?v=abc'), false);
  assert.equal(pinterest.isPinterestPinUrl('not a url'), false);
});

/* ------------------------------------------------------------ parsing */

test('parsePinterestPin: JSON-LD is the pin image, headline and pinner', () => {
  const pin = pinterest.parsePinterestPin(HTML_JSONLD, PIN_URL);
  assert.equal(pin.imageUrl, ORIGINALS);
  assert.equal(pin.id, PIN_ID);
  assert.equal(pin.title, 'That blob is a raw PNG file dumped into the chat.');
  assert.equal(pin.uploader, 'SolveForce');
  assert.equal(pin.ext, 'jpg');
  assert.equal(pin.thumb, `https://i.pinimg.com/236x/${HASH}.jpg`);
});

test('parsePinterestPin: no JSON-LD -> most frequent hash wins, related pin and bundle asset lose', () => {
  const pin = pinterest.parsePinterestPin(HTML_SOUP, PIN_URL);
  assert.equal(pin.imageUrl, ORIGINALS);
  assert.equal(pin.id, PIN_ID);
  assert.equal(pin.thumb, `https://i.pinimg.com/236x/${HASH}.jpg`);
  assert.ok(!pin.imageUrl.includes('c76e7cd5'), 'the related pin must not win');
  assert.ok(!pin.imageUrl.includes('d53b014d'), 'the one-off bundle asset must not win');
});

test('parsePinterestPin: sized URLs only -> originals URL is built, thumb is the 236x sibling', () => {
  const pin = pinterest.parsePinterestPin(HTML_SIZED_ONLY, PIN_URL);
  assert.equal(pin.imageUrl, ORIGINALS);
  assert.equal(pin.thumb, `https://i.pinimg.com/236x/${HASH}.jpg`);
});

test('parsePinterestPin: og:image fallback swaps the size segment to originals', () => {
  const pin = pinterest.parsePinterestPin(HTML_OG, PIN_URL);
  assert.equal(pin.imageUrl, ORIGINALS);
});

test('parsePinterestPin: login wall / empty page -> null (falls through to the stock error)', () => {
  assert.equal(pinterest.parsePinterestPin(HTML_LOGIN_WALL, PIN_URL), null);
  assert.equal(pinterest.parsePinterestPin(HTML_EMPTY, PIN_URL), null);
  assert.equal(pinterest.parsePinterestPin('', PIN_URL), null);
});

test('parsePinterestPin: escaped \\/ in embedded JSON does not hide the image', () => {
  const escaped = HTML_JSONLD.replace(/:\/\//g, ':\\/\\/');
  const pin = pinterest.parsePinterestPin(escaped, PIN_URL);
  assert.equal(pin.imageUrl, ORIGINALS);
});

test('toOriginals: sized -> originals, originals stays, other hosts -> null', () => {
  assert.equal(pinterest.toOriginals(`https://i.pinimg.com/736x/${HASH}.jpg`), ORIGINALS);
  assert.equal(pinterest.toOriginals(ORIGINALS), ORIGINALS);
  assert.equal(pinterest.toOriginals('https://example.com/x.jpg'), null);
});

/* ------------------------------------------------------- yt.js wiring */

function failingYtSvc() {
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  svc._exec = async () => {
    throw new Error('ERROR: [Pinterest] 244812929739519212: No video formats found!');
  };
  return svc;
}

test('info(): yt-dlp fails on an image pin -> resolver returns the image shape with directMap', async () => {
  const svc = failingYtSvc();
  svc._fetchPinPage = async () => ({ html: HTML_JSONLD, finalUrl: PIN_URL });
  const info = await svc.info(PIN_URL, '', null);
  assert.equal(info.type, 'image');
  assert.equal(info.id, PIN_ID);
  assert.equal(info.url, PIN_URL);
  assert.equal(info.resolvedFrom, 'pinterest');
  assert.equal(info.image.formatId, 'pinterest-0');
  assert.equal(info.image.ext, 'jpg');
  assert.equal(info.directMap[0], ORIGINALS);
});

test('info(): resolver miss -> the original yt-dlp error is rethrown, not masked', async () => {
  const svc = failingYtSvc();
  svc._fetchPinPage = async () => null;
  await assert.rejects(() => svc.info(PIN_URL, '', null), /No video formats found/);
});

test('info(): a non-pin URL never calls the Pinterest resolver', async () => {
  const svc = failingYtSvc();
  svc._fetchPinPage = async () => { throw new Error('must not be called'); };
  await assert.rejects(
    () => svc.info('https://www.youtube.com/watch?v=abc', '', null),
    /No video formats found/);
});

test('_directUrlFor: a {0: url} image map resolves to the image URL', () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  assert.equal(svc._directUrlFor({ directMap: { 0: ORIGINALS } }), ORIGINALS);
  assert.equal(svc._directUrlFor({ directMap: { 0: ORIGINALS }, formatId: 'pinterest-0' }), ORIGINALS);
  assert.equal(svc._directUrlFor({}), null);
});

test('_downloadArgs: image job with directMap downloads the direct URL named [pin id], not [aparat]', () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  const job = {
    url: PIN_URL, title: 'Airplane pin', kind: 'image', formatId: 'pinterest-0',
    sourceId: PIN_ID, directMap: { 0: ORIGINALS }, outDir: '/tmp/out',
  };
  const dlUrl = svc._directUrlFor(job);
  const args = svc._downloadArgs(job, '', false, dlUrl, null);
  assert.equal(args[args.length - 1], ORIGINALS);
  assert.ok(args.includes('-f') && args.includes('best'));
  const idIdx = args.indexOf('id');
  assert.ok(idIdx > 0, 'the metadata id override is present');
  assert.equal(args[idIdx + 2], PIN_ID);
  assert.ok(!args.includes('aparat'), 'no Aparat id leaks into a Pinterest filename');
});

test('_downloadArgs: Aparat job without sourceId still uses the watch hash (unchanged)', () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  const job = {
    url: 'https://www.aparat.com/v/j96oqjv', title: 'T', kind: 'video', formatId: 'aparat-720',
    directMap: { 720: 'https://cdn.example/v-720p.mp4' }, outDir: '/tmp/out',
  };
  const args = svc._downloadArgs(job, '', false, svc._directUrlFor(job), null);
  const idIdx = args.indexOf('id');
  assert.equal(args[idIdx + 2], 'j96oqjv');
});

'use strict';
/**
 * v6.1.5 round 5 (2026-12-04): the six issues the owner reported
 * in his voice note after installing 6.1.4 and testing it himself.
 *  - Item 1 (connection indicator): a per-platform connection
 *    line on the platform page, and the route name in each queue
 *    row - the app never showed which connection a download was
 *    using. The engine reports the route it actually starts on
 *    ('start' event) and whenever it moves routes mid-download
 *    ('route' event); the renderer paints it.
 *  - Item 2 (YouTube "no formats"): the current tunnel egress
 *    extracts zero formats for Big Buck Bunny and Shape of You
 *    ("Requested format is not available") while the direct route
 *    times out - and the info path treated that as terminal, so it
 *    never tried another egress. The message is now an
 *    info-retryable signal (YouTube only) and the fallback draws
 *    a fresh connection even when the call already started on
 *    the tunnel. The download path keeps its own relaxed-format
 *    retry, so isNoFormats stays OUT of isRetryable.
 *  - Item 4 (TikTok): the same fresh-egress draw covers the
 *    tunnel-first timeouts (curl 28, 15 s) that killed every
 *    TikTok info call on 2026-12-04.
 *  - Item 5 (Pinterest): a video pin now resolves to a pick-list
 *    (video with qualities + the pin's own picture) instead of
 *    silently taking the video alone.
 *  - Item 3b (Instagram): every version of a slide is kept for
 *    the per-item quality picker (ig.test.js carries those cases).
 *  - Item 6 (cross-page state leak): the platform tag is hidden
 *    with the input on every page switch (renderer source guards).
 *
 * No real binary or network is used: _exec and _fetchPinPage are
 * stubbed, and the tunnel hook is a counting stub.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { YtdlpService, isNoFormats, isInfoRetryable, isRetryable } = require('../src/yt');
const pinterest = require('../src/pinterest');

const root = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const appJs = () => read('renderer/app.js');

const TUNNEL_PROXY = 'socks5h://127.0.0.1:1822';
const FRESH_PROXY = 'socks5h://127.0.0.1:1823';
const TIKTOK_TIMEOUT = 'ERROR: [TikTok] 7610531417658871070: Unable to download webpage: Failed to perform, curl: (28) Connection timed out after 15009 milliseconds';
const NO_FORMATS = 'ERROR: [youtube] aqz-KE-bpKQ: Requested format is not available';

function fmt(over) {
  return {
    format_id: 'f', vcodec: 'avc1', acodec: 'none', height: 720,
    fps: 30, tbr: 1000, ext: 'mp4', video_ext: 'mp4', dynamic_range: 'SDR',
    ...over,
  };
}

function svcWithHook(hook) {
  const svc = new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: '' });
  svc._getTunnelProxy = hook;
  return svc;
}

/* ------------------------------------------- isNoFormats / isInfoRetryable */

test('isNoFormats: the YouTube "Requested format is not available" line, and only on YouTube', () => {
  assert.equal(isNoFormats(NO_FORMATS, true), true);
  assert.equal(isNoFormats(NO_FORMATS, false), false, 'the same line on TikTok is not a YouTube egress signal');
  assert.equal(isNoFormats('ERROR: [youtube] x: Sign in to confirm you are not a bot', true), false);
  assert.equal(isNoFormats('', true), false);
});

test('isInfoRetryable: no-formats joins the retryable set for info only - isRetryable is unchanged', () => {
  assert.equal(isInfoRetryable(NO_FORMATS, true), true);
  assert.equal(isInfoRetryable(NO_FORMATS, false), false);
  assert.equal(isInfoRetryable(TIKTOK_TIMEOUT, false), true, 'a transport error still retries on any host');
  assert.equal(isRetryable(NO_FORMATS, true), false, 'the download path must keep its relaxed-format retry');
  assert.equal(isRetryable('video unavailable', false), false, 'the same words on another host are terminal');
  assert.equal(isRetryable('This video is private', true), false);
});

/* ------------------------------------------- _withTunnelFallback, fresh draw */

test('_withTunnelFallback: already on the tunnel + transport timeout -> one fresh egress', async () => {
  let freshCalls = 0;
  const svc = svcWithHook(async (fresh) => { if (fresh) freshCalls++; return fresh ? FRESH_PROXY : TUNNEL_PROXY; });
  const seen = [];
  const out = await svc._withTunnelFallback(async (p) => {
    seen.push(p);
    if (p === TUNNEL_PROXY) throw new Error(TIKTOK_TIMEOUT);
    return `ok:${p}`;
  }, TUNNEL_PROXY, false);
  assert.equal(out, `ok:${FRESH_PROXY}`);
  assert.deepEqual(seen, [TUNNEL_PROXY, FRESH_PROXY]);
  assert.equal(freshCalls, 1, 'the fresh draw is asked for exactly once');
});

test('_withTunnelFallback: already on the tunnel + YouTube no-formats -> one fresh egress', async () => {
  const svc = svcWithHook(async (fresh) => (fresh ? FRESH_PROXY : TUNNEL_PROXY));
  const seen = [];
  const out = await svc._withTunnelFallback(async (p) => {
    seen.push(p);
    if (p === TUNNEL_PROXY) throw new Error(NO_FORMATS);
    return `ok:${p}`;
  }, TUNNEL_PROXY, true);
  assert.equal(out, `ok:${FRESH_PROXY}`);
  assert.deepEqual(seen, [TUNNEL_PROXY, FRESH_PROXY]);
});

test('_withTunnelFallback: the fresh egress also fails -> the original error, not a loop', async () => {
  const svc = svcWithHook(async (fresh) => (fresh ? FRESH_PROXY : TUNNEL_PROXY));
  await assert.rejects(
    () => svc._withTunnelFallback(async () => { throw new Error(TIKTOK_TIMEOUT); }, TUNNEL_PROXY, false),
    /Connection timed out after 15009 milliseconds/);
});

test('_withTunnelFallback: a non-retryable error on the tunnel never draws a fresh egress', async () => {
  let hookCalls = 0;
  const svc = svcWithHook(async (fresh) => { hookCalls++; return fresh ? FRESH_PROXY : TUNNEL_PROXY; });
  await assert.rejects(
    () => svc._withTunnelFallback(async () => { throw new Error('This video is private'); }, TUNNEL_PROXY, true),
    /This video is private/);
  assert.equal(hookCalls, 0);
});

/* ------------------------------------------------------- Pinterest pin shape */

const PIN1_URL = 'https://www.pinterest.com/pin/10414642883216189/';
const PIN1_ORIGINALS = 'https://i.pinimg.com/originals/a1/b2/c3/a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5.jpg';
const HTML_VIDEO_PIN = `<!doctype html><html><head>
<script type="application/ld+json">{"@type":"SocialMediaPosting","author":{"@type":"Person","name":"PinOwner","alternateName":"pinowner"},"headline":"A video pin","image":"${PIN1_ORIGINALS}","datePublished":"2026-01-01T00:00:00.000Z","@context":"http://schema.org/"}</script>
</head><body><video src="https://v.pinimg.com/videos/mc/720p/xx/yy/zz/video.mp4"></video></body></html>`;

test('_pinterestPin: a video pin page yields its cover image (the pick-list picture)', async () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  svc._fetchPinPage = async () => ({ html: HTML_VIDEO_PIN, finalUrl: PIN1_URL });
  const pin = await svc._pinterestPin(PIN1_URL, '');
  assert.equal(pin.imageUrl, PIN1_ORIGINALS);
  assert.equal(pin.id, '10414642883216189');
});

test('info(): a video pin resolves to a pick-list - video with qualities + the pin picture', async () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: '' });
  svc._exec = async () => JSON.stringify({
    id: '10414642883216189', title: 'A video pin', webpage_url: PIN1_URL,
    duration: 15, thumbnail: PIN1_ORIGINALS,
    formats: [
      fmt({ format_id: 'v1280', height: 1280, tbr: 3000 }),
      fmt({ format_id: 'v640', height: 640, tbr: 800 }),
      { format_id: 'a1', vcodec: 'none', acodec: 'mp4a', abr: 128, ext: 'm4a' },
    ],
    subtitles: {},
  });
  svc._fetchPinPage = async () => ({ html: HTML_VIDEO_PIN, finalUrl: PIN1_URL });
  const info = await svc.info(PIN1_URL, '', null);
  assert.equal(info.type, 'pin');
  assert.equal(info.items.length, 2);
  assert.equal(info.items[0].kind, 'video');
  assert.deepEqual(info.items[0].qualities.map((q) => q.height), [1280, 640]);
  assert.equal(info.items[1].kind, 'image');
  assert.equal(info.items[1].url, PIN1_ORIGINALS);
  assert.equal(info.items[1].ext, 'jpg');
});

test('info(): a video pin whose page carries no picture keeps the plain video shape', async () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: '' });
  svc._exec = async () => JSON.stringify({
    id: '10414642883216189', title: 'A video pin', webpage_url: PIN1_URL,
    formats: [fmt({ format_id: 'v640', height: 640, tbr: 800 })],
    subtitles: {},
  });
  svc._fetchPinPage = async () => null;
  const info = await svc.info(PIN1_URL, '', null);
  assert.equal(info.type, 'video');
});

/* ------------------------------------------------------- renderer guards */

test('renderer: the platform tag is hidden with the input on every page switch (item 6)', () => {
  const src = appJs();
  assert.ok(src.includes("qs('#pf-platform')"), 'openPlatform touches the tag');
  assert.ok(src.includes("tag.hidden = true"), 'the platform tag is hidden');
  assert.ok(src.includes("siteTag.hidden = true"), 'the site tag is hidden in openSite');
});

test('renderer: the platform page carries a connection line painted per platform (item 1)', () => {
  const src = appJs();
  assert.ok(src.includes('paintPfConn()'), 'openPlatform and the connection painter call it');
  assert.ok(src.includes('function pfRouteIsTunnel()'), 'the platform route is computed from its policy');
  assert.ok(src.includes("qs('#pf-route-badge')"), 'the badge element is painted');
  assert.ok(src.includes("qs('#pf-conn-state')"), 'the plain-language state line is painted');
  assert.ok(read('renderer/index.html').includes('id="pf-conn-row"'), 'the row exists in the platform page');
});

test('renderer: the queue row names the connection, fed by the engine start/route events (item 1)', () => {
  const src = appJs();
  assert.ok(src.includes('function jobRouteLabel(j)'), 'the row label helper exists');
  assert.ok(src.includes("routeLabel = jobRouteLabel(j)"), 'paintJob appends the label');
  assert.ok(src.includes("e.type === 'start' || e.type === 'route'"), 'the event handler tracks both events');
  assert.ok(src.includes('j.routeUsed = e.routeIsTunnel'), 'the engine report wins over the pump decision');
  assert.ok(src.includes('j.routeUsed = undefined'), 'a re-queue drops the stale report');
});

test('renderer: the Pinterest pick-list and the Instagram quality picker exist (items 5, 3b)', () => {
  const src = appJs();
  assert.ok(src.includes('function mountPin(mount, info, sourceUrl)'), 'the pin card exists');
  assert.ok(src.includes("info.type === 'pin'"), 'the preview router reaches it');
  assert.ok(src.includes('data-role="quality"'), 'quality selects exist');
  assert.ok(src.includes('item.versions'), 'the IG rows read the version list');
  assert.ok(src.includes('const itemUrl = (ver && ver.url) || item.url'), 'the chosen version is what downloads');
});

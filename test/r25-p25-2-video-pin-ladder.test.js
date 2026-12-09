'use strict';
// Round 25, P25-2: a video pin's cover picture was fetched on the
// first route only, outside any budget - on a network where that
// route is dead for pinterest.com but yt-dlp succeeded on a later
// route, the picture row silently vanished, and a slow fetch added
// up to 20 s past the 60 s INFO_TIMEOUT_MS. The fetch now rides
// the route ladder inside the same deadline (see _pinterestVideoPin
// in src/yt.js), mirroring _pinterestInfo for image pins (round
// 19, item 19). No real binary or network is used: _exec and
// _pinterestPin are stubbed, the tunnel hook is a stub.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { YtdlpService } = require('../src/yt');

const PIN_URL = 'https://www.pinterest.com/pin/10414642883216189/';
const PIN_ORIGINALS = 'https://i.pinimg.com/originals/a1/b2/c3/a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5.jpg';
const TUNNEL_PROXY = 'socks5h://127.0.0.1:1822';
const PIN = {
  id: '10414642883216189', imageUrl: PIN_ORIGINALS, thumb: PIN_ORIGINALS,
  title: 'A video pin', uploader: '', ext: 'jpg', pageUrl: PIN_URL,
};

function fmt(over) {
  return {
    format_id: 'f', vcodec: 'avc1', acodec: 'none', height: 720,
    fps: 30, tbr: 1000, ext: 'mp4', video_ext: 'mp4', dynamic_range: 'SDR',
    ...over,
  };
}

// yt-dlp succeeds on the video pin on the first route, exactly as
// in test/v615.test.js - only the pin-page fetch is stubbed here.
function videoSvc() {
  const svc = new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: '' });
  svc._exec = async () => JSON.stringify({
    id: '10414642883216189', title: 'A video pin', webpage_url: PIN_URL,
    duration: 15, thumbnail: PIN_ORIGINALS,
    formats: [fmt({ format_id: 'v640', height: 640, tbr: 800 })],
    subtitles: {},
  });
  return svc;
}

test('P25-2: a dead first route falls through to the tunnel for the video pin picture', async () => {
  const svc = videoSvc();
  const seen = [];
  svc._pinterestPin = async (url, proxy, signal, maxTimeMs) => {
    seen.push([proxy, maxTimeMs]);
    if (!proxy) return null; // first route serves nothing
    return PIN;
  };
  svc._getTunnelProxy = async () => TUNNEL_PROXY;
  const info = await svc.info(PIN_URL, '', null);
  assert.equal(info.type, 'pin');
  assert.equal(info.items.length, 2);
  assert.equal(info.items[1].kind, 'image');
  assert.equal(info.items[1].url, PIN_ORIGINALS);
  assert.deepEqual(seen.map(([p]) => p), ['', TUNNEL_PROXY]);
  // Every attempt was handed a budget inside the 60 s INFO timeout
  // (the ladder deadline sits 5 s inside it, so <= 55 s), never the
  // old unbounded 20 s fetch.
  assert.ok(seen.length > 0);
  for (const [, ms] of seen) {
    assert.equal(typeof ms, 'number');
    assert.ok(ms > 0 && ms <= 55000, `budget ${ms} ms is outside the deadline`);
  }
});

test('P25-2: when no route serves the page, the video pin keeps the plain video shape', async () => {
  const svc = videoSvc();
  svc._pinterestPin = async () => null;
  svc._getTunnelProxy = async () => TUNNEL_PROXY;
  const info = await svc.info(PIN_URL, '', null);
  assert.equal(info.type, 'video');
});

test('P25-2: a spent budget skips the picture fetch outright - no attempt, no overshoot', async () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  svc._pinterestPin = async () => { throw new Error('must not be called - budget spent'); };
  assert.equal(await svc._pinterestVideoPin(PIN_URL, '', null, Date.now() + 3000), null);
  assert.equal(await svc._pinterestVideoPin(PIN_URL, '', null, Date.now() + 5000), null);
  assert.equal(await svc._pinterestVideoPin(PIN_URL, '', null, Date.now() - 1000), null);
  assert.equal(await svc._pinterestVideoPin(PIN_URL, '', null, undefined), null);
});

test('P25-2: with budget left, the helper rides the ladder and returns the pin', async () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  const seen = [];
  svc._pinterestPin = async (url, proxy) => {
    seen.push(proxy);
    if (!proxy) return null;
    return PIN;
  };
  svc._getTunnelProxy = async () => TUNNEL_PROXY;
  assert.deepEqual(await svc._pinterestVideoPin(PIN_URL, '', null, Date.now() + 60000), PIN);
  assert.deepEqual(seen, ['', TUNNEL_PROXY]);
});

test('P25-2: a cancel is not swallowed into a missing picture', async () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  svc._pinterestPin = async () => { throw new Error('info-cancelled'); };
  await assert.rejects(
    svc._pinterestVideoPin(PIN_URL, '', null, Date.now() + 60000),
    (e) => e.message === 'info-cancelled');
  const infoSvc = videoSvc();
  infoSvc._pinterestPin = async () => { throw new Error('info-cancelled'); };
  await assert.rejects(
    infoSvc.info(PIN_URL, '', null),
    (e) => e.message === 'info-cancelled');
});

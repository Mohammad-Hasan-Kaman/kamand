'use strict';
// Round 19, item 19 (hunt #19): Pinterest pin 244812929739519212
// failed with yt-dlp's raw "No video formats found!" in 30.2 s.
// The pin is image-only - verified live 2026-12-08: yt-dlp -j
// fails the same way, the pin page carries no video markers at
// all, and parsePinterestPin extracts the picture from the page
// (originals/d280155c10e603613aefae8a8d1e569e.jpg). The resolver
// itself works; the page fetch on the first route is what died
// (the 30.2 s total fits the extractor failing plus one 20 s
// curl timeout). The pin-page fetch now rides the route ladder,
// so a dead tunnel egress falls through to the system proxy and
// a fresh draw instead of ending the pin.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { YtdlpService } = require('../src/yt');

const PIN_URL = 'https://www.pinterest.com/pin/244812929739519212/';
const PIN = {
  id: '244812929739519212',
  imageUrl: 'https://i.pinimg.com/originals/d2/80/15/d280155c10e603613aefae8a8d1e569e.jpg',
  thumb: 'https://i.pinimg.com/236x/d2/80/15/d280155c10e603613aefae8a8d1e569e.jpg',
  title: 'T', uploader: '', ext: 'jpg', pageUrl: PIN_URL,
};

function makeSvc() {
  return new YtdlpService('/nonexistent-vendor-dir');
}

test('item 19: a dead first route falls through to the next route', async () => {
  const svc = makeSvc();
  const seenProxies = [];
  svc._pinterestPin = async (url, proxy) => {
    seenProxies.push(proxy);
    if (!proxy) return null; // tunnel egress serves nothing
    return PIN;
  };
  svc._getTunnelProxy = async () => 'socks5h://127.0.0.1:1080';
  const shape = await svc._pinterestInfo(PIN_URL, '');
  assert.equal(shape.type, 'image');
  assert.equal(shape.image.formatId, 'pinterest-0');
  assert.equal(shape.directMap[0], PIN.imageUrl);
  assert.deepEqual(seenProxies, ['', 'socks5h://127.0.0.1:1080']);
});

test('item 19: when no route serves the page, the resolver still returns null', async () => {
  const svc = makeSvc();
  svc._pinterestPin = async () => null;
  svc._getTunnelProxy = async () => 'socks5h://127.0.0.1:1080';
  assert.equal(await svc._pinterestInfo(PIN_URL, ''), null);
});

test('item 19: a cancel is not swallowed into a null', async () => {
  const svc = makeSvc();
  svc._pinterestPin = async () => { throw new Error('info-cancelled'); };
  await assert.rejects(svc._pinterestInfo(PIN_URL, ''),
    (e) => e.message === 'info-cancelled');
});

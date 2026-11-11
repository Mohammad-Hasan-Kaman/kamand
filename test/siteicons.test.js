'use strict';
/**
 * Unit tests for src/siteicons.js - the shared logic behind the
 * v4.3 packaging-time icon harvest: domain derivation (kept in
 * lockstep with the renderer's copy), candidate ordering, image
 * sniffing/validation, and the cross-host placeholder sweep that
 * keeps favicon services' generic globes out of the bundle.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SI = require('../src/siteicons');

test('siteDomain: dotted names pass through, bare names get .com', () => {
  assert.equal(SI.siteDomain('youtube'), 'youtube.com');
  assert.equal(SI.siteDomain('Vimeo'), 'vimeo.com');
  assert.equal(SI.siteDomain('abc.net.au'), 'abc.net.au');
  assert.equal(SI.siteDomain('arte.tv'), 'arte.tv');
  assert.equal(SI.siteDomain('YouTube '), 'youtube.com');
  assert.equal(SI.siteDomain(''), '.com');
});

test('siteDomain: renderer copy cannot drift from the shared one', () => {
  const appJs = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8');
  const start = appJs.indexOf('function siteDomain(');
  assert.notEqual(start, -1, 'renderer siteDomain not found');
  const body = appJs.slice(start, appJs.indexOf('\n}', start) + 2);
  // v4.5: the renderer copy reads the canonical table from its
  // window global, exactly as in the real page (sitedata.js is
  // loaded before app.js) - mirror that environment here.
  global.window = { KamanSiteData: require('../src/sitedata') };
  // eslint-disable-next-line no-eval
  const rendererFn = eval(`(${body.replace(/^function siteDomain/, 'function siteDomain')})`);
  const names = ['youtube', 'Vimeo', 'abc.net.au', 'arte.tv', 'BBC iPlayer',
    'dailymotion', 'x', 'niconico', 'Crunchyroll', 'youku', 'tv.nrk.no', ''];
  try {
    for (const n of names) {
      assert.equal(rendererFn(n), SI.siteDomain(n), `siteDomain drift on ${JSON.stringify(n)}`);
    }
  } finally {
    delete global.window;
  }
});

test('candidateUrls: own files first, then Google sz=128, then DDG', () => {
  const c = SI.candidateUrls('example.com');
  assert.equal(c.length, 6);
  assert.deepEqual(c.map((x) => x.source), ['own', 'own', 'own', 'own', 'google', 'ddg']);
  assert.equal(c[0].url, 'https://example.com/favicon.ico');
  assert.match(c[4].url, /google\.com\/s2\/favicons\?domain=example\.com&sz=128/);
  assert.equal(c[5].url, 'https://icons.duckduckgo.com/ip3/example.com.ico');
  assert.deepEqual(SI.candidateUrls(''), []);
});

function pngBuf(w, h, total = 200) {
  const b = Buffer.alloc(Math.max(total, 33));
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b;
}

test('sniffImage: magic bytes per format, HTML is not an image', () => {
  assert.equal(SI.sniffImage(pngBuf(32, 32)).type, 'png');
  const ico = Buffer.alloc(120); ico[2] = 1;
  assert.equal(SI.sniffImage(ico).type, 'ico');
  const jpg = Buffer.alloc(120); jpg[0] = 0xff; jpg[1] = 0xd8; jpg[2] = 0xff;
  assert.equal(SI.sniffImage(jpg).type, 'jpeg');
  assert.equal(SI.sniffImage(Buffer.from('GIF89a' + 'x'.repeat(120))).type, 'gif');
  const webp = Buffer.alloc(120);
  webp.write('RIFF', 0); webp.write('WEBP', 8);
  assert.equal(SI.sniffImage(webp).type, 'webp');
  assert.equal(SI.sniffImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>')).type, 'svg');
  assert.equal(SI.sniffImage(Buffer.from('<html><head><title>403 Forbidden</title></head></html>')), null);
  assert.equal(SI.sniffImage(Buffer.from('<!DOCTYPE html><svgx>')), null);
  assert.equal(SI.sniffImage(Buffer.alloc(0)), null);
  assert.equal(SI.sniffImage(null), null);
});

test('plausibleIcon: rejects tiny bodies, block pages and 1px placeholders', () => {
  assert.ok(SI.plausibleIcon(pngBuf(48, 48)), 'a real 48px PNG passes');
  assert.equal(SI.plausibleIcon(pngBuf(1, 1)), null, 'a 1x1 PNG is a placeholder');
  assert.equal(SI.plausibleIcon(pngBuf(48, 48, 40)), null, 'under the byte floor');
  assert.equal(SI.plausibleIcon(Buffer.from('<html>blocked</html>'.repeat(20))), null);
  const onePxGif = Buffer.alloc(43);
  onePxGif.write('GIF89a', 0); onePxGif.writeUInt16LE(1, 6); onePxGif.writeUInt16LE(1, 8);
  assert.equal(SI.plausibleIcon(onePxGif), null, 'the classic 43-byte 1x1 GIF');
  const ico = Buffer.alloc(150); ico[2] = 1; ico[6] = 32; ico[7] = 32;
  const ok = SI.plausibleIcon(ico);
  assert.equal(ok.type, 'ico');
  assert.deepEqual(ok.size, { width: 32, height: 32 });
});

test('placeholderHashes: a hash winning for >=3 hosts from one source is a placeholder', () => {
  const wins = [
    { host: 'a.com', source: 'ddg', hash: 'globe' },
    { host: 'b.com', source: 'ddg', hash: 'globe' },
    { host: 'c.com', source: 'ddg', hash: 'globe' },
    { host: 'd.com', source: 'ddg', hash: 'real-d' },
    { host: 'e.com', source: 'google', hash: 'shared-but-only-two' },
    { host: 'f.com', source: 'google', hash: 'shared-but-only-two' },
    // same bytes from DIFFERENT sources do not combine:
    { host: 'g.com', source: 'own', hash: 'globe' },
    { host: 'h.com', source: 'own', hash: 'globe' },
  ];
  const bad = SI.placeholderHashes(wins);
  assert.ok(bad.has('globe'), 'the DDG globe is caught');
  assert.ok(!bad.has('real-d'));
  assert.ok(!bad.has('shared-but-only-two'), 'two hosts is below the threshold');
  assert.deepEqual([...SI.placeholderHashes([])], []);
});

test('iconFileName: host-safe file names', () => {
  assert.equal(SI.iconFileName('abc.net.au', 'png'), 'abc.net.au.png');
  assert.equal(SI.iconFileName('EXAMPLE.com', 'ico'), 'example.com.ico');
});

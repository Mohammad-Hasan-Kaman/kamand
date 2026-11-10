'use strict';
/**
 * Unit tests for src/gplay.js - Play app-link classification,
 * store-page meta parsing, the dispenser session shape, the FDFE
 * header set, and the details/delivery protobuf parsers with the
 * delivery -> file-list shaping.
 *
 * The protobuf fixtures are synthetic wire bytes built field by
 * field with the numbers the reference clients (Aurora GPlayApi,
 * gplaydl) navigate by; real captured responses join them as
 * fixtures under test/fixtures/ when available.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const G = require('../src/gplay');

/* Tiny encoder for building wire bytes in tests. */
function varint(n) {
  let v = BigInt(n);
  const out = [];
  do {
    let b = Number(v & 0x7fn);
    v >>= 7n;
    if (v > 0n) b |= 0x80;
    out.push(b);
  } while (v > 0n);
  return Buffer.from(out);
}
function tag(n, w) { return varint((BigInt(n) << 3n) | BigInt(w)); }
function intField(n, v) { return Buffer.concat([tag(n, 0), varint(v)]); }
function bytesField(n, b) { return Buffer.concat([tag(n, 2), varint(b.length), b]); }
function strField(n, s) { return bytesField(n, Buffer.from(s, 'utf8')); }

test('playPackageId: details links yield the package', () => {
  assert.equal(G.playPackageId('https://play.google.com/store/apps/details?id=com.whatsapp'), 'com.whatsapp');
  assert.equal(G.playPackageId('https://play.google.com/store/apps/details?id=org.telegram.messenger&hl=en_US&gl=US'), 'org.telegram.messenger');
  assert.equal(G.playPackageId('https://play.google.com/store/apps/details/?id=com.example.app'), 'com.example.app');
  assert.equal(G.playPackageId('market://details?id=com.whatsapp'), 'com.whatsapp');
});

test('playPackageId: non-app Play pages and other hosts -> null', () => {
  assert.equal(G.playPackageId('https://play.google.com/store/apps'), null);
  assert.equal(G.playPackageId('https://play.google.com/store/apps/dev?id=5700313618786177705'), null);
  assert.equal(G.playPackageId('https://play.google.com/store/apps/details'), null);
  assert.equal(G.playPackageId('https://play.google.com/store/apps/details?id='), null);
  assert.equal(G.playPackageId('https://example.com/store/apps/details?id=com.whatsapp'), null);
  assert.equal(G.playPackageId('https://www.youtube.com/watch?v=x'), null);
  assert.equal(G.isPlayUrl('https://play.google.com/store/apps/details?id=com.whatsapp'), true);
  assert.equal(G.isPlayUrl('https://play.google.com/store'), false);
});

test('parseStoreMeta: og title (suffix stripped) and icon', () => {
  const html = '<html><head>'
    + '<meta property="og:title" content="WhatsApp Messenger - Apps on Google Play">'
    + '<meta property="og:image" content="https://play-lh.googleusercontent.com/icon.png">'
    + '</head></html>';
  assert.deepEqual(G.parseStoreMeta(html), {
    title: 'WhatsApp Messenger',
    icon: 'https://play-lh.googleusercontent.com/icon.png',
  });
});

test('parseStoreMeta: attribute order varies; missing meta -> empty strings', () => {
  const html = '<meta content="Some App – Apps on Google Play" property="og:title">';
  assert.equal(G.parseStoreMeta(html).title, 'Some App');
  assert.deepEqual(G.parseStoreMeta('<html></html>'), { title: '', icon: '' });
  assert.deepEqual(G.parseStoreMeta(''), { title: '', icon: '' });
});

test('isApkMirrorUrl: legacy helper still recognises the retired mirror host', () => {
  assert.equal(G.isApkMirrorUrl('https://d.apkpure.com/b/APK/com.whatsapp?version=latest'), true);
  assert.equal(G.isApkMirrorUrl('https://play.google.com/store/apps/details?id=com.whatsapp'), false);
  assert.equal(G.isApkMirrorUrl('https://d.apkpure.com.evil.example/b/APK/x'), false);
  assert.equal(G.isApkMirrorUrl(''), false);
  assert.equal(G.isApkMirrorUrl(null), false);
});

/* ------------------------------------------------------- session ----- */

test('sessionFromDispenser: a full dispenser payload becomes a session', () => {
  const s = G.sessionFromDispenser({
    authToken: 'ya29.token', gsfId: '3f9a1c', dfeCookie: 'cookie-body',
    deviceCheckInConsistencyToken: 'cct', deviceConfigToken: 'dct',
    email: 'pool@example.com',
    deviceInfoProvider: { userAgentString: 'Android-Finsky/…', mccMnc: '310260' },
  });
  assert.equal(s.authToken, 'ya29.token');
  assert.equal(s.gsfId, '3f9a1c');
  assert.equal(s.userAgentString, 'Android-Finsky/…');
  assert.equal(s.mccMnc, '310260');
});

test('sessionFromDispenser: payloads without token or device id are refused', () => {
  assert.equal(G.sessionFromDispenser(null), null);
  assert.equal(G.sessionFromDispenser({}), null);
  assert.equal(G.sessionFromDispenser({ authToken: 'x' }), null);
  assert.equal(G.sessionFromDispenser({ gsfId: '1' }), null);
  assert.equal(G.sessionFromDispenser({ error: 'no accounts' }), null);
});

test('fdfeHeaders: bearer, device id, cookie and consistency tokens ride along', () => {
  const s = G.sessionFromDispenser({
    authToken: 'tok', gsfId: 'gsf', dfeCookie: 'ck',
    deviceCheckInConsistencyToken: 'cct', deviceConfigToken: 'dct',
    deviceInfoProvider: { userAgentString: 'UA', mccMnc: '310260' },
  });
  const h = G.fdfeHeaders(s, { proto: true, languages: ['en-US', 'fa'] });
  assert.equal(h.Authorization, 'Bearer tok');
  assert.equal(h['X-DFE-Device-Id'], 'gsf');
  assert.equal(h['User-Agent'], 'UA');
  assert.equal(h['X-DFE-Cookie'], 'ck');
  assert.equal(h['X-DFE-Device-Checkin-Consistency-Token'], 'cct');
  assert.equal(h['X-DFE-Device-Config-Token'], 'dct');
  assert.equal(h['X-DFE-MCCMNC'], '310260');
  assert.equal(h['X-DFE-UserLanguages'], 'en-US,fa');
  assert.equal(h['Content-Type'], 'application/x-protobuf');
  const bare = G.fdfeHeaders(s, {});
  assert.equal(bare['X-DFE-UserLanguages'], 'en_US');
  assert.equal(bare['Content-Type'], undefined);
});

test('deliveryLocales: English always, plus the UI language once', () => {
  assert.deepEqual(G.deliveryLocales('fa'), ['en-US', 'fa']);
  assert.deepEqual(G.deliveryLocales('en'), ['en-US']);
  assert.deepEqual(G.deliveryLocales('zh'), ['en-US', 'zh-CN']);
  assert.deepEqual(G.deliveryLocales(''), ['en-US']);
  assert.deepEqual(G.deliveryLocales('xx'), ['en-US']);
});

/* ------------------------------------------------------- details ----- */

function detailsWire() {
  const appDetails = Buffer.concat([
    intField(3, 42001), strField(4, '4.2.1'), strField(61, '10M+'),
  ]);
  const docDetails = bytesField(1, appDetails);
  const rating = bytesField(17, Buffer.from('4.5'));
  const doc = Buffer.concat([
    strField(1, 'com.example.app'), strField(5, 'Example App'), strField(6, 'Example Dev'),
    bytesField(14, rating), bytesField(13, docDetails),
  ]);
  return bytesField(1, bytesField(2, bytesField(4, doc)));
}

test('parseDetails: docid, title, creator, version and downloads', () => {
  const d = G.parseDetails(detailsWire());
  assert.deepEqual(d, {
    docid: 'com.example.app', title: 'Example App', creator: 'Example Dev',
    versionCode: 42001, versionString: '4.2.1', rating: '4.5', downloads: '10M+',
  });
});

test('parseDetails: an empty or alien buffer yields an empty result', () => {
  assert.equal(G.parseDetails(Buffer.alloc(0)).docid, '');
  assert.equal(G.parseDetails(Buffer.from('not protobuf at all')).docid, '');
});

/* ------------------------------------------------------ delivery ----- */

function deliveryWire() {
  const cookie5 = Buffer.concat([strField(1, 'SID'), strField(2, 'xyz')]);
  const cookie4 = Buffer.concat([strField(1, 'Market'), strField(2, 'mv')]);
  const obb = Buffer.concat([
    intField(1, 0), intField(2, 42001), intField(3, 900000),
    strField(4, 'https://android.clients.google.com/market/download/main.obb'),
  ]);
  const asset = Buffer.concat([
    intField(1, 2), intField(2, 42001), intField(3, 5000),
    strField(4, 'https://android.clients.google.com/market/download/asset.apk'),
  ]);
  const split = Buffer.concat([
    strField(1, 'config.arm64_v8a'), intField(2, 3000000),
    strField(5, 'https://android.clients.google.com/market/download/split.apk'),
    strField(9, 'splitSha256'),
  ]);
  const data = Buffer.concat([
    intField(1, 5000000), strField(2, 'baseSha1'),
    strField(3, 'https://android.clients.google.com/market/download/base.apk'),
    bytesField(4, cookie4), bytesField(4, obb), bytesField(4, asset),
    bytesField(5, cookie5),
    bytesField(15, split),
    strField(19, 'baseSha256'), intField(29, 42001),
  ]);
  const response = Buffer.concat([intField(1, 1), bytesField(2, data)]);
  return bytesField(1, bytesField(21, response));
}

test('parseDelivery: base, splits, OBB, asset pack and both cookie forms', () => {
  const d = G.parseDelivery(deliveryWire());
  assert.equal(d.status, 1);
  assert.deepEqual(d.base, {
    url: 'https://android.clients.google.com/market/download/base.apk',
    size: 5000000, sha1: 'baseSha1', sha256: 'baseSha256',
  });
  assert.deepEqual(d.splits, [{
    name: 'config.arm64_v8a', size: 3000000,
    url: 'https://android.clients.google.com/market/download/split.apk', sha256: 'splitSha256',
  }]);
  assert.deepEqual(d.additional, [
    { fileType: 0, versionCode: 42001, size: 900000, url: 'https://android.clients.google.com/market/download/main.obb' },
    { fileType: 2, versionCode: 42001, size: 5000, url: 'https://android.clients.google.com/market/download/asset.apk' },
  ]);
  assert.deepEqual(d.cookies, [
    { name: 'SID', value: 'xyz' },
    { name: 'Market', value: 'mv' },
  ]);
  assert.equal(d.latestVersionCode, 42001);
  assert.equal(G.cookieHeader(d.cookies), 'SID=xyz; Market=mv');
});

test('parseDelivery: a refusal status parses with no files', () => {
  const response = intField(1, 3);
  const d = G.parseDelivery(bytesField(1, bytesField(21, response)));
  assert.equal(d.status, 3);
  assert.equal(d.base.url, '');
  assert.deepEqual(d.splits, []);
});

test('shapeFiles: install order and reference naming', () => {
  const d = G.parseDelivery(deliveryWire());
  const files = G.shapeFiles('com.example.app', 42001, d);
  assert.deepEqual(files.map((f) => [f.kind, f.name]), [
    ['base', 'com.example.app-42001.apk'],
    ['split', 'com.example.app-42001-config.arm64_v8a.apk'],
    ['asset', 'com.example.app-42001-asset.apk'],
    ['obb', 'main.42001.com.example.app.obb'],
  ]);
  assert.equal(files[0].sha256, 'baseSha256');
  assert.equal(files[1].sha256, 'splitSha256');
  assert.equal(files.reduce((a, f) => a + f.size, 0), 5000000 + 3000000 + 900000 + 5000);
});

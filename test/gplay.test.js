'use strict';
/**
 * Unit tests for src/gplay.js - Play app-link classification,
 * package extraction, the APKPure route and store-page meta parsing.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const G = require('../src/gplay');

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

test('apkUrlFor / apkFileName: the mirror route and the landing name', () => {
  assert.equal(G.apkUrlFor('com.whatsapp'), 'https://d.apkpure.com/b/APK/com.whatsapp?version=latest');
  assert.equal(G.apkFileName('com.whatsapp'), 'com.whatsapp.apk');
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

test('isApkMirrorUrl: only the APKPure download host counts', () => {
  assert.equal(G.isApkMirrorUrl(G.apkUrlFor('com.whatsapp')), true);
  assert.equal(G.isApkMirrorUrl('https://apkpure.com/app/com.whatsapp'), false);
  assert.equal(G.isApkMirrorUrl('https://play.google.com/store/apps/details?id=com.whatsapp'), false);
  assert.equal(G.isApkMirrorUrl('https://d.apkpure.com.evil.example/b/APK/x'), false);
  assert.equal(G.isApkMirrorUrl(''), false);
  assert.equal(G.isApkMirrorUrl(null), false);
});

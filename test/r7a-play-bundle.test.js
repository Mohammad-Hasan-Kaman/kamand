'use strict';
/**
 * r7a Play bundle tests (round 7, item 12): downloadPlayBundle
 * downloads the parts sequentially under one job id with aggregate
 * progress, and stops at the first failing part. The per-part
 * transport (_downloadFile) is stubbed out here - the live PC
 * verification covers the real engines.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { YtdlpService } = require('../src/yt');

function makeSvc() {
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  return svc;
}

test('play bundle: parts run in order under one id, one done, aggregate progress', async () => {
  const svc = makeSvc();
  const order = [];
  const seen = [];
  svc._downloadFile = (partJob) => {
    order.push(partJob.fileName);
    setImmediate(() => {
      svc.emit('event', { id: partJob.id, type: 'progress', downloaded: 5, total: 10, speed: 1 });
      svc.emit('event', { id: partJob.id, type: 'done' });
    });
    return partJob.id;
  };
  svc.on('event', (e) => { if (e.id === 'bundle-1') seen.push(e.type); });
  const id = await svc.downloadPlayBundle({
    id: 'bundle-1', kind: 'play-bundle', title: 'App', pkg: 'com.example.app',
    outDir: fs.mkdtempSync(path.join(os.tmpdir(), 'r7a-bundle-')), subDir: 'App [com.example.app]',
    parts: [
      { url: 'https://example.com/base.apk', name: 'com.example.app-1.apk', size: 1000 },
      { url: 'https://example.com/split.apk', name: 'com.example.app-1-split.apk', size: 2000 },
    ],
  }, '');
  assert.equal(id, 'bundle-1');
  assert.deepEqual(order, ['com.example.app-1.apk', 'com.example.app-1-split.apk']);
  assert.equal(seen[0], 'start');
  assert.equal(seen[seen.length - 1], 'done');
  assert.ok(seen.filter((t) => t === 'progress').length >= 2);
  assert.equal(seen.filter((t) => t === 'done').length, 1);
});

test('play bundle: a failing part ends the bundle and later parts never start', async () => {
  const svc = makeSvc();
  const order = [];
  svc._downloadFile = (partJob) => {
    order.push(partJob.fileName);
    setImmediate(() => {
      if (partJob.fileName.includes('split')) {
        svc.emit('event', { id: partJob.id, type: 'error', message: 'boom' });
      } else {
        svc.emit('event', { id: partJob.id, type: 'done' });
      }
    });
    return partJob.id;
  };
  const seen = [];
  svc.on('event', (e) => { if (e.id === 'bundle-2') seen.push(e.type); });
  await svc.downloadPlayBundle({
    id: 'bundle-2', kind: 'play-bundle', title: 'App', pkg: 'com.example.app',
    outDir: fs.mkdtempSync(path.join(os.tmpdir(), 'r7a-bundle-')),
    parts: [
      { url: 'https://example.com/base.apk', name: 'base.apk', size: 1000 },
      { url: 'https://example.com/split.apk', name: 'split.apk', size: 2000 },
      { url: 'https://example.com/obb', name: 'main.obb', size: 3000 },
    ],
  }, '');
  assert.deepEqual(order, ['base.apk', 'split.apk']);
  assert.equal(seen[seen.length - 1], 'error');
  assert.equal(seen.filter((t) => t === 'done').length, 0);
});

test('play bundle: an empty parts list completes immediately', async () => {
  const svc = makeSvc();
  const seen = [];
  svc.on('event', (e) => { if (e.id === 'bundle-3') seen.push(e.type); });
  await svc.downloadPlayBundle({
    id: 'bundle-3', kind: 'play-bundle', title: 'App', pkg: 'com.example.app',
    outDir: fs.mkdtempSync(path.join(os.tmpdir(), 'r7a-bundle-')), parts: [],
  }, '');
  assert.deepEqual(seen, ['start', 'done']);
});

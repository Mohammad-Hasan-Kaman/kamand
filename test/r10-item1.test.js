'use strict';
/**
 * r10 item 1 tests (round 10, owner live test 2026-12-05): every
 * download's files land inside ONE folder named after the content -
 * nothing loose in the downloads root or a platform folder.
 *
 * Two flows landed loose in the real app (reproduced on the PC,
 * dev app, isolated profile/downloads):
 *  - a bare stream URL (.m3u8/.mpd): _downloadArgs used a FLAT
 *    outtmpl, so the file sat loose in the job's folder (seen on
 *    disk: dl-repro/Mux Test/Mux Test Stream [stream].mp4.part);
 *  - a single-file Play app: downloadPlayBundle used outDir as-is
 *    (the renderer names a folder only for multi-part apps, and
 *    the queue pump never passes subDir through), so the file sat
 *    loose in the platform folder.
 * The per-part transport is stubbed here as in r7a-play-bundle;
 * the live PC verification covers the real engines.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { YtdlpService } = require('../src/yt');

function makeSvc() {
  return new YtdlpService('/nonexistent-vendor-dir');
}

function outtmplOf(args) {
  const i = args.indexOf('-o');
  assert.ok(i >= 0, 'an -o template is present');
  return args[i + 1];
}

test('_downloadArgs: stream URL job gets the title-folder template, not the flat one', () => {
  const svc = makeSvc();
  const job = {
    url: 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8',
    title: 'Mux Test Stream', kind: 'video', formatId: 'best',
    outDir: path.join('C:', 'dl', 'Mux Test'),
  };
  const args = svc._downloadArgs(job, '', false, null, null);
  const tmpl = outtmplOf(args);
  assert.equal(
    tmpl,
    path.join(job.outDir, '%(title)s [%(id)s]', '%(title)s [%(id)s].%(ext)s'));
  // The pinned title/id are what make that folder the content's
  // own instead of "playlist [playlist]".
  const titleIdx = args.indexOf('title');
  assert.ok(titleIdx > 0, 'the metadata title override is present');
  assert.equal(args[titleIdx + 2], 'Mux Test Stream');
  const idIdx = args.indexOf('id');
  assert.ok(idIdx > 0, 'the metadata id override is present');
  assert.equal(args[idIdx + 2], 'stream');
});

test('_downloadArgs: page-URL video keeps the title-folder template (no regression)', () => {
  const svc = makeSvc();
  const job = {
    url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    title: 'Rick Astley - Never Gonna Give You Up', kind: 'video',
    formatId: 'best', maxHeight: 360, outDir: path.join('C:', 'dl', 'YouTube'),
  };
  const args = svc._downloadArgs(job, '', false, null, null);
  assert.equal(
    outtmplOf(args),
    path.join(job.outDir, '%(title)s [%(id)s]', '%(title)s [%(id)s].%(ext)s'));
});

function stubFile(svc, capture) {
  svc._downloadFile = (partJob) => {
    capture.push(partJob);
    setImmediate(() => svc.emit('event', { id: partJob.id, type: 'done' }));
    return partJob.id;
  };
}

test('play bundle: single-file app without subDir lands in its own "<title> [pkg]" folder', async () => {
  const svc = makeSvc();
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r10-bundle-single-'));
  const capture = [];
  stubFile(svc, capture);
  const seen = [];
  svc.on('event', (e) => { if (e.id === 'bundle-r10-1') seen.push(e); });
  const id = await svc.downloadPlayBundle({
    id: 'bundle-r10-1', kind: 'play-bundle', title: 'R10 Test App',
    pkg: 'com.example.r10test', outDir,
    parts: [{ url: 'https://example.com/app.apk', name: 'r10-test-app.apk', size: 1000 }],
  }, '');
  assert.equal(id, 'bundle-r10-1');
  assert.equal(capture.length, 1);
  assert.equal(capture[0].outDir, path.join(outDir, 'R10 Test App [com.example.r10test]'));
  const done = seen.find((e) => e.type === 'done');
  assert.ok(done, 'bundle reports done');
  assert.equal(done.dir, path.join(outDir, 'R10 Test App [com.example.r10test]'));
  assert.ok(fs.existsSync(path.join(outDir, 'R10 Test App [com.example.r10test]')), 'the folder exists');
});

test('play bundle: outDir already ending in the app folder does NOT double-nest', async () => {
  const svc = makeSvc();
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'r10-bundle-multi-'));
  const outDir = path.join(base, 'App [com.example.app]');
  fs.mkdirSync(outDir, { recursive: true });
  const capture = [];
  stubFile(svc, capture);
  await svc.downloadPlayBundle({
    id: 'bundle-r10-2', kind: 'play-bundle', title: 'App',
    pkg: 'com.example.app', outDir,
    parts: [{ url: 'https://example.com/base.apk', name: 'base.apk', size: 1000 }],
  }, '');
  assert.equal(capture.length, 1);
  assert.equal(capture[0].outDir, outDir);
});

test('play bundle: an explicit subDir still wins over the default', async () => {
  const svc = makeSvc();
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r10-bundle-subdir-'));
  const capture = [];
  stubFile(svc, capture);
  await svc.downloadPlayBundle({
    id: 'bundle-r10-3', kind: 'play-bundle', title: 'App',
    pkg: 'com.example.app', outDir, subDir: 'App [com.example.app]',
    parts: [{ url: 'https://example.com/base.apk', name: 'base.apk', size: 1000 }],
  }, '');
  assert.equal(capture.length, 1);
  assert.equal(capture[0].outDir, path.join(outDir, 'App [com.example.app]'));
});

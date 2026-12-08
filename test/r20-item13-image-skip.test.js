'use strict';
// Round 20, item 13 follow-up: the Pinterest pin's cover picture
// re-downloaded on every re-run. The video skip shortcut is
// video-only, so the image job always spawned yt-dlp and rewrote
// the same bytes - e11-hunt Phase B: the .jpg kept its 251,109
// bytes and only its mtime moved (1796741886242 -> 1796744475949),
// while the video's [1280p] file was correctly untouched. An image
// already on disk at the plain name now skips the same way the
// video does: no spawn, done + skipped.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { YtdlpService } = require('../src/yt');

const PIN_ID = '498140408800084351';
const PIN_DIR = `Pinterest video #${PIN_ID} [${PIN_ID}]`;
const PIN_JPG = `Pinterest video #${PIN_ID} [${PIN_ID}].jpg`;

function makeSvc() {
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  svc.binPath = () => { throw new Error('must not spawn for a skipped image'); };
  return svc;
}

function imageJob(outDir) {
  return {
    id: 'img1', kind: 'image', title: `Pinterest video #${PIN_ID}`,
    url: `https://www.pinterest.com/pin/${PIN_ID}/`, sourceId: PIN_ID,
    formatId: 'pinterest-0', outDir, directMap: { 0: 'https://example.com/pic.jpg' },
  };
}

test('item 13: an image already on disk at the plain name is found', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r20-item13-'));
  try {
    const dir = path.join(root, PIN_DIR);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, PIN_JPG), Buffer.alloc(251109, 7));
    const svc = makeSvc();
    assert.equal(svc._findExistingImage(root, imageJob(root)), path.join(dir, PIN_JPG));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('item 13: a thumbnail webp never stands for the photo', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r20-item13b-'));
  try {
    const dir = path.join(root, PIN_DIR);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `Pinterest video #${PIN_ID} [${PIN_ID}].webp`), Buffer.alloc(135454, 7));
    const svc = makeSvc();
    assert.equal(svc._findExistingImage(root, imageJob(root)), '');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('item 13: another photo of the same post never stands for this one', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r20-item13c-'));
  try {
    const dir = path.join(root, PIN_DIR);
    fs.mkdirSync(dir, { recursive: true });
    // A second photo's file: same folder, a different id stem.
    fs.writeFileSync(path.join(dir, `Pinterest video #${PIN_ID} [999].jpg`), Buffer.alloc(1000, 7));
    const svc = makeSvc();
    assert.equal(svc._findExistingImage(root, imageJob(root)), '');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('item 13: a re-download of the pin picture skips without spawning', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r20-item13d-'));
  try {
    const dir = path.join(root, PIN_DIR);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, PIN_JPG), Buffer.alloc(251109, 7));
    const svc = makeSvc();
    const events = [];
    svc.on('event', (e) => events.push(e));
    await svc.download(imageJob(root), '');
    const done = events.find((e) => e.type === 'done');
    assert.ok(done, 'a done event must arrive for the skipped image');
    assert.equal(done.skipped, true, 'the done event must say skipped');
    assert.equal(done.size, 251109, 'the done event must carry the picture size (round 20, item 2)');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

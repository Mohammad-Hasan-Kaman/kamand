'use strict';
// Round 20, item 2 follow-up (phase 3, Aparat 240p): the finished
// row showed the OLD 144p file's 18.7 MB for a fresh 240p download
// of 40.4 MB. The run's own Destination path could not be read
// back (a non-ASCII title mangles in yt-dlp's console-codepage
// stdout), so the verifier fell back to _findByVideoId - which
// takes the FIRST folder carrying the id, and the video owns two
// (the title fix moved later downloads to a single-space folder
// while the old double-space folder keeps the earlier files).
// The file a run just landed has the freshest mtime of all the
// id's files, so the verifier's fallback now takes the newest
// file across every matching folder. _findByVideoId itself is
// unchanged - every other caller keeps its contract.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { YtdlpService } = require('../src/yt');

const svc = new YtdlpService('/nonexistent-vendor-dir');
const VID = '74163291';

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r20-item2b-'));
  const oldDir = path.join(root, `Title Old  [${VID}]`);
  const newDir = path.join(root, `Title New [${VID}]`);
  fs.mkdirSync(oldDir, { recursive: true });
  fs.mkdirSync(newDir, { recursive: true });
  // Old folder: a bigger file, written first (old mtime).
  const oldFile = path.join(oldDir, `Title Old [${VID}].mp4`);
  fs.writeFileSync(oldFile, Buffer.alloc(3000000, 7));
  const oldTime = new Date(Date.now() - 3600000);
  fs.utimesSync(oldFile, oldTime, oldTime);
  // New folder: a smaller file, written now (fresh mtime).
  const newFile = path.join(newDir, `Title New [${VID}].mp4`);
  fs.writeFileSync(newFile, Buffer.alloc(1000000, 7));
  return { root, oldFile, newFile };
}

test('item 2 follow-up: the verifier fallback takes the newest file, not the first folder', () => {
  const { root, newFile } = setup();
  try {
    assert.equal(svc._findNewestByVideoId(root, VID, { kind: 'video' }), newFile,
      'the freshest file across all matching folders is the run\'s own');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('item 2 follow-up: _findByVideoId still returns a file carrying the id (contract unchanged)', () => {
  // _findByVideoId takes the first folder in readdir order, which
  // is unspecified across filesystems - the contract is only that
  // it returns one of the id's files, never the newest-file rule.
  const { root, oldFile, newFile } = setup();
  try {
    const got = svc._findByVideoId(root, VID, { kind: 'video' });
    assert.ok(got === oldFile || got === newFile,
      'other callers must still get one of the id\'s files');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('item 2 follow-up: the verifier uses the newest-file fallback', () => {
  const ytSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'yt.js'), 'utf8');
  const uses = (ytSrc.match(/_findNewestByVideoId\(v\.outDir/g) || []).length;
  assert.equal(uses, 2, 'both verifier fallbacks (merged + plain) must take the newest file');
});

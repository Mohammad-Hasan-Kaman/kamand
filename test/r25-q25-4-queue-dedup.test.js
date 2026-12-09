'use strict';
/**
 * Round 25, Q25-4: queue dedup compared the raw URL string, so the
 * same video pasted as youtu.be/<id>, youtube.com/watch?v=<id>&t=30s
 * or www.youtube.com/watch?v=<id> queued a second row - and pump()
 * then ran two yt-dlp processes onto one output file / shared .part.
 *
 * The fix canonicalises the URL for the duplicate comparison only
 * (FL.canonicalJobUrl / FL.sameJobUrl in src/files.js); the job keeps
 * the URL the user pasted. enqueue() in renderer/app.js compares
 * with sameUrl() in all three branches (active, canceled/failed,
 * done/skipped).
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('vm');

const files = require('../src/files');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const app = read('renderer/app.js');

const RICK = 'dQw4w9WgXcQ';
const ZOO = 'jNQXAC9IVRw';
const CANON_RICK = `https://www.youtube.com/watch?v=${RICK}`;

// --- canonicalJobUrl: YouTube shapes collapse to one video ---

test('Q25-4: youtu.be, watch, www, shorts, live, embed, music and m. all canonicalise to watch?v=', () => {
  const shapes = [
    `https://www.youtube.com/watch?v=${RICK}`,
    `https://youtube.com/watch?v=${RICK}`,
    `https://youtu.be/${RICK}`,
    `https://youtu.be/${RICK}?si=abc123`,
    `https://www.youtube.com/watch?v=${RICK}&t=30s`,
    `https://www.youtube.com/watch?v=${RICK}&list=PLxxxx&index=3`,
    `https://www.youtube.com/watch?v=${RICK}&feature=shared`,
    `https://www.youtube.com/shorts/${RICK}?feature=share`,
    `https://www.youtube.com/live/${RICK}`,
    `https://www.youtube.com/embed/${RICK}`,
    `https://www.youtube.com/v/${RICK}`,
    `https://music.youtube.com/watch?v=${RICK}`,
    `https://m.youtube.com/watch?v=${RICK}`,
    `https://www.youtube-nocookie.com/embed/${RICK}`,
  ];
  for (const u of shapes) {
    assert.equal(files.canonicalJobUrl(u), CANON_RICK, u);
  }
});

test('Q25-4: different video ids stay different, and a playlist URL is not the video', () => {
  assert.notEqual(files.canonicalJobUrl(`https://www.youtube.com/watch?v=${ZOO}`), CANON_RICK);
  assert.notEqual(files.canonicalJobUrl(`https://youtu.be/${ZOO}`), CANON_RICK);
  const playlist = files.canonicalJobUrl('https://www.youtube.com/playlist?list=PLxxxx');
  assert.notEqual(playlist, CANON_RICK);
  assert.ok(playlist.includes('list=PLxxxx'), 'the playlist keeps its list id: ' + playlist);
  // ... and the same playlist link twice is still the same playlist.
  assert.equal(files.canonicalJobUrl('https://www.youtube.com/playlist?list=PLxxxx&si=1'), playlist);
});

test('Q25-4: Pinterest pins canonicalise by pin id', () => {
  const a = files.canonicalJobUrl('https://www.pinterest.com/pin/123456789/');
  const b = files.canonicalJobUrl('https://pinterest.com/pin/123456789/?utm_source=x');
  assert.equal(a, 'https://www.pinterest.com/pin/123456789/');
  assert.equal(b, a);
  assert.notEqual(files.canonicalJobUrl('https://www.pinterest.com/pin/987654321/'), a);
});

// --- canonicalJobUrl: generic links ---

test('Q25-4: generic URLs drop the fragment, www, trailing slash and tracking params, and sort the rest', () => {
  const a = files.canonicalJobUrl('https://www.instagram.com/reel/AbC123/?igshid=xyz');
  const b = files.canonicalJobUrl('https://instagram.com/reel/AbC123#section');
  assert.equal(a, 'https://instagram.com/reel/AbC123');
  assert.equal(b, a);
  assert.equal(
    files.canonicalJobUrl('https://example.com/p?b=2&a=1&utm_source=x&fbclid=y'),
    'https://example.com/p?a=1&b=2');
});

test('Q25-4: signed / parameterised URLs that really differ stay different', () => {
  const a = files.canonicalJobUrl('https://cdn.example.com/v.mp4?token=aaa&exp=1');
  const b = files.canonicalJobUrl('https://cdn.example.com/v.mp4?token=bbb&exp=1');
  assert.notEqual(a, b);
  assert.equal(files.canonicalJobUrl('https://cdn.example.com/v.mp4?exp=1&token=aaa'), a,
    'parameter order alone does not make a new download');
});

test('Q25-4: unparseable or empty input passes through and never matches', () => {
  assert.equal(files.canonicalJobUrl('not a url'), 'not a url');
  assert.equal(files.canonicalJobUrl(''), '');
  assert.equal(files.canonicalJobUrl('  https://youtu.be/' + RICK + '  '), CANON_RICK,
    'surrounding whitespace is trimmed');
  assert.equal(files.sameJobUrl('', ''), false);
  assert.equal(files.sameJobUrl('not a url', 'not a url'), true,
    'identical unparseable strings still dedup exactly as before');
});

// --- sameJobUrl: the comparison enqueue() uses ---

test('Q25-4: sameJobUrl matches the hunt repro pair and rejects a different video', () => {
  assert.equal(
    files.sameJobUrl('https://www.youtube.com/watch?v=' + RICK, 'https://youtu.be/' + RICK), true);
  assert.equal(
    files.sameJobUrl('https://www.youtube.com/watch?v=' + RICK, 'https://www.youtube.com/watch?v=' + RICK + '&t=30s'), true);
  assert.equal(
    files.sameJobUrl('https://www.youtube.com/watch?v=' + RICK, 'https://www.youtube.com/watch?v=' + ZOO), false);
});

// --- the renderer actually uses it ---

test('Q25-4: enqueue compares canonical URLs in all three dedup branches', () => {
  const start = app.indexOf('function enqueue(input) {');
  assert.ok(start >= 0, 'enqueue exists');
  const end = app.indexOf('\n  // A single file\'s own content folder', start);
  assert.ok(end > start, 'enqueue body found');
  const body = app.slice(start, end);
  assert.ok(body.includes('const sameUrl = (a, b) => (FL.sameJobUrl ? FL.sameJobUrl(a, b) : a === b);'),
    'enqueue defines the canonical comparison');
  const hits = body.match(/sameUrl\(j\.url, url\) && j\.formatId === effFormatId/g) || [];
  assert.equal(hits.length, 3, `expected the canonical check in all 3 branches, got ${hits.length}`);
  assert.ok(!body.includes('j.url === url'),
    'no raw-string URL comparison remains in enqueue');
});

test('Q25-4: the canonicaliser is exported on window.KamanFiles (renderer plain-script load)', () => {
  const sandbox = {};
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.console = console;
  // The vm context has no URL globals of its own; the renderer does.
  sandbox.URL = URL;
  sandbox.URLSearchParams = URLSearchParams;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(root, 'src', 'files.js'), 'utf8'), sandbox,
    { filename: 'src/files.js' });
  assert.equal(typeof sandbox.KamanFiles.canonicalJobUrl, 'function');
  assert.equal(typeof sandbox.KamanFiles.sameJobUrl, 'function');
  assert.equal(sandbox.KamanFiles.sameJobUrl('https://youtu.be/' + RICK, CANON_RICK), true);
});

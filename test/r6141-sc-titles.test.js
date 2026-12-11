'use strict';
// 6.1.41, Bug 2 (SoundCloud queue rows titled with raw api-v2 URLs):
// the flat playlist dump carries no titles, so the rows fall back to
// the URL. The fix fills the real names from a background non-flat
// dump, and renames a finished row from its landed file when the job
// was enqueued before the fill landed.
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const ytSrc = read(path.join('src', 'yt.js'));
const mainSrc = read('main.js');
const preloadSrc = read('preload.js');
const appSrc = read(path.join('renderer', 'app.js'));

test('sc-titles: engine has a non-flat playlistTitles method', () => {
  assert.ok(/async playlistTitles\(url, proxy, opts\)/.test(ytSrc), 'playlistTitles method missing');
  const body = ytSrc.slice(ytSrc.indexOf('async playlistTitles('));
  const method = body.slice(0, body.indexOf('\n  _playlistShape'));
  assert.ok(!/--flat-playlist/.test(method), 'playlistTitles must not use --flat-playlist');
  assert.ok(/'--dump-single-json', url/.test(method), 'playlistTitles must dump the set non-flat');
  assert.ok(/\.filter\(\(e\) => e\.title\)\.map\(\(e\) => \(\{\s*id: e\.id, title: e\.title\s*\}\)\)/.test(method),
    'playlistTitles must return [{ id, title }]');
});

test('sc-titles: main exposes a playlist-titles channel', () => {
  assert.ok(/ipcMain\.handle\('yt:playlist-titles'/.test(mainSrc), 'yt:playlist-titles handler missing');
  assert.ok(/yt\.playlistTitles\(url, p, opts\)/.test(mainSrc), 'handler must call yt.playlistTitles');
});

test('sc-titles: preload exposes playlistTitles', () => {
  assert.ok(/playlistTitles: \(url, proxy, opts\) => ipcRenderer\.invoke\('yt:playlist-titles', url, proxy, opts\)/.test(preloadSrc),
    'preload playlistTitles missing');
});

test('sc-titles: playlist rows carry the entry id and fill titles in the background', () => {
  assert.ok(/data-id="\$\{esc\(e\.id == null \? '' : String\(e\.id\)\)\}"/.test(appSrc),
    'playlist checkbox must carry data-id for title matching');
  assert.ok(/plScKind === 'playlist' && \(info\.entries \|\| \[\]\)\.some\(\(e\) => !e\.title\)/.test(appSrc),
    'background fill must run only for a SoundCloud set with title-less entries');
  assert.ok(/K\.playlistTitles\(sourceUrl, routeArgFor\(sourceUrl\), accountOpts\(sourceUrl\)\)/.test(appSrc),
    'background fill must call K.playlistTitles with the set URL');
  assert.ok(/box\.dataset\.title = t\.title;/.test(appSrc), 'fill must update the checkbox title');
  assert.ok(/if \(titleEl\) titleEl\.textContent = t\.title;/.test(appSrc), 'fill must update the row title');
});

test('sc-titles: done event carries the landed file, renderer adopts it for URL-titled jobs', () => {
  assert.ok(/file: verdict\.file \? path\.basename\(verdict\.file\) : ''/.test(ytSrc),
    'done event must carry the landed file name');
  assert.ok(appSrc.includes("if (e.file && /^https?:\\/\\//.test(j.title || '')) j.title = fileStem(String(e.file));"),
    'done handler must adopt the landed file stem when the title is still a URL');
  assert.ok(/if \(titleEl && titleEl\.textContent !== j\.title\)/.test(appSrc),
    'paintJob must refresh the visible row title from the job');
});

'use strict';
/**
 * r7c (agent C) source-level guards for the fix round.
 * renderer/app.js needs a full DOM and main.js needs Electron, so -
 * like test/fix-round.test.js - these pin the wiring by reading the
 * source. Each block names the owner report item it guards.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const appJs = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8');
const mainJs = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
const filesJs = fs.readFileSync(path.join(__dirname, '..', 'src', 'files.js'), 'utf8');
const queueJs = fs.readFileSync(path.join(__dirname, '..', 'src', 'queue.js'), 'utf8');

function fnBody(src, signature) {
  const start = src.indexOf(signature);
  assert.notEqual(start, -1, `${signature} not found`);
  return src.slice(start, src.indexOf('\n}', start));
}

/* #1/#10/#20/#31 - no thumbnail is written unless the user asked:
 * the global default is off, the preview asks per content, and the
 * old hardcoded 'separate' is gone from the preview. */
test('#1: thumbnail defaults to off, per-content choice wins', () => {
  assert.match(appJs, /downloadThumb: false,/, 'cfg.downloadThumb defaults to false');
  assert.match(appJs, /thumbMode: cfg\.downloadThumb \? 'separate' : 'disabled'/, 'jobOptions reads the global setting');
  assert.doesNotMatch(appJs, /thumbMode: 'separate',/, 'no hardcoded thumbMode separate remains in the renderer');
  assert.match(appJs, /data-role="thumb"/, 'a per-content thumbnail checkbox exists');
  assert.match(appJs, /thumbMode: thumbBox \? \(thumbBox\.checked \? 'separate' : 'disabled'\)/, 'the preview checkbox drives thumbMode');
  assert.match(appJs, /mountThumbSettingRow\(\)/, 'the Settings row is mounted');
  assert.match(appJs, /K\.settingGet\('downloadThumb'\)/, 'the global setting is loaded at boot');
  assert.match(appJs, /K\.settingSet\('downloadThumb', cfg\.downloadThumb\)/, 'the global setting is persisted');
  assert.match(appJs, /thumbMode: j\.thumbMode \|\| \(cfg\.downloadThumb \? 'separate' : 'disabled'\)/, 'pump falls back to the global setting for restored jobs');
});

/* #2 - every download gets Platform/Content folders, from the page
 * the user pasted (not a resolved CDN address). */
test('#2: platform + content folders for every job', () => {
  assert.match(appJs, /soundcloud: 'SoundCloud', aparat: 'Aparat'/, 'SoundCloud and Aparat have platform folders');
  assert.match(appJs, /const lookupUrl = \(input && input\.originUrl\) \|\| url;/, 'the origin URL names the service');
  assert.match(appJs, /originUrl: input\.originUrl \|\| '',/, 'jobs carry their origin URL');
  assert.match(filesJs, /function contentFolderName\(title, id\)/, 'contentFolderName exists');
  assert.match(appJs, /const fileSubDir = \(input\.kind === 'file' && !input\.subDir\)/, 'single files get their own content folder');
});

/* #4 - open-folder opens the content folder, and a stale stored path
 * is repaired by its "[<id>]" tail instead of opening the platform folder. */
test('#4: open-folder repair by bracket id', () => {
  assert.match(mainJs, /function findFolderByBracketId\(p\)/, 'the repair helper exists');
  assert.match(mainJs, /const repaired = findFolderByBracketId\(p\);/, 'paths:open tries the repair first');
  assert.match(mainJs, /if \(repaired\) \{ shell\.openPath\(repaired\); return true; \}/, 'the repaired folder is opened');
  assert.match(filesJs, /function matchFolderById\(names, wantedName\)/, 'the pure matcher exists');
});

/* #25 - every SoundCloud item carries track/playlist + title + duration. */
test('#25: SoundCloud items carry scKind, title, duration', () => {
  assert.match(appJs, /scKind: FL\.soundCloudKind\(input\.originUrl \|\| url, input\.infoType\)/, 'enqueue stamps scKind');
  assert.match(filesJs, /function soundCloudKind\(originUrl, infoType\)/, 'soundCloudKind exists');
  assert.match(appJs, /data-duration="\$\{e\.duration \|\| 0\}"/, 'playlist rows carry the duration');
});

/* #26 - playlists: own folder, per-item selection, per-item progress. */
test('#26: playlist folder, selection, progress', () => {
  assert.match(appJs, /const plDir = FL\.playlistFolderName\(info\.title, info\.id \|\| ''\);/, 'the playlist gets its own folder');
  assert.match(appJs, /subDir: plDir, thumbMode: plThumb,/, 'items land under the playlist folder');
  assert.match(appJs, /playlistTitle: info\.title \|\| '', originUrl: sourceUrl, infoType: 'track',/, 'items carry the playlist title and origin');
  assert.match(queueJs, /function playlistProgress\(jobs, playlistId\)/, 'playlistProgress exists');
  assert.match(appJs, /Q\.playlistProgress\(jobs\.values\(\), pid\)/, 'the queue header reads playlist progress');
  assert.match(appJs, /function paintPlaylistHeads\(\)/, 'playlist headers exist');
  assert.match(appJs, /paintPlaylistHeads\(\);/, 'headers repaint with the queue');
  assert.match(filesJs, /function titleFromSlug\(url\)/, 'slug titles exist for bare entries');
});

/* #27 - SoundCloud goes down as audio, never as a video. */
test('#27: SoundCloud items are coerced to audio kind', () => {
  assert.match(appJs, /if \(job\.scKind && job\.kind === 'video'\) \{\r?\n\s+job\.kind = 'audio'; job\.formatId = 'audio';/, 'enqueue coerces video to audio');
  assert.match(appJs, /kind: \(j\.scKind && j\.kind === 'video'\) \? 'audio' : j\.kind,/, 'pump coerces at the choke point too');
});

/* #37 - the Downloads section walks down to the content folders. */
test('#37: library walk reaches Platform/Content and Playlist/Item files', () => {
  assert.match(mainJs, /if \(depth < 3 && out\.length < 5000\) walk\(full, depth \+ 1\);/, 'the walk descends three levels');
  assert.doesNotMatch(mainJs, /if \(depth < 1\) walk\(full, depth \+ 1\);/, 'the one-level walk is gone');
});

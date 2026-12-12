'use strict';
/**
 * 6.2.2 regression tests: the GitHub card's source-code zip.
 *
 * Owner's order (2026-12-12): beside the release files, offer
 * the source code as one zip - the default branch on a repo
 * card, the release's own tag on a release card - and a repo
 * with no releases must still offer its source instead of
 * stopping at the "no releases" message.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const GH = require('../src/github');
const i18n = require('../src/i18n');

const releaseJson = {
  name: 'TubeGrab v1.2.2', tag_name: 'v1.2.2',
  assets: [{ name: 'TubeGrab.Setup.1.2.2.exe', size: 123, browser_download_url: 'https://x/y.exe' }],
};

test('sourceAsset: branch and tag zips with clear names', () => {
  const parsed = GH.parseGithubUrl('https://github.com/lilawmir09/TubeGrab');
  assert.deepEqual(GH.sourceAsset(parsed, 'main', false), {
    name: 'TubeGrab-main-source.zip',
    size: 0,
    url: 'https://github.com/lilawmir09/TubeGrab/archive/refs/heads/main.zip',
    source: true,
  });
  assert.deepEqual(GH.sourceAsset(parsed, 'v1.2.2', true), {
    name: 'TubeGrab-v1.2.2-source.zip',
    size: 0,
    url: 'https://github.com/lilawmir09/TubeGrab/archive/refs/tags/v1.2.2.zip',
    source: true,
  });
  // A slashed branch keeps its path in the URL, not in the name.
  const feat = GH.sourceAsset(parsed, 'feature/x', false);
  assert.equal(feat.name, 'TubeGrab-feature-x-source.zip');
  assert.equal(feat.url,
    'https://github.com/lilawmir09/TubeGrab/archive/refs/heads/feature/x.zip');
  assert.equal(GH.sourceAsset(parsed, '', false), null);
  assert.equal(GH.repoApiUrlFor(parsed),
    'https://api.github.com/repos/lilawmir09/TubeGrab');
});

test('release card: tag source rides after the release files', () => {
  const parsed = GH.parseGithubUrl('https://github.com/lilawmir09/TubeGrab/releases/tag/v1.2.2');
  const info = GH.parseRelease(releaseJson, 'u', parsed);
  assert.equal(info.assets.length, 2);
  assert.equal(info.assets[0].name, 'TubeGrab.Setup.1.2.2.exe');
  assert.equal(info.assets[1].source, true);
  assert.equal(info.assets[1].name, 'TubeGrab-v1.2.2-source.zip');
});

test('repo card: default-branch source replaces the tag source', () => {
  const parsed = GH.parseGithubUrl('https://github.com/lilawmir09/TubeGrab');
  const branch = GH.sourceAsset(parsed, 'main', false);
  const info = GH.parseRelease(releaseJson, 'u', parsed, branch);
  assert.equal(info.assets.length, 2);
  assert.equal(info.assets[1].name, 'TubeGrab-main-source.zip');
  const listed = GH.parseReleaseList([releaseJson], 'u', parsed, branch);
  assert.equal(listed.assets[1].name, 'TubeGrab-main-source.zip');
  // An explicit null means no source row; a duplicate name is
  // never listed twice.
  assert.equal(GH.parseRelease(releaseJson, 'u', parsed, null).assets.length, 1);
  const dup = GH.parseRelease({
    tag_name: 'v1.2.2',
    assets: [{ name: 'TubeGrab-v1.2.2-source.zip', size: 5, browser_download_url: 'https://x/z.zip' }],
  }, 'u', parsed);
  assert.equal(dup.assets.length, 1);
});

test('no-release repo: source-only card with the plain note flag', () => {
  const parsed = GH.parseGithubUrl('https://github.com/a/b');
  const info = GH.parseSourceInfo(parsed, 'u', 'main');
  assert.equal(info.type, 'github');
  assert.equal(info.title, 'a/b');
  assert.equal(info.noReleases, true);
  assert.equal(info.assets.length, 1);
  assert.equal(info.assets[0].name, 'b-main-source.zip');
  assert.equal(info.assets[0].source, true);
  assert.equal(GH.parseSourceInfo(parsed, 'u', ''), null);
});

test('single release-file card also offers the tag source', () => {
  const url = 'https://github.com/lilawmir09/TubeGrab/releases/download/v1.2.2/TubeGrab-linux';
  const parsed = GH.parseGithubUrl(url);
  const info = GH.parseAssetInfo(parsed, url, null);
  assert.equal(info.assets.length, 2);
  assert.equal(info.assets[0].name, 'TubeGrab-linux');
  assert.equal(info.assets[1].name, 'TubeGrab-v1.2.2-source.zip');
});

test('card header image: social preview with avatar fallback', () => {
  const parsed = GH.parseGithubUrl('https://github.com/lilawmir09/TubeGrab');
  assert.deepEqual(GH.repoImage(parsed), {
    thumb: 'https://opengraph.githubassets.com/1/lilawmir09/TubeGrab',
    thumbFallback: 'https://github.com/lilawmir09.png?size=460',
  });
  for (const info of [
    GH.parseRelease(releaseJson, 'u', parsed),
    GH.parseSourceInfo(parsed, 'u', 'main'),
    GH.parseAssetInfo(GH.parseGithubUrl(
      'https://github.com/lilawmir09/TubeGrab/releases/download/v1.2.2/x'), 'u', null),
  ]) {
    assert.equal(info.thumb, 'https://opengraph.githubassets.com/1/lilawmir09/TubeGrab');
    assert.equal(info.thumbFallback, 'https://github.com/lilawmir09.png?size=460');
  }
});

test('strings: ghSourceCode in all 7 languages, no-release note reworded', () => {
  for (const lang of i18n.langs) {
    const T = i18n.getI18n(lang);
    assert.ok(T.ghSourceCode && T.ghSourceCode.length > 2, `${lang} ghSourceCode`);
    assert.ok(T.ghNoReleases && T.ghNoReleases.length > 5, `${lang} ghNoReleases`);
  }
  assert.equal(i18n.getI18n('fa').ghSourceCode, 'کد منبع');
  assert.ok(i18n.getI18n('fa').ghNoReleases.includes('کد منبع'));
  assert.ok(i18n.getI18n('en').ghNoReleases.includes('source code'));
});

test('wiring: main builds the source row, renderer labels it', () => {
  const main = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
  assert.ok(main.includes('github.repoApiUrlFor(parsed)'));
  assert.ok(main.includes('github.sourceAsset(parsed, repo.default_branch, false)'));
  assert.ok(main.includes('github.parseSourceInfo(parsed, url, repo.default_branch)'));
  assert.ok(!main.includes("throw new Error('github-no-releases')"),
    'no releases must not block the card');
  const app = fs.readFileSync(path.join(ROOT, 'renderer', 'app.js'), 'utf8');
  assert.ok(app.includes('T.ghSourceCode'));
  assert.ok(app.includes('info.noReleases'));
  assert.ok(app.includes("thumb: info.thumb || ''"));
  assert.ok(app.includes('preview-media-fallback'));
  const css = fs.readFileSync(path.join(ROOT, 'renderer', 'styles.css'), 'utf8');
  assert.ok(css.includes('.preview-media-fallback'));
});

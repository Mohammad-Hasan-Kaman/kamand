'use strict';
/* v4.6 page scan: harvest downloadable files from a web page. */
const test = require('node:test');
const assert = require('node:assert');
const P = require('../src/pagescan');

const HTML = `<!doctype html><html><head><title>  My Page </title></head><body>
<video src="media/intro.mp4" controls></video>
<video controls><source src="/v/clip.webm"></video>
<audio src="song.mp3"></audio>
<a href="docs/report.pdf">Report</a>
<a href="media/intro.mp4">same file again</a>
<a href="about.html">About</a>
<img src="photo.jpg">
<script>var u = "https://cdn.example.com/hidden.mkv";</script>
<a href="stream/live.m3u8">Live</a>
</body></html>`;

test('parsePageFiles: media elements, file links, script URLs; no images, no dupes', () => {
  const r = P.parsePageFiles(HTML, 'https://example.com/dir/page.html');
  assert.equal(r.title, 'My Page');
  const urls = r.items.map((i) => i.url);
  assert.ok(urls.includes('https://example.com/dir/media/intro.mp4'));
  assert.ok(urls.includes('https://example.com/v/clip.webm'));
  assert.ok(urls.includes('https://example.com/dir/song.mp3'));
  assert.ok(urls.includes('https://example.com/dir/docs/report.pdf'));
  assert.ok(urls.includes('https://cdn.example.com/hidden.mkv'));
  assert.ok(urls.includes('https://example.com/dir/stream/live.m3u8'));
  assert.equal(urls.filter((u) => u.endsWith('intro.mp4')).length, 1, 'dedupe by URL');
  assert.ok(!urls.some((u) => u.endsWith('photo.jpg')), 'plain <img> tags are not files');
  assert.ok(!urls.some((u) => u.endsWith('about.html')), 'page links are not files');
  const stream = r.items.find((i) => i.url.endsWith('live.m3u8'));
  assert.equal(stream.kind, 'stream');
  const pdf = r.items.find((i) => i.url.endsWith('report.pdf'));
  assert.equal(pdf.kind, 'file');
  assert.equal(pdf.name, 'report.pdf');
});

test('parsePageFiles: empty and garbage input stay safe', () => {
  assert.deepEqual(P.parsePageFiles('', 'https://x.example/').items, []);
  assert.deepEqual(P.parsePageFiles('<p>nothing</p>', 'bad url').items, []);
});

test('scanKindOf: extension families (takes a URL)', () => {
  assert.equal(P.scanKindOf('https://x.example/a.mp4'), 'video');
  assert.equal(P.scanKindOf('https://x.example/a.mpd'), 'stream');
  assert.equal(P.scanKindOf('https://x.example/a.flac'), 'audio');
  assert.equal(P.scanKindOf('https://x.example/a.zip'), 'file');
  assert.equal(P.scanKindOf('https://x.example/page.html'), null);
});

/* v4.8: course-platform pages (the owner's Moodle report) link to
 * activity pages, not to files - the scan follows those one level. */
const MOODLE_SECTION = `<!doctype html><html><head><title>Section</title></head><body>
<a href="https://training.example.com/mod/resource/view.php?id=101">Lecture 1 video</a>
<a href="/mod/resource/view.php?id=102">Slides</a>
<a href="/mod/folder/view.php?id=103">All files</a>
<a href="/mod/forum/view.php?id=104">Forum (not a file activity)</a>
<a href="https://other.example.com/mod/resource/view.php?id=105">Foreign host</a>
<a href="/mod/resource/view.php?id=101">duplicate</a>
</body></html>`;

test('parseFollowLinks: Moodle resource/folder activities, same host, deduped', () => {
  const links = P.parseFollowLinks(MOODLE_SECTION, 'https://training.example.com/course/section.php?id=1221');
  assert.deepEqual(links, [
    'https://training.example.com/mod/resource/view.php?id=101',
    'https://training.example.com/mod/resource/view.php?id=102',
    'https://training.example.com/mod/folder/view.php?id=103',
  ]);
});

test('parsePageFiles: a followed Moodle activity page names the pluginfile', () => {
  const activity = `<html><body>
    <a href="https://training.example.com/pluginfile.php/55/mod_resource/content/0/lecture-1.mp4">Download</a>
    </body></html>`;
  const r = P.parsePageFiles(activity, 'https://training.example.com/mod/resource/view.php?id=101');
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].kind, 'video');
  assert.equal(r.items[0].name, 'lecture-1.mp4');
});

test('hasLoginLink: a same-host login link counts, others do not (v5.0)', () => {
  const page = 'https://academy.example.com/';
  assert.equal(P.hasLoginLink('<a href="/login/index.php">Log in</a>', page), true,
    'a Moodle-style login link on the same host');
  assert.equal(P.hasLoginLink('<a href="https://academy.example.com/signin">Sign in</a>', page), true,
    'an absolute same-host sign-in link');
  assert.equal(P.hasLoginLink('<a href="https://other.example.com/login">Log in</a>', page), false,
    'a login link on another host is not this site\'s login');
  assert.equal(P.hasLoginLink('<a href="/courses">Courses</a><a href="/about">About</a>', page), false,
    'ordinary navigation links do not count');
  assert.equal(P.hasLoginLink('<p>no links at all</p>', page), false);
  assert.equal(P.hasLoginLink('', page), false);
  assert.equal(P.hasLoginLink('<a href="/login">x</a>', 'not a url'), false,
    'an unparseable page address yields false, not a throw');
});

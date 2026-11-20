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

/* v5.0.1: protection interstitials (ArvanCloud & friends) are
 * not the real page. The shield answers the first load with a
 * "Transferring to the website…" shell - no files, no login
 * form - and its script navigates on a moment later. A scan
 * that cannot tell the shell from a page reports "no files
 * here" on exactly the sites that need the wait (the owner's
 * Ravin academy runs behind ArvanCloud). */
const ARVAN_TRANSFER = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<title>ArvanCloud</title>
<link rel="stylesheet" href="/cdn-cgi/styles/arvan.css">
</head><body>
<div class="transfer-box">
  <h1>ArvanCloud</h1>
  <p class="subtitle">Transferring to the website...</p>
  <p>Please wait while we transfer you to the website.</p>
</div>
<script src="/cdn-cgi/scripts/transfer.js"></script>
<script>
  setTimeout(function () { window.location.href = 'https://lms.ravinacademy.com/'; }, 1200);
</script>
</body></html>`;

const ARVAN_TRANSFER_FA = `<!DOCTYPE html>
<html lang="fa"><head><meta charset="utf-8">
<link rel="stylesheet" href="/cdn-cgi/styles/arvan.css">
</head><body>
<div class="transfer-box"><p>در حال انتقال به وب‌سایت…</p></div>
<script src="/cdn-cgi/scripts/transfer.js"></script>
</body></html>`;

const JS_REDIRECT_SHELL = `<!DOCTYPE html>
<html><head><title>Redirect</title></head>
<body><p>Redirecting…</p>
<script>location.replace('https://example.com/real-page');</script>
</body></html>`;

const MOODLE_LOGIN = `<!DOCTYPE html>
<html lang="en"><head><title>Academy: Log in to the site</title>
<link rel="stylesheet" href="/theme/boost/style.css">
</head><body>
<header>Academy home Courses Calendar Help</header>
<main>
<h1>Log in to the site</h1>
<form method="post" action="/login/index.php">
  <label>Username <input type="text" name="username"></label>
  <label>Password <input type="password" name="password"></label>
  <button type="submit">Log in</button>
</form>
<p>Forgotten your username or password? Cookies must be enabled in your
browser. Some courses may allow guest access, and self enrolment is open
for the public lectures this term.</p>
</main>
<script src="/cdn-cgi/scripts/5c5dd728/cloudflare-static/email-decode.min.js"></script>
</body></html>`;

const ARTICLE_PAGE = `<!DOCTYPE html>
<html lang="en"><head><title>How downloads work</title>
<script src="/cdn-cgi/scripts/5c5dd728/cloudflare-static/email-decode.min.js"></script>
</head><body>
<article>
<h1>How downloads work</h1>
<p>When a download starts, your browser asks the server for the file and
the server answers with a stream of bytes. If the connection drops, please
wait for the retry before starting another copy, because two writers on
one file will corrupt both.</p>
<p>A download manager splits the file into ranges and fetches them in
parallel, then stitches the parts back together in order. Large course
recordings benefit the most: a lecture video that once took an evening
now lands in minutes, and a dropped connection resumes where it stopped
instead of starting over from zero.</p>
<p>None of this needs a shield page or a holding screen; the article you
are reading is the whole page, exactly as served.</p>
</article>
</body></html>`;

test('isTransferPage: the ArvanCloud transfer shell counts (v5.0.1)', () => {
  assert.equal(P.isTransferPage(ARVAN_TRANSFER), true,
    'cdn-cgi assets + "Transferring to the website..."');
  assert.equal(P.isTransferPage(ARVAN_TRANSFER_FA), true,
    'the Persian transfer wording counts too');
  assert.equal(P.isTransferPage(JS_REDIRECT_SHELL), true,
    'a near-empty script-redirect shell counts even without shield assets');
});

test('isTransferPage: real pages do not count (v5.0.1)', () => {
  assert.equal(P.isTransferPage(MOODLE_LOGIN), false,
    'a Moodle login page is real - its password form is the point');
  assert.equal(P.isTransferPage(ARTICLE_PAGE), false,
    'a content page that merely loads a /cdn-cgi/ helper script is real');
  assert.equal(P.isTransferPage(''), false);
  assert.equal(P.isTransferPage('<p>nothing here</p>'), false);
});

test('isTransferPage: survives being stringified and revived (the in-page probe)', () => {
  // main.js injects this function's source into the scanned
  // page; it must work with no module scope around it.
  const revived = eval('(' + P.isTransferPage.toString() + ')'); // eslint-disable-line no-eval
  assert.equal(revived(ARVAN_TRANSFER), true);
  assert.equal(revived(MOODLE_LOGIN), false);
  assert.equal(revived(ARTICLE_PAGE), false);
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

test('scanOutcome: a login page with only its logo image offers the login (v5.0.1)', () => {
  // The Ravin defect: the login page parsed to exactly one
  // item - its logo - and that single item suppressed the
  // login offer, leaving the user a results list with a logo.
  const logo = { url: 'https://lms.example.com/media/blog_storage/image/2024/racvin.png', name: 'racvin.png', kind: 'image', ext: 'png' };
  const r = P.scanOutcome({ items: [logo], loginPath: true, hasPassword: true, htmlHasPassword: true, hasLoginLink: false });
  assert.deepEqual(r.items, [], 'page chrome images are dropped on a login page');
  assert.equal(r.needsLogin, true, 'the login offer wins');
});

test('scanOutcome: login signals with zero items offer the login (v5.0.1)', () => {
  const r = P.scanOutcome({ items: [], loginPath: false, hasPassword: true, htmlHasPassword: false, hasLoginLink: false });
  assert.deepEqual(r.items, []);
  assert.equal(r.needsLogin, true);
  const linked = P.scanOutcome({ items: [], loginPath: false, hasPassword: false, htmlHasPassword: false, hasLoginLink: true });
  assert.equal(linked.needsLogin, true, 'a bare login link with no items also counts');
});

test('scanOutcome: a real item keeps the list even with login signals (v5.0.1)', () => {
  const video = { url: 'https://x.example.com/lecture.mp4', name: 'lecture.mp4', kind: 'video', ext: 'mp4' };
  const r = P.scanOutcome({ items: [video], loginPath: false, hasPassword: false, htmlHasPassword: false, hasLoginLink: true });
  assert.deepEqual(r.items, [video], 'a real video item survives a login link');
  assert.equal(r.needsLogin, false);
  const pdf = { url: 'https://x.example.com/slides.pdf', name: 'slides.pdf', kind: 'file', ext: 'pdf' };
  const withForm = P.scanOutcome({ items: [pdf], loginPath: false, hasPassword: true, htmlHasPassword: true, hasLoginLink: false });
  assert.deepEqual(withForm.items, [pdf], 'a real PDF survives a password field on the page');
  assert.equal(withForm.needsLogin, false);
});

test('scanOutcome: no login signals keeps image lists (a normal gallery) (v5.0.1)', () => {
  const img = { url: 'https://x.example.com/a.jpg', name: 'a.jpg', kind: 'image', ext: 'jpg' };
  const r = P.scanOutcome({ items: [img], loginPath: false, hasPassword: false, htmlHasPassword: false, hasLoginLink: false });
  assert.deepEqual(r.items, [img], 'images are content when nothing says login page');
  assert.equal(r.needsLogin, false);
  const empty = P.scanOutcome({ items: [], loginPath: false, hasPassword: false, htmlHasPassword: false, hasLoginLink: false });
  assert.deepEqual(empty, { items: [], needsLogin: false }, 'a plain empty page stays a plain empty result');
});

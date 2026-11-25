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

test('parseFollowLinks: Moodle resource/folder activities, deduped (cross-host since v6.1.0)', () => {
  // Until v6.0.0 this test pinned a same-host restriction. The
  // owner's academy runs two Moodles whose pages cross-link
  // activities, and the restriction silently dropped those
  // activities (and their files) from real scans - the v6.1.0
  // scan fix removed it. The caller checks each link against
  // the built-in filter before fetching, and the landed
  // address again after.
  const links = P.parseFollowLinks(MOODLE_SECTION, 'https://training.example.com/course/section.php?id=1221');
  assert.deepEqual(links, [
    { url: 'https://training.example.com/mod/resource/view.php?id=101', text: 'Lecture 1 video' },
    { url: 'https://training.example.com/mod/resource/view.php?id=102', text: 'Slides' },
    { url: 'https://training.example.com/mod/folder/view.php?id=103', text: 'All files' },
    { url: 'https://other.example.com/mod/resource/view.php?id=105', text: 'Foreign host' },
  ]);
});

/* v5.0.1: the owner's logged-in Ravin scan listed the site's
 * furniture next to the course files - the favicon, a theme
 * graphic, a modal backdrop - and six identical rows named
 * "view.php" for the activities whose files are served AT the
 * activity address. Chrome images are dropped; activity items
 * take the anchor text of the link that names them. */
const MOODLE_COURSE_PAGE = `<!doctype html><html><head><title>CEH course</title></head><body>
<a href="https://lms.example.com/theme/image.php/boost/theme/1699/favicon.png">theme favicon</a>
<a href="https://lms.example.com/pix/spacer.gif">spacer</a>
<a href="https://lms.example.com/theme/boost/img/logo-wide.png">theme logo</a>
<a href="https://lms.example.com/assets/user-modal-background.jpg">modal backdrop</a>
<a href="https://lms.example.com/pluginfile.php/77/mod_resource/content/0/diagram.png">Diagram</a>
<a href="https://lms.example.com/pluginfile.php/77/mod_resource/content/0/Lab%208.mp4">Lab 8</a>
<a href="https://lms.example.com/pluginfile.php/77/mod_resource/content/0/background-reading.pdf">Reading</a>
</body></html>`;

test('parsePageFiles: site chrome images are dropped, content survives (v5.0.1)', () => {
  const r = P.parsePageFiles(MOODLE_COURSE_PAGE, 'https://lms.example.com/course/view.php?id=9');
  const urls = r.items.map((i) => i.url);
  assert.ok(!urls.some((u) => u.includes('favicon.png')), 'the favicon is chrome, even linked');
  assert.ok(!urls.some((u) => u.includes('spacer.gif')), 'a spacer is chrome, even linked');
  assert.ok(urls.includes('https://lms.example.com/pluginfile.php/77/mod_resource/content/0/diagram.png'),
    'a pluginfile course image is content and stays');
  const video = r.items.find((i) => i.url.endsWith('Lab%208.mp4'));
  assert.ok(video && video.kind === 'video', 'the lecture video stays');
  const pdf = r.items.find((i) => i.url.endsWith('background-reading.pdf'));
  assert.ok(pdf && pdf.kind === 'file',
    'the chrome filter gates on images only - a file named "background-…" is content');
});

test('parsePageFiles: embedded chrome drops, linked borderline images stay (v5.0.4 review)', () => {
  // The same /theme/ and modal- shapes, once embedded via <img>
  // (the bare-URL sweep) and once offered through a real link.
  const embedded = `<img src="https://x.example/theme/week1/handout.png">
    <img src="https://x.example/img/modal-verbs.png">`;
  const r1 = P.parsePageFiles(embedded, 'https://x.example/course');
  assert.equal(r1.items.length, 0, 'embedded theme/modal images are furniture');
  const linked = `<a href="https://x.example/theme/week1/handout.png">Week 1 handout</a>
    <a href="https://x.example/img/modal-verbs.png">Modal verbs worksheet</a>`;
  const r2 = P.parsePageFiles(linked, 'https://x.example/course');
  assert.equal(r2.items.length, 2, 'a linked image is content the page offers');
});

test('parsePageFiles: JSON-escaped, encoded-dot and script-endpoint files are found (v5.0.4 review)', () => {
  const html = `<script>var cfg = {"file":"https:\\/\\/cdn.example.com\\/lec1.mp4"};</script>
    <a href="https://x.example/files/lec%2Emp4">encoded</a>
    <a href="https://x.example/getfile.php?id=42&file=lec2.pdf">script endpoint</a>`;
  const r = P.parsePageFiles(html, 'https://x.example/course');
  const urls = r.items.map((i) => i.url);
  assert.ok(urls.some((u) => u.includes('cdn.example.com/lec1.mp4')), 'JSON-escaped player URL');
  assert.ok(urls.some((u) => u.includes('lec%2Emp4')), 'encoded-dot filename');
  const ep = r.items.find((i) => i.url.includes('getfile.php'));
  assert.ok(ep && ep.kind === 'file' && ep.name === 'lec2.pdf', 'script endpoint named by its query');
});

test('isChromeImage: the narrow rules, and only those (v5.0.1)', () => {
  assert.equal(P.isChromeImage('https://x.example/favicon.ico'), true, 'favicon at the root');
  assert.equal(P.isChromeImage('https://x.example/img/blank.gif'), true, 'a blank gif');
  assert.equal(P.isChromeImage('https://x.example/pluginfile.php/1/mod_resource/content/0/photo.jpg'), false,
    'a course upload is not chrome');
  assert.equal(P.isChromeImage('https://x.example/course/images/lecture-slide.png'), false,
    'an ordinary content image is not chrome');
  assert.equal(P.isChromeImage('not a url'), false, 'garbage stays safe');
});

test('anchorNameFor: an activity item takes its link text (v5.0.1)', () => {
  const act = 'https://lms.example.com/mod/resource/view.php?id=55';
  assert.equal(P.anchorNameFor(act, 'view.php', 'Lab 8'), 'Lab 8',
    'the view.php address names nothing; the anchor names the activity');
  assert.equal(P.anchorNameFor('https://cdn.example.com/get.php?id=3', 'get.php', 'Week 2 slides'),
    'Week 2 slides', 'a bare script name yields to the anchor too');
  assert.equal(P.anchorNameFor(act, 'view.php', 'click here'), 'view.php',
    'a placeholder anchor is no label at all');
  assert.equal(P.anchorNameFor(act, 'view.php', 'view.php'), 'view.php',
    'an anchor repeating the script name changes nothing');
  assert.equal(P.anchorNameFor(act, 'view.php', 'https://lms.example.com/mod/resource/view.php?id=55'),
    'view.php', 'an anchor that is just the address changes nothing');
  assert.equal(P.anchorNameFor(act, 'view.php', ''), 'view.php', 'no anchor, no rename');
  assert.equal(P.anchorNameFor('https://x.example/docs/report.pdf', 'report.pdf', 'Quarterly report'),
    'report.pdf', 'an ordinary file keeps its real filename - the anchor only rescues nameless items');
});

test('cleanAnchorText: visible text only, collapsed and capped (v5.0.1)', () => {
  assert.equal(
    P.cleanAnchorText('<span class="instancename">Lab 8<span class="accesshide"> File</span></span>'),
    'Lab 8', 'screen-reader-only accesshide text is not visible text');
  assert.equal(P.cleanAnchorText('  Week   1\n quiz '), 'Week 1 quiz', 'whitespace collapses');
  assert.equal(P.cleanAnchorText('Tom &amp; Jerry &lt;3'), 'Tom & Jerry <3', 'entities decode');
  assert.equal(P.cleanAnchorText('x'.repeat(200)).length, 80, 'the label is capped at ~80 chars');
  assert.equal(P.cleanAnchorText(''), '');
});

test('parseFollowLinks: the anchor text rides along, accesshide stripped (v5.0.1)', () => {
  const html = `<a href="/mod/resource/view.php?id=301"><span class="instancename">Lab 8<span class="accesshide"> File</span></span></a>
  <a href="/mod/resource/view.php?id=302">click here</a>`;
  const links = P.parseFollowLinks(html, 'https://lms.example.com/course/view.php?id=9');
  assert.equal(links.length, 2);
  assert.equal(links[0].text, 'Lab 8', 'the followed item can be named by its activity label');
  assert.equal(links[1].text, 'click here',
    'generic text is carried as-is; anchorNameFor is what refuses it');
});

test('parsePageFiles: anchor text never renames an ordinary file (v5.0.1)', () => {
  const html = `<a href="docs/report.pdf">Quarterly financial report</a>`;
  const r = P.parsePageFiles(html, 'https://example.com/dir/page.html');
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].name, 'report.pdf', 'a real filename beats any link text');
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

/* v5.0.1 cross-host sign-in: the account can live on a sibling
 * site (the owner's academy: the course site's own form rejects
 * the account, the LMS site's form takes it and hands the user
 * back). The watch verdict and the typed-address normalization
 * are pure rules, tested here; the window wiring is pinned in
 * scan-wait.test.js. */
test('loginVerdict: same-host sign-in keeps the historical rule', () => {
  const base = { currentHost: 'site.example.com', targetHost: 'site.example.com', formHost: 'site.example.com', hasPassword: false, isLoginPath: false, isTransfer: false };
  assert.equal(P.loginVerdict(base), true, 'a settled non-login page on the scanned host counts');
  assert.equal(P.loginVerdict({ ...base, currentHost: 'elsewhere.example.com' }), true,
    'with the form on the scanned host, the page the user wandered to still counts, as before');
  assert.equal(P.loginVerdict({ ...base, hasPassword: true }), false, 'a form on screen is not a sign-in');
  assert.equal(P.loginVerdict({ ...base, isLoginPath: true }), false, 'a login-shaped path never counts');
  assert.equal(P.loginVerdict({ ...base, isTransfer: true }), false, 'a transfer shell never counts');
  assert.equal(P.loginVerdict({ ...base, formHost: null }), false, 'a form never seen proves nothing');
  assert.equal(P.loginVerdict({}), false, 'missing signals never count');
});

test('loginVerdict: cross-host sign-in counts only back on the scanned host', () => {
  const onFormHost = { currentHost: 'lms.example.com', targetHost: 'training.example.com', formHost: 'lms.example.com', hasPassword: false, isLoginPath: false, isTransfer: false };
  assert.equal(P.loginVerdict(onFormHost), false,
    'the sign-in site\'s own signed-in pages do not count - the handoff has not landed yet');
  assert.equal(P.loginVerdict({ ...onFormHost, currentHost: 'training.example.com' }), true,
    'back on the scanned host after the form was seen elsewhere: the sign-in counts');
  assert.equal(P.loginVerdict({ ...onFormHost, currentHost: 'third.example.com' }), false,
    'an unrelated host is not arrival either');
  assert.equal(P.loginVerdict({ ...onFormHost, currentHost: 'TRAINING.example.com' }), true,
    'host comparison is case-insensitive');
  assert.equal(P.loginVerdict({ ...onFormHost, targetHost: '' }), true,
    'an unknown target host disables the gate - the same-host rule governs');
});

test('loginVerdict: a displayed human-verification challenge never counts', () => {
  const settled = { currentHost: 'site.example.com', targetHost: 'site.example.com', formHost: 'site.example.com', hasPassword: false, isLoginPath: false, isTransfer: false };
  assert.equal(P.loginVerdict({ ...settled, isChallenge: true }), false,
    'mid-verification is not a sign-in, however settled the page around the widget looks');
  assert.equal(P.loginVerdict({ ...settled, isChallenge: false }), true,
    'the same page counts once no challenge is displayed');
});

/* v5.0.1 remembered sign-ins: the watch reads the form the
 * user is typing into (probeSignInForm, run here against a
 * fake document - the function is self-contained and touches
 * only the global document), folds the readings into a pair
 * (updateCredBuffer), and on later scans fills + submits from
 * the saved pair (buildAutoFillScript / buildAutoSubmitScript)
 * under shouldAutoSubmit's one-shot, challenge-aware rule. */
function fakeEl(props) {
  return Object.assign({
    offsetParent: {}, value: '', type: 'text', name: '', id: '', textContent: '',
    form: null, getClientRects: () => [1],
  }, props);
}
function fakeForm(inputs) {
  return { querySelectorAll: (sel) => (sel === 'input' ? inputs : []) };
}
function fakeDocument(map) {
  return {
    querySelectorAll(sel) {
      if (sel.includes('recaptcha')) return map.widgets || [];
      if (sel === 'label, div, span, p') return map.texts || [];
      if (sel.includes('password')) return map.passes || [];
      return map.fallback || [];
    },
  };
}
function probeWith(map) {
  global.document = fakeDocument(map);
  try { return P.probeSignInForm(); } finally { delete global.document; }
}

test('probeSignInForm: an empty page reads as no form, no challenge', () => {
  assert.deepEqual(probeWith({}), { user: '', pass: '', hasChallenge: false });
});

test('probeSignInForm: the pair is read out of the password field\'s own form', () => {
  const user = fakeEl({ type: 'text', value: 'mohammad' });
  const pass = fakeEl({ type: 'password', value: 's3cret' });
  pass.form = fakeForm([user, pass]);
  assert.deepEqual(probeWith({ passes: [pass] }),
    { user: 'mohammad', pass: 's3cret', hasChallenge: false });
});

test('probeSignInForm: the last non-empty candidate before the password is the account', () => {
  const first = fakeEl({ type: 'text', value: 'first' });
  const blank = fakeEl({ type: 'email', value: '' });
  const pass = fakeEl({ type: 'password', value: 'pw' });
  pass.form = fakeForm([first, blank, pass]);
  assert.equal(probeWith({ passes: [pass] }).user, 'first',
    'a later empty field does not shadow the typed account');
  const a = fakeEl({ type: 'text', value: '' });
  const b = fakeEl({ type: 'text', value: 'second' });
  const pass2 = fakeEl({ type: 'password', value: 'pw' });
  pass2.form = fakeForm([a, b, pass2]);
  assert.equal(probeWith({ passes: [pass2] }).user, 'second');
});

test('probeSignInForm: without a form, an account-named input is the fallback', () => {
  const pass = fakeEl({ type: 'password', value: 'pw' });
  const search = fakeEl({ type: 'text', name: 'q', value: 'noise' });
  const login = fakeEl({ type: 'text', name: 'login', value: 'u3' });
  assert.equal(probeWith({ passes: [pass], fallback: [search, login] }).user, 'u3',
    'the search box is skipped; the login-named field wins');
});

test('probeSignInForm: a visible verification widget or label reads as a challenge', () => {
  const pass = fakeEl({ type: 'password', value: '' });
  assert.equal(probeWith({ passes: [pass], widgets: [fakeEl({})] }).hasChallenge, true,
    'a visible recaptcha/hcaptcha/turnstile-shaped widget');
  assert.equal(probeWith({ passes: [pass], widgets: [fakeEl({ offsetParent: null, getClientRects: () => [] })] }).hasChallenge, false,
    'a hidden widget shell is not a displayed challenge');
  assert.equal(probeWith({ passes: [pass], texts: [fakeEl({ textContent: "I'm not a robot" })] }).hasChallenge, true,
    'the robot label alone is enough');
  assert.equal(probeWith({ passes: [pass], texts: [fakeEl({ textContent: 'Welcome back' })] }).hasChallenge, false,
    'ordinary page text is not a challenge');
});

test('updateCredBuffer: the last non-empty reading of each field wins', () => {
  assert.deepEqual(P.updateCredBuffer(null, null), { user: '', pass: '' });
  assert.deepEqual(P.updateCredBuffer({ user: '', pass: '' }, { user: 'u', pass: 'p' }),
    { user: 'u', pass: 'p' }, 'a typed pair is captured whole');
  assert.deepEqual(P.updateCredBuffer({ user: 'u', pass: 'p' }, { user: '', pass: '' }),
    { user: 'u', pass: 'p' }, 'an empty poll erases nothing');
  assert.deepEqual(P.updateCredBuffer({ user: 'u', pass: 'p' }, { user: 'u2', pass: '' }),
    { user: 'u2', pass: 'p' }, 'a typed correction replaces its own field only');
  assert.deepEqual(P.updateCredBuffer({ user: 'u', pass: 'p' }, { user: 42, pass: null }),
    { user: 'u', pass: 'p' }, 'non-string readings count as empty');
  const before = { user: 'u', pass: 'p' };
  P.updateCredBuffer(before, { user: 'x', pass: 'y' });
  assert.deepEqual(before, { user: 'u', pass: 'p' }, 'the buffer input is never mutated');
});

test('buildAutoFillScript: values ride as JSON literals, however hostile', () => {
  const user = 'a"b\\c';
  const pass = 'p\'äss"wörd\\';
  const fillOnly = P.buildAutoFillScript(user, pass, false);
  assert.ok(fillOnly.includes(JSON.stringify(user)), 'the username is embedded as a JSON string literal');
  assert.ok(fillOnly.includes(JSON.stringify(pass)), 'the password is embedded as a JSON string literal');
  assert.doesNotThrow(() => new Function(fillOnly), 'the built script parses');
  assert.ok(fillOnly.includes('HTMLInputElement'), 'values are set through the native setter path');
  assert.ok(fillOnly.includes('getOwnPropertyDescriptor'), 'the native value descriptor is what gets called');
  assert.ok(fillOnly.includes("dispatchEvent(new Event('input'"), 'framework forms see an input event');
  assert.ok(!fillOnly.includes('requestSubmit'), 'a fill-only script never submits');
  const fillSubmit = P.buildAutoFillScript(user, pass, true);
  assert.ok(fillSubmit.includes('requestSubmit'), 'with submit set, requestSubmit is the first resort');
  assert.ok(fillSubmit.includes('form.submit()'), 'with submit set, the bare submit is the last resort');
  assert.doesNotThrow(() => new Function(fillSubmit), 'the submitting variant parses too');
});

test('buildAutoSubmitScript: the deferred submit prefers requestSubmit', () => {
  const src = P.buildAutoSubmitScript();
  assert.ok(src.includes('requestSubmit'), 'requestSubmit first');
  assert.ok(src.includes('form.submit()'), 'bare submit last');
  assert.doesNotThrow(() => new Function(src), 'the built script parses');
});

test('shouldAutoSubmit: once, with a form, with creds, and never against a challenge', () => {
  const ok = { hasPassword: true, hasChallenge: false, attempted: false, hasCreds: true };
  assert.equal(P.shouldAutoSubmit(ok), true, 'the plain saved-pair case submits');
  assert.equal(P.shouldAutoSubmit({ ...ok, hasChallenge: true }), false,
    'a displayed challenge holds the submit for the user to clear');
  assert.equal(P.shouldAutoSubmit({ ...ok, attempted: true }), false,
    'one submit per window - a reappearing form is never looped');
  assert.equal(P.shouldAutoSubmit({ ...ok, hasCreds: false }), false,
    'nothing saved means nothing to submit');
  assert.equal(P.shouldAutoSubmit({ ...ok, hasPassword: false }), false,
    'no form on screen, no submit');
  assert.equal(P.shouldAutoSubmit({}), false);
  assert.equal(P.shouldAutoSubmit(), false);
});

/* v5.0.1 leaf gate: the follow expansion serves listing pages.
 * A scan that lands on an activity page itself must not follow
 * that page's sibling-activity links (the jump-to menu) into
 * the whole course - the owner's single Lab page came back
 * with six challenges from other pages. */
test('isLeafActivityPage: Moodle activity view pages are leaves', () => {
  assert.equal(P.isLeafActivityPage('https://training.ravinacademy.com/mod/resource/view.php?id=6229'), true,
    'the owner\'s Lab resource page');
  assert.equal(P.isLeafActivityPage('https://lms.example.com/mod/quiz/view.php?id=7'), true,
    'any activity module counts, not just resource');
  assert.equal(P.isLeafActivityPage('https://lms.example.com/mod/forum/view.php?id=8'), true);
  assert.equal(P.isLeafActivityPage('https://lms.example.com/mod/page/view.php?id=9&section=2'), true,
    'query strings ride along harmlessly');
  assert.equal(P.isLeafActivityPage('https://lms.example.com/MOD/RESOURCE/VIEW.PHP?id=1'), true,
    'path casing does not matter');
});

test('isLeafActivityPage: listings and ordinary pages are not leaves', () => {
  assert.equal(P.isLeafActivityPage('https://lms.example.com/mod/folder/view.php?id=103'), false,
    'a folder page IS a listing - it keeps the follow');
  assert.equal(P.isLeafActivityPage('https://lms.example.com/mod/Folder/view.php?id=103'), false,
    'the folder exception is case-insensitive too');
  assert.equal(P.isLeafActivityPage('https://lms.example.com/course/view.php?id=42'), false,
    'a course page is the listing the follow exists for');
  assert.equal(P.isLeafActivityPage('https://example.com/articles/mod-diy-guide'), false,
    'an ordinary page is not a leaf');
  assert.equal(P.isLeafActivityPage('https://example.com/'), false);
  assert.equal(P.isLeafActivityPage('https://lms.example.com/mod/resource/index.php?id=1'), false,
    'only the view page counts, not the module index');
});

test('isLeafActivityPage: invalid input is simply not a leaf', () => {
  assert.equal(P.isLeafActivityPage(''), false);
  assert.equal(P.isLeafActivityPage('not a url'), false);
  assert.equal(P.isLeafActivityPage(null), false);
  assert.equal(P.isLeafActivityPage(undefined), false);
});

test('normalizeSignInUrl: bare hosts gain a scheme, full addresses pass through', () => {
  assert.equal(P.normalizeSignInUrl('lms.example.com'), 'https://lms.example.com/');
  assert.equal(P.normalizeSignInUrl('  lms.example.com/login  '), 'https://lms.example.com/login');
  assert.equal(P.normalizeSignInUrl('https://lms.example.com/login/index.php'), 'https://lms.example.com/login/index.php');
  assert.equal(P.normalizeSignInUrl('http://lms.example.com'), 'http://lms.example.com/');
  assert.equal(P.normalizeSignInUrl(''), '');
  assert.equal(P.normalizeSignInUrl('   '), '');
  assert.equal(P.normalizeSignInUrl('not a url at all'), '');
  assert.equal(P.normalizeSignInUrl('ftp://files.example.com'), '');
  assert.equal(P.normalizeSignInUrl(null), '');
});

test('scan: embedded credentials never reach the result list (v5.0.3)', () => {
  const r = P.parsePageFiles('<a href="https://user:secret@example.com/f.mp4">x</a>', 'https://example.com/');
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].url, 'https://example.com/f.mp4');
  const r2 = P.parsePageFiles('<a href="g.mp4">x</a>', 'https://user:secret@example.com/dir/');
  assert.equal(r2.items[0].url, 'https://example.com/dir/g.mp4');
  assert.equal(P.normalizeSignInUrl('https://user:pass@lms.example.com/login'), 'https://lms.example.com/login');
});

test('scanNameOf: an encoded traversal segment yields no separators (v5.0.3)', () => {
  assert.equal(P.scanNameOf('https://example.com/%2e%2e%2fsecret.mp4'), '.._secret.mp4');
  assert.equal(P.scanNameOf('https://example.com/..'), 'download');
});

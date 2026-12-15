// 6.2.18: the owner's LinkedIn post "had a film", yet the app
// answered "no video or photo". Live re-check (2026-12-15) of
// lnkd.in/p/dVvxDWjJ in the anonymous, signed-in, feed/update
// and embed variants: no video marker anywhere - the post is a
// static quote IMAGE (og:type=article, og:image a feedshare
// JPEG). yt-dlp only knows data-sources video posts, so the
// post page itself is now resolved (src/linkedin.js): video
// renditions from data-sources, the feedshare photo for an
// image post, in info and in page scan alike.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const li = require('../src/linkedin');
const psc = require('../src/pagescan');

const IMAGE_POST = `<!doctype html><html><head>
<title>#stevejobs #mindset | Entrepreneur Stories</title>
<meta property="og:title" content="#stevejobs #mindset | Entrepreneur Stories">
<meta property="og:type" content="article">
<meta property="og:image" content="https://media.licdn.com/dms/image/v2/D5622AQH_M5LXO5MhVA/feedshare-shrink_1280/B56aJ0J1AlKQAI-/0/1797245063446?e=2147483647&amp;v=beta&amp;t=abc">
<meta property="og:description" content="The biggest mistake you can make">
</head><body>${'x'.repeat(1200)}</body></html>`;

const VIDEO_POST = `<!doctype html><html><head>
<title>Exploring Europa's Ocean | NASA posted on the topic | LinkedIn</title>
<meta property="og:title" content="Exploring Europa's Ocean for Life with NASA | NASA - National Aeronautics and Space Administration posted on the topic | LinkedIn">
<meta property="og:image" content="https://media.licdn.com/dms/image/v2/D4E10AQGHH3-u5Tjbrw/videocover-high/B4EaIJPQ5wG8As-/0/1795451338837?e=2147483647&amp;v=beta&amp;t=abc">
</head><body><video data-sources="[{&quot;src&quot;:&quot;https://dms.licdn.com/playlist/vid/v2/X/mp4-360p-30fp-crf28/Y/0/1?e=2147483647&amp;v=beta&amp;t=a&quot;,&quot;type&quot;:&quot;video/mp4&quot;,&quot;data-bitrate&quot;:274111},{&quot;src&quot;:&quot;https://dms.licdn.com/playlist/vid/v2/X/mp4-720p-30fp-crf28/Y/0/1?e=2147483647&amp;v=beta&amp;t=b&quot;,&quot;type&quot;:&quot;video/mp4&quot;,&quot;data-bitrate&quot;:911610}]"></video>
${'x'.repeat(1200)}</body></html>`;

test('an image post resolves to its feedshare photo', () => {
  const p = li.parseLinkedInPost(IMAGE_POST,
    'https://www.linkedin.com/posts/stevejobs-share-7538192161553534976-Cvhy/');
  assert.equal(p.kind, 'image');
  assert.equal(p.id, '7538192161553534976');
  assert.equal(p.uploader, 'Entrepreneur Stories');
  assert.ok(p.imageUrl.includes('/feedshare-shrink_1280/'));
  assert.ok(p.imageUrl.includes('t=abc'), 'signed query survives unescaping');
});

test('a video post resolves to its renditions, best first', () => {
  const p = li.parseLinkedInPost(VIDEO_POST,
    'https://www.linkedin.com/posts/nasa-activity-7530668810178166784-sg9L');
  assert.equal(p.kind, 'video');
  assert.deepEqual(p.videos.map((v) => v.height), [720, 360]);
  assert.equal(p.title, "Exploring Europa's Ocean for Life with NASA");
  assert.ok(p.thumb.includes('/videocover-high/'));
});

test('chrome assets never card as post media', () => {
  const profile = IMAGE_POST.replace(/feedshare-shrink_1280/, 'profile-displayphoto-shrink_400_400');
  assert.equal(li.parseLinkedInPost(profile, 'https://www.linkedin.com/posts/x-share-7538192161553534976-y/'), null);
  assert.equal(li.isLinkedInPostUrl('https://www.linkedin.com/in/someone/'), false);
  assert.equal(li.isLinkedInPostUrl('https://www.linkedin.com/feed/update/urn:li:share:7538192161553534976/'), true);
  assert.equal(li.isLinkedInPostUrl('https://lnkd.in/p/dVvxDWjJ'), false,
    'the short link resolves in main first, as before');
});

test('page scan lists LinkedIn post media', () => {
  const img = psc.parsePageFiles(IMAGE_POST, 'https://www.linkedin.com/posts/x-share-7538192161553534976-y/');
  assert.equal(img.items[0].kind, 'image');
  assert.equal(img.items[0].ext, 'jpg');
  const vid = psc.parsePageFiles(VIDEO_POST, 'https://www.linkedin.com/posts/nasa-activity-7530668810178166784-sg9L');
  assert.equal(vid.items[0].kind, 'video');
  assert.ok(vid.items[0].url.includes('mp4-720p'), 'best rendition first');
});

test('yt.js wires the resolver into info and directMap heights', () => {
  const yt = fs.readFileSync(path.join(__dirname, '..', 'src', 'yt.js'), 'utf8');
  assert.ok(yt.includes("require('./linkedin')"));
  assert.ok(yt.includes('this._linkedinInfo(url, proxy, resolverSignal, opts)'));
  assert.ok(yt.includes('aparat|reddit-mpd|linkedin'));
  assert.ok(yt.includes("args.push('-b', String(cookiesFile))"));
});

// 6.2.19: LinkedIn video/photo mis-detection (owner report
// 2026-12-15 12:55). Anonymous post pages parse cleanly, but the
// signed-in page is an app shell carrying OTHER posts' media:
// scanning the whole body for data-sources carded an image post
// as someone else's video, and merged several videos' renditions
// into one card. The og tags name THIS post's kind (videocover
// poster = video, feedshare photo = image), only the first
// data-sources block is this post's player, and the resolver
// reads the single-post embed page before the signed-in page.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const li = require('../src/linkedin');
const psc = require('../src/pagescan');

const STRAY_VIDEO = '<video data-sources="[{&quot;src&quot;:&quot;https://dms.licdn.com/playlist/vid/v2/OTHER/mp4-720p-30fp-crf28/Y/0/1?e=1&amp;v=beta&amp;t=x&quot;,&quot;type&quot;:&quot;video/mp4&quot;,&quot;data-bitrate&quot;:900000}]"></video>';

const IMAGE_POST_SIGNED_IN = `<!doctype html><html><head>
<title>#stevejobs #mindset | Entrepreneur Stories</title>
<meta property="og:title" content="#stevejobs #mindset | Entrepreneur Stories">
<meta property="og:type" content="article">
<meta property="og:image" content="https://media.licdn.com/dms/image/v2/D5622AQH_M5LXO5MhVA/feedshare-shrink_1280/B56aJ0J1AlKQAI-/0/1797245063446?e=2147483647&amp;v=beta&amp;t=abc">
</head><body>${STRAY_VIDEO}${'x'.repeat(1200)}</body></html>`;

const VIDEO_POST_TWO_PLAYERS = `<!doctype html><html><head>
<title>Exploring Europa's Ocean | NASA posted on the topic | LinkedIn</title>
<meta property="og:title" content="Exploring Europa's Ocean for Life with NASA | NASA posted on the topic | LinkedIn">
<meta property="og:image" content="https://media.licdn.com/dms/image/v2/D4E10AQGHH3-u5Tjbrw/videocover-high/B4EaIJPQ5wG8As-/0/1795451338837?e=2147483647&amp;v=beta&amp;t=abc">
</head><body><video data-sources="[{&quot;src&quot;:&quot;https://dms.licdn.com/playlist/vid/v2/MAIN/mp4-360p-30fp-crf28/Y/0/1?e=1&amp;v=beta&amp;t=a&quot;,&quot;type&quot;:&quot;video/mp4&quot;,&quot;data-bitrate&quot;:274111},{&quot;src&quot;:&quot;https://dms.licdn.com/playlist/vid/v2/MAIN/mp4-720p-30fp-crf28/Y/0/1?e=1&amp;v=beta&amp;t=b&quot;,&quot;type&quot;:&quot;video/mp4&quot;,&quot;data-bitrate&quot;:911610}]"></video>
${STRAY_VIDEO}${'x'.repeat(1200)}</body></html>`;

test('an image post with a stray feed video still cards as image', () => {
  const p = li.parseLinkedInPost(IMAGE_POST_SIGNED_IN,
    'https://www.linkedin.com/feed/update/urn:li:share:7538192161553534976/');
  assert.equal(p.kind, 'image');
  assert.ok(p.imageUrl.includes('/feedshare-shrink_1280/'));
});

test('a video post keeps only its own player renditions', () => {
  const p = li.parseLinkedInPost(VIDEO_POST_TWO_PLAYERS,
    'https://www.linkedin.com/feed/update/urn:li:activity:7530668810178166784/');
  assert.equal(p.kind, 'video');
  assert.deepEqual(p.videos.map((v) => v.height), [720, 360]);
  assert.ok(p.videos.every((v) => v.url.includes('/MAIN/')),
    'no rendition from the stray second player');
});

test('embed url derives from every post link shape', () => {
  assert.equal(
    li.linkedInEmbedUrl('https://www.linkedin.com/feed/update/urn:li:share:7538192161553534976/'),
    'https://www.linkedin.com/embed/feed/update/urn:li:share:7538192161553534976');
  assert.equal(
    li.linkedInEmbedUrl('https://www.linkedin.com/posts/nasa-activity-7530668810178166784-sg9L'),
    'https://www.linkedin.com/embed/feed/update/urn:li:activity:7530668810178166784');
  assert.equal(li.linkedInEmbedUrl('https://www.linkedin.com/in/someone/'), '');
});

test('page scan lists one kind only, the post own', () => {
  const img = psc.parsePageFiles(IMAGE_POST_SIGNED_IN,
    'https://www.linkedin.com/feed/update/urn:li:share:7538192161553534976/');
  assert.equal(img.items[0].kind, 'image');
  assert.ok(!img.items.some((i) => i.kind === 'video' && i.url.includes('/OTHER/')),
    'stray feed video not listed for an image post');
  const vid = psc.parsePageFiles(VIDEO_POST_TWO_PLAYERS,
    'https://www.linkedin.com/feed/update/urn:li:activity:7530668810178166784/');
  assert.equal(vid.items[0].kind, 'video');
  assert.ok(vid.items[0].url.includes('/MAIN/'), 'best rendition of the post own player');
  assert.ok(!vid.items.some((i) => i.kind === 'image'),
    'videocover poster not listed as a photo');
});

test('yt.js reads the embed page before the signed-in page', () => {
  const yt = fs.readFileSync(path.join(__dirname, '..', 'src', 'yt.js'), 'utf8');
  assert.ok(yt.includes('linkedin.linkedInEmbedUrl(url)'));
  const embedAt = yt.indexOf('linkedInEmbedUrl(url)');
  const pageAt = yt.indexOf('this._fetchPinPage(url, routeProxy, signal, remainingMs, cookiesFile)');
  assert.ok(embedAt > 0 && pageAt > embedAt, 'embed first, signed-in page as fallback');
});

'use strict';
/**
 * KamanTube - LinkedIn post media resolver (6.2.18, kind
 * detection fixed in 6.2.19).
 *
 * yt-dlp's LinkedIn extractor only knows video posts whose page
 * carries a <video data-sources> block, and it fails outright
 * ("Unable to extract video") on the logged-in page variant and
 * on every non-video post. The owner's post (2026-12-15,
 * lnkd.in/p/dVvxDWjJ) turned out to be a static quote IMAGE:
 * og:type=article, og:image a feedshare JPEG, and no video
 * marker in the anonymous, signed-in, feed/update or embed
 * variants - yet the app answered "this post has no video or
 * photo", which was simply false. The post page itself names
 * its media, so this module reads it directly:
 *
 *   1. Video: <video data-sources="[{src,type,data-bitrate}]">
 *      (the dms.licdn.com mp4 renditions), og:video, or
 *      progressiveStreams URLs in the page JSON.
 *   2. Image: og:image when it is a feedshare picture (the
 *      post's own photo - never a profile/company/videocover
 *      asset, which would card the author's avatar as content).
 *
 * Pure functions only; the fetch lives in src/yt.js (system
 * curl, which speaks the app tunnel like the Pinterest pin
 * fetch, with the signed-in cookies file when one is attached).
 */

function hostOf(url) {
  try { return new URL(String(url || '')).hostname.replace(/^www\./, '').toLowerCase(); }
  catch (_) { return ''; }
}

function pathOf(url) {
  try { return new URL(String(url || '')).pathname; }
  catch (_) { return ''; }
}

/** True for a LinkedIn post link (the shapes that carry one post's media). */
function isLinkedInPostUrl(url) {
  const host = hostOf(url);
  if (host !== 'linkedin.com' && !host.endsWith('.linkedin.com')) return false;
  const p = pathOf(url);
  // 6.2.22: every shape that carries one post's media - plain
  // posts, feed/embed updates, company/school posts, articles
  // (pulse, cover image), video and event pages. Missing a
  // shape here silently skipped the native resolver entirely.
  return /^\/posts\//.test(p)
    || /^\/(company|school|showcase)\/[^/]+\/posts\//.test(p)
    || /^\/feed\/update\/urn:li:(activity|share|ugcPost):\d+/.test(p)
    || /^\/embed\/feed\/update\/urn:li:(activity|share|ugcPost):\d+/.test(p)
    || /^\/pulse\//.test(p)
    || /^\/video\//.test(p)
    || /^\/events\//.test(p);
}

/**
 * The single-post embed URL for a post link, or '' (6.2.19).
 * The signed-in post page is an app shell whose markup carries
 * OTHER posts' media (feed recommendations), so scanning it for
 * data-sources carded an image post as someone else's video.
 * The embed variant names only this post - proven live
 * 2026-12-15 for both the owner's image post and a video post.
 */
function linkedInEmbedUrl(url) {
  const s = String(url || '');
  const m = /(?:urn:li:|-)(share|activity|ugcPost)[:-](\d{10,})/.exec(s)
    || /\/(share|activity|ugcPost)[:-](\d{10,})/.exec(s);
  if (!m) return '';
  return 'https://www.linkedin.com/embed/feed/update/urn:li:' + m[1] + ':' + m[2];
}

/** The post id (share/activity number) a post URL or page names, or ''. */
function linkedInPostId(url, html) {
  const fromUrl = /(?:share|activity|ugcPost)[-:](\d{10,})/.exec(String(url || ''));
  if (fromUrl) return fromUrl[1];
  const urn = /urn:li:(?:share|activity|ugcPost):(\d{10,})/.exec(String(html || ''));
  return urn ? urn[1] : '';
}

function unescapeHtml(s) {
  return String(s || '')
    .replace(/&quot;/g, '"')
    .replace(/&#0?34;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/** One <meta property="og:x" content="..."> value, either attribute order. */
function ogContent(html, prop) {
  const text = String(html || '');
  const re1 = new RegExp(`<meta[^>]+property=(["'])${prop}\\1[^>]+content=(["'])(.*?)\\2`, 'i');
  const re2 = new RegExp(`<meta[^>]+content=(["'])(.*?)\\1[^>]+property=(["'])${prop}\\3`, 'i');
  const m = re1.exec(text) || re2.exec(text);
  return m ? unescapeHtml(m[3] !== undefined && re1.test(text) ? m[3] : m[2]).trim() : '';
}

function heightOfVideoUrl(url) {
  const m = /mp4-(\d{3,4})p/i.exec(String(url || ''));
  return m ? Number(m[1]) : 0;
}

/**
 * Every progressive mp4 rendition the page names, best first.
 * data-sources is authoritative (it is the player's own list);
 * progressiveStreams / bare dms.licdn mp4 URLs are the fallback
 * for page variants that inline the JSON without the tag.
 */
function linkedInVideoRenditions(html) {
  const text = String(html || '');
  const byUrl = new Map();
  const add = (rawUrl, bitrate) => {
    const url = unescapeHtml(String(rawUrl || '')).replace(/\\\//g, '/').trim();
    if (!/^https:\/\//i.test(url)) return;
    if (!/licdn\.com/i.test(url) && !/\.mp4(\?|$)/i.test(url)) return;
    if (!byUrl.has(url)) {
      byUrl.set(url, { url, height: heightOfVideoUrl(url), bitrate: Number(bitrate) || 0 });
    }
  };
  // 6.2.19: only the FIRST data-sources block is this post's
  // player. A signed-in page carries further blocks for other
  // posts in the feed; merging them mixed renditions from
  // several videos into one card.
  const firstBlock = /data-sources=["']([^"']+)["']/i.exec(text);
  if (firstBlock) {
    try {
      const list = JSON.parse(unescapeHtml(firstBlock[1]));
      for (const e of Array.isArray(list) ? list : []) {
        if (e && e.src) add(e.src, e['data-bitrate'] || e.bitrate);
      }
    } catch (_) { /* a malformed block proves nothing; fall through */ }
  }
  if (!byUrl.size) {
    const ogVideo = ogContent(text, 'og:video:secure_url') || ogContent(text, 'og:video:url') || ogContent(text, 'og:video');
    if (ogVideo) add(ogVideo, 0);
  }
  if (!byUrl.size) {
    const unescaped = text.replace(/\\\//g, '/');
    // 6.2.19: keep only the first video's renditions - the
    // playlist/vid/<id> segment groups one video's qualities,
    // and a feed page names several videos.
    let firstVid = '';
    for (const m of unescaped.matchAll(/https:\/\/dms\.licdn\.com\/playlist\/vid\/([^/"'\\\s<>]+)[^"'\\\s<>]*/gi)) {
      if (!firstVid) firstVid = m[1];
      if (m[1] === firstVid) add(m[0], 0);
    }
  }
  return [...byUrl.values()]
    .sort((a, b) => (b.height - a.height) || (b.bitrate - a.bitrate));
}

/**
 * The post's own photo: og:image only when it is a feedshare
 * picture. A videocover og:image is a video's poster (the video
 * branch above owns those posts), and profile/company assets
 * are page chrome, never the post's content.
 */
function linkedInPostImage(html) {
  // 6.2.22: scan EVERY og:image (multi-image posts list several,
  // sometimes after a chrome asset) plus twitter:image, and
  // accept every post-content asset kind - feedshare photos,
  // image-shrink document/carousel pages, article covers -
  // while still refusing avatars, logos and video posters.
  const text = String(html || '');
  const candidates = [];
  for (const m of text.matchAll(/<meta[^>]+(?:property|name)=["'](?:og:image|twitter:image)["'][^>]+content=["']([^"']+)["']/gi)) candidates.push(m[1]);
  for (const m of text.matchAll(/<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["'](?:og:image|twitter:image)["']/gi)) candidates.push(m[1]);
  for (const raw of candidates) {
    const img = unescapeHtml(raw).trim();
    if (!/media\.licdn\.com\/dms\/image\//i.test(img)) continue;
    if (/profile-displayphoto|company-logo|videocover|ghost|background/i.test(img)) continue;
    if (/feedshare|image-shrink|article-cover|document|carousel/i.test(img)) return img;
  }
  return '';
}

function cleanTitle(raw) {
  let t = unescapeHtml(String(raw || '')).replace(/\s+/g, ' ').trim();
  // "… | Entrepreneur Stories", "… | NASA - … posted on the topic | LinkedIn"
  t = t.replace(/\s*\|\s*LinkedIn\s*$/i, '');
  const parts = t.split(/\s*\|\s*/);
  if (parts.length > 1 && parts[0]) t = parts[0];
  return t.slice(0, 200);
}

function uploaderOf(rawTitle) {
  const t = unescapeHtml(String(rawTitle || '')).replace(/\s*\|\s*LinkedIn\s*$/i, '');
  const parts = t.split(/\s*\|\s*/);
  if (parts.length < 2) return '';
  return parts[parts.length - 1].replace(/\s+posted on the topic$/i, '').trim().slice(0, 120);
}

/**
 * Parse one fetched post page into its media, or null when the
 * page names neither a video nor a feedshare photo (a text-only
 * post, or a wall - the caller rethrows the original error).
 */
function parseLinkedInPost(html, pageUrl) {
  const text = String(html || '');
  if (text.length < 1000) return null;
  const ogTitle = ogContent(text, 'og:title');
  const titleTag = (/<title[^>]*>([^<]+)<\/title>/i.exec(text) || [])[1] || '';
  const title = cleanTitle(ogTitle || titleTag) || 'LinkedIn post';
  const base = {
    id: linkedInPostId(pageUrl, text),
    title,
    uploader: uploaderOf(ogTitle || titleTag),
    description: ogContent(text, 'og:description').slice(0, 1200),
    pageUrl: String(pageUrl || ''),
  };
  // 6.2.19: the og tags name THIS post's media; the body of a
  // signed-in page also carries other posts' players and
  // photos. Decide the kind from og first: a videocover poster
  // or og:video means a video post, a feedshare og:image with
  // no og:video means an image post - stray data-sources in
  // the feed below must not re-card it as a video (the owner's
  // 2026-12-15 report). Only a page with no og verdict falls
  // back to scanning the body.
  const ogImage = ogContent(text, 'og:image');
  const ogVideo = ogContent(text, 'og:video:secure_url') || ogContent(text, 'og:video:url') || ogContent(text, 'og:video');
  const imageUrl = linkedInPostImage(text);
  const ogSaysVideo = !!ogVideo || /videocover/i.test(ogImage);
  const ogSaysImage = !ogSaysVideo && !!imageUrl;
  if (ogSaysImage) {
    return { ...base, kind: 'image', imageUrl, thumb: imageUrl };
  }
  const videos = linkedInVideoRenditions(text);
  if (videos.length) {
    return { ...base, kind: 'video', videos, thumb: /licdn\.com/i.test(ogImage) ? ogImage : '' };
  }
  if (ogSaysVideo) return null; // a video post whose renditions we cannot read
  if (imageUrl) {
    return { ...base, kind: 'image', imageUrl, thumb: imageUrl };
  }
  return null;
}

module.exports = {
  isLinkedInPostUrl,
  linkedInEmbedUrl,
  linkedInPostId,
  linkedInVideoRenditions,
  linkedInPostImage,
  parseLinkedInPost,
};

'use strict';
/**
 * KamanTube - X (Twitter) photo-post resolver.
 *
 * yt-dlp's Twitter extractor only knows video posts: for a photo
 * or text-only post it fails with "No video could be found in this
 * tweet" (verified 2026-12-05 with the bundled yt-dlp 2026.11.23
 * on a 1-photo NASA post, a 4-photo post and a text-only post, all
 * through the system proxy). The photos themselves are public, so
 * this module resolves them another way instead of leaving the
 * user with the extractor's misleading error.
 *
 * Primary source - FxTwitter's public post API
 * (https://api.fxtwitter.com/<user>/status/<id>, no key, no
 * sign-in): one JSON object with the post's text, author and a
 * `media` block - `photos[]` (direct pbs.twimg.com URLs at
 * original size, with width/height) and `video` when the post
 * carries a video. Verified live 2026-12-05 from the owner's PC:
 * direct AND through his system proxy, 200 for a text post, a
 * 1-photo post, a 2-photo post, a 4-photo post and a quote-video
 * post. (vxTwitter answers the same calls with a Cloudflare
 * challenge, 403, on both routes - dead as a resolver. X's own
 * syndication endpoint needs a token now: /tweet?id= returns
 * 404, /tweet-result?id= without a token returns {} - both
 * dead too. The oEmbed endpoint answers but carries no media.)
 *
 * A post WITH a video stays yt-dlp's job - the resolver returns
 * null for it, so the proven video path (12/12 in round 8) is
 * untouched. A post with photos resolves to the photo list; a
 * post with neither photos nor video is a text-only post, and the
 * caller throws 'no-media-found' for it - the specific message
 * the renderer already owns ("This post has no video or photo"),
 * never the generic fetch error.
 *
 * Fallback - the post's own x.com page: its og:image IS the
 * post's first photo (verified on the NASA photo post), while on
 * a text-only post og:image is the author's avatar
 * (profile_images/...) - so a /media/ og:image is a real photo
 * and anything else is no photo at all. Single photo only: the
 * page's embedded JSON also lists every photo, but it mixes the
 * post's own media with replies' media, so it is not trusted
 * for the list - the fallback offers the first photo, nothing
 * more, and never claims a text post has a photo.
 *
 * Pure functions only (URL shaping, FxTwitter JSON shaping, page
 * parsing); the fetch lives in src/yt.js (system curl, which
 * speaks the app tunnel like ig.js / the Pinterest resolver).
 * KEMAND_X_API_BASE overrides the FxTwitter host - a test seam
 * for the headless-app run (the VM's address is Cloudflare-
 * challenged by api.fxtwitter.com, so the UI test serves the
 * captured real responses locally); production never sets it.
 */

function xHostOf(url) {
  try { return new URL(String(url || '')).hostname.replace(/^www\./, '').replace(/\.+$/, '').toLowerCase(); }
  catch (_) { return ''; }
}

/**
 * The { user, id } of an x.com / twitter.com status URL, or null.
 * Accepts /photo/N and /video/N permalinks (they name the same
 * post) and mobile.twitter.com; a profile, search or home URL is
 * not a post.
 */
function xStatusParts(url) {
  let u;
  try { u = new URL(String(url || '')); } catch (_) { return null; }
  const host = u.hostname.replace(/^www\./, '').replace(/\.+$/, '').toLowerCase();
  if (host !== 'x.com' && host !== 'twitter.com' && host !== 'mobile.twitter.com') return null;
  const m = /^\/([^/]+)\/status\/(\d+)(?:\/(?:photo|video)\/\d+)?\/?(?:[?#].*)?$/.exec(u.pathname + (u.search || ''));
  if (!m) return null;
  return { user: m[1], id: m[2] };
}

/** True for an X status (post) link. */
function isXStatusUrl(url) {
  return !!xStatusParts(url);
}

/** The FxTwitter post-API URL for a status URL, or ''. */
function fxApiUrl(url) {
  const p = xStatusParts(url);
  if (!p) return '';
  const base = (typeof process !== 'undefined' && process.env && process.env.KEMAND_X_API_BASE)
    ? String(process.env.KEMAND_X_API_BASE).replace(/\/+$/, '')
    : 'https://api.fxtwitter.com';
  return `${base}/${encodeURIComponent(p.user)}/status/${encodeURIComponent(p.id)}`;
}

/** The canonical x.com status URL for a status URL (photo/video suffixes stripped). */
function canonicalXUrl(url) {
  const p = xStatusParts(url);
  if (!p) return String(url || '');
  return `https://x.com/${p.user}/status/${p.id}`;
}

/**
 * The media id of a pbs.twimg.com photo URL (with its extension
 * when the URL carries one - FxTwitter's do, og:image's don't),
 * or '' when the URL is not a pbs media URL.
 */
function pbsMediaId(url) {
  const m = /^https?:\/\/pbs\.twimg\.com\/media\/([A-Za-z0-9_-]+(?:\.[a-z0-9]+)?)(?:\?.*)?$/i.exec(String(url || '').trim());
  return m ? m[1] : '';
}

/**
 * A pbs.twimg.com photo URL at original size: FxTwitter already
 * serves ?name=orig; a bare media URL (or one with a size query)
 * gets it. Anything that is not a pbs.twimg.com/media URL comes
 * back unchanged - the caller only passes photo URLs.
 */
function origPhotoUrl(url) {
  const id = pbsMediaId(url);
  return id ? `https://pbs.twimg.com/media/${id}?name=orig` : String(url || '').trim();
}

/** The small variant of a photo URL, for card thumbnails. */
function thumbPhotoUrl(url) {
  const id = pbsMediaId(url);
  return id ? `https://pbs.twimg.com/media/${id}?name=small` : String(url || '').trim();
}

function extOfPhotoUrl(url) {
  const m = /\.([a-z0-9]+)(?:[?#]|$)/i.exec(String(url || ''));
  const ext = m ? m[1].toLowerCase() : '';
  return ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif'].includes(ext) ? ext : 'jpg';
}

function photoFromFx(p) {
  if (!p || typeof p !== 'object') return null;
  const url = origPhotoUrl(p.url || '');
  if (!/^https?:\/\/pbs\.twimg\.com\/media\//i.test(url)) return null;
  return {
    url,
    thumb: thumbPhotoUrl(p.url || url),
    width: Number(p.width) || 0,
    height: Number(p.height) || 0,
    ext: extOfPhotoUrl(url),
  };
}

/**
 * Shape one FxTwitter post JSON (string or object) into the
 * resolver's verdict:
 *   { status: 'photos', id, user, text, author, photos: [...] }
 *   { status: 'video', ... }   - yt-dlp owns it; caller returns null
 *   { status: 'text', ... }    - caller throws 'no-media-found'
 * or null when the payload is not a post at all (bad JSON, a 404
 * body, a rate-limit body) - the caller then falls through to
 * its next source instead of answering on a guess.
 *
 * A quoted post's media is the post's media too: FxTwitter
 * surfaces a quote-video as the tweet's own media (verified on
 * the elonmusk quote post 1770030227390914624), and a quote's
 * photos are read the same way when the post itself has none.
 */
function parseFxTweet(raw) {
  let j = raw;
  if (typeof j === 'string') {
    try { j = JSON.parse(j); } catch (_) { return null; }
  }
  if (!j || typeof j !== 'object') return null;
  const t = j.tweet;
  if (!t || typeof t !== 'object') return null;
  const id = String(t.id || '');
  if (!id) return null;
  const author = (t.author && typeof t.author.screen_name === 'string') ? t.author.screen_name : '';
  const text = typeof t.text === 'string' ? t.text.trim() : '';
  const media = (t.media && typeof t.media === 'object') ? t.media : {};
  const quoteMedia = (t.quote && t.quote.media && typeof t.quote.media === 'object') ? t.quote.media : {};
  const photos = (Array.isArray(media.photos) ? media.photos : [])
    .map(photoFromFx).filter(Boolean);
  if (!photos.length && Array.isArray(quoteMedia.photos)) {
    for (const p of quoteMedia.photos.map(photoFromFx).filter(Boolean)) photos.push(p);
  }
  const hasVideo = !!(media.video
    || (Array.isArray(media.all) && media.all.some((m) => m && (m.type === 'video' || m.type === 'animated_gif')))
    || quoteMedia.video);
  if (photos.length) {
    return { status: 'photos', id, user: author, text, author, photos, thumb: photos[0].thumb,
      created: t.created_timestamp || 0, likes: t.likes || 0, views: t.views || 0 };
  }
  if (hasVideo) return { status: 'video', id, user: author, text, author, photos: [], thumb: '',
    created: t.created_timestamp || 0, likes: t.likes || 0, views: t.views || 0 };
  return { status: 'text', id, user: author, text, author, photos: [], thumb: '',
    created: t.created_timestamp || 0, likes: t.likes || 0, views: t.views || 0 };
}

/**
 * A unix timestamp (seconds) as the YYYYMMDD the detail card
 * formats - the same shape yt-dlp's upload_date arrives in, so
 * the renderer needs no second date format. '' when absent.
 */
function fxDateString(ts) {
  const n = Number(ts) || 0;
  if (!n) return '';
  const d = new Date(n * 1000);
  if (Number.isNaN(d.getTime())) return '';
  const p = (v) => String(v).padStart(2, '0');
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}`;
}

/** The og:image / twitter:image URL of a page's HTML, or ''. */
function pageOgImage(html) {
  const text = String(html || '');
  const m = /<meta[^>]*property=["']og:image["'][^>]*content=["']([^"']+)["']/i.exec(text)
    || /<meta[^>]*content=["']([^"']+)["'][^>]*property=["']og:image["']/i.exec(text)
    || /<meta[^>]*name=["']twitter:image["'][^>]*content=["']([^"']+)["']/i.exec(text)
    || /<meta[^>]*content=["']([^"']+)["'][^>]*name=["']twitter:image["']/i.exec(text);
  return m ? m[1].replace(/&amp;/g, '&') : '';
}

/** The og:description (the post's own text) of a page's HTML, or ''. */
function pageOgDescription(html) {
  const text = String(html || '');
  const m = /<meta[^>]*property=["']og:description["'][^>]*content=["']([^"']+)["']/i.exec(text)
    || /<meta[^>]*content=["']([^"']+)["'][^>]*property=["']og:description["']/i.exec(text);
  if (!m) return '';
  return m[1].replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();
}

/**
 * The post's first photo from its own x.com page, or null: only
 * a /media/ og:image counts (a text post's og:image is the
 * author's avatar under profile_images/, and the page's embedded
 * JSON mixes in replies' photos, so neither is trusted).
 * Returns { imageUrl, thumb, title, uploader } like the Pinterest
 * pin shape's picture half.
 */
function parseXPagePhoto(html, pageUrl) {
  const og = pageOgImage(html);
  if (!og) return null;
  if (!pbsMediaId(og)) return null; // avatar, banner, or another host - not the post's photo
  const parts = xStatusParts(pageUrl);
  return {
    imageUrl: origPhotoUrl(og),
    thumb: thumbPhotoUrl(og),
    title: pageOgDescription(html),
    uploader: parts ? parts.user : '',
    ext: 'jpg',
  };
}

module.exports = {
  xHostOf, xStatusParts, isXStatusUrl, fxApiUrl, canonicalXUrl,
  origPhotoUrl, thumbPhotoUrl, parseFxTweet, parseXPagePhoto,
  pageOgImage, pageOgDescription, fxDateString,
};

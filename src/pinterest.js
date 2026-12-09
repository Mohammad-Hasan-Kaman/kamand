'use strict';
/**
 * KamanTube - Pinterest image-pin resolver.
 *
 * yt-dlp's Pinterest extractor only knows video pins: for an image pin
 * it fails with "No video formats found!" (verified 2026-12-02 with the
 * bundled yt-dlp 2026.11.23 on pin 244812929739519212). The pin page
 * itself still carries the picture, so this module extracts the
 * original (i.pinimg.com/originals) URL from the page HTML. Pure
 * functions only (hash extraction, page shaping); the fetch lives in
 * src/yt.js (system curl, which speaks the app tunnel like ig.js).
 *
 * Extraction order (first hit wins):
 *   1. JSON-LD SocialMediaPosting block: its `image` IS the originals
 *      URL, `headline` the pin title, `author.name` the pinner.
 *   2. The page's most frequent image hash (the pin's own picture is
 *      served in ~10 sizes, related pins far fewer times): prefer an
 *      explicit `originals` URL for that hash, else build one.
 *   3. Any `originals` URL seen at least twice (a one-off originals
 *      URL is usually a UI asset inside the JS bundle, not the pin).
 *   4. og:image with its size segment swapped to `originals`.
 */

function hostOf(url) {
  try { return new URL(String(url || '')).hostname.replace(/^www\./, '').toLowerCase(); }
  catch (_) { return ''; }
}

function pathOf(url) {
  try { return new URL(String(url || '')).pathname; }
  catch (_) { return ''; }
}

/** The pin id of a pinterest.com/pin/<id> URL, or '' (pin.it short links carry a code, not the id). */
function pinterestPinId(url) {
  const m = /\/pin\/(\d+)/.exec(pathOf(url));
  return m ? m[1] : '';
}

/** True for a Pinterest pin link (pinterest.* /pin/<id>) or a pin.it short link (resolved by following the redirect). */
function isPinterestPinUrl(url) {
  const host = hostOf(url);
  if (host === 'pin.it') return true;
  if (/(^|\.)pinterest\.[a-z]{2,3}(\.[a-z]{2})?$/.test(host)) {
    return /\/pin\/\d+/.test(pathOf(url));
  }
  return false;
}

// One i.pinimg.com image: size segment, 3x2-hex hash path, filename, ext.
const PINIMG_RE = /https?:\/\/i\.pinimg\.com\/([A-Za-z0-9]+)\/([a-f0-9]{2}\/[a-f0-9]{2}\/[a-f0-9]{2}\/[A-Za-z0-9_-]+)\.(jpg|jpeg|png|webp|gif|avif)/gi;
const ORIGINALS_RE = /https?:\/\/i\.pinimg\.com\/originals\/([a-f0-9]{2}\/[a-f0-9]{2}\/[a-f0-9]{2}\/[A-Za-z0-9_-]+\.(?:jpg|jpeg|png|webp|gif|avif))/gi;

/** Rewrite any sized i.pinimg.com URL to its originals variant, or null when the URL is not a pin image. */
function toOriginals(url) {
  const m = /^https?:\/\/i\.pinimg\.com\/([A-Za-z0-9]+)\/([a-f0-9]{2}\/[a-f0-9]{2}\/[a-f0-9]{2}\/[A-Za-z0-9_-]+\.(?:jpg|jpeg|png|webp|gif|avif))$/i.exec(String(url || '').trim());
  if (!m) return null;
  return `https://i.pinimg.com/originals/${m[2]}`;
}

/** The pin's own picture from a JSON-LD SocialMediaPosting block, or null. */
function jsonLdPin(html) {
  const re = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) {
    let data;
    try { data = JSON.parse(m[1]); } catch (_) { continue; }
    const blocks = Array.isArray(data) ? data : [data];
    for (const b of blocks) {
      if (!b || typeof b !== 'object') continue;
      if (b['@type'] !== 'SocialMediaPosting' && !(b.image && b.headline)) continue;
      const img = Array.isArray(b.image) ? b.image[0] : b.image;
      if (typeof img !== 'string' || !/^https?:\/\/i\.pinimg\.com\//.test(img)) continue;
      return {
        image: img,
        title: typeof b.headline === 'string' ? b.headline : '',
        uploader: (b.author && typeof b.author.name === 'string') ? b.author.name : '',
      };
    }
  }
  return null;
}

/** The most frequent image hash on the page (the pin's own picture dominates: ~10 sizes vs a handful for related pins). */
function mostFrequentHash(html) {
  const counts = new Map(); // "hash.ext" -> { count, hash, ext, sizes: Map(size -> url) }
  for (const m of html.matchAll(PINIMG_RE)) {
    const size = m[1];
    const hash = m[2];
    const ext = m[3].toLowerCase();
    const key = `${hash}.${ext}`;
    let e = counts.get(key);
    if (!e) { e = { count: 0, hash, ext, sizes: new Map() }; counts.set(key, e); }
    e.count += 1;
    if (size !== 'originals' && !e.sizes.has(size)) {
      e.sizes.set(size, `https://i.pinimg.com/${size}/${hash}.${ext}`);
    }
  }
  let best = null;
  for (const e of counts.values()) if (!best || e.count > best.count) best = e;
  return best;
}

/** First explicit originals URL seen at least twice, or null. */
function repeatedOriginals(html) {
  const seen = new Map();
  for (const m of html.matchAll(ORIGINALS_RE)) {
    const u = `https://i.pinimg.com/originals/${m[1]}`;
    seen.set(u, (seen.get(u) || 0) + 1);
  }
  for (const [u, c] of seen) if (c >= 2) return u;
  return null;
}

function ogImage(html) {
  const m = /<meta[^>]*property=["']og:image["'][^>]*content=["']([^"']+)["']/i.exec(html)
    || /<meta[^>]*content=["']([^"']+)["'][^>]*property=["']og:image["']/i.exec(html);
  return m ? m[1] : '';
}

/** The og:description (the pin's own text) of a page's HTML, or ''. */
function ogDescription(html) {
  const m = /<meta[^>]*property=["']og:description["'][^>]*content=["']([^"']+)["']/i.exec(html)
    || /<meta[^>]*content=["']([^"']+)["'][^>]*property=["']og:description["']/i.exec(html);
  return m ? m[1].replace(/&amp;/g, '&') : '';
}

/**
 * Shape a pin page's HTML into the pin's image (same idea as
 * aparat.parseAparatInfo, but for one picture): { id, imageUrl, thumb,
 * title, uploader, ext } or null when the page carries no pin image
 * (login wall, removed pin, board/profile page).
 */
function parsePinterestPin(html, pageUrl) {
  const text = String(html || '').replace(/\\\//g, '/').replace(/&amp;/g, '&');
  if (!text) return null;
  const id = pinterestPinId(pageUrl);
  let imageUrl = '';
  let title = '';
  let uploader = '';
  let thumb = '';

  const ld = jsonLdPin(text);
  if (ld) {
    imageUrl = toOriginals(ld.image) || ld.image;
    title = ld.title.trim();
    uploader = ld.uploader;
  }

  if (!imageUrl) {
    const best = mostFrequentHash(text);
    if (best) {
      imageUrl = `https://i.pinimg.com/originals/${best.hash}.${best.ext}`;
      thumb = best.sizes.get('236x') || best.sizes.get('736x') || '';
    }
  }

  if (!imageUrl) imageUrl = repeatedOriginals(text) || '';

  if (!imageUrl) {
    const og = ogImage(text);
    if (og) imageUrl = toOriginals(og) || '';
  }

  if (!imageUrl) return null;
  const extM = /\.([a-z0-9]+)(?:[?#]|$)/i.exec(imageUrl);
  const ext = extM ? extM[1].toLowerCase() : 'jpg';
  if (!thumb) {
    // A 236x sibling of the same picture, when the page serves one.
    const sized = mostFrequentHash(text);
    if (sized && `https://i.pinimg.com/originals/${sized.hash}.${sized.ext}` === imageUrl) {
      thumb = sized.sizes.get('236x') || sized.sizes.get('736x') || '';
    }
    if (!thumb) thumb = imageUrl;
  }
  return {
    id: id || imageUrl.split('/').pop().replace(/\.[a-z0-9]+$/i, ''),
    imageUrl,
    thumb,
    title: title || (id ? `Pin ${id}` : 'Pinterest image'),
    uploader,
    description: ogDescription(text),
    ext,
  };
}

module.exports = { pinterestPinId, isPinterestPinUrl, parsePinterestPin, toOriginals };

'use strict';
/**
 * KamanTube - Reddit media resolver (round 8).
 *
 * Reddit's post pages are closed to anonymous requests: www.reddit.com
 * answers .json with a 403 Blocked page, old.reddit.com redirects the
 * post to its login page, api.reddit.com 403s, and yt-dlp's extractor
 * fails the same way ("Account authentication is required" on the
 * owner's PC, a truncated response on this VM) - verified 2026-12-04.
 * A reddit.com post link therefore needs the in-app login
 * (src/weblogin.js, reddit_session cookie); there is no anonymous
 * path for it, and none is claimed here.
 *
 * The ONE anonymous exception is Reddit's own media host. A video
 * uploaded to Reddit lives at v.redd.it/<id>/, and its files serve
 * with no account at all (verified 2026-12-04, VM and the owner's
 * PC - the PC's bundled curl fetched the 720p file, 11,860,942
 * bytes, and the audio track):
 *
 *   GET https://v.redd.it/<id>/DASHPlaylist.mpd   -> the DASH manifest
 *   GET https://v.redd.it/<id>/DASH_<height>.mp4  -> one video rendition
 *   GET https://v.redd.it/<id>/DASH_AUDIO_128.mp4 -> the audio track
 *
 * The manifest names every video height and the duration, so a bare
 * v.redd.it link resolves without ever touching a post page. The
 * download runs yt-dlp on the manifest URL itself (the generic
 * extractor reads DASH manifests) with video+audio merging - the
 * manifest is flagged directManifest so the engine picks a
 * video+audio selector instead of the single-file '-f best' the
 * direct-URL path uses for Aparat's progressive mp4s. The post
 * title is unknowable without the post page (oEmbed rejects
 * v.redd.it URLs), so the info title is the honest 'Reddit video
 * <id>'.
 *
 * This module holds the pure parts (id extraction, manifest
 * parsing); the fetch lives in src/yt.js.
 */

/* Named redditHostOf, never plain hostOf (v5.0.4, live finding):
 * in the renderer every src script shares ONE global scope, and
 * gplay/ig/github/aparat each declared their own global hostOf -
 * the last-loaded one silently replaced this one for every caller.
 * A private name cannot be shadowed. */
function redditHostOf(url) {
  try { return new URL(String(url || '')).hostname.replace(/^www\./, '').toLowerCase(); }
  catch (_) { return ''; }
}

/** The video id of a v.redd.it/<id>[/<file>] URL, or null. */
function redditVideoId(url) {
  if (redditHostOf(url) !== 'v.redd.it') return null;
  try {
    const seg = new URL(String(url)).pathname.split('/').filter(Boolean);
    if (!seg[0] || !/^[a-z0-9]+$/i.test(seg[0])) return null;
    return seg[0];
  } catch (_) { /* not a URL */ }
  return null;
}

function isRedditMediaUrl(url) {
  return !!redditVideoId(url);
}

/** The DASH manifest URL for one Reddit video id. */
function redditMpdUrl(id) {
  return `https://v.redd.it/${encodeURIComponent(String(id))}/DASHPlaylist.mpd`;
}

/**
 * Parse a v.redd.it DASH manifest: the presentation duration in
 * seconds and the video heights it carries, highest first.
 * Returns null when the text is not a manifest at all.
 */
function parseRedditMpd(xml) {
  const text = String(xml || '');
  if (!/<MPD[\s>]/.test(text)) return null;
  let duration = 0;
  const dm = /mediaPresentationDuration="PT([\d.]+)S"/.exec(text);
  if (dm) duration = parseFloat(dm[1]) || 0;
  // Attribute order varies (height sits before mimeType in the
  // real manifests), so match each Representation tag whole and
  // then read its attributes, instead of assuming an order.
  const heights = [];
  const tagRe = /<Representation\b[^>]*>/g;
  let m;
  while ((m = tagRe.exec(text)) !== null) {
    const tag = m[0];
    if (!/mimeType="video\/mp4"/.test(tag)) continue;
    const hm = /height="(\d+)"/.exec(tag);
    if (!hm) continue;
    const h = parseInt(hm[1], 10);
    if (h > 0 && !heights.includes(h)) heights.push(h);
  }
  if (!heights.length) return null;
  heights.sort((a, b) => b - a);
  return { duration, heights };
}

module.exports = { redditVideoId, isRedditMediaUrl, redditMpdUrl, parseRedditMpd };

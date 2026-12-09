'use strict';
/**
 * KamanTube - Aparat resolver.
 *
 * yt-dlp's Aparat extractor is broken against Aparat's current pages
 * (verified 2026-11-09 with the bundled yt-dlp 2026.10.26:
 * "Unable to extract og:title"), and the watch page itself is now a
 * Next.js SPA shell with no metadata in the HTML. Aparat's own JSON
 * API still answers, though:
 *
 *   GET https://www.aparat.com/etc/api/video/videohash/<hash>
 *
 * returns the title, poster, duration, view count and file_link_all:
 * a real quality ladder of direct signed .mp4 URLs. This module holds
 * the pure parts (hash extraction, response shaping); the fetch lives
 * in src/yt.js.
 */

function hostOf(url) {
  try { return new URL(String(url || '')).hostname.replace(/^www\./, '').toLowerCase(); }
  catch (_) { return ''; }
}

/** The video hash of an aparat.com/v/<hash> URL, or null. */
function aparatHash(url) {
  if (!/(^|\.)aparat\.com$/.test(hostOf(url))) return null;
  try {
    const seg = new URL(String(url)).pathname.split('/').filter(Boolean);
    if (seg[0] === 'v' && seg[1]) return seg[1];
  } catch (_) { /* not a URL */ }
  return null;
}

function isAparatUrl(url) {
  return !!aparatHash(url);
}

/**
 * Channel pages (round 8): aparat.com/<username> is a channel, not
 * a video - its videos list through Aparat's own JSON API, the same
 * family the video resolver uses. The old /etc/api/videoByUser
 * endpoint answers 503 now; the web app's current endpoints answer
 * (verified 2026-12-04, VM and the owner's PC):
 *
 *   GET https://www.aparat.com/api/v0/users/username/<user>
 *       -> the profile (name, video_cnt, followers)
 *   GET https://www.aparat.com/api/fa/v1/user/video/last_videos_more/username/<user>/page/<n>/perpage/10
 *       -> one page of the channel's videos, newest first
 *
 * A single path segment that is not a site page (home, search, ...)
 * is a username. Unknown usernames answer 404 with
 * {"errors":[{"status":404,"detail":"page not found"}]} on both
 * endpoints, which the info step reports as aparat-channel-not-found.
 */
const APARAT_RESERVED = new Set([
  'v', 'home', 'search', 'categories', 'live', 'login', 'register',
  'upload', 'trending', 'watch', 'embed', 'api', 'etc', 'page',
  'tag', 'video', 'channel', 'channels', 'playlist', 'music',
  'kids', 'news', 'faq', 'about', 'contact', 'terms', 'privacy',
  'dmca', 'advertise', 'creators', 'blog', 'help', 'sitemap',
]);

/** The channel username of an aparat.com/<username> URL, or null. */
function aparatChannelUser(url) {
  if (!/(^|\.)aparat\.com$/.test(hostOf(url))) return null;
  try {
    const seg = new URL(String(url)).pathname.split('/').filter(Boolean);
    if (seg.length !== 1) return null;
    const name = seg[0];
    if (APARAT_RESERVED.has(name.toLowerCase())) return null;
    if (!/^[A-Za-z0-9_][A-Za-z0-9_.\-]*$/.test(name)) return null;
    return name;
  } catch (_) { /* not a URL */ }
  return null;
}

function isAparatChannelUrl(url) {
  return !!aparatChannelUser(url);
}

/**
 * Shape a channel-videos page (/api/fa/v1/.../last_videos_more)
 * into [{ uid, title, duration, views, thumb, uploader, url }].
 * The page's data row lists its videos in order through
 * relationships.video; the included Video items carry the fields.
 * Falls back to included order when the row is absent.
 */
function parseAparatChannelVideos(json) {
  const included = Array.isArray(json && json.included) ? json.included : [];
  const byId = new Map();
  for (const it of included) {
    if (!it || it.type !== 'Video' || !it.attributes || !it.attributes.uid) continue;
    const a = it.attributes;
    byId.set(String(it.id), {
      // Round 25, A3: the included Video item's own id is the
      // NUMERIC video id (e.g. '14294447') - the same id the
      // single-video API returns as v.id. The hash (uid) names
      // the URL, the numeric id names the on-disk [id] folder.
      id: String(it.id),
      uid: String(a.uid),
      title: String(a.title || ''),
      duration: Number(a.duration) || 0,
      views: Number(a.visit_cnt_int) || 0,
      thumb: String(a.big_poster || a.small_poster || ''),
      uploader: String(a.username || a.sender_name || ''),
      url: `https://www.aparat.com/v/${a.uid}`,
    });
  }
  if (!byId.size) return [];
  const rows = Array.isArray(json && json.data) ? json.data : [];
  const order = [];
  for (const row of rows) {
    const rel = (row && row.relationships && row.relationships.video && row.relationships.video.data) || [];
    for (const ref of rel) {
      if (ref && byId.has(String(ref.id))) order.push(byId.get(String(ref.id)));
    }
  }
  if (order.length) return order;
  return [...byId.values()];
}

/** Shape a channel profile (/api/v0/users/username/<user>). */
function parseAparatChannelProfile(json) {
  const d = (json && json.data) || null;
  if (!d || !d.username) return null;
  return {
    username: String(d.username),
    name: String(d.name || d.username),
    videoCount: Number(d.video_cnt) || 0,
    followers: Number(d.follower_cnt_num) || 0,
    description: String(d.description || ''),
    thumb: String(d.pic_m || d.pic_s || ''),
  };
}

/**
 * Shape an /etc/api/video response into the info object the renderer
 * already understands (same shape as YtdlpService._videoShape), with
 * two additions:
 *   resolvedFrom: 'aparat'
 *   directMap: { <height>: <direct mp4 URL> } - the download step
 *   picks the URL for the chosen (or best) height from here.
 */
function parseAparatInfo(json, pageUrl) {
  const v = (json && json.video) || null;
  if (!v) return null;
  const ladder = Array.isArray(v.file_link_all) ? v.file_link_all : [];
  const directMap = {};
  const qualities = [];
  for (const item of ladder) {
    const m = /(\d{3,4})\s*p/i.exec(String(item && item.profile || ''));
    const url = item && Array.isArray(item.urls) ? item.urls[0] : '';
    if (!m || !url) continue;
    const height = parseInt(m[1], 10);
    if (directMap[height]) continue;
    directMap[height] = url;
    qualities.push({
      formatId: `aparat-${height}`,
      height,
      fps: 30,
      ext: 'mp4',
      size: 0,
      hdr: false,
    });
  }
  qualities.sort((a, b) => b.height - a.height);
  if (!qualities.length) {
    // No ladder: fall back to the single default file link, if any.
    if (v.file_link) {
      directMap[0] = String(v.file_link);
      qualities.push({ formatId: 'aparat-0', height: 0, fps: 30, ext: 'mp4', size: 0, hdr: false });
    } else {
      return null;
    }
  }
  const best = qualities[0];
  return {
    type: 'video',
    id: String(v.id || aparatHash(pageUrl) || ''),
    url: pageUrl,
    title: String(v.title || ''),
    uploader: String(v.username || v.sender_name || ''),
    views: Number(v.visit_cnt) || 0,
    likes: Number(v.like_cnt) || 0,
    duration: Number(v.duration) || 0,
    thumb: String(v.big_poster || v.small_poster || ''),
    uploadDate: String(v.sdate || ''),
    description: String(v.description || '').slice(0, 1200),
    subtitles: [],
    autoSubtitles: [],
    qualities,
    audio: null,
    resolvedFrom: 'aparat',
    directMap,
    bestHeight: best ? best.height : 0,
  };
}

/**
 * Round 25, A2: the direct URLs in file_link_all are signed -
 * their `wmsAuthSign` query value is a JWT whose `exp` claim
 * is the link's death (verified 2026-12-09: ~5 h from fetch).
 * A job fetched hours ago - a crowded queue, a pause, a
 * relaunch restore - therefore dies with a CDN 403 on a URL
 * that was valid when it was queued. These helpers read that
 * expiry WITHOUT verifying the signature (expiry is the only
 * claim ever read); anything unparsable yields null, i.e.
 * "unknown", never an exception.
 */

/** Epoch-ms expiry of one signed Aparat URL, or null when the URL carries no readable wmsAuthSign exp. */
function aparatSignedUrlExpiry(url) {
  try {
    const token = new URL(String(url || '')).searchParams.get('wmsAuthSign');
    if (!token) return null;
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const payload = JSON.parse(Buffer.from(
      parts[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
    const exp = Number(payload && payload.exp);
    if (!Number.isFinite(exp) || exp <= 0) return null;
    return exp * 1000;
  } catch (_) { return null; }
}

/** Earliest expiry (epoch ms) across a directMap, or null when no URL in it carries a readable expiry. */
function aparatDirectMapExpiry(directMap) {
  if (!directMap || typeof directMap !== 'object') return null;
  let earliest = null;
  for (const url of Object.values(directMap)) {
    const exp = aparatSignedUrlExpiry(url);
    if (exp !== null && (earliest === null || exp < earliest)) earliest = exp;
  }
  return earliest;
}

// A link counts as expired a little before it really dies, so a
// download never starts on a URL that expires mid-transfer.
const APARAT_SIGNED_LINK_REFRESH_MARGIN_MS = 10 * 60 * 1000;

/** True when a directMap's earliest signed link is expired (or dies within the margin). Unknown expiry is NOT expired. */
function aparatDirectMapExpired(directMap, marginMs = APARAT_SIGNED_LINK_REFRESH_MARGIN_MS) {
  const exp = aparatDirectMapExpiry(directMap);
  if (exp === null) return false;
  return exp - (Number(marginMs) || 0) <= Date.now();
}

module.exports = { aparatHash, isAparatUrl, parseAparatInfo, aparatChannelUser, isAparatChannelUrl, parseAparatChannelVideos, parseAparatChannelProfile, aparatSignedUrlExpiry, aparatDirectMapExpiry, aparatDirectMapExpired, APARAT_SIGNED_LINK_REFRESH_MARGIN_MS };

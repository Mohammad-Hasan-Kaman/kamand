'use strict';
/**
 * KamanTube - Instagram via the mobile api/v1 (shared, pure parts).
 *
 * Stock yt-dlp returns at most the first slide of a carousel and
 * nothing usable for photo posts. The reference bot's answer - and
 * this module's - is Instagram's own mobile API, no library:
 *
 *   GET https://i.instagram.com/api/v1/media/<media_id>/info/
 *   headers: X-IG-App-ID: 936619743392459 (the public web app id),
 *            an iPhone Safari UA, and the user's own session cookies
 *
 * The session comes from the Instagram platform's account card
 * (src/accounts.js): cookies FILE mode is parsed here into a Cookie
 * header. Browser mode cannot be materialised - the codebase never
 * turns a browser session into cookie values outside yt-dlp - so it
 * is treated as no-session (the API is still tried; public posts
 * sometimes answer logged-out, and a refusal - 401/429 or the
 * login redirect - surfaces as the account-needed error rather
 * than a silent fallback; see igResponseVerdict).
 *
 * Highlights are NOT covered: a /highlights/<id> link names a tray,
 * not a media item, and the bot does not resolve those either.
 *
 * This module is pure (classification, shortcode math, cookie and
 * response shaping); the request itself lives in the main process
 * and runs through the system curl - Chromium's fetch stack
 * answers a manual-redirect call with an opaque redirect (status
 * 0, no Location), which would hide exactly the login redirect
 * igResponseVerdict exists to see. curl exposes the raw status
 * and Location; curlArgsFor / parseCurlOutput below are its pure
 * halves.
 */

const IG_APP_ID = '936619743392459';
const IG_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

const SHORTCODE_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** Post shortcode -> numeric media id (base-64 alphabet decode). */
function shortcodeToMediaId(code) {
  const s = String(code || '');
  if (!s || /[^A-Za-z0-9\-_]/.test(s)) return null;
  let id = 0n;
  for (const ch of s) id = id * 64n + BigInt(SHORTCODE_ALPHABET.indexOf(ch));
  return id.toString();
}

/* Private name (v5.0.4): a plain hostOf here would collide in
 * the renderer's shared global scope - see providers.js. */
function igHostOf(url) {
  try { return new URL(String(url || '')).hostname.replace(/^www\./, '').toLowerCase(); }
  catch (_) { return ''; }
}

// First path segments that are site sections, never a username.
const RESERVED_SEGMENTS = new Set([
  'p', 'reel', 'reels', 'stories', 'explore', 'accounts', 'direct',
  'tv', 'web', 'about', 'legal', 'privacy', 'developer', 'graphql',
  'api', 'help', 'press', 'jobs', 'blog', 'meta', 'challenge',
  'emails', 'locations', 'directory', 'lite', 'nametag', 'highlights',
]);

/**
 * Classify an Instagram URL:
 *   { kind: 'media', code, mediaId }  - /p/, /reel/, /reels/, /tv/
 *   { kind: 'story', mediaId }        - /stories/<user>/<digits>
 *   { kind: 'profile', username }     - /<username>/
 *   null                              - anything else (incl. other hosts)
 */
function classifyIgUrl(url) {
  if (!/(^|\.)instagram\.com$/.test(igHostOf(url))) return null;
  let seg = [];
  try { seg = new URL(String(url)).pathname.split('/').filter(Boolean); } catch (_) { return null; }
  if (!seg.length) return null;
  if (['p', 'reel', 'reels', 'tv'].includes(seg[0]) && seg[1]) {
    const mediaId = shortcodeToMediaId(seg[1]);
    return mediaId ? { kind: 'media', code: seg[1], mediaId } : null;
  }
  if (seg[0] === 'stories' && seg[1] && !RESERVED_SEGMENTS.has(seg[1]) && /^\d+$/.test(seg[2] || '')) {
    // /stories/highlights/<tray-id>/ also matches this shape, but a
    // highlight names a tray, not a media item - it stays null.
    return { kind: 'story', mediaId: seg[2], username: seg[1] };
  }
  if (seg.length === 1 && !RESERVED_SEGMENTS.has(seg[0])) {
    return { kind: 'profile', username: seg[0] };
  }
  return null;
}

function isIgUrl(url) {
  return !!classifyIgUrl(url);
}

/**
 * Build the session cookie header from a Netscape cookies.txt:
 * only instagram.com cookies count, and without a sessionid there
 * is no session. Returns { header, csrf } or null.
 */
function cookieHeaderFromText(text) {
  const pairs = [];
  let sessionid = '';
  let csrf = '';
  for (const line of String(text || '').split(/\r?\n/)) {
    if (!line || line.startsWith('#')) continue;
    const parts = line.split('\t');
    if (parts.length < 7) continue;
    const [domain, , , , , name, ...rest] = parts;
    if (!/(^|\.)instagram\.com$/.test(domain.replace(/^\./, ''))) continue;
    const value = rest.join('\t').trim();
    if (!name || !value) continue;
    pairs.push(`${name}=${value}`);
    if (name === 'sessionid') sessionid = value;
    if (name === 'csrftoken') csrf = value;
  }
  if (!sessionid) return null;
  return { header: pairs.join('; '), csrf };
}

/**
 * Verdict for one api/v1 response: 'ok' (parse the body),
 * 'account' (refused for want of a session - the caller turns it
 * into ig-account-needed) or 'error' (a plain API failure).
 *
 * The fetch for this call must NOT follow redirects. Anonymously -
 * and for an expired session - Instagram answers api/v1 with a 302
 * to the login page rather than the 401 the status mapping used to
 * expect; followed blindly, that lands on an HTML page whose 200
 * looks like success until JSON parsing explodes. So the mapping
 * works on the raw status + Location:
 *   401 / 429                       -> account
 *   3xx into a login path           -> account
 *   3xx away from the api host/path -> account (the login wall
 *                                      wears many URLs)
 *   2xx                             -> ok, EXCEPT when the caller's
 *     stack followed the login redirect anyway: then the final
 *     URL names a login page and it is 'account' after all.
 *   anything else                   -> error
 */
function igResponseVerdict(status, location, finalUrl) {
  const s = Number(status) || 0;
  if (s === 401 || s === 429) return 'account';
  if (s >= 300 && s < 400) {
    const loc = String(location || '');
    if (/login/i.test(loc)) return 'account';
    let away = true;
    try {
      const u = new URL(loc, 'https://i.instagram.com');
      away = u.hostname !== 'i.instagram.com' || !u.pathname.startsWith('/api/');
    } catch (_) { /* an unparseable Location is not an api answer */ }
    return away ? 'account' : 'error';
  }
  if (s >= 200 && s < 300) {
    const fin = String(finalUrl || '');
    if (fin && /login/i.test(fin) && !/^https:\/\/i\.instagram\.com\/api\//i.test(fin)) return 'account';
    return 'ok';
  }
  return 'error';
}

/** The header set for one api/v1 call (session optional). */
function igHeaders(session) {
  const h = {
    'X-IG-App-ID': IG_APP_ID,
    'User-Agent': IG_UA,
    Accept: 'application/json',
  };
  if (session && session.header) {
    h.Cookie = session.header;
    if (session.csrf) h['X-CSRFToken'] = session.csrf;
  }
  return h;
}

/**
 * curl argv for one api/v1 call: headers and body in a single
 * stream (-i), redirects never followed (the raw 302 IS the
 * signal), a 30 s cap. `proxy` is a curl proxy URL
 * (socks5h://127.0.0.1:<port> for the app tunnel, http://... for
 * an HTTP proxy) or empty for a direct connection. Headers come
 * from igHeaders, so the app id, UA and session cookie ride
 * along exactly as they did on the fetch path.
 */
function curlArgsFor(url, opts) {
  const o = opts || {};
  const args = ['-sS', '-i', '--max-redirs', '0', '--max-time', '30'];
  if (o.proxy) args.push('--proxy', String(o.proxy));
  const headers = igHeaders(o.session || null);
  for (const name of Object.keys(headers)) args.push('-H', `${name}: ${headers[name]}`);
  args.push(String(url));
  return args;
}

/**
 * Parse the stdout of a `curl -i` call (see curlArgsFor) into
 * { status, location, body, json }. Redirects are off, so there
 * is exactly one real header block - but interim 1xx blocks and
 * an HTTP proxy's CONNECT block ("HTTP/1.1 200 Connection
 * established") can precede it and are skipped. Empty or
 * unparseable output (a curl-level failure: DNS, connect,
 * timeout) yields status 0, which igResponseVerdict maps to a
 * plain error and the caller to the stock fallback.
 */
function parseCurlOutput(raw) {
  const out = { status: 0, location: '', body: '', json: null };
  let rest = String(raw || '');
  while (rest.startsWith('HTTP/')) {
    const end = /\r\n\r\n|\n\n/.exec(rest);
    if (!end) break;
    const head = rest.slice(0, end.index);
    const m = /^HTTP\/[\d.]+ (\d{3})\b([^\r\n]*)/.exec(head);
    if (!m) break;
    const status = Number(m[1]);
    const interim = (status >= 100 && status < 200)
      || /connection established/i.test(m[2] || '');
    rest = rest.slice(end.index + end[0].length);
    if (interim) continue;
    out.status = status;
    for (const line of head.split(/\r?\n/).slice(1)) {
      const hm = /^([^:]+):\s*(.*)$/.exec(line);
      if (hm && hm[1].trim().toLowerCase() === 'location' && !out.location) {
        out.location = hm[2].trim();
      }
    }
    out.body = rest;
    break;
  }
  if (out.body) {
    try { out.json = JSON.parse(out.body); } catch (_) { out.json = null; }
  }
  return out;
}

/** Largest image candidate of an api/v1 item (image_versions2). */
function bestImage(item) {
  const cands = (item && item.image_versions2 && item.image_versions2.candidates) || [];
  let best = null;
  for (const c of cands) {
    if (!c || !c.url) continue;
    if (!best || (c.width || 0) * (c.height || 0) > (best.width || 0) * (best.height || 0)) best = c;
  }
  return best ? { url: best.url, width: best.width || 0, height: best.height || 0 } : null;
}

/** Largest video version of an api/v1 item (video_versions). */
function bestVideo(item) {
  const vers = (item && item.video_versions) || [];
  let best = null;
  for (const v of vers) {
    if (!v || !v.url) continue;
    if (!best || (v.width || 0) * (v.height || 0) > (best.width || 0) * (best.height || 0)) best = v;
  }
  return best ? { url: best.url, width: best.width || 0, height: best.height || 0 } : null;
}

/**
 * Every usable version of an item, largest first (v6.1.5, round 5):
 * the pick-list used to offer only the largest candidate, so the
 * user could choose WHICH slide to download but never at which
 * size - a photo post's 1080px original or its 640px copy, a
 * video's 1080p or 640p rendition. `url` above stays the largest
 * (the default pick); `versions` carries the rest for the
 * per-item quality picker. Deduped by URL, sorted by pixels.
 */
function versionsOf(list) {
  const seen = new Set();
  const out = [];
  for (const v of (list || [])) {
    if (!v || !v.url || seen.has(v.url)) continue;
    seen.add(v.url);
    out.push({ url: v.url, width: v.width || 0, height: v.height || 0 });
  }
  out.sort((a, b) => (b.width * b.height) - (a.width * a.height));
  return out;
}

function shapeItem(item) {
  if (!item) return null;
  const img = bestImage(item);
  if (item.media_type === 2) {
    const vid = bestVideo(item);
    if (!vid) return null;
    return {
      kind: 'video', url: vid.url, thumb: img ? img.url : '',
      width: vid.width, height: vid.height,
      versions: versionsOf(item.video_versions),
    };
  }
  if (!img) return null;
  return {
    kind: 'image', url: img.url, thumb: img.url, width: img.width, height: img.height,
    versions: versionsOf(item.image_versions2 && item.image_versions2.candidates),
  };
}

/**
 * Shape a media/<id>/info/ response into the detail-page info
 * object: every item of a photo, video or carousel post (all
 * slides), each with its direct CDN URL. Null when the response
 * carries nothing downloadable.
 */
function parseMediaInfo(json, pageUrl) {
  const root = json && Array.isArray(json.items) ? json.items[0] : null;
  if (!root) return null;
  const slides = root.media_type === 8 && Array.isArray(root.carousel_media)
    ? root.carousel_media : [root];
  const items = slides.map(shapeItem).filter(Boolean);
  if (!items.length) return null;
  const caption = root.caption && typeof root.caption.text === 'string' ? root.caption.text : '';
  const first = bestImage(root);
  // A unix timestamp as the YYYYMMDD the detail card formats -
  // the same shape yt-dlp's upload_date arrives in.
  let uploadDate = '';
  const taken = Number(root.taken_at) || 0;
  if (taken) {
    const d = new Date(taken * 1000);
    if (!Number.isNaN(d.getTime())) {
      const p = (v) => String(v).padStart(2, '0');
      uploadDate = `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}`;
    }
  }
  return {
    type: 'ig',
    id: String(root.id || '').split('_')[0] || String(root.code || ''),
    code: String(root.code || ''),
    url: pageUrl,
    title: (caption.split('\n')[0] || '').slice(0, 140),
    uploader: (root.user && root.user.username) || '',
    description: caption,
    likes: Number(root.like_count) || 0,
    // F4 (round 25): views + comments - the api/v1 answer carries
    // view_count (reels/video) or play_count, and comment_count.
    // Logged-out answers usually carry null, so 0 here means
    // "not given" and the card hides the column (never a fake 0).
    views: Number(root.view_count) || Number(root.play_count) || 0,
    comments: Number(root.comment_count) || 0,
    uploadDate,
    duration: Number(root.video_duration) || 0,
    thumb: first ? first.url : (items[0] && items[0].thumb) || '',
    items,
  };
}

/** HD profile-picture URL from a web_profile_info response. */
function parseProfilePic(json) {
  const user = json && json.data && json.data.user;
  if (!user) return '';
  return String(user.profile_pic_url_hd || user.profile_pic_url || '');
}

/**
 * Build an api/v1 session from a cookie list, as read from the
 * in-app login window's session store (Electron cookie objects:
 * { name, value, domain }). Same return shape as
 * cookieHeaderFromText - { header, csrf } - and the same bar:
 * instagram.com cookies only, sessionid required. Pure: the main
 * process feeds it session.cookies.get() output (v4.2).
 */
function sessionFromCookies(list) {
  if (!Array.isArray(list)) return null;
  const pairs = [];
  let sessionid = '';
  let csrf = '';
  for (const c of list) {
    if (!c || !c.name || !c.value) continue;
    const domain = String(c.domain || '').replace(/^\./, '');
    if (domain && !/(^|\.)instagram\.com$/.test(domain)) continue;
    pairs.push(`${c.name}=${c.value}`);
    if (c.name === 'sessionid') sessionid = c.value;
    if (c.name === 'csrftoken') csrf = c.value;
  }
  if (!sessionid) return null;
  return { header: pairs.join('; '), csrf };
}

const igApi = {
  IG_APP_ID, IG_UA,
  shortcodeToMediaId, classifyIgUrl, isIgUrl,
  cookieHeaderFromText, sessionFromCookies, igHeaders, igResponseVerdict, parseMediaInfo, parseProfilePic,
  curlArgsFor, parseCurlOutput,
};
if (typeof module !== 'undefined' && module.exports) module.exports = igApi;
if (typeof window !== 'undefined') window.KamanIg = igApi;

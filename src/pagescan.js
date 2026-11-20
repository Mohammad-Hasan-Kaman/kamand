'use strict';
/**
 * KamanTube - web-page file scanner (v4.6, shared, pure).
 *
 * The IDM-style page grabber: the user gives the address of an
 * ordinary web page and the app lists every downloadable file the
 * page carries - videos, audio, streams and direct file links -
 * so any one of them, or all of them together, can be queued.
 *
 * This module is only the HTML reading: given a page's HTML text
 * and its URL it returns the de-duplicated file list. Fetching the
 * page lives in the main process; downloading the picks rides the
 * ordinary queue (media files and documents through the direct
 * file path at full speed, streams through yt-dlp).
 *
 * What counts, deliberately:
 *   - <video>/<audio>/<source> tags and their src (the page's own
 *     media - always in);
 *   - <a href> links whose target names a media or document file
 *     (a deliberate download link);
 *   - bare http(s) URLs anywhere in the markup that name such a
 *     file (players often keep their file in a script or a
 *     data-* attribute).
 * Plain <img> tags are NOT harvested - a page's thumbnails and
 * icons would bury the real files; an image only appears when it
 * is linked as a download like everything else. Even then, site
 * chrome (favicons, theme/pix assets, backdrop graphics) is
 * dropped: it is the page's furniture, not its content.
 */

const SCAN_VIDEO_EXTS = ['mp4', 'webm', 'mkv', 'mov', 'avi', 'm4v', 'ts'];
const SCAN_STREAM_EXTS = ['m3u8', 'mpd'];
const SCAN_AUDIO_EXTS = ['mp3', 'm4a', 'aac', 'ogg', 'opus', 'wav', 'flac'];
const SCAN_IMAGE_EXTS = ['jpg', 'jpeg', 'png', 'gif', 'webp'];

let scanFilesMod = null;
try { scanFilesMod = require('./files'); } catch (_) { /* renderer */ }
if (!scanFilesMod && typeof window !== 'undefined') scanFilesMod = window.KamanFiles;

function scanExtOf(url) {
  let path = '';
  try { path = new URL(String(url || '')).pathname; } catch (_) { return ''; }
  const name = path.split('/').pop() || '';
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

/** 'video' | 'stream' | 'audio' | 'image' | 'file' | null. */
function scanKindOf(url) {
  const ext = scanExtOf(url);
  if (!ext) return null;
  if (SCAN_VIDEO_EXTS.includes(ext)) return 'video';
  if (SCAN_STREAM_EXTS.includes(ext)) return 'stream';
  if (SCAN_AUDIO_EXTS.includes(ext)) return 'audio';
  if (SCAN_IMAGE_EXTS.includes(ext)) return 'image';
  if (scanFilesMod && scanFilesMod.FILE_EXTS.includes(ext)) return 'file';
  return null;
}

function scanNameOf(url) {
  try {
    const parts = new URL(String(url || '')).pathname.split('/').filter(Boolean);
    const raw = decodeURIComponent(parts[parts.length - 1] || '');
    return raw || 'download';
  } catch (_) { return 'download'; }
}

/**
 * Is this IMAGE a piece of the site's own furniture rather than
 * content? (v5.0.1) A logged-in course page parses like any
 * other page, and its theme graphics ride the same markup as
 * the course files: the owner's Ravin result list carried the
 * favicon, a theme logo and a modal backdrop next to the real
 * lecture videos. The rules stay deliberately narrow and
 * name/path-shaped - a favicon, Moodle's /pix/ and /theme/
 * asset trees, and the classic decorative filenames - so
 * course imagery (pluginfile.php uploads and friends) is never
 * touched. Only ever applied to items whose kind is 'image';
 * videos, audio, files and streams are not chrome by decree.
 */
function isChromeImage(url) {
  let path = '';
  try { path = new URL(String(url || '')).pathname; } catch (_) { return false; }
  const lower = path.toLowerCase();
  if (lower.includes('/pix/') || lower.includes('/theme/')) return true;
  let name = lower.split('/').pop() || '';
  try { name = decodeURIComponent(name); } catch (_) { /* keep the raw segment */ }
  if (name.startsWith('favicon')) return true;
  return /background|modal|spacer|blank/.test(name);
}

/**
 * The VISIBLE text of an anchor: markup stripped, entities
 * decoded, whitespace collapsed, capped at ~80 characters.
 * Screen-reader-only spans (Moodle marks them class
 * "accesshide" - "File", "URL" and friends trail every
 * activity name for assistive tech) are not visible text and
 * are cut first, so an activity keeps the name its readers
 * actually see.
 */
function cleanAnchorText(innerHtml) {
  let t = String(innerHtml || '');
  t = t.replace(/<[^>]*\baccesshide\b[^>]*>[\s\S]*?<\/[a-z]+>/gi, ' ');
  t = t.replace(/<[^>]+>/g, ' ');
  t = t.replace(/&#(\d+);/g, (m, n) => {
    try { return String.fromCodePoint(Number(n)); } catch (_) { return ' '; }
  });
  t = t.replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&');
  return t.replace(/\s+/g, ' ').trim().slice(0, 80);
}

/** Anchor texts that name nothing: empty, the script's own
 * name, the classic placeholder, or the address itself. */
function isGenericAnchor(text) {
  const t = String(text || '').trim();
  if (!t) return true;
  if (/^view\.php$/i.test(t)) return true;
  if (/^click here$/i.test(t)) return true;
  if (/^https?:\/\//i.test(t) || t.includes('://')) return true;
  return false;
}

/** A link target shaped like a platform activity page: the
 * file hides behind a script, so the address names nothing. */
function isActivityUrl(url) {
  let path = '';
  try { path = new URL(String(url || '')).pathname; } catch (_) { return false; }
  return /\/view\.php$/i.test(path) || /\/mod\/[^/]+\/view\.php$/i.test(path);
}

/** A derived display name that is just a bare script name
 * ("view.php" and its cousins) - six identical rows of it in
 * the owner's Ravin list named nothing at all. */
function isBareScriptName(name) {
  return /^[a-z0-9_-]+\.(?:php|aspx?|jsp|cfm)$/i.test(String(name || '').trim());
}

/**
 * Name an item by its link's anchor text when the address
 * itself names nothing (v5.0.1): the item's URL is an activity
 * /view.php-style target, or its derived name is a bare script
 * name. The anchor is the one human-chosen label the page
 * offers - a Moodle section page calls the activity "Lab 8"
 * while every address behind it is the same view.php. Generic
 * anchors ("click here", the address itself) and ordinary
 * items keep the name they already have: a real filename is a
 * better label than any link text.
 */
function anchorNameFor(url, name, anchorText) {
  const clean = cleanAnchorText(anchorText);
  if (!clean || isGenericAnchor(clean)) return name;
  if (isActivityUrl(url) || isBareScriptName(name)) return clean;
  return name;
}

function scanResolve(raw, pageUrl) {
  const v = String(raw || '').trim().replace(/&amp;/gi, '&');
  if (!v || /^(data:|javascript:|blob:|#)/i.test(v)) return '';
  try {
    const u = new URL(v, pageUrl);
    if (!/^https?:$/.test(u.protocol)) return '';
    u.hash = '';
    return u.toString();
  } catch (_) { return ''; }
}

/**
 * Parse a page's HTML into its downloadable files.
 * Returns { title, items: [{ url, name, kind, ext }] } in page
 * order, de-duplicated by URL, capped at 500 entries (a page
 * beyond that is a listing the playlist flow owns, not a grab).
 */
function parsePageFiles(html, pageUrl) {
  const text = String(html || '');
  const titleM = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(text);
  const title = titleM
    ? titleM[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim().slice(0, 160)
    : '';
  // Anchor texts by resolved address, gathered first: an item
  // whose address names nothing (an activity view.php, a bare
  // script name) is labelled by the text of a link pointing at
  // it. The first usable text wins; a generic one ("click
  // here") yields to a later, better label for the same file.
  const anchorTextByUrl = new Map();
  for (const m of text.matchAll(/<a\b[^>]*?\bhref\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a\s*>/gi)) {
    const url = scanResolve(m[1], pageUrl);
    if (!url) continue;
    const clean = cleanAnchorText(m[2]);
    if (!clean) continue;
    const prev = anchorTextByUrl.get(url);
    if (prev === undefined || (isGenericAnchor(prev) && !isGenericAnchor(clean))) {
      anchorTextByUrl.set(url, clean);
    }
  }

  const seen = new Set();
  const items = [];
  const add = (raw) => {
    const url = scanResolve(raw, pageUrl);
    if (!url || seen.has(url)) return;
    const kind = scanKindOf(url);
    if (!kind) return;
    // Site chrome is not a result (v5.0.1): the favicon and
    // the theme's backdrop graphics are images too, and a
    // course list that carries them buries the real files.
    if (kind === 'image' && isChromeImage(url)) return;
    seen.add(url);
    const name = anchorNameFor(url, scanNameOf(url), anchorTextByUrl.get(url) || '');
    items.push({ url, name, kind, ext: scanExtOf(url) });
  };

  // 1) Media tags first - the page's own videos and audio, in the
  //    order the page presents them.
  for (const m of text.matchAll(/<(?:video|audio|source)\b[^>]*?\bsrc\s*=\s*["']([^"']+)["']/gi)) add(m[1]);
  // 2) Download links: anchors (and <link> media preloads) whose
  //    target names a file.
  for (const m of text.matchAll(/<a\b[^>]*?\bhref\s*=\s*["']([^"']+)["']/gi)) add(m[1]);
  // 3) Bare file URLs anywhere else in the markup (scripts, JSON,
  //    data-* attributes) - players hide their file there.
  for (const m of text.matchAll(/https?:\/\/[^\s"'<>()\[\]{}]+/gi)) {
    add(m[0].replace(/[.,;:!?]+$/, ''));
    if (items.length >= 500) break;
  }
  return { title, items: items.slice(0, 500) };
}

/**
 * Links worth FOLLOWING one level (v4.8): course platforms (the
 * owner's report was a Moodle section page) never link to files
 * directly - a section page links to an activity page
 * (/mod/resource/view.php?id=...) and only that page names or
 * redirects to the real file (pluginfile.php/...). Returns the
 * de-duplicated absolute URLs, same host only, capped at 12 -
 * each as { url, text }, where text is the link's visible
 * anchor text (v5.0.1): when the followed page yields a file
 * whose own address names nothing (the file served AT the
 * view.php address), the anchor is the only human label it
 * has, and the caller names the item by it.
 */
const FOLLOW_PATHS = [
  /\/mod\/resource\/view\.php$/i,
  /\/mod\/folder\/view\.php$/i,
];
function parseFollowLinks(html, pageUrl) {
  const text = String(html || '');
  let host = '';
  try { host = new URL(String(pageUrl || '')).host; } catch (_) { return []; }
  const seen = new Set();
  const out = [];
  for (const m of text.matchAll(/<a\b[^>]*?\bhref\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a\s*>/gi)) {
    const url = scanResolve(m[1], pageUrl);
    if (!url || seen.has(url)) continue;
    let u;
    try { u = new URL(url); } catch (_) { continue; }
    if (u.host !== host) continue;
    if (!FOLLOW_PATHS.some((re) => re.test(u.pathname))) continue;
    seen.add(url);
    out.push({ url, text: cleanAnchorText(m[2]) });
    if (out.length >= 12) break;
  }
  return out;
}

/**
 * Is this URL a Moodle activity page itself - /mod/<name>/
 * view.php - rather than a page that LISTS activities?
 * (v5.0.1) The follow expansion above exists for listing
 * pages: a course page or a folder page names no file of its
 * own, so the scan steps one level into the activities it
 * links to. An activity page is the opposite shape - a
 * destination, not a listing - yet Moodle still fills it with
 * links to every SIBLING activity (the activity-navigation
 * and jump-to menus), all of them follow-shaped. Following
 * them drags the whole course into one leaf's scan: the
 * owner's single Lab page came back with six challenges that
 * live on other pages. So a scan that LANDS on an activity
 * page skips the follow entirely and reports only what the
 * page itself holds. The folder activity is the exception
 * that proves the rule: a folder page IS a listing (it exists
 * to point at the files inside it), so it keeps the follow.
 * Invalid input is simply not a leaf page.
 */
function isLeafActivityPage(url) {
  let u;
  try { u = new URL(String(url || '')); } catch (_) { return false; }
  const m = /\/mod\/([a-z0-9_-]+)\/view\.php$/i.exec(u.pathname);
  if (!m) return false;
  return m[1].toLowerCase() !== 'folder';
}

/**
 * Does the page link to a login page of its own site? (v5.0)
 * Some sites - an academy front page is the shape that bit us -
 * carry no files and no login form themselves; they only LINK to
 * their login page. A scan that finds nothing on such a page
 * should offer the in-app login, not claim the page holds no
 * downloadable files. Same-host links only, and the path must
 * name a login/sign-in/auth page the way the final-URL check in
 * the main process already spells it.
 */
function hasLoginLink(html, pageUrl) {
  const text = String(html || '');
  let host = '';
  try { host = new URL(String(pageUrl || '')).host; } catch (_) { return false; }
  if (!host) return false;
  for (const m of text.matchAll(/<a\b[^>]*?\bhref\s*=\s*["']([^"']+)["']/gi)) {
    const url = scanResolve(m[1], pageUrl);
    if (!url) continue;
    let u;
    try { u = new URL(url); } catch (_) { continue; }
    if (u.host !== host) continue;
    if (/\/login|\/signin|\/auth\b/i.test(u.pathname)) return true;
  }
  return false;
}

/**
 * Is this HTML a protection interstitial rather than the real
 * page? (v5.0.1) Shields like ArvanCloud answer the first load
 * with a "Transferring to the website…" shell - HTTP 200, no
 * files, no login form - whose own script navigates on to the
 * real page a moment later. A scan that reads the shell reports
 * "no files here" and never offers the login, which is exactly
 * the owner's Ravin failure. Two shapes count:
 *   - shield assets (/cdn-cgi/) together with transfer/waiting
 *     wording, or waiting wording on a nearly empty page;
 *   - a near-empty JS-redirect shell (a script or meta refresh
 *     does the navigating, there is almost nothing to read).
 * A page carrying a password field is a real page by definition
 * here - the login offer keys off it - and ordinary content is
 * far too wordy for either shape, so a normal page that merely
 * loads a /cdn-cgi/ helper script (Cloudflare's email decoder
 * rides on countless real pages) stays negative.
 *
 * Deliberately SELF-CONTAINED - literals and the parameter
 * only: the main process stringifies this function and runs it
 * inside the scanned page as its cheap transfer probe.
 */
function isTransferPage(html) {
  const text = String(html || '');
  if (!text) return false;
  if (/type\s*=\s*["']password["']/i.test(text)) return false;
  const visible = text
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const hasShieldAssets = /\/cdn-cgi\//i.test(text);
  // The transfer phrase is specific enough to trust on its own
  // when shield assets ride along.
  if (hasShieldAssets
    && /transferring to the website|در حال انتقال/i.test(text)) return true;
  // Generic waiting wording needs the page to be nearly empty
  // too - real articles say "please wait" in passing.
  const waiting = /please wait|just a moment|لطفاً? صبر کنید|منتظر بمانید|در حال بررسی/i.test(text);
  if (hasShieldAssets && waiting && visible.length < 400) return true;
  // A redirect shell: navigation is scripted, content is not
  // there yet (or never will be, on this document).
  const jsRedirect = /location\.(href|replace|assign)|window\.location|<meta[^>]+http-equiv\s*=\s*["']?refresh/i.test(text);
  if (jsRedirect && visible.length < 200) return true;
  return false;
}

/**
 * Decide what a finished scan attempt means (v5.0.1): the item
 * list to show, and whether the page is really a login gate
 * whose offer should replace the list. The main process feeds
 * in every login signal it collected - a login-shaped final
 * path, a password field seen in the rendered page or in the
 * raw HTML, a same-host link to the login page.
 *
 * The defect this settles: a login page is still a page, and
 * its chrome parses like content - the Ravin login page yielded
 * exactly one item, its logo image. With an item on the list
 * the renderer's login offer (which needs an empty list) never
 * fired, so the user got a results list holding a logo instead
 * of the "log in on the site" button. Rule: on a login page,
 * images alone are page decoration, not content - unless a
 * real item (video, audio, file, stream) rides along, the
 * login offer wins and the images are dropped. A page with a
 * real item always keeps its list, login signals or not.
 */
function scanOutcome(signals) {
  const s = signals || {};
  const items = Array.isArray(s.items) ? s.items : [];
  const loginPage = !!(s.loginPath || s.hasPassword || s.htmlHasPassword || s.hasLoginLink);
  const hasRealItem = items.some((i) => i && i.kind !== 'image');
  if (loginPage && !hasRealItem) return { items: [], needsLogin: true };
  return { items, needsLogin: false };
}

/**
 * Normalize what the user typed as "the site I sign in on"
 * (v5.0.1) into a URL the login window can open: a bare host
 * (lms.example.com) gains an https:// scheme, a full address
 * is kept as typed, and anything that is not an http(s) URL
 * at the end of it comes back as '' - the caller then simply
 * does not open a window. Deliberately lenient about paths:
 * a sign-in page address pasted whole is as welcome as a
 * bare host name.
 */
function normalizeSignInUrl(raw) {
  let v = String(raw || '').trim();
  if (!v) return '';
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(v)) v = 'https://' + v;
  try {
    const u = new URL(v);
    if (!/^https?:$/.test(u.protocol)) return '';
    return u.toString();
  } catch (_) { return ''; }
}

/**
 * One login-watch probe's verdict (v5.0.1): does this page, as
 * the watch just found it, count as "signed in"? The watch in
 * the main process collects the raw signals (a password field
 * on screen, a login-shaped path, a transfer shell) and this
 * pure rule decides - the same rule the watch has always run,
 * plus the arrival gate a cross-host sign-in needs:
 *
 *   - a form on screen is not a sign-in, and a form never
 *     seen proves nothing either (a transfer shell or a
 *     landing redirect sits in front of the real form);
 *   - a login-shaped path or a transfer page never counts;
 *   - when the form lived on the SCANNED host itself
 *     (formHost === targetHost), any other settled page
 *     counts - the historical rule, unchanged;
 *   - when the form lived on ANOTHER host (the account sits
 *     on a sibling site and that site hands the user back),
 *     a page only counts once the window is BACK on the
 *     scanned host: the sibling site's own signed-in pages
 *     would otherwise close the window before the handoff
 *     lands and the scanned site sets its session cookie.
 *
 * Hosts compare as bare hostnames, case-insensitively; an
 * unknown target host disables the gate (the same-host rule
 * then governs, as before this rule existed).
 */
function loginVerdict(v) {
  const s = v || {};
  if (s.hasPassword) return false;
  if (!s.formHost) return false;
  if (s.isLoginPath) return false;
  if (s.isTransfer) return false;
  const currentHost = String(s.currentHost || '').toLowerCase();
  const targetHost = String(s.targetHost || '').toLowerCase();
  const formHost = String(s.formHost).toLowerCase();
  if (targetHost && formHost !== targetHost && currentHost !== targetHost) return false;
  return true;
}

const pageScanApi = {
  SCAN_VIDEO_EXTS, SCAN_STREAM_EXTS, SCAN_AUDIO_EXTS, SCAN_IMAGE_EXTS,
  scanKindOf, scanExtOf, scanNameOf, parsePageFiles, parseFollowLinks,
  hasLoginLink, isTransferPage, scanOutcome,
  isChromeImage, cleanAnchorText, isGenericAnchor, anchorNameFor,
  normalizeSignInUrl, loginVerdict, isLeafActivityPage,
};
if (typeof module !== 'undefined' && module.exports) module.exports = pageScanApi;
if (typeof window !== 'undefined') window.KamanPageScan = pageScanApi;

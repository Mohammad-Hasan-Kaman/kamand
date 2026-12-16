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
  let search = '';
  try { const u = new URL(String(url || '')); path = u.pathname; search = u.search; } catch (_) { return ''; }
  // 6.2.36: arXiv's PDF link carries no extension
  // (arxiv.org/pdf/1706.03762), so the scan found only page
  // images next to a login link and offered a login for a
  // public paper (measured live 2026-12-16).
  try {
    const u0 = new URL(String(url || ''));
    if (/(^|\.)arxiv\.org$/i.test(u0.hostname) && /^\/pdf\//i.test(u0.pathname)) return 'pdf';
  } catch (_) { /* fall through */ }
  let name = path.split('/').pop() || '';
  // An encoded dot (lec%2Emp4) hides the extension from the raw
  // segment (v5.0.4, team review): decode before looking for it.
  try { name = decodeURIComponent(name); } catch (_) { /* keep raw */ }
  const dot = name.lastIndexOf('.');
  const pathExt = dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
  // A real file extension on the path wins. A SCRIPT extension
  // (php/asp/jsp/...) names the endpoint, not the file - those
  // endpoints name the file in the query instead
  // (getfile.php?id=42&file=lec1.mp4, the standard shape of LMS
  // and portal download endpoints).
  if (pathExt && !/^(?:php|aspx?|jsp|cfm|pl|py|rb)$/.test(pathExt)) return pathExt;
  if (search) {
    try {
      const q = new URLSearchParams(search);
      for (const key of ['file', 'filename', 'name']) {
        const v = q.get(key);
        if (!v) continue;
        const base = String(v).split('/').pop() || '';
        const d = base.lastIndexOf('.');
        if (d > 0) return base.slice(d + 1).toLowerCase();
      }
    } catch (_) { /* no usable query name */ }
  }
  return '';
}

/** 'video' | 'stream' | 'audio' | 'image' | 'file' | null. */
function scanKindOf(url) {
  const ext = scanExtOf(url);
  if (ext) {
    if (SCAN_VIDEO_EXTS.includes(ext)) return 'video';
    if (SCAN_STREAM_EXTS.includes(ext)) return 'stream';
    if (SCAN_AUDIO_EXTS.includes(ext)) return 'audio';
    if (SCAN_IMAGE_EXTS.includes(ext)) return 'image';
    if (scanFilesMod && scanFilesMod.FILE_EXTS.includes(ext)) return 'file';
  }
  // A Moodle pluginfile address is a file by construction
  // (v6.0.0): pluginfile.php serves stored files and nothing
  // else, so a link to it IS a downloadable file whatever its
  // name - a lab folder's captures, disk images and logs
  // (.pcap, .ova, .log, ...) carry extensions no list carries,
  // and the old rule silently dropped every one of them: the
  // owner's Laboratory folder showed 8 of its 22 files, exactly
  // the ones whose extensions happened to be listed. Known
  // media extensions above still win their proper kind; this
  // only rescues the otherwise-unclassifiable pluginfile name.
  let path = '';
  try { path = new URL(String(url || '')).pathname; } catch (_) { return null; }
  // v6.1.0: the segment only has to END in pluginfile.php - the
  // token and web-service variants (tokenpluginfile.php,
  // webservice/pluginfile.php) serve the same stored files and
  // the plain pattern missed them, so an unlisted extension on
  // one of those routes was dropped exactly like the v6 bug.
  if (/(^|\/)[a-z0-9_-]*pluginfile\.php\//i.test(path)) return 'file';
  return null;
}

function scanNameOf(url) {
  try {
    const u = new URL(String(url || ''));
    const parts = u.pathname.split('/').filter(Boolean);
    const raw = decodeURIComponent(parts[parts.length - 1] || '');
    // A decoded segment can carry separators of its own
    // (%2e%2e%2fsecret.mp4 decodes to ../secret.mp4): a display
    // name never contains a path (v5.0.3, fuzz finding).
    const name = raw.replace(/[\\/]+/g, '_');
    if (name && name !== '.' && name !== '..') {
      // A script endpoint's own name says nothing (getfile.php);
      // when the query names the file, that name wins (v5.0.4).
      if (isBareScriptName(name)) {
        for (const key of ['file', 'filename', 'name']) {
          const v = u.searchParams.get(key);
          if (v) {
            const base = decodeURIComponent(String(v).split('/').pop() || '').replace(/[\\/]+/g, '_');
            if (base && base !== '.' && base !== '..') return base;
          }
        }
      }
      return name;
    }
    return 'download';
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
 * The never-content names (v5.0.4, team review): a favicon, a
 * spacer, a blank - no page offers those as downloads, so they
 * are filtered even when a link points at them. The weaker
 * chrome signals in isChromeImage (asset-tree paths, the
 * background/modal words) only filter images the page merely
 * embeds: a LINKED image under /theme/ or named modal-… can
 * be a real handout, and silently dropping content is worse
 * than listing some furniture.
 */
function isChromeName(url) {
  let name = '';
  try { name = new URL(String(url || '')).pathname.split('/').pop() || ''; } catch (_) { return false; }
  try { name = decodeURIComponent(name); } catch (_) { /* keep raw */ }
  name = name.toLowerCase();
  return name.startsWith('favicon') || /spacer|blank/.test(name);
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
    // Embedded credentials never ride along (v5.0.3, fuzz
    // finding): a page URL or link carrying user:pass@ would
    // otherwise leak them into result lists, download jobs and
    // logs. The app's own sign-in flow owns authentication.
    u.username = '';
    u.password = '';
    return u.toString();
  } catch (_) { return ''; }
}

/**
 * Parse a page's HTML into its downloadable files.
 * Returns { title, items: [{ url, name, kind, ext }] } in page
 * order, de-duplicated by URL, capped at 500 entries (a page
 * beyond that is a listing the playlist flow owns, not a grab).
 *
 * A Moodle folder tree needs no expansion for this parse: the
 * folder renderer writes the whole tree - subfolders included -
 * as nested lists of plain pluginfile links in the page HTML,
 * collapsed branches and all; the tree script only restyles it.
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
  const add = (raw, viaAnchor) => {
    const url = scanResolve(raw, pageUrl);
    if (!url || seen.has(url)) return;
    const kind = scanKindOf(url);
    if (!kind) return;
    // Site chrome is not a result (v5.0.1): the favicon and
    // the theme's backdrop graphics are images too, and a
    // course list that carries them buries the real files.
    // v5.0.4 (team review): never-content names filter always;
    // the weaker path/word signals filter only images the page
    // merely embeds - a linked image can be a real handout
    // (a worksheet under /theme/, a modal-verbs.png), and a
    // silent drop of content is worse than some noise.
    if (kind === 'image' && isChromeName(url)) return;
    if (kind === 'image' && !viaAnchor && isChromeImage(url)) return;
    seen.add(url);
    const name = anchorNameFor(url, scanNameOf(url), anchorTextByUrl.get(url) || '');
    items.push({ url, name, kind, ext: scanExtOf(url) });
  };

  // 0) LinkedIn post media (6.2.18): the player's renditions live
  //    in data-sources (dms.licdn.com mp4 URLs with no file
  //    extension for scanKindOf to read) and an image post's photo
  //    only in og:image (a feedshare picture, likewise
  //    extensionless) - the sweep below missed both, so a scan of
  //    the owner's post listed only an emoji-picker JSON. The
  //    best rendition and the feedshare photo join first, with
  //    their kind stated outright.
  const addForced = (raw, kind, ext) => {
    const url = scanResolve(String(raw || '').replace(/&amp;/g, '&'), pageUrl);
    if (!url || seen.has(url)) return;
    seen.add(url);
    items.push({ url, name: scanNameOf(url), kind, ext });
  };
  if (/linkedin\.com/i.test(pageUrl || '')) {
    // 6.2.19: og:image names THIS post's kind - a videocover
    // poster is a video post, a feedshare photo an image post.
    // A signed-in page also carries other posts' players, so
    // the two kinds are exclusive here: listing both (or the
    // stray video of an image post) was the mis-detection.
    const ogImg = /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i.exec(text)
      || /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i.exec(text);
    const ogImage = ogImg ? ogImg[1] : '';
    const ogSaysVideo = /videocover/i.test(ogImage)
      || /<meta[^>]+property=["']og:video(?::url)?["']/i.test(text);
    const ogSaysImage = !ogSaysVideo
      && /media\.licdn\.com\/dms\/image\//i.test(ogImage)
      && /feedshare|image-shrink|article-cover|document|carousel/i.test(ogImage)
      && !/profile-displayphoto|company-logo|ghost|background/i.test(ogImage);
    if (!ogSaysImage) {
      // Only the first data-sources block is this post's player.
      const renditions = [];
      const firstBlock = /data-sources=["']([^"']+)["']/i.exec(text);
      if (firstBlock) {
        try {
          const list = JSON.parse(firstBlock[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
          for (const e of Array.isArray(list) ? list : []) {
            if (e && e.src) {
              const h = /mp4-(\d{3,4})p/i.exec(e.src);
              renditions.push({ src: e.src, height: h ? Number(h[1]) : 0 });
            }
          }
        } catch (_) { /* a malformed block proves nothing */ }
      }
      renditions.sort((a, b) => b.height - a.height);
      if (renditions.length) addForced(renditions[0].src, 'video', 'mp4');
    }
    if (ogSaysImage) addForced(ogImage, 'image', 'jpg');
  }

  // 1) Media tags first - the page's own videos and audio, in the
  //    order the page presents them.
  for (const m of text.matchAll(/<(?:video|audio|source)\b[^>]*?\bsrc\s*=\s*["']([^"']+)["']/gi)) add(m[1]);
  // 2) Download links: anchors (and <link> media preloads) whose
  //    target names a file.
  for (const m of text.matchAll(/<a\b[^>]*?\bhref\s*=\s*["']([^"']+)["']/gi)) add(m[1], true);
  // 3) Bare file URLs anywhere else in the markup (scripts, JSON,
  //    data-* attributes) - players hide their file there.
  //    Preparations (v5.0.4, team review): player configs
  //    JSON-escape their slashes ("https:\/\/cdn\/lec1.mp4"),
  //    which the sweep's character class cannot cross, so the
  //    text is unescaped first; and <img> tags are cut - plain
  //    img sources are not harvested by design, yet the sweep
  //    used to catch their absolute URLs anyway.
  const sweepText = text.replace(/<img\b[^>]*>/gi, '').replace(/\\\//g, '/');
  for (const m of sweepText.matchAll(/https?:\/\/[^\s"'<>()\[\]{}]+/gi)) {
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
 * de-duplicated absolute URLs, same host only, capped at 40 -
 * each as { url, text }, where text is the link's visible
 * anchor text (v5.0.1): when the followed page yields a file
 * whose own address names nothing (the file served AT the
 * view.php address), the anchor is the only human label it
 * has, and the caller names the item by it.
 *
 * The cap was 12 here and the caller sliced it to 8 (v6.0.0):
 * a section holding 22 downloadable files showed exactly 8 -
 * the cap, not the page, decided the result. 40 covers a real
 * section with room to spare; the caller's attempt budget
 * still bounds the total time. Followed types are the ones
 * that can carry files: resource and folder by definition,
 * page (its content embeds files) and assign (its intro
 * carries attachments). A url activity is NOT followed: it
 * redirects off the page - often off the site - and whatever
 * it points at is a page of its own to scan directly.
 */
const FOLLOW_PATHS = [
  /\/mod\/resource\/view\.php$/i,
  /\/mod\/folder\/view\.php$/i,
  /\/mod\/page\/view\.php$/i,
  /\/mod\/assign\/view\.php$/i,
];
function parseFollowLinks(html, pageUrl) {
  const text = String(html || '');
  const seen = new Set();
  const out = [];
  for (const m of text.matchAll(/<a\b[^>]*?\bhref\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a\s*>/gi)) {
    const url = scanResolve(m[1], pageUrl);
    if (!url || seen.has(url)) continue;
    let u;
    try { u = new URL(url); } catch (_) { continue; }
    // v6.1.0: no same-host restriction. A course page can link
    // activities served by a sibling host (the academy runs two
    // Moodles and its pages cross-link them), and the old rule
    // silently dropped every one of those activities - and the
    // files behind them - from the scan. The caller checks each
    // link against the built-in filter before fetching it, and
    // the address a fetch lands on is checked again afterwards,
    // so widening the net here opens no side door.
    if (!FOLLOW_PATHS.some((re) => re.test(u.pathname))) continue;
    seen.add(url);
    out.push({ url, text: cleanAnchorText(m[2]) });
    if (out.length >= 80) break;
  }
  return out;
}

/**
 * Merge the follow results into a listing page's own items
 * (v6.0.0, extracted from the main process so the composition
 * is testable): each followed activity either redirected to a
 * file (the address itself is the item) or answered HTML whose
 * files join the list. De-duplicated by URL against everything
 * already listed; an item whose address names nothing takes
 * the activity link's anchor text as its name. followResults
 * entries: { finalUrl, isHtml, html, linkText } - the caller
 * fetches, checks the blocklist and drops failures before
 * they ever reach this merge.
 */
const RESOURCE_VIEW_PATH = /\/mod\/resource\/view\.php$/i;

function mergeFollowItems(baseItems, followResults) {
  const items = (baseItems || []).slice();
  const seen = new Set(items.map((i) => i.url));
  for (const r of followResults || []) {
    if (!r || !r.finalUrl) continue;
    if (r.isHtml) {
      const found = parsePageFiles(r.html || '', r.finalUrl).items;
      for (const it of found) {
        if (!seen.has(it.url)) {
          seen.add(it.url);
          it.name = anchorNameFor(it.url, it.name, r.linkText || '');
          items.push(it);
        }
      }
      // v6.1.0: a followed RESOURCE whose page names no file is
      // still a file - a resource activity is one stored file by
      // definition, and its view page can hide that file behind
      // script the parser cannot see into. The activity itself
      // joins the list under its link name; downloading it
      // through the session follows the same redirect the
      // browser would, to the real file. (Folder, page and
      // assign activities get no such fallback: their view page
      // downloaded as a "file" would be an HTML document, not
      // content.)
      let linkPath = '';
      try { linkPath = new URL(r.linkUrl || '').pathname; } catch (_) { linkPath = ''; }
      if (!found.length && r.linkUrl && RESOURCE_VIEW_PATH.test(linkPath) && !seen.has(r.linkUrl)) {
        seen.add(r.linkUrl);
        const name = anchorNameFor(r.linkUrl, scanNameOf(r.linkUrl), r.linkText || '');
        const dot = /\.([a-z0-9]{2,5})$/i.exec(name || '');
        items.push({ url: r.linkUrl, name, kind: 'file', ext: dot ? dot[1].toLowerCase() : '' });
      }
    } else if (!seen.has(r.finalUrl)) {
      seen.add(r.finalUrl);
      items.push({
        url: r.finalUrl,
        name: anchorNameFor(r.finalUrl, scanNameOf(r.finalUrl), r.linkText || ''),
        kind: scanKindOf(r.finalUrl) || 'file',
        ext: scanExtOf(r.finalUrl),
      });
    }
  }
  return items;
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
 * Where the in-app login window opens for a target URL (round 19,
 * item 15): the target page itself, or a learned sign-in host's
 * root - except Vimeo, whose sign-in lives at /log_in. The
 * detail page's "Log in on the site" button opened the video
 * page itself (https://vimeo.com/76979871), not a sign-in page,
 * so the button's label promised a login page it never opened.
 * The window still watches the target URL's host for the
 * sign-in's arrival, so opening the real login page changes
 * nothing about the watch - only where the window starts.
 */
function scanLoginOpenUrl(url, learnedHosts) {
  let host = '';
  try { host = new URL(String(url || '')).hostname.toLowerCase(); } catch (_) { return String(url || ''); }
  if (host === 'vimeo.com' || host === 'www.vimeo.com') return 'https://vimeo.com/log_in';
  // LinkedIn (6.2.15): the login offer used to open the pasted
  // link itself - for an lnkd.in short link that IS the 403
  // wall ("Your client does not have permission to get URL
  // /p/..."), so the sign-in window showed Forbidden instead
  // of a form. The real login page answers 200 (verified
  // 2026-12-14); open it for linkedin.com and lnkd.in alike.
  if (host === 'lnkd.in' || host === 'linkedin.com' || host.endsWith('.linkedin.com')) return 'https://www.linkedin.com/login';
  const learned = learnedHosts && learnedHosts[host];
  return learned ? 'https://' + learned + '/' : String(url || '');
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
    // Round 13: Vimeo's sign-in lives at /log_in (with an
    // underscore), not /login - the old pattern missed the header
    // "Log in" link on every Vimeo page, so a Vimeo scan never
    // offered the in-app login.
    if (/\/(login|log_in|signin|auth)\b/i.test(u.pathname)) return true;
  }
  return false;
}

/**
 * Does this failure mean "sign in first"? (round 13) The engine
 * and the fetch path report a login wall in several wordings -
 * yt-dlp's "The web client only works when logged-in" (Vimeo),
 * "Account authentication is required" (Reddit), the generic
 * "login required" / "sign in" / "cookies" refusals - and the
 * caller offers the in-app login window instead of a bare
 * failure. The bot wall is NOT one: "Sign in to confirm you're
 * not a bot" is a challenge, not an account the user can sign
 * into, so it never earns the login button.
 *
 * Round 25, item R25-1: Reddit also walls an anonymous fetch
 * with a bare HTTP 403 ("HTTP Error 403: Blocked") - no login
 * words in it, so it matched nothing above and the login offer
 * never appeared. A 403 on a Reddit page counts too: the in-app
 * login is the way in. The URL (second arg) is the gate, so
 * another host's 403 stays a plain failure; the message's own
 * "[Reddit]" tag covers callers that pass no URL (a passed
 * non-Reddit URL wins over the tag). The bot-wall guard above
 * still wins first.
 */
function isLoginRequiredError(raw, url) {
  const m = String(raw || '');
  // LinkedIn (6.2.17): the main process tags a refusal that
  // arrived while the scan session already held the auth
  // cookie. The user IS signed in - offering the login window
  // again is the exact bug he reported twice, so this tag
  // never earns the login offer.
  if (/linkedin-login-needed/.test(m)) return true;
  if (/linkedin-signed-in-refused/.test(m)) return false;
  if (/Sign in to confirm|not a bot/i.test(m)) return false;
  if (/only works when logged-in|account authentication is required|login required|sign in|cookies/i.test(m)) return true;
  if (/HTTP Error 403\b|HTTP 403\b/i.test(m)
    && (/reddit\.com|redd\.it/i.test(String(url || ''))
      // No URL passed: the message's own "[Reddit]" tag gates.
      || (!url && /\[Reddit\]|reddit\.com|redd\.it/i.test(m)))) return true;
  // LinkedIn (6.2.14): a bare 403 on a linkedin.com / lnkd.in
  // link is its anonymous wall - the in-app login is the way
  // in, same as Reddit above. URL-gated the same way.
  if (/HTTP Error 403\b|HTTP 403\b/i.test(m)
    && /linkedin\.com|lnkd\.in/i.test(String(url || ''))) return true;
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
    && /transferring to the website|در حال انتقال|redirecting|در حال هدایت/i.test(text)) return true;
  // A shield without /cdn-cgi/ assets (another CDN's interstitial,
  // a custom "you are being transferred" page): the specific
  // transfer phrase on a nearly-empty page is the same signal
  // (v5.0.4, team review - the old rule missed every non-Arvan
  // shield and scanned the shell as an empty page).
  if (visible.length < 400
    && /transferring to the website|در حال انتقال|you are being redirected/i.test(text)) return true;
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
 * The web-file download retry plan (v6.0.0, the owner's 2 GB
 * rule): a session download that loses its connection mid-file
 * must resume, not restart and not die - and it must keep
 * resuming, because a very large file on a flaky connection
 * can be cut many times before it lands. There is therefore
 * NO attempt cap for network-class failures: runResumable
 * below loops with a growing pause (capped at 30 s) until the
 * attempt succeeds, the failure proves permanent
 * (webFileShouldRetry says no), or the user cancels (the
 * caller's signal aborts). Every attempt after the first asks
 * the server for only the missing tail - a Range request from
 * the bytes the .part already holds.
 */
function webFileRetryDelayMs(retry) {
  const table = [1500, 4000, 9000, 20000];
  const d = table[Math.max(0, (retry || 1) - 1)];
  return d === undefined ? 30000 : d;
}

/**
 * Is this web-file failure worth another resume? Permanent
 * HTTP answers (404/410 gone, 401 refused) and the built-in
 * filter end the download at once; transient statuses
 * (408/429/5xx) and every network-class failure (a cut, a
 * stall, a refused range) resume.
 */
function webFileShouldRetry(err) {
  const msg = String((err && err.message) || err || '');
  if (/blocked by the built-in filter/i.test(msg)) return false;
  const http = /^HTTP (\d{3})\b/.exec(msg);
  if (http) {
    const status = Number(http[1]);
    return status === 408 || status === 429 || status >= 500;
  }
  return true;
}

/**
 * Run an attempt until it lands (v6.0.0): the resumable loop
 * behind the session download, extracted so the repeated-cut
 * behaviour is unit-testable with a simulated source. The
 * attempt function owns the resume mechanics (it reads the
 * .part size and asks for the tail); this loop owns the
 * policy: retry the retryable, stop for the permanent, stop
 * for the user's cancel, pause with the plan's backoff
 * between attempts. `sleep` is injectable for tests.
 */
async function runResumable(attemptFn, opts = {}) {
  const shouldRetry = opts.shouldRetry || webFileShouldRetry;
  const delayFor = opts.delayFor || webFileRetryDelayMs;
  const sleep = opts.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const signal = opts.signal || null;
  let attempt = 0;
  for (;;) {
    if (signal && signal.aborted) throw new Error('aborted');
    try {
      return await attemptFn(attempt);
    } catch (e) {
      if (signal && signal.aborted) throw e;
      if (!shouldRetry(e)) throw e;
      attempt++;
      if (opts.onRetry) opts.onRetry(attempt, e);
      await sleep(delayFor(attempt));
    }
  }
}

/**
 * Parse a Content-Range header ("bytes 200-399/2000") into its
 * numbers; the total is 0 when the server sends "*" (unknown).
 * Returns null for anything that is not a byte range header.
 */
function parseContentRange(header) {
  const m = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)\s*$/i.exec(String(header || '').trim());
  if (!m) return null;
  return { start: Number(m[1]), end: Number(m[2]), total: m[3] === '*' ? 0 : Number(m[3]) };
}

/**
 * What a resume answer means (v6.0.0; start validation added in
 * v6.1.0): the caller holds `partSize` bytes of the file and
 * asked for the rest.
 *   206 starting exactly at partSize
 *                  -> the server sent the tail: append it.
 *   206 starting at 0
 *                  -> the server sent the whole file in range
 *                     clothing: restart the part with this body.
 *   206 starting anywhere else
 *                  -> 'mismatch': appending would corrupt the
 *                     file (the v6 code never looked at the
 *                     start, so a shifted tail silently produced
 *                     a full-size, wrong-bytes "complete" file).
 *                     The caller drops the part and retries; the
 *                     next attempt asks fresh and lands clean.
 *   416 with a Content-Range total equal to the part size
 *                  -> the part already IS the whole file: done.
 *   anything else  -> the server ignored or refused the range
 *                     (a plain 200 is the common case): the
 *                     body is the whole file, restart the part.
 * A caller that cannot read the range start passes undefined
 * and keeps the v6 behaviour (206 appends).
 */
function webFileResumeAction(partSize, status, rangeTotal, rangeStart) {
  if (partSize > 0 && status === 416 && rangeTotal > 0 && rangeTotal === partSize) return 'done';
  if (status === 206) {
    if (partSize <= 0) return 'restart';
    if (rangeStart === undefined || rangeStart === null) return 'append';
    if (rangeStart === partSize) return 'append';
    if (rangeStart === 0) return 'restart';
    return 'mismatch';
  }
  return 'restart';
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
    // A pasted sign-in address keeps no embedded password
    // (v5.0.3, fuzz finding) - the remembered sign-in store,
    // encrypted, is where credentials belong.
    u.username = '';
    u.password = '';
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
 *   - a displayed human-verification challenge never counts
 *     either: the sign-in is mid-verification, however settled
 *     the page around the widget looks - and the challenge is
 *     the user's step alone, never the app's to answer;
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
/** Is this host LinkedIn itself or its shortener? (6.2.16) */
function isLinkedInHost(host) {
  const h = String(host || '').toLowerCase().replace(/\.+$/, '');
  return h === 'lnkd.in' || h === 'linkedin.com' || h.endsWith('.linkedin.com');
}

/**
 * Does a cookie-name list prove a LinkedIn sign-in? (6.2.16)
 * The owner's report: he signed in inside the app, yet the app
 * kept saying sign-in was needed. The page-shape verdict never
 * counted his landing page, so the window never closed as
 * "logged in", no re-fetch ran, and the session cookies the
 * sign-in had just planted in the scan partition were never
 * attached to a fetch. The auth cookie's presence is the
 * definitive signal the page shape only approximates: li_at
 * exists only on a signed-in LinkedIn session. Names only -
 * values never leave the session store.
 */
function hasLinkedInAuthCookie(cookieNames) {
  return (cookieNames || []).some((n) => String(n || '') === 'li_at');
}

/**
 * The post a LinkedIn sign-in redirect is carrying (6.2.17).
 * A short link resolved on a session LinkedIn decides to
 * re-challenge lands on /login?session_redirect=<post> (or
 * /uas/login?session_redirect=...): the final host IS
 * linkedin.com, so the resolver used to hand yt-dlp the login
 * page itself, which answered 403 and read as "sign in first"
 * to a user who was already signed in. The redirect parameter
 * names the real post - hand that over instead. Only a
 * linkedin.com target is accepted; anything else is ''.
 */
function linkedinRedirectTarget(rawUrl) {
  let u;
  try { u = new URL(String(rawUrl || '')); } catch (_) { return ''; }
  if (!isLinkedInHost(u.hostname) || u.hostname.toLowerCase() === 'lnkd.in') return '';
  // 6.2.22: authwall/signup/checkpoint landings carry the same
  // session_redirect naming the post; only login/signin were
  // unwrapped, so those landings handed over the wall itself.
  if (!/\/(uas\/)?(login|signin|authwall|signup|checkpoint)\b/i.test(u.pathname)) return '';
  const target = u.searchParams.get('session_redirect')
    || u.searchParams.get('redirect') || '';
  if (!target) return '';
  try {
    const t = new URL(target, 'https://www.linkedin.com/');
    if (!isLinkedInHost(t.hostname) || t.hostname.toLowerCase() === 'lnkd.in') return '';
    if (/\/(uas\/)?(login|signin|authwall|signup|checkpoint)\b/i.test(t.pathname)) return '';
    return t.toString();
  } catch (_) { return ''; }
}

function loginVerdict(v) {
  const s = v || {};
  if (s.hasPassword) return false;
  if (!s.formHost) return false;
  if (s.isLoginPath) return false;
  if (s.isTransfer) return false;
  if (s.isChallenge) return false;
  // Hosts compare loosely (v5.0.4, team review): a sign-in that
  // lands on the www/apex twin or a subdomain of the scanned
  // host (an SSO or dashboard host) has still ARRIVED - the old
  // exact-match gate stalled the whole flow there: no verdict,
  // no auto-close, no remembered pair.
  // lnkd.in is LinkedIn's own shortener (6.2.15): a sign-in
  // form on linkedin.com for an lnkd.in target is the SAME
  // site arriving, not a cross-host handoff still in flight.
  const norm = (h) => {
    const bare = String(h || '').toLowerCase().replace(/^www\./, '').replace(/\.+$/, '');
    return bare === 'lnkd.in' ? 'linkedin.com' : bare;
  };
  const sameSite = (a, b) => !!a && !!b && (a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`));
  const currentHost = norm(s.currentHost);
  const targetHost = norm(s.targetHost);
  const formHost = norm(s.formHost);
  if (targetHost && !sameSite(formHost, targetHost) && !sameSite(currentHost, targetHost)) return false;
  return true;
}

/**
 * Read the sign-in form the login window is currently showing
 * (v5.0.1): the pair typed into it, and whether a
 * human-verification challenge rides along. The watch in the
 * main process stringifies this function and runs it inside
 * the login window next to the transfer probe, so - like
 * isTransferPage above - it is deliberately SELF-CONTAINED:
 * literals and the document only.
 *
 * The username hunt: inside the password field's own form, the
 * visible text-like inputs in front of it are the candidates -
 * the last one carrying a value is the account name (with the
 * last candidate at all as the fallback, so the hunt's shape
 * holds before anything is typed). With no form to read, the
 * page's first visible text input whose name or id smells
 * like an account field (user / email / login) wins.
 *
 * The challenge hunt is a heuristic on purpose: a verification
 * widget (reCAPTCHA, hCaptcha, Turnstile) in an iframe or a
 * named container, or a visible "I'm not a robot" label in
 * the app's common languages. The app never answers a
 * challenge - it only needs to know one is on screen, so it
 * can stop short of submitting and leave that step to the
 * user.
 */
function probeSignInForm() {
  var out = { user: '', pass: '', hasChallenge: false };
  function visible(el) {
    return !!el && (el.offsetParent !== null
      || (el.getClientRects && el.getClientRects().length > 0));
  }
  var challengeSel = 'iframe[src*="recaptcha"], iframe[src*="hcaptcha"],'
    + ' iframe[src*="turnstile"], iframe[src*="challenges.cloudflare"],'
    + ' .g-recaptcha, .h-captcha, .cf-turnstile,'
    + ' [id*="recaptcha"], [class*="recaptcha"],'
    + ' [id*="hcaptcha"], [class*="hcaptcha"],'
    + ' [id*="turnstile"], [class*="turnstile"]';
  var widgets = document.querySelectorAll(challengeSel);
  for (var i = 0; i < widgets.length; i++) {
    if (visible(widgets[i])) { out.hasChallenge = true; break; }
  }
  if (!out.hasChallenge) {
    var texts = document.querySelectorAll('label, div, span, p');
    for (var j = 0; j < texts.length && j < 500; j++) {
      var t = (texts[j].textContent || '').replace(/\s+/g, ' ').trim();
      if (t && t.length <= 80 && visible(texts[j])
        && /i'm not a robot|ich bin kein roboter|no soy un robot|я не робот|我不是机器人|أنا لست روبوت|من ربات نیستم|کد امنیتی|متن داخل تصویر|حروف تصویر را وارد/i.test(t)) {
        out.hasChallenge = true; break;
      }
    }
  }
  var pass = null;
  var passes = document.querySelectorAll('input[type="password"]');
  for (var k = 0; k < passes.length; k++) {
    if (visible(passes[k])) { pass = passes[k]; break; }
  }
  if (!pass && passes.length) pass = passes[0];
  if (!pass) return out;
  out.pass = pass.value || '';
  // Generic human-verification shapes (v5.0.4, team review): the
  // widget families above are only half the world - a classic
  // image/text captcha (type the distorted word, answer the
  // security code) has no iframe and no listed class, and on
  // Iranian LMS portals it is the COMMON shape. A captcha-named
  // field or a captcha image inside the sign-in form counts as
  // a challenge: the app fills the pair and waits for the
  // human, exactly as it does for a widget captcha.
  if (!out.hasChallenge) {
    var scope = pass.form || document;
    var named = scope.querySelectorAll('input');
    for (var c = 0; c < named.length; c++) {
      var meta = ((named[c].name || '') + ' ' + (named[c].id || '') + ' '
        + (typeof named[c].className === 'string' ? named[c].className : '') + ' '
        + (named[c].placeholder || '')).toLowerCase();
      if (/captcha|security.?code|verification.?code|کد امنیتی|متن تصویر|حروف تصویر/.test(meta)
        && visible(named[c])) { out.hasChallenge = true; break; }
    }
    if (!out.hasChallenge) {
      var imgs = scope.querySelectorAll('img');
      for (var g = 0; g < imgs.length; g++) {
        var isrc = ((imgs[g].src || '') + ' ' + (imgs[g].alt || '')).toLowerCase();
        if (/captcha/.test(isrc) && visible(imgs[g])) { out.hasChallenge = true; break; }
      }
    }
  }
  var user = null;
  var form = pass.form || null;
  if (form) {
    var inputs = form.querySelectorAll('input');
    var candidates = [];
    for (var m = 0; m < inputs.length; m++) {
      if (inputs[m] === pass) break;
      var ty = (inputs[m].type || 'text').toLowerCase();
      // A captcha box sitting between the account and password
      // fields is not the account field (v5.0.4, team review).
      var imeta = ((inputs[m].name || '') + ' ' + (inputs[m].id || '')).toLowerCase();
      if (/captcha/.test(imeta)) continue;
      if ((ty === 'text' || ty === 'email' || ty === 'tel') && visible(inputs[m])) {
        candidates.push(inputs[m]);
      }
    }
    for (var n = candidates.length - 1; n >= 0; n--) {
      if (candidates[n].value) { user = candidates[n]; break; }
    }
    if (!user && candidates.length) user = candidates[candidates.length - 1];
  }
  if (!user) {
    var all = document.querySelectorAll('input[type="text"], input[type="email"], input[type="tel"], input:not([type])');
    for (var q = 0; q < all.length; q++) {
      var key = ((all[q].name || '') + ' ' + (all[q].id || '')).toLowerCase();
      if (/user|email|login/.test(key) && visible(all[q])) { user = all[q]; break; }
    }
  }
  if (user) out.user = user.value || '';
  return out;
}

/**
 * Fold one form probe into the remembered credential pair
 * (v5.0.1): the last NON-EMPTY value of each field wins, so a
 * poll that catches a half-typed (or momentarily cleared)
 * field never erases what an earlier poll read, and a
 * correction the user types replaces the older value the
 * moment it is read. Pure: neither input is mutated, and
 * non-string readings count as empty.
 */
function updateCredBuffer(buffer, probe) {
  const b = buffer && typeof buffer === 'object' ? buffer : {};
  const p = probe && typeof probe === 'object' ? probe : {};
  const keep = (next, prev) => (typeof next === 'string' && next
    ? next
    : (typeof prev === 'string' ? prev : ''));
  return { user: keep(p.user, b.user), pass: keep(p.pass, b.pass) };
}

/**
 * The submit half of an auto sign-in, as in-page source
 * operating on a `form` variable the surrounding script has
 * already located: requestSubmit() first (it runs the form's
 * own validation and submit handlers), a click on the form's
 * submit control next, and the bare form.submit() last.
 */
const SCAN_SIGNIN_SUBMIT_SRC = 'if (typeof form.requestSubmit === \'function\') { form.requestSubmit(); }'
  + ' else { var __btn = form.querySelector(\'button[type="submit"], input[type="submit"], [type="submit"]\');'
  + ' if (__btn) { __btn.click(); } else { form.submit(); } }';

/**
 * Build the script that fills the sign-in form from the saved
 * pair (v5.0.1) - and, when `submit` is set, sends it in the
 * same breath. The values ride as JSON string literals, so
 * quotes, backslashes and non-Latin scripts in an account
 * name or password can never break out of the script. The
 * field hunt is the probe's, run again for elements: the
 * password field's form, its last text-like input in front of
 * the password as the account field. Values are set through
 * the native HTMLInputElement setter with input + change
 * events dispatched, so framework-driven forms (React and
 * friends) register the fill as real typing. The script
 * returns true when a password field was found and filled.
 */
function buildAutoFillScript(user, pass, submit) {
  const u = JSON.stringify(String(user == null ? '' : user));
  const p = JSON.stringify(String(pass == null ? '' : pass));
  let src = '(function () {'
    + 'function visible(el) { return !!el && (el.offsetParent !== null'
    + ' || (el.getClientRects && el.getClientRects().length > 0)); }'
    + 'var passes = document.querySelectorAll(\'input[type="password"]\');'
    + 'var pass = null;'
    + 'for (var i = 0; i < passes.length; i++) { if (visible(passes[i])) { pass = passes[i]; break; } }'
    + 'if (!pass && passes.length) pass = passes[0];'
    + 'if (!pass) return false;'
    + 'var user = null;'
    + 'var form = pass.form || null;'
    + 'if (form) {'
    + ' var inputs = form.querySelectorAll(\'input\');'
    + ' var cand = [];'
    + ' for (var j = 0; j < inputs.length; j++) {'
    + '  if (inputs[j] === pass) break;'
    + '  var ty = (inputs[j].type || \'text\').toLowerCase();'
    + '  var jm = ((inputs[j].name || \'\') + \' \' + (inputs[j].id || \'\')).toLowerCase();'
    + '  if (/captcha/.test(jm)) continue;'
    + '  if ((ty === \'text\' || ty === \'email\' || ty === \'tel\') && visible(inputs[j])) cand.push(inputs[j]);'
    + ' }'
    + ' if (cand.length) user = cand[cand.length - 1];'
    + '}'
    + 'if (!user) {'
    + ' var all = document.querySelectorAll(\'input[type="text"], input[type="email"], input[type="tel"], input:not([type])\');'
    + ' for (var k = 0; k < all.length; k++) {'
    + '  var key = ((all[k].name || \'\') + \' \' + (all[k].id || \'\')).toLowerCase();'
    + '  if (/user|email|login/.test(key) && visible(all[k])) { user = all[k]; break; }'
    + ' }'
    + '}'
    + 'function setVal(el, v) {'
    + ' var proto = window.HTMLInputElement && window.HTMLInputElement.prototype;'
    + ' var desc = proto && Object.getOwnPropertyDescriptor(proto, \'value\');'
    + ' if (desc && desc.set) { desc.set.call(el, v); } else { el.value = v; }'
    + ' el.dispatchEvent(new Event(\'input\', { bubbles: true }));'
    + ' el.dispatchEvent(new Event(\'change\', { bubbles: true }));'
    + '}'
    + 'if (user) setVal(user, ' + u + ');'
    + 'setVal(pass, ' + p + ');'
    // Tag the form that was actually filled, so the deferred
    // submit (after a challenge clears) sends THIS form - on a
    // combined login/register page the document's first
    // password form may be the register one (v5.0.4, review).
    + 'if (form) { try { form.setAttribute(\'data-kamand-filled\', \'1\'); } catch (e) {} }';
  if (submit) src += 'if (form) { ' + SCAN_SIGNIN_SUBMIT_SRC + ' }';
  src += 'return true; })()';
  return src;
}

/**
 * Build the deferred submit on its own (v5.0.1): the form was
 * filled on an earlier poll but a human-verification
 * challenge held the submit back; the challenge is gone now,
 * the form is still on screen, and this script finishes the
 * sign-in the user started. Returns false when no form is
 * there to send.
 */
function buildAutoSubmitScript() {
  return '(function () {'
    // The form the fill step tagged wins; the first password
    // form is only the fallback (v5.0.4, team review).
    + 'var form = document.querySelector(\'form[data-kamand-filled="1"]\');'
    + 'if (!form) {'
    + ' var pass = document.querySelector(\'input[type="password"]\');'
    + ' if (!pass) return false;'
    + ' form = pass.form || null;'
    + '}'
    + 'if (!form) return false;'
    // Re-check for a challenge inside the form at the moment of
    // submitting (v5.0.4): the probe's "all clear" is a moment
    // old by now, and challenges can render lazily on first
    // input - the human step is never skipped on a stale read.
    + 'var ch = form.querySelector(\'iframe[src*="recaptcha"], iframe[src*="hcaptcha"],'
    + ' iframe[src*="turnstile"], .g-recaptcha, .h-captcha, .cf-turnstile\');'
    + 'if (ch) return false;'
    + 'var ins = form.querySelectorAll(\'input\');'
    + 'for (var i = 0; i < ins.length; i++) {'
    + ' var meta = ((ins[i].name || \'\') + \' \' + (ins[i].id || \'\')).toLowerCase();'
    + ' if (/captcha/.test(meta) && !ins[i].value) return false;'
    + '}'
    + SCAN_SIGNIN_SUBMIT_SRC
    + 'return true; })()';
}

/**
 * May the watch submit the filled form on this poll?
 * (v5.0.1) Exactly once per window, only while the form is
 * still on screen, only with a saved pair to have filled
 * from, and never while a human-verification challenge is
 * displayed: the challenge is the one step the user takes
 * alone. Once a later poll finds it gone, this same rule is
 * what lets the app finish the sign-in by itself.
 */
function shouldAutoSubmit(v) {
  const s = v || {};
  return !!(s.hasPassword && s.hasCreds && !s.hasChallenge && !s.attempted);
}

const pageScanApi = {
  SCAN_VIDEO_EXTS, SCAN_STREAM_EXTS, SCAN_AUDIO_EXTS, SCAN_IMAGE_EXTS,
  scanKindOf, scanExtOf, scanNameOf, scanResolve, parsePageFiles, parseFollowLinks,
  mergeFollowItems, webFileRetryDelayMs, webFileShouldRetry, runResumable, webFileResumeAction,
  parseContentRange,
  hasLoginLink, isLoginRequiredError, isTransferPage, scanOutcome, scanLoginOpenUrl,
  isChromeImage, isChromeName, cleanAnchorText, isGenericAnchor, anchorNameFor,
  normalizeSignInUrl, loginVerdict, isLeafActivityPage,
  isLinkedInHost, hasLinkedInAuthCookie, linkedinRedirectTarget,
  probeSignInForm, updateCredBuffer,
  buildAutoFillScript, buildAutoSubmitScript, shouldAutoSubmit,
};
if (typeof module !== 'undefined' && module.exports) module.exports = pageScanApi;
if (typeof window !== 'undefined') window.KamanPageScan = pageScanApi;

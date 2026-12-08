'use strict';
/**
 * KamanTube - direct file URL classification (shared, pure).
 *
 * A link that points straight at a non-media file (.zip, .pdf, .apk,
 * .torrent, ...) is not a media page: yt-dlp's generic extractor
 * rejects it ("Unsupported URL"). Such links download as plain files
 * instead - no quality picker, the file lands as-is. The extension
 * lists mirror the classification the reference Telegram bot uses;
 * media extensions are NOT here because yt-dlp handles those pages
 * and files better (formats, thumbnails, merging).
 *
 * Loaded by the renderer as a plain script (window.KamanFiles) and by
 * the unit tests through require().
 */

const FILE_EXTS = [
  'apk', 'zip', 'tar', 'gz', 'tgz', 'bz2', 'xz', 'rar', '7z',
  'pdf', 'epub', 'mobi', 'exe', 'msi', 'dmg', 'pkg', 'iso', 'img',
  'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'md', 'json',
  'csv', 'ttf', 'otf', 'torrent',
];

/** Lowercase extension of the URL's last path segment ('' when none). */
function urlExtension(url) {
  let path = '';
  try { path = new URL(String(url || '')).pathname; } catch (_) { return ''; }
  const name = path.split('/').pop() || '';
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

/** 'file' when the URL directly names a non-media file, else null. */
function classifyFileUrl(url) {
  return FILE_EXTS.includes(urlExtension(url)) ? 'file' : null;
}

/** Windows device names: illegal as a file name with ANY extension. */
const WIN_RESERVED = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/;

/**
 * Make a name Windows-legal, not merely separator-free (v5.0.3,
 * fuzz findings): the forbidden characters AND the control range
 * go, trailing dots/spaces go (Windows strips them itself, so a
 * name keeping them mismatches what lands on disk), a reserved
 * device name is prefixed out of the device namespace, and the
 * result is capped at the 255-character component limit with its
 * extension kept.
 */
function sanitizeFileName(name) {
  let n = String(name || '')
    .replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, '_')
    .trim()
    .replace(/[. ]+$/, '');
  if (WIN_RESERVED.test(n.split('.')[0].toUpperCase())) n = `_${n}`;
  if (n.length > 255) {
    const dot = n.lastIndexOf('.');
    const ext = dot > 0 && n.length - dot <= 10 ? n.slice(dot) : '';
    n = n.slice(0, 255 - ext.length).replace(/[. ]+$/, '') + ext;
  }
  return n;
}

/** The file name a direct download should land under. */
function fileNameFromUrl(url) {
  let name = '';
  try {
    const parts = new URL(String(url || '')).pathname.split('/').filter(Boolean);
    name = decodeURIComponent(parts[parts.length - 1] || '');
  } catch (_) { name = ''; }
  name = sanitizeFileName(name);
  return name || 'download';
}

/**
 * Every http(s) URL inside pasted text, in order, de-duplicated.
 * Mirrors the reference bot's extractor: URLs end at whitespace or
 * a bracket/quote character, and sentence punctuation stuck to the
 * end ("check this out: https://x.y/v.") is not part of the link.
 */
function extractUrls(text) {
  const found = String(text || '').match(/https?:\/\/[^\s<>()\[\]{}"']+/g) || [];
  const seen = new Set();
  const out = [];
  for (const raw of found) {
    const url = raw.replace(/[.,;:!?\u060c\u061b\u061f\u00bb]+$/, '');
    if (!url || seen.has(url)) continue;
    seen.add(url);
    out.push(url);
  }
  return out;
}

/**
 * Routing decision for text pasted into the Home input. The input
 * is single-line, so the browser rewrites pasted text before the
 * app can read the value - line breaks vanish and newline-
 * separated links glue into one unreadable string (the v4.1 live
 * caveat). Deciding on the clipboard text itself, at paste time:
 * 2+ links -> { type: 'batch', urls } (the caller intercepts the
 * paste and runs the batch path); anything else -> 'pass' (let
 * the paste land and the normal input/fetch flow handle it).
 */
function pasteAction(text) {
  const urls = extractUrls(text);
  return urls.length > 1 ? { type: 'batch', urls } : { type: 'pass', urls };
}

/**
 * Which BASE folder a new download starts from (v6.1.0): an
 * explicit folder chosen for this download wins; then the
 * platform's own folder when the user set one for that
 * platform; then the global downloads folder. The platform /
 * site subfolder and any caller tail are composed on top of
 * the base by composeJobDir.
 */
function pickDownloadDir(explicitDir, platformDir, globalDir) {
  return explicitDir || platformDir || globalDir || '';
}

/**
 * One folder level joined onto a base folder (v6.1.0, owner
 * addition): the name is made Windows-legal first (a site's host
 * carries a ':' in its port, an uploader name can carry anything),
 * and an empty name leaves the base untouched. The separator
 * follows the base path's own style (v6.1.1 fix): a Windows-style
 * base (D:\Downloads) keeps '\', a POSIX base (/home/x/Videos)
 * takes '/'. A hardcoded '\' created a folder literally named
 * `Videos\Aparat` on Linux/macOS instead of a nested folder.
 * This file also loads as a plain script in the renderer
 * (nodeIntegration off), so the separator is read off the base
 * string rather than from require('path').
 */
function subDirPath(base, name) {
  const b = String(base || '').replace(/[\\/]+$/, '');
  const n = sanitizeFileName(String(name || ''));
  if (!b) return n;
  if (!n) return b;
  const sep = b.includes('\\') ? '\\' : '/';
  return b + sep + n;
}

/**
 * The folder a job finally lands in (v6.1.0, owner addition):
 * downloads never mix with the user's other files - every
 * platform download goes into a subfolder named after its
 * platform (YouTube, Instagram, ...) and every download that
 * belongs to a known site into a subfolder named after that
 * site, inside whichever base folder applies (the global
 * folder or the platform's own folder from Settings). A
 * caller's own tail (a scan page's folder, an uploader's
 * folder, a store package's folder) nests inside it. A bare
 * link with no platform and no known site keeps the base
 * folder itself, exactly as before.
 */
function composeJobDir(base, ownerName, subDir) {
  let dir = String(base || '');
  if (ownerName) dir = subDirPath(dir, ownerName);
  if (subDir) dir = subDirPath(dir, subDir);
  return dir;
}

/**
 * True when a file name is a download intermediate, not a finished
 * download (round 19, item 12): yt-dlp's fragment streams
 * ("<stem>.f311.mp4", "<stem>.f604.mp4") and its part files
 * (".part", ".part-Frag3", ".ytdl"). A killed download leaves
 * the fragment behind while the matching .part audio is already
 * hidden - the library listed the fragment as a finished video
 * (round 19 hunt: "[720p].f311.mp4 | video | 159.9 MB" for a
 * 167,627,944-byte fragment). The main process's library walk
 * drops these; the renderer lists only what it returns.
 * No auto-delete: these files are resume state for an
 * interrupted job (the boot pump restarts it), so deleting them
 * would destroy resumable progress - they are hidden, not
 * removed.
 */
function isLibraryIntermediate(name) {
  const n = String(name || '');
  if (/\.part(-Frag\d*)?$/i.test(n)) return true;
  if (/\.ytdl$/i.test(n)) return true;
  if (/\.f\d+\.[a-z0-9]{2,5}$/i.test(n)) return true;
  return false;
}

/**
 * The folder one content's files live in (r7c, #2): "<title> [<id>]",
 * the title the user reads (not an ID hash), made Windows-legal.
 * The title part is capped so the whole folder stays short enough
 * for the nesting under it (platform folder + file name) to fit
 * Windows' 260-character path limit: 120 characters total.
 * An empty title falls back to the bare "[<id>]" so the folder is
 * never anonymous; with neither, 'download'.
 * Round 19, item 21: runs of whitespace in the title collapse to
 * one space first - a source title can carry them (Aparat's API
 * returns "توسط  میمون" with two spaces), and the folder kept
 * them. Only the spacing changes; the title itself is not
 * rewritten.
 */
function contentFolderName(title, id) {
  const t = sanitizeFileName(String(title || '').trim().replace(/\s+/g, ' '));
  const tag = sanitizeFileName(String(id || '').trim());
  const base = t ? (tag ? `${t} [${tag}]` : t) : (tag ? `[${tag}]` : 'download');
  if (base.length <= 120) return base;
  // Keep the "[id]" tail: cut the title, not the identifier.
  const tail = tag ? ` [${tag}]` : '';
  const keep = Math.max(1, 120 - tail.length);
  return t.slice(0, keep).replace(/[. ]+$/, '') + tail;
}

/** The playlist's own folder (r7c, #26): same "<title> [<id>]" shape. */
function playlistFolderName(title, id) {
  return contentFolderName(title, id);
}

/**
 * A readable title from a bare URL slug (r7c, #25/#26): flat-playlist
 * entries (SoundCloud sets) arrive with no title at all - only the
 * track URL, whose last segment is the slug
 * ("lionhearted-feat-urban-cone"). Dashes/underscores become spaces;
 * a segment that is only digits stays empty so the caller can fall
 * back to something else instead of showing a number as a title.
 */
function titleFromSlug(url) {
  let seg = '';
  try {
    const parts = new URL(String(url || '')).pathname.split('/').filter(Boolean);
    seg = decodeURIComponent(parts[parts.length - 1] || '');
  } catch (_) { return ''; }
  seg = seg.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!seg || /^[\d]+$/.test(seg.replace(/\s/g, ''))) return '';
  return seg;
}

/** True for a bare stream URL (an HLS/DASH playlist) rather than a page. */
function isStreamUrl(url) {
  let p = '';
  try { p = new URL(String(url || '')).pathname.toLowerCase(); } catch (_) { return false; }
  return p.endsWith('.m3u8') || p.endsWith('.mpd');
}

/**
 * Which SoundCloud thing a URL + info shape is (r7c, #25): 'track' or
 * 'playlist', null when it is not SoundCloud at all. The origin/page
 * URL decides, not the job URL - a resolved stream URL lives on a CDN
 * host and says nothing about the service. A set (…/sets/…) or an
 * info shape of type 'playlist' is a playlist; any other SoundCloud
 * page is a track. An explicit infoType of 'track' wins over the
 * set URL - that is how a set's own items are labelled.
 */
function soundCloudKind(originUrl, infoType) {
  let host = '';
  let path = '';
  try {
    const u = new URL(String(originUrl || ''));
    host = u.hostname.replace(/^www\./, '').toLowerCase();
    path = u.pathname.toLowerCase();
  } catch (_) { return null; }
  if (host !== 'soundcloud.com') return null;
  // An explicit item kind wins over the URL: a playlist's own items
  // are tracks even when their origin URL is the set's URL, and a
  // shape that says 'playlist' is a playlist even off a track URL.
  if (infoType === 'track') return 'track';
  if (infoType === 'playlist' || /\/sets\//.test(path)) return 'playlist';
  return 'track';
}

/**
 * The unique folder in a listing whose name ends with the same
 * bracketed id as the wanted folder (r7c, #4): a download whose
 * title was garbled at download time (a Persian title through the
 * console codepage) still carries its "[<id>]" tail, so the folder
 * on disk today is findable by that tail. Returns the matching NAME
 * or null (none, or more than one - never guess between two).
 */
function matchFolderById(names, wantedName) {
  const m = /\[([^\[\]]+)\]\s*$/.exec(String(wantedName || ''));
  if (!m) return null;
  const tail = `[${m[1]}]`.toLowerCase();
  const hits = (names || []).filter((n) => String(n).toLowerCase().endsWith(tail));
  return hits.length === 1 ? hits[0] : null;
}

/**
 * Round 22, N21: stale .part cleanup. A .part file is a
 * download's resume state - never delete one a live row can
 * still resume from. The video id rides in the file name
 * ("Title [vid].f298.mp4.part", "Title [vid] [720p].mp4.part",
 * "Title [vid].mp4.part-Frag12.part"), so the file's bracketed
 * tokens name its video; a file with no bracketed token cannot
 * be attributed and is always kept. A .part is an orphan when
 * none of its tokens belongs to a resumable row.
 */
function partBracketIds(name) {
  const ids = [];
  const re = /\[([^\[\]]+)\]/g;
  let m;
  while ((m = re.exec(String(name || '')))) ids.push(m[1]);
  return ids;
}

/** True when the name is a .part whose video no live row owns. */
function isOrphanPart(name, keepIds) {
  const n = String(name || '');
  if (!/\.part$/i.test(n)) return false;
  const ids = partBracketIds(n);
  if (!ids.length) return false;
  const keep = keepIds instanceof Set ? keepIds : new Set(keepIds || []);
  return !ids.some((id) => keep.has(id));
}

/**
 * Candidate video ids for one job URL, for the cleanup's keep
 * set. Generous on purpose: an id that matches nothing only
 * keeps a file (the safe direction), while a missing id could
 * delete a live row's resume state. YouTube (watch v=, short
 * links, shorts/live/embed/v), Pinterest pins, and the last
 * path segment as a catch-all for other extractors.
 */
function videoIdsFromUrl(url) {
  const out = [];
  let u = null;
  try { u = new URL(String(url || '')); } catch (_) { return out; }
  const host = u.hostname.replace(/^www\./, '').toLowerCase();
  const segs = u.pathname.split('/').filter(Boolean);
  const push = (s) => { const v = String(s || '').trim(); if (v && !out.includes(v)) out.push(v); };
  if (host === 'youtu.be' && segs[0]) push(segs[0]);
  const v = u.searchParams.get('v');
  if (v) push(v);
  if (host.includes('youtube.com') || host.includes('youtube-nocookie.com')) {
    if ((segs[0] === 'shorts' || segs[0] === 'live' || segs[0] === 'embed' || segs[0] === 'v') && segs[1]) push(segs[1]);
  }
  if (host.includes('pinterest.')) {
    const i = segs.indexOf('pin');
    if (i >= 0 && segs[i + 1]) push(segs[i + 1]);
  }
  if (segs.length) push(segs[segs.length - 1]);
  return out;
}

/**
 * Walk a downloads tree (depth 3, like the library listing) and
 * return the orphaned .part files: [{ path, name, size }].
 * Main-process only - the renderer never calls it (it has no
 * fs); the lazy require keeps the plain-script load intact.
 */
function findOrphanParts(dir, keepIds) {
  if (typeof require === 'undefined') return [];
  const fs = require('fs');
  const path = require('path');
  const keep = keepIds instanceof Set ? keepIds : new Set(keepIds || []);
  const out = [];
  const walk = (d, depth) => {
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch (_) { return; }
    for (const e of entries) {
      if (out.length >= 5000) return;
      const full = path.join(d, e.name);
      if (e.isDirectory()) { if (depth < 3) walk(full, depth + 1); continue; }
      if (!isOrphanPart(e.name, keep)) continue;
      try {
        const st = fs.statSync(full);
        if (st.isFile()) out.push({ path: full, name: e.name, size: st.size });
      } catch (_) { /* gone */ }
    }
  };
  if (dir) walk(dir, 0);
  return out;
}

/**
 * Delete the orphaned .part files under dir. Only ever deletes
 * inside dir (the caller passes the downloads root) and only
 * files findOrphanParts named - never a complete file, never a
 * .part a resumable row owns. Returns { deleted, bytes }.
 */
function deleteOrphanParts(dir, keepIds) {
  if (typeof require === 'undefined') return { deleted: [], bytes: 0 };
  const fs = require('fs');
  const found = findOrphanParts(dir, keepIds);
  const deleted = [];
  let bytes = 0;
  for (const f of found) {
    try { fs.rmSync(f.path, { force: true }); deleted.push(f); bytes += f.size; } catch (_) { /* keep going */ }
  }
  return { deleted, bytes };
}

const filesApi = { FILE_EXTS, urlExtension, classifyFileUrl, fileNameFromUrl, sanitizeFileName, extractUrls, pasteAction, pickDownloadDir, subDirPath, composeJobDir, contentFolderName, playlistFolderName, titleFromSlug, isStreamUrl, soundCloudKind, matchFolderById, isLibraryIntermediate, partBracketIds, isOrphanPart, videoIdsFromUrl, findOrphanParts, deleteOrphanParts };
if (typeof module !== 'undefined' && module.exports) module.exports = filesApi;
if (typeof window !== 'undefined') window.KamanFiles = filesApi;

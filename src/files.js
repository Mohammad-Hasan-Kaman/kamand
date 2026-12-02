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

const filesApi = { FILE_EXTS, urlExtension, classifyFileUrl, fileNameFromUrl, sanitizeFileName, extractUrls, pasteAction, pickDownloadDir, subDirPath, composeJobDir };
if (typeof module !== 'undefined' && module.exports) module.exports = filesApi;
if (typeof window !== 'undefined') window.KamanFiles = filesApi;

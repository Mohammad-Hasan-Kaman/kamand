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

/** Strip characters Windows forbids in file names; keep the rest. */
function sanitizeFileName(name) {
  return String(name || '').replace(/[<>:"/\\|?*]/g, '_').trim();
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
    const url = raw.replace(/[.,;:!?]+$/, '');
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

const filesApi = { FILE_EXTS, urlExtension, classifyFileUrl, fileNameFromUrl, sanitizeFileName, extractUrls, pasteAction };
if (typeof module !== 'undefined' && module.exports) module.exports = filesApi;
if (typeof window !== 'undefined') window.KamanFiles = filesApi;

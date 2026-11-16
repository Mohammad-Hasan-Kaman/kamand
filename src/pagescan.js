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
 * is linked as a download like everything else.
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
  const seen = new Set();
  const items = [];
  const add = (raw) => {
    const url = scanResolve(raw, pageUrl);
    if (!url || seen.has(url)) return;
    const kind = scanKindOf(url);
    if (!kind) return;
    seen.add(url);
    items.push({ url, name: scanNameOf(url), kind, ext: scanExtOf(url) });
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

const pageScanApi = {
  SCAN_VIDEO_EXTS, SCAN_STREAM_EXTS, SCAN_AUDIO_EXTS, SCAN_IMAGE_EXTS,
  scanKindOf, scanExtOf, scanNameOf, parsePageFiles,
};
if (typeof module !== 'undefined' && module.exports) module.exports = pageScanApi;
if (typeof window !== 'undefined') window.KamanPageScan = pageScanApi;

'use strict';
/**
 * KamanTube - local media helpers (pure, node-side).
 *
 * Two jobs, both behind the v4 thumbnail fixes:
 *  - build file:// URLs for local thumbnails. Download folders are named
 *    "<title> [<id>]" and titles contain spaces, brackets and non-ASCII
 *    text, so a URL built by plain concatenation is invalid: every path
 *    segment must go through encodeURIComponent.
 *  - find a media file's thumbnail on disk: --write-thumbnail leaves an
 *    image with the SAME basename as the media file next to it.
 */

const IMAGE_EXTS = ['.webp', '.jpg', '.jpeg', '.png'];

/** Absolute filesystem path -> file:// URL, encoded per segment. */
function fileUrl(p) {
  const s = String(p || '').replace(/\\/g, '/');
  if (!s) return '';
  const encoded = s.split('/').map((seg, i) => {
    if (i === 0 && /^[a-zA-Z]:$/.test(seg)) return seg; // drive letter
    if (i === 0 && seg === '') return seg; // leading slash of a posix path
    return encodeURIComponent(seg);
  }).join('/');
  if (/^[a-zA-Z]:\//.test(s)) return 'file:///' + encoded; // C:/a/b -> file:///C:/a/b
  if (s.startsWith('/')) return 'file://' + encoded; // /a/b -> file:///a/b
  return 'file:///' + encoded; // relative path fallback
}

/**
 * Pick the thumbnail file for a media file from a directory listing
 * (names only). A same-stem image wins; returns the file NAME or null.
 */
function pickThumbName(fileNames, mediaName) {
  if (!Array.isArray(fileNames) || !mediaName) return null;
  const stem = String(mediaName).replace(/\.[^.]+$/, '');
  for (const ext of IMAGE_EXTS) {
    const want = (stem + ext).toLowerCase();
    const hit = fileNames.find((n) => String(n).toLowerCase() === want);
    if (hit) return hit;
  }
  return null;
}

/**
 * Pick a folder's thumbnail from its listing: the per-video folder is
 * "<title> [<id>]" and every file inside shares that stem, so the image
 * whose stem equals the folder name is the video's thumbnail.
 */
function pickFolderThumbName(fileNames, folderName) {
  if (!Array.isArray(fileNames) || !folderName) return null;
  const stem = String(folderName).toLowerCase();
  for (const ext of IMAGE_EXTS) {
    const hit = fileNames.find((n) => String(n).toLowerCase() === stem + ext);
    if (hit) return hit;
  }
  return null;
}

module.exports = { fileUrl, pickThumbName, pickFolderThumbName, IMAGE_EXTS };

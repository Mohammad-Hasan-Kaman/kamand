'use strict';
/**
 * KamanTube - Google Play app links (shared, pure).
 *
 * A Play Store app link (play.google.com/store/apps/details?id=...)
 * names an Android app, not a media page. The real Play protocol
 * (gplaydl/FDFE) needs a token dispenser backed by a linked Google
 * account, so - as the research settled (bot-parity/FINDINGS-2) -
 * the shipped route is the APKPure mirror's stable direct link:
 *
 *   https://d.apkpure.com/b/APK/<package>?version=latest
 *
 * answers with a redirect to a signed CDN APK. Limits, stated on the
 * card itself: latest version only, one merged APK for bundle apps,
 * and the file is APKPure's mirror copy - it does not come from
 * Google. This module holds the pure parts (URL classification,
 * package extraction, store-page meta parsing); the page fetch and
 * the download live in the main process / src/files.js path.
 */

function hostOf(url) {
  try { return new URL(String(url || '')).hostname.replace(/^www\./, '').toLowerCase(); }
  catch (_) { return ''; }
}

/**
 * The package name of a Play app link, or null. Handles the web
 * details URL (also under /store/apps/dev-style prefixes only the
 * details page names one app) and market://details links.
 */
function playPackageId(url) {
  const raw = String(url || '').trim();
  if (/^market:\/\/details\?/i.test(raw)) {
    try { return new URL(raw).searchParams.get('id') || null; } catch (_) { return null; }
  }
  if (hostOf(raw) !== 'play.google.com') return null;
  try {
    const u = new URL(raw);
    if (!/^\/store\/apps\/details\/?$/.test(u.pathname)) return null;
    const id = u.searchParams.get('id');
    return id && /^[\w.]+$/.test(id) ? id : null;
  } catch (_) { return null; }
}

function isPlayUrl(url) {
  return !!playPackageId(url);
}

/** APKPure's direct-download route for the package's latest APK. */
function apkUrlFor(pkg) {
  return `https://d.apkpure.com/b/APK/${encodeURIComponent(String(pkg || ''))}?version=latest`;
}

/** The file name the APK lands under. */
function apkFileName(pkg) {
  return `${String(pkg || 'app').replace(/[<>:"/\\|?*\s]/g, '_')}.apk`;
}

/** True for the APKPure mirror download route this module builds. */
function isApkMirrorUrl(url) {
  return hostOf(url) === 'd.apkpure.com';
}

/**
 * App name + icon from a store page's Open Graph meta (Play pages
 * carry og:title / og:image server-side; APKPure's app page does
 * too). The Play title suffix (" - Apps on Google Play" and its
 * dash variants) is stripped. Returns { title, icon } with empty
 * strings for whatever the page did not carry.
 */
function parseStoreMeta(html) {
  const s = String(html || '');
  const meta = (prop) => {
    const m = new RegExp(`<meta[^>]+property=["']og:${prop}["'][^>]*>`, 'i').exec(s)
      || new RegExp(`<meta[^>]+content=["'][^"']*["'][^>]+property=["']og:${prop}["']`, 'i').exec(s);
    if (!m) return '';
    const c = /content=["']([^"']*)["']/i.exec(m[0]);
    return c ? c[1].replace(/&amp;/g, '&').trim() : '';
  };
  let title = meta('title');
  title = title.replace(/\s*[-–—|]\s*Apps on Google Play\s*$/i, '')
    .replace(/\s*[-–—|]\s*Google Play\s*$/i, '')
    .trim();
  return { title, icon: meta('image') };
}

const gplayApi = { playPackageId, isPlayUrl, apkUrlFor, apkFileName, isApkMirrorUrl, parseStoreMeta };
if (typeof module !== 'undefined' && module.exports) module.exports = gplayApi;
if (typeof window !== 'undefined') window.KamanGplay = gplayApi;

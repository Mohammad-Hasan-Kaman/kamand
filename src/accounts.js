'use strict';
/**
 * KamanTube - per-platform account access resolution (shared, pure).
 *
 * Account access lives ENTIRELY on each platform's own page (v4.1):
 * there is no global Settings card and no 'inherit' mode anymore.
 * Each platform entry in cfg.platformAccounts is:
 *
 *   { <platformId>: { mode: 'off'|'browser'|'file'|'weblogin',
 *                     browser: 'chrome', cookiesFile: 'C:/...txt' } }
 *
 * 'weblogin' (v4.2) is offered only on the Instagram page: the
 * in-app login window. It resolves to { igWebLogin: true } and the
 * main process serves the session it stored from that window.
 *
 * The default for every platform is 'off'. Directory ('web') sites
 * and non-platform URLs get NO account options at all. Resolution
 * result is the opts object the engine has always taken:
 * { cookiesBrowser } | { cookiesFile } | null.
 *
 * Migration: configs written by v4.0 stored 'inherit' entries and a
 * global accountMode/accountBrowser/cookiesFile triple. 'inherit' is
 * not a mode anymore, so stored entries with that mode resolve to
 * 'off', and the global triple is simply never read again.
 *
 * Loaded by the renderer as a plain script (window.KamanAccounts) and
 * by the unit tests through require(). Platform detection is injected
 * (providers.detect) so this module stays dependency-free.
 */

const MODES = ['off', 'browser', 'file', 'weblogin'];

/**
 * Resolve the account opts for one platform id.
 * platformAccounts: the cfg.platformAccounts map (may be null).
 * platformId: a providers id ('youtube', 'web', ...).
 */
function resolveForPlatform(platformAccounts, platformId) {
  const entry = platformAccounts && platformId ? platformAccounts[platformId] : null;
  if (!entry) return null;
  if (entry.mode === 'browser' && entry.browser) return { cookiesBrowser: entry.browser };
  if (entry.mode === 'file' && entry.cookiesFile) return { cookiesFile: entry.cookiesFile };
  // 'weblogin' (v4.2, Instagram only): the session comes from the
  // in-app login window's stored cookies, resolved in the main
  // process - the renderer only passes the flag through.
  if (entry.mode === 'weblogin') return { igWebLogin: true };
  // 'off', a legacy 'inherit', or a browser/file entry missing its
  // value: no account access for this platform.
  return null;
}

/** Resolve for a URL: detect its platform, then resolve per platform. */
function resolveForUrl(platformAccounts, url, detect) {
  let id = null;
  try { id = typeof detect === 'function' ? detect(url) : null; } catch (_) { id = null; }
  if (!id || id === 'web') return null; // directory sites: no account access
  return resolveForPlatform(platformAccounts, id);
}

/** The stored mode of a platform entry, normalised to a known value. */
function modeOf(platformAccounts, platformId) {
  const entry = platformAccounts && platformId ? platformAccounts[platformId] : null;
  return entry && MODES.includes(entry.mode) ? entry.mode : 'off';
}

const accountsApi = { MODES, resolveForPlatform, resolveForUrl, modeOf };
if (typeof module !== 'undefined' && module.exports) module.exports = accountsApi;
if (typeof window !== 'undefined') window.KamanAccounts = accountsApi;

'use strict';
/**
 * KamanTube - per-platform account access resolution (shared, pure).
 *
 * Account access used to be one global mode in Settings applied to
 * every site. Since v4 each platform page carries its own account
 * card; its entry lives in cfg.platformAccounts:
 *
 *   { <platformId>: { mode: 'inherit'|'off'|'browser'|'file',
 *                     browser: 'chrome', cookiesFile: 'C:/...txt' } }
 *
 * 'inherit' (the default for every platform) means "use the global
 * Settings default" - the existing global card stays the fallback for
 * every platform that has no override. Resolution result is the same
 * opts object the engine has always taken:
 * { cookiesBrowser } | { cookiesFile } | null.
 *
 * Loaded by the renderer as a plain script (window.KamanAccounts) and
 * by the unit tests through require(). Platform detection is injected
 * (providers.detect) so this module stays dependency-free.
 */

const MODES = ['inherit', 'off', 'browser', 'file'];

/** The global Settings default as engine opts. */
function globalOpts(global) {
  const g = global || {};
  if (g.accountMode === 'browser' && g.accountBrowser) return { cookiesBrowser: g.accountBrowser };
  if (g.accountMode === 'file' && g.cookiesFile) return { cookiesFile: g.cookiesFile };
  return null;
}

/**
 * Resolve the account opts for one platform id.
 * platformAccounts: the cfg.platformAccounts map (may be null).
 * platformId: a providers id ('youtube', 'web', ...).
 */
function resolveForPlatform(platformAccounts, global, platformId) {
  const entry = platformAccounts && platformId ? platformAccounts[platformId] : null;
  if (entry && entry.mode && entry.mode !== 'inherit') {
    if (entry.mode === 'off') return null;
    if (entry.mode === 'browser' && entry.browser) return { cookiesBrowser: entry.browser };
    if (entry.mode === 'file' && entry.cookiesFile) return { cookiesFile: entry.cookiesFile };
    // a browser/file override without its value falls back to the
    // global default rather than silently sending nothing.
    return globalOpts(global);
  }
  return globalOpts(global);
}

/** Resolve for a URL: detect its platform, then resolve per platform. */
function resolveForUrl(platformAccounts, global, url, detect) {
  let id = null;
  try { id = typeof detect === 'function' ? detect(url) : null; } catch (_) { id = null; }
  return resolveForPlatform(platformAccounts, global, id || 'web');
}

/** The stored mode of a platform entry, normalised to a known value. */
function modeOf(platformAccounts, platformId) {
  const entry = platformAccounts && platformId ? platformAccounts[platformId] : null;
  return entry && MODES.includes(entry.mode) ? entry.mode : 'inherit';
}

const accountsApi = { MODES, globalOpts, resolveForPlatform, resolveForUrl, modeOf };
if (typeof module !== 'undefined' && module.exports) module.exports = accountsApi;
if (typeof window !== 'undefined') window.KamanAccounts = accountsApi;

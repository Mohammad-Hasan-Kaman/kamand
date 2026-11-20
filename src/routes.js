'use strict';
/**
 * KamanTube - per-platform connection route policy (shared, pure).
 *
 * Whether a platform's traffic should go through the Aether tunnel
 * is a per-platform property. Since v4.4 it is NOT a user setting:
 * the platform page shows only the two connection modes (normal /
 * my account) and the route is the app's own decision - the
 * ROUTE_DEFAULTS below are the whole policy. (v4.1-v4.3 stored a
 * per-platform choice in cfg.platformRoutes; those stored values
 * are no longer read. policyOf is kept for compatibility.)
 *
 *   { <platformId>: 'auto' | 'direct' | 'tunnel' }
 *
 *   'auto'   - the long-standing behaviour: the live tunnel snapshot
 *              decides (tunnel up -> tunnel, down -> direct, and the
 *              main process falls back between routes on failure).
 *   'direct' - never the tunnel for this platform; calls pin the
 *              explicit 'direct' route the main process understands.
 *   'tunnel' - always the tunnel when it is available.
 *
 * Defaults: the five platforms are 'auto'; Aparat is 'direct' - it is
 * an Iranian service, so from Iran the tunnel only adds a detour, and
 * from abroad it stays reachable without one. Aparat has no platform
 * page (its resolver lives in src/aparat.js); it is a routable id
 * here because its URLs need the policy too.
 *
 * Loaded by the renderer as a plain script (window.KamanRoutes) and
 * by the unit tests through require(). Platform detection is injected
 * (providers.detect) so this module stays dependency-free.
 */

const ROUTE_POLICIES = ['auto', 'direct', 'tunnel'];

const ROUTE_DEFAULTS = {
  youtube: 'auto',
  pinterest: 'auto',
  instagram: 'auto',
  tiktok: 'auto',
  x: 'auto',
  play: 'auto',
  aparat: 'direct',
};

/** Host test mirroring src/aparat.js (kept local so this module has
 *  no imports; aparat.com and its subdomains). */
function isAparatHost(url) {
  let host = '';
  try { host = new URL(String(url || '')).hostname.replace(/^www\./, '').replace(/\.+$/, '').toLowerCase(); }
  catch (_) { return false; }
  return /(^|\.)aparat\.com$/.test(host);
}

/** The routable id of a URL: 'aparat' for Aparat, else the detected
 *  platform id, else 'web'. */
function routeIdForUrl(url, detect) {
  if (isAparatHost(url)) return 'aparat';
  let id = null;
  try { id = typeof detect === 'function' ? detect(url) : null; } catch (_) { id = null; }
  return id || 'web';
}

/** The effective policy for a platform id: the per-platform
 *  default, then 'auto'. The first argument is accepted for
 *  signature compatibility only - stored v4.1-v4.3 values are
 *  NOT read (v5.0.4, team review: this function used to honor
 *  them while the module header said they are ignored, so one
 *  future caller would have silently resurrected a stale
 *  per-platform route choice the product no longer offers). */
function policyOf(platformRoutes, platformId) {
  return ROUTE_DEFAULTS[platformId] || 'auto';
}

/**
 * The proxy argument for one engine call, given the policy and the
 * live tunnel snapshot ('' when the tunnel is down):
 *   'direct'        -> 'direct' (explicit; main maps it to no proxy
 *                      and skips its route fallback, so the call can
 *                      never leak onto the tunnel)
 *   'tunnel'/'auto' -> the tunnel snapshot. When it is '' the main
 *                      process still does the right thing per call
 *                      kind: downloads wait for the tunnel attempt to
 *                      settle; info/search try tunnel then direct.
 */
function routeArg(policy, tunnelProxy) {
  if (policy === 'direct') return 'direct';
  return tunnelProxy || '';
}

const routesApi = { ROUTE_POLICIES, ROUTE_DEFAULTS, isAparatHost, routeIdForUrl, policyOf, routeArg };
if (typeof module !== 'undefined' && module.exports) module.exports = routesApi;
if (typeof window !== 'undefined') window.KamanRoutes = routesApi;

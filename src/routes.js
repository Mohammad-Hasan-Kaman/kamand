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
 * The route policy for one URL (v6.0.0): the platform defaults
 * above, refined by what the full test measured.
 *
 *   - Aparat is 'direct' (its own rule, unchanged).
 *   - A detected platform (YouTube, Instagram, ...) keeps its
 *     platform default: the platforms carry their own account
 *     and bot-wall machinery, and their smart route is part of
 *     it. The measured table deliberately does not override
 *     them (one archive-resolver extractor's direct download
 *     once posed as evidence about youtube.com itself).
 *   - An Iranian host (.ir) is 'direct': from Iran it is the
 *     user's own network by definition, and from anywhere else
 *     it answers directly too - the tunnel is only a detour.
 *   - A site the test proved downloads on the user's own
 *     connection is 'direct' - it never pays the tunnel detour.
 *   - A site that only downloaded through the app's separate
 *     connection is 'tunnel'.
 *   - Anything else keeps the smart default ('auto').
 *
 * `routeOf(url)` is the measured lookup (sitedata.routeForUrl),
 * injected like `detect` so this module stays dependency-free.
 */
function policyForUrl(url, detect, routeOf) {
  const id = routeIdForUrl(url, detect);
  if (id === 'aparat') return 'direct';
  if (id !== 'web') return ROUTE_DEFAULTS[id] || 'auto';
  let host = '';
  try { host = new URL(String(url || '')).hostname.toLowerCase(); } catch (_) { /* not a URL */ }
  if (/(^|\.)ir$/.test(host)) return 'direct';
  let measured = null;
  try { measured = typeof routeOf === 'function' ? routeOf(url) : null; } catch (_) { measured = null; }
  if (measured === 'direct') return 'direct';
  if (measured === 'tunnel') return 'tunnel';
  return 'auto';
}

/**
 * The user's connection mode over the per-site policy (v6.0.0):
 * the Settings control offers three plain choices and the mode
 * is the whole point of two of them, so it wins outright.
 *   'auto'   - the per-site policy decides (smart routing);
 *   'direct' - my own connection: everything direct, the app's
 *              separate connection is never used;
 *   'tunnel' - the app's own separate connection: everything
 *              rides it, whatever the per-site policy says.
 * An unknown mode value behaves as 'auto'.
 */
function effectivePolicy(connMode, sitePolicy) {
  if (connMode === 'direct') return 'direct';
  if (connMode === 'tunnel') return 'tunnel';
  return sitePolicy || 'auto';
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

const routesApi = { ROUTE_POLICIES, ROUTE_DEFAULTS, isAparatHost, routeIdForUrl, policyOf, routeArg, policyForUrl, effectivePolicy };
if (typeof module !== 'undefined' && module.exports) module.exports = routesApi;
if (typeof window !== 'undefined') window.KamanRoutes = routesApi;

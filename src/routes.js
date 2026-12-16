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
 * Defaults: the five platforms are 'auto'; Aparat is 'direct-first' -
 * it is an Iranian service, so from Iran the tunnel only adds a
 * detour, and from abroad it stays reachable without one (with the
 * tunnel as fallback when direct fails, v6.1.0). Aparat has no platform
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
  // Twitch (6.2.23): the measured table calls it direct, but
  // live on the owner's connection direct extraction takes
  // ~20 s while the tunnel answers in ~3 s (2026-12-15) - the
  // platform default wins over the measured entry, like
  // YouTube's, and a tunnel-egress refusal still earns the
  // direct leg through the engine ladder (src/yt.js
  // isEgressRejection, Twitch arm).
  twitch: 'auto',
  // Dailymotion (6.2.28): the measured table calls it direct, but
  // live on the owner's connection the direct leg times out
  // (graphql.api.dailymotion.com) while the tunnel answers in
  // seconds - same call as Twitch above, platform default wins.
  dailymotion: 'auto',
  // Bilibili (6.2.29): the measured table calls it direct, but
  // live on the owner's connection the direct leg times out
  // (www.bilibili.com, probed 2026-12-16) while the tunnel
  // answers at once (with its 412 egress refusal, which the
  // engine ladder then walks past) - same call as Dailymotion
  // and Twitch above, platform default wins.
  bilibili: 'auto',
  // TED, SoundCloud, Facebook, Telegram (6.2.30): the measured
  // table calls them direct, but live on the owner's connection
  // 2026-12-16 TED downloads direct at ~320 KiB/s vs ~3.6 MiB/s
  // through the tunnel, and SoundCloud/Facebook/Telegram direct
  // time out at 20 s while the tunnel answers in ~2 s - same call
  // as Twitch/Dailymotion/Bilibili above, platform default wins.
  // LinkedIn stays measured-direct: direct was measured fast
  // (0.9 s) the same day.
  // Archive.org (6.2.36): the card answers direct in ~1 s, but
  // the media host times out direct on the owner's connection
  // (measured live 2026-12-16: 7 direct download attempts timed
  // out, the same job completed through the tunnel in auto) -
  // same call as TED above, platform default wins.
  archive: 'auto',
  ted: 'auto',
  soundcloud: 'auto',
  facebook: 'auto',
  telegram: 'auto',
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

/**
 * Iranian hosts (v6.1.0, owner's order): every .ir host, plus
 * Aparat - the one Iranian service the catalogue carries on a
 * .com domain. These hosts get the 'direct-first' policy: they
 * connect on the user's own connection with nothing in between
 * (from Iran that is the fast road, and the tunnel is only a
 * detour), in EVERY connection mode - but direct-first is not
 * direct-only: when a direct attempt fails, the app's separate
 * connection may step in as the fallback (the owner's same-day
 * correction of the first, harder wording).
 */
function isIranianHost(url) {
  let host = '';
  try { host = new URL(String(url || '')).hostname.replace(/^www\./, '').replace(/\.+$/, '').toLowerCase(); }
  catch (_) { return false; }
  if (!host) return false;
  return /(^|\.)ir$/.test(host) || /(^|\.)aparat\.com$/.test(host);
}

/**
 * Round 29 (6.1.42): hosts that refuse the app's normal egress (the
 * WARP tunnel exit, an Iranian IP) with a bare HTTP 403 - probed
 * live 2026-12-11 (r6140-antibot): Mixcloud 19.90 MB, Streamable
 * 3.80 MB and Audius 5.15 MB all downloaded through an alternate
 * egress while the WARP-IR exit 104.28.246.163 answered 403 under
 * every impersonation (chrome/firefox/safari) - an IP block, not
 * a TLS fingerprint, so no impersonation is offered for them.
 * This list is a classification only: the engine consults it
 * (isEgressRejection in src/yt.js) so a bare 403 on one of these
 * hosts counts as an egress refusal and earns the rest of the
 * ladder instead of failing at once. It grants no route exception
 * (6.2.1, owner's order): these hosts walk the same ladder as
 * every platform - normal route, then the country exit, then
 * Psiphon. Subdomains included.
 */
const EGRESS_REFUSING_HOSTS = ['mixcloud.com', 'streamable.com', 'audius.co'];
function refusesNormalEgress(url) {
  let host = '';
  try { host = new URL(String(url || '')).hostname.replace(/^www\./, '').replace(/\.+$/, '').toLowerCase(); }
  catch (_) { return false; }
  if (!host) return false;
  return EGRESS_REFUSING_HOSTS.some((h) => host === h || host.endsWith('.' + h));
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
 *   - Aparat is 'direct-first' (its own rule; v6.1.0 - it is an
 *     Iranian service, so the Iranian rule below covers it).
 *   - A detected platform (YouTube, Instagram, ...) keeps its
 *     platform default: the platforms carry their own account
 *     and bot-wall machinery, and their smart route is part of
 *     it. The measured table deliberately does not override
 *     them (one archive-resolver extractor's direct download
 *     once posed as evidence about youtube.com itself).
 *   - An Iranian host (.ir) is 'direct-first' (v6.1.0, owner's
 *     order): direct in every connection mode, for speed, with
 *     the tunnel as fallback when direct fails - never the
 *     other way round.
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
  if (id === 'aparat') return 'direct-first';
  // A platform with its own default keeps it (its own account and
  // bot-wall machinery own the route). A service id WITHOUT a
  // platform default (GitHub, Facebook, ...) falls through to the
  // measured table below like 'web' does - returning 'auto' here
  // would throw away its measured 'direct' policy (v6.1.7, round 7).
  if (id !== 'web' && Object.prototype.hasOwnProperty.call(ROUTE_DEFAULTS, id)) return ROUTE_DEFAULTS[id];
  if (isIranianHost(url)) return 'direct-first';
  let measured = null;
  try { measured = typeof routeOf === 'function' ? routeOf(url) : null; } catch (_) { measured = null; }
  // 6.2.23: a measured-direct site (Twitch is the reported
  // case) is 'measured-direct', not plain 'direct': direct was
  // proven first, so it goes first, but a direct failure must
  // still earn the rest of the ladder (the tunnel, then the
  // engine's alternate egress) instead of dying on the one
  // route. effectivePolicy below turns it into 'direct-first'
  // in auto mode and honours an explicit tunnel/direct mode.
  if (measured === 'direct') return 'measured-direct';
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
 *
 * One exception (v6.1.0, owner's order): a 'direct-first' site
 * policy (Iranian hosts) keeps its direct-first shape in EVERY
 * mode - including 'tunnel', where the separate connection then
 * serves as this host's fallback instead of its first route,
 * and including 'direct', where the fallback stays available
 * for a host that cannot be reached directly.
 */
function effectivePolicy(connMode, sitePolicy) {
  if (sitePolicy === 'direct-first') return 'direct-first';
  // 6.2.23: measured-direct keeps the user's explicit mode -
  // 'tunnel' means everything rides the app's connection and
  // 'direct' means nothing does - and only in auto does it
  // become the direct-first ladder shape. (The Iranian-host
  // 'direct-first' above is the owner's every-mode exception;
  // a measured site is not.)
  if (sitePolicy === 'measured-direct') {
    if (connMode === 'tunnel') return 'tunnel';
    if (connMode === 'direct') return 'direct';
    return 'direct-first';
  }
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
 *   'direct-first'  -> 'direct-first' (explicit; main tries the
 *                      direct route first and the tunnel second -
 *                      for extraction calls inside withRouteFallback,
 *                      and for downloads by spawning direct while
 *                      the queue flips the job to the tunnel if the
 *                      direct attempt fails)
 *   'tunnel'/'auto' -> the tunnel snapshot. When it is '' the main
 *                      process still does the right thing per call
 *                      kind: downloads wait for the tunnel attempt to
 *                      settle; info/search try tunnel then direct.
 */
function routeArg(policy, tunnelProxy) {
  if (policy === 'direct') return 'direct';
  if (policy === 'direct-first' || policy === 'measured-direct') return 'direct-first';
  return tunnelProxy || '';
}

/**
 * Round 19, item 1: whether the boot pump must wait for the
 * tunnel to settle instead of starting restored jobs at once.
 * The boot used to pump while the proxy was still '', so in
 * tunnel mode every restored job spawned with route '' and
 * failed at once with tunnel-unavailable - one zombie failed
 * row per launch (round 18 human test: 6 rows = 6 launches).
 * Hold only when the mode needs the tunnel, it has not
 * settled yet (still 'checking'), and a queued job exists:
 * a mode that never uses the tunnel, a tunnel already up, a
 * settled failure ('offline'/'error'), or an empty queue all
 * pump at once. The tunnel-status handler pumps when the
 * tunnel comes up; the caller re-pumps after
 * BOOT_PUMP_TUNNEL_WAIT_MS so a tunnel that never settles
 * cannot strand the queue - those jobs then fail honestly.
 */
const BOOT_PUMP_TUNNEL_WAIT_MS = 45000;
function shouldHoldBootPump(connMode, tunnelProxy, tunnelState, hasQueuedJobs) {
  return connMode === 'tunnel' && !tunnelProxy && tunnelState === 'checking' && !!hasQueuedJobs;
}

/**
 * The yt-dlp --proxy value for one Electron resolveProxy answer
 * (v6.1.6, TikTok): resolveProxy reports the OS proxy as
 * "PROXY host:port", "SOCKS5 host:port", "SOCKS host:port" or
 * "HTTPS host:port" - or a '; '-joined list, first entry wins -
 * and "DIRECT" when nothing is configured. yt-dlp wants a URL:
 * http:// for PROXY, https:// for HTTPS, socks5h:// for SOCKS
 * (DNS through the proxy, so geo-DNS follows the proxy's egress
 * instead of the machine's). An empty, DIRECT or unparsable
 * answer means no proxy (''). The tunnel's own address never
 * reaches this parser: the probe session main resolves through
 * is never pointed at the tunnel, and the default-session
 * fallback strips it first (see main.js resolveSystemProxy).
 */
function systemProxyForResolveProxy(raw) {
  const first = String(raw || '').split(';')[0].trim();
  if (!first || /^DIRECT$/i.test(first)) return '';
  const m = /^(PROXY|SOCKS5?|HTTPS)\s+(\S+)$/i.exec(first);
  if (!m) return '';
  const host = m[2];
  if (!/:\d+$/.test(host)) return '';
  const kind = m[1].toUpperCase();
  if (kind === 'PROXY') return `http://${host}`;
  if (kind === 'HTTPS') return `https://${host}`;
  return `socks5h://${host}`; // SOCKS / SOCKS5
}

const routesApi = { ROUTE_POLICIES, ROUTE_DEFAULTS, isAparatHost, isIranianHost, refusesNormalEgress, EGRESS_REFUSING_HOSTS, routeIdForUrl, policyOf, routeArg, policyForUrl, effectivePolicy, systemProxyForResolveProxy, shouldHoldBootPump, BOOT_PUMP_TUNNEL_WAIT_MS };
if (typeof module !== 'undefined' && module.exports) module.exports = routesApi;
if (typeof window !== 'undefined') window.KamanRoutes = routesApi;

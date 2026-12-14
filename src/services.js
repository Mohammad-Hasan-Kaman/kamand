'use strict';
/**
 * KamanTube - popular services registry + supported-host knowledge
 * (v4.6, shared, pure).
 *
 * Until v4.5 the Home page carried the engine's full site directory
 * (1,100+ tiles). The owner's v4.6 call: that directory goes away
 * VISUALLY - Home shows only a curated set of popular services -
 * while link support itself stays as wide as the engine: pasting a
 * link from any site the engine knows still opens that site's own
 * page, and a link from a site the engine does not know is answered
 * plainly ("not supported yet - message the developer") instead of
 * a dressed-up generic failure.
 *
 * v4.7 pruning (owner's order): the grid keeps only genuinely
 * mainstream services - 16 tiles. Vimeo, Dailymotion, Bilibili,
 * VK, Internet Archive, Bandcamp, Rumble and Streamable lost
 * their tiles (declined, single-region, or niche services);
 * LinkedIn and Aparat stay by the owner's explicit call. Losing
 * a tile is not losing support: isKnownHost() below still knows
 * every one of those hosts (through the canonical site table,
 * and for VK through PRUNED_HOSTS, since VK was only ever known
 * via its tile), so a pasted link keeps opening its own site
 * page exactly as before.
 *
 * This module is the knowledge behind both halves:
 *   SERVICES          the curated tiles (order = Home grid order);
 *   serviceForUrl()   the popular service a URL belongs to, if any;
 *   isKnownHost()     the engine knows this host (a popular service,
 *                     a platform host, or a host in the canonical
 *                     site-domain table behind the old directory);
 *   isDirectFileUrl() the URL names a downloadable file outright
 *                     (media or document/archive extension), which
 *                     is always supported whatever the host.
 *
 * Loaded by the renderer as a plain script (window.KamanServices)
 * and by the unit tests through require(). Top-level names here are
 * unique across the renderer's shared global scope.
 */

const SERVICES = [
  // The dedicated platform sections first (full provider pages).
  { id: 'youtube', name: 'YouTube', domain: 'youtube.com', provider: 'youtube' },
  { id: 'instagram', name: 'Instagram', domain: 'instagram.com', provider: 'instagram' },
  { id: 'tiktok', name: 'TikTok', domain: 'tiktok.com', provider: 'tiktok' },
  { id: 'pinterest', name: 'Pinterest', domain: 'pinterest.com', provider: 'pinterest' },
  { id: 'x', name: 'X', domain: 'x.com', provider: 'x' },
  { id: 'play', name: 'Google Play', domain: 'play.google.com', provider: 'play' },
  // Popular services on the shared site page. Each entry is a
  // service the engine really reads (a yt-dlp extractor or one of
  // the app's own resolvers: GitHub releases, Spotify/Apple Music
  // track matching, Aparat's own API) - nothing is listed on hope.
  { id: 'github', name: 'GitHub', nameKey: 'svcGithub', domain: 'github.com', hosts: ['github.com'] },
  { id: 'spotify', name: 'Spotify', nameKey: 'svcSpotify', domain: 'spotify.com', hosts: ['open.spotify.com', 'spotify.com', 'play.spotify.com'] },
  { id: 'applemusic', name: 'Apple Music', nameKey: 'svcAppleMusic', domain: 'music.apple.com', hosts: ['music.apple.com'] },
  { id: 'linkedin', name: 'LinkedIn', nameKey: 'svcLinkedin', domain: 'linkedin.com', hosts: ['linkedin.com', 'lnkd.in'] },
  { id: 'facebook', name: 'Facebook', nameKey: 'svcFacebook', domain: 'facebook.com', hosts: ['facebook.com', 'fb.watch'] },
  { id: 'twitch', name: 'Twitch', nameKey: 'svcTwitch', domain: 'twitch.tv', hosts: ['twitch.tv'] },
  { id: 'soundcloud', name: 'SoundCloud', nameKey: 'svcSoundcloud', domain: 'soundcloud.com', hosts: ['soundcloud.com'] },
  { id: 'aparat', name: 'Aparat', nameKey: 'svcAparat', domain: 'aparat.com', hosts: ['aparat.com'] },
  { id: 'telegram', name: 'Telegram', nameKey: 'svcTelegram', domain: 't.me', hosts: ['t.me', 'telegram.me'] },
  { id: 'reddit', name: 'Reddit', nameKey: 'svcReddit', domain: 'reddit.com', hosts: ['reddit.com', 'redd.it'] },
  // Added 6.2.10 at the owner's order (TubeGrab's platform list):
  // the ones missing from the popular tiles. YouTube Shorts and
  // Instagram Reels need no tile of their own - they are YouTube
  // and Instagram links and already open those pages.
  { id: 'vimeo', name: 'Vimeo', nameKey: 'svcVimeo', descKey: 'svcVimeoDesc', domain: 'vimeo.com', hosts: ['vimeo.com'] },
  { id: 'dailymotion', name: 'Dailymotion', nameKey: 'svcDailymotion', descKey: 'svcDailymotionDesc', domain: 'dailymotion.com', hosts: ['dailymotion.com', 'dai.ly'] },
  { id: 'bilibili', name: 'Bilibili', nameKey: 'svcBilibili', descKey: 'svcBilibiliDesc', domain: 'bilibili.com', hosts: ['bilibili.com', 'b23.tv'] },
  { id: 'ted', name: 'TED', nameKey: 'svcTed', descKey: 'svcTedDesc', domain: 'ted.com', hosts: ['ted.com'] },
  { id: 'archive', name: 'Archive.org', nameKey: 'svcArchive', descKey: 'svcArchiveDesc', domain: 'archive.org', hosts: ['archive.org'] },
];

/**
 * Hosts of services pruned from the Home grid in v4.7 that the
 * canonical site table does not cover: they stay engine-known
 * (a pasted link still opens the site page), they just have no
 * tile. The other pruned services resolve through the table.
 */
const PRUNED_HOSTS = ['vk.com', 'vkvideo.ru', 'vk.ru'];

function svcHostOf(url) {
  // Same normalization as providers.hostOf (trailing dots stripped), so a
  // spelling like reddit.com. is recognized here too (v5.0.4 team review).
  try { return new URL(String(url || '')).hostname.replace(/^www\./, '').replace(/\.+$/, '').toLowerCase(); }
  catch (_) { return ''; }
}

function svcHostMatches(host, domain) {
  return !!host && !!domain && (host === domain || host.endsWith('.' + domain));
}

function serviceHosts(service) {
  const out = new Set(service.hosts || []);
  if (service.domain) out.add(service.domain);
  // A provider-backed service also answers on every host its
  // provider declares (youtu.be, pin.it, twitter.com, ...).
  const pr = svcProviders();
  if (service.provider && pr) {
    const p = pr.PROVIDERS.find((x) => x.id === service.provider);
    if (p) for (const h of p.hosts) out.add(h);
  }
  return [...out];
}

function serviceForUrl(url) {
  const h = svcHostOf(url);
  if (!h) return null;
  for (const s of SERVICES) {
    if (serviceHosts(s).some((d) => svcHostMatches(h, d))) return s;
  }
  return null;
}

function serviceById(id) {
  return SERVICES.find((s) => s.id === id) || null;
}

/* -------------------------------------------------- shared data ---- */
let svcSiteData = null;
try { svcSiteData = require('./sitedata'); } catch (_) { /* renderer */ }
if (!svcSiteData && typeof window !== 'undefined') svcSiteData = window.KamanSiteData;

let svcProvidersMod = null;
try { svcProvidersMod = require('./providers'); } catch (_) { /* renderer */ }
if (!svcProvidersMod && typeof window !== 'undefined') svcProvidersMod = window.KamanProviders;
function svcProviders() { return svcProvidersMod; }

let svcFilesMod = null;
try { svcFilesMod = require('./files'); } catch (_) { /* renderer */ }
if (!svcFilesMod && typeof window !== 'undefined') svcFilesMod = window.KamanFiles;

/** Every host the engine's canonical site table knows, as a Set. */
let svcDomainSet = null;
function knownDomains() {
  if (svcDomainSet) return svcDomainSet;
  svcDomainSet = new Set();
  if (svcSiteData && svcSiteData.SITE_DOMAINS) {
    for (const d of Object.values(svcSiteData.SITE_DOMAINS)) svcDomainSet.add(String(d).toLowerCase());
  }
  return svcDomainSet;
}

/**
 * True when the engine knows this URL's host: a popular service, a
 * platform host, or any host in the canonical site-domain table
 * (the data behind the old directory, subdomains included). This
 * decides the difference between "open its own page" and the
 * not-supported answer; it deliberately does NOT claim that a
 * specific page on a known host will parse - that stays the info
 * call's verdict.
 */
function isKnownHost(url) {
  const h = svcHostOf(url);
  if (!h) return false;
  if (serviceForUrl(url)) return true;
  if (PRUNED_HOSTS.some((d) => svcHostMatches(h, d))) return true;
  const pr = svcProviders();
  if (pr && pr.PROVIDERS.some((p) => pr.canHandle(p, url))) return true;
  const set = knownDomains();
  // The host itself, then each parent domain (music.youtube.com
  // knows youtube.com's table entry through its own key, but a
  // random subdomain of a listed host is still that site).
  let cur = h;
  for (;;) {
    if (set.has(cur)) return true;
    const dot = cur.indexOf('.');
    if (dot < 0) return false;
    cur = cur.slice(dot + 1);
  }
}

const SVC_MEDIA_EXTS = [
  'mp4', 'webm', 'mkv', 'mov', 'avi', 'm4v', 'ts',
  'mp3', 'm4a', 'aac', 'ogg', 'opus', 'wav', 'flac',
  'jpg', 'jpeg', 'png', 'gif', 'webp',
];

/**
 * The URL names a downloadable file outright (a document/archive
 * from src/files.js, or a media file). Such links are supported on
 * ANY host - the file itself is the download, no extractor needed.
 */
function isDirectFileUrl(url) {
  let ext = '';
  try {
    const name = new URL(String(url || '')).pathname.split('/').pop() || '';
    const dot = name.lastIndexOf('.');
    ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
  } catch (_) { return false; }
  if (!ext) return false;
  if (SVC_MEDIA_EXTS.includes(ext)) return true;
  return !!(svcFilesMod && svcFilesMod.FILE_EXTS.includes(ext));
}

/** Everything the fetch flow may treat as supported. */
function isSupportedUrl(url) {
  if (!/^https?:\/\//i.test(String(url || '').trim())) return false;
  return isKnownHost(url) || isDirectFileUrl(url);
}

/**
 * The measured tier of a URL's host (v5.1.0, from the full-test
 * truth table via src/sitedata.js): proven / fetch / login, or
 * null when the host is unmeasured or resolved by the app itself.
 * This is the catalogue view only - it never decides whether a
 * download may be tried (see isSupportedUrl).
 */
function catalogueTierFor(url) {
  const h = svcHostOf(url);
  if (!h) return null;
  if (!svcSiteData || !svcSiteData.statusForDomain) return null;
  return svcSiteData.statusForDomain(h);
}

/** True when the URL belongs to the measured catalogue (proven,
 * fetch-verified, or login-required). Broken, dead, geo-locked
 * and untested hosts are not catalogued: their links fall through
 * to the generic flow, where the download engine still tries them. */
function isCatalogued(url) {
  const t = catalogueTierFor(url);
  return t === 'proven' || t === 'fetch' || t === 'login';
}

const serviceApi = {
  SERVICES, PRUNED_HOSTS, serviceForUrl, serviceById, serviceHosts,
  isKnownHost, isDirectFileUrl, isSupportedUrl, svcHostOf, svcHostMatches,
  catalogueTierFor, isCatalogued,
};
if (typeof module !== 'undefined' && module.exports) module.exports = serviceApi;
if (typeof window !== 'undefined') window.KamanServices = serviceApi;

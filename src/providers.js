'use strict';
/**
 * KamanTube - platform provider registry (Universal Download Engine).
 *
 * One shared contract for every platform module:
 *   canHandle(url)        -> boolean
 *   detect(url)           -> provider id
 *   getCapabilities(id)   -> capability flags actually backed by yt-dlp
 *
 * Extraction and downloading for all providers run through the same
 * yt-dlp service; a provider only adds URL detection, capability flags
 * and platform-specific limits. Nothing here claims a capability that
 * the underlying extractor does not really have.
 *
 * Loaded by the renderer as a plain script (window.KamanProviders) and
 * by the main process through require().
 */

const PROVIDERS = [
  {
    id: 'youtube',
    nameKey: 'platformYouTube',
    noteKey: 'noteYouTube',
    hosts: ['youtube.com', 'youtu.be', 'music.youtube.com', 'youtube-nocookie.com'],
    features: ['featSearch', 'featPlaylists', 'featChannels', 'featSubtitles', 'featQualities', 'featAudio', 'featVideoOnly'],
    capabilities: {
      search: true, playlists: true, subtitles: true, thumbnail: true,
      qualities: true, audioExtract: true, videoOnly: true, collections: true,
    },
  },
  {
    id: 'pinterest',
    nameKey: 'platformPinterest',
    noteKey: 'notePinterest',
    hosts: ['pinterest.com', 'pin.it'],
    // The tail is a real TLD shape (com, fr, co.uk, com.au, ...) - an open
    // [a-z.]+ also swallowed lookalikes like pinterest.com.evil.com, which
    // then received this platform's identity AND its saved sign-in
    // (v5.0.4 team review).
    hostPattern: /(^|\.)pinterest\.[a-z]{2,3}(\.[a-z]{2})?$/,
    features: ['featBoards', 'featImages', 'featQualities', 'featChannels', 'featAudio', 'featVideoOnly'],
    capabilities: {
      search: false, playlists: true, subtitles: false, thumbnail: true,
      qualities: true, audioExtract: true, videoOnly: true, collections: true, images: true,
    },
  },
  {
    id: 'instagram',
    nameKey: 'platformInstagram',
    noteKey: 'noteInstagram',
    hosts: ['instagram.com'],
    features: ['featCarousel', 'featImages', 'featStories', 'featLogin', 'featAudio', 'featVideoOnly'],
    capabilities: {
      search: false, playlists: true, subtitles: false, thumbnail: true,
      qualities: false, audioExtract: true, videoOnly: true, collections: true, images: true,
      loginMayBeRequired: true,
    },
  },
  {
    id: 'tiktok',
    nameKey: 'platformTikTok',
    noteKey: 'noteTikTok',
    hosts: ['tiktok.com', 'vm.tiktok.com', 'vt.tiktok.com'],
    features: ['featChannels', 'featQualities', 'featAudio', 'featVideoOnly', 'featImages'],
    capabilities: {
      search: false, playlists: true, subtitles: false, thumbnail: true,
      qualities: true, audioExtract: true, videoOnly: true, collections: true, images: true,
    },
  },
  {
    id: 'x',
    nameKey: 'platformX',
    noteKey: 'noteX',
    hosts: ['x.com', 'twitter.com'],
    features: ['featChannels', 'featQualities', 'featAudio', 'featVideoOnly', 'featImages'],
    capabilities: {
      search: false, playlists: true, subtitles: false, thumbnail: true,
      qualities: true, audioExtract: true, videoOnly: true, collections: true, images: true,
    },
  },
  {
    // Google Play (v4.2): not a yt-dlp platform - its page exists so
    // the APK flow (src/gplay.js) has a visible home. Detection maps
    // play.google.com here so Play links get the platform page, the
    // per-platform route policy and the Home strip tile; the detail
    // flow itself is the Play card, unchanged since v4.1.
    id: 'play',
    nameKey: 'platformPlay',
    noteKey: 'notePlay',
    hosts: ['play.google.com'],
    features: [],
    capabilities: {
      search: false, playlists: false, subtitles: false, thumbnail: false,
      qualities: false, audioExtract: false, collections: false,
    },
  },
  {
    // GitHub (v6.1.7, round 7): release links get the GitHub name
    // instead of "other sites". No native media - the flow is the
    // release-asset resolver in src/github.js.
    id: 'github',
    nameKey: 'svcGithub',
    hosts: ['github.com'],
    features: [],
    capabilities: {
      search: false, playlists: false, subtitles: false, thumbnail: false,
      qualities: false, audioExtract: false, collections: false,
    },
  },
  {
    // Spotify (v6.1.7, round 7): DRM-locked, no direct download -
    // the flow is the matched-on-YouTube path in src/streammatch.js.
    // Capabilities describe the matched result, not native extraction.
    id: 'spotify',
    nameKey: 'svcSpotify',
    hosts: ['open.spotify.com', 'spotify.com', 'play.spotify.com'],
    features: ['featAudio', 'featVideoOnly'],
    capabilities: {
      search: false, playlists: false, subtitles: false, thumbnail: true,
      qualities: true, audioExtract: true, videoOnly: true, collections: false,
    },
  },
  {
    // Apple Music (v6.1.7, round 7): same matched-on-YouTube flow
    // as Spotify.
    id: 'applemusic',
    nameKey: 'svcAppleMusic',
    hosts: ['music.apple.com'],
    features: ['featAudio', 'featVideoOnly'],
    capabilities: {
      search: false, playlists: false, subtitles: false, thumbnail: true,
      qualities: true, audioExtract: true, videoOnly: true, collections: false,
    },
  },
  {
    // LinkedIn (v6.1.7, round 7): lnkd.in short links resolve to
    // linkedin.com posts; video posts extract via the stock
    // extractor (verified 2026-12-04: generic extractor, 1 format,
    // 32 s on the owner's link, tunnel and system proxy both).
    id: 'linkedin',
    nameKey: 'svcLinkedin',
    hosts: ['linkedin.com', 'lnkd.in'],
    features: ['featAudio', 'featVideoOnly'],
    capabilities: {
      search: false, playlists: false, subtitles: false, thumbnail: true,
      qualities: true, audioExtract: true, videoOnly: true, collections: false,
    },
  },
  {
    // Facebook (v6.1.7, round 7).
    id: 'facebook',
    nameKey: 'svcFacebook',
    hosts: ['facebook.com', 'fb.com', 'fb.watch'],
    features: ['featAudio', 'featVideoOnly'],
    capabilities: {
      search: false, playlists: false, subtitles: false, thumbnail: true,
      qualities: false, audioExtract: true, videoOnly: true, collections: false,
    },
  },
  {
    // Twitch (v6.1.7, round 7): twitch.tv clips and streams; the
    // streamscharts.com aggregator is NOT twitch.tv and stays 'web'
    // (its clip slug resolves to a real twitch.tv clip link).
    id: 'twitch',
    nameKey: 'svcTwitch',
    hosts: ['twitch.tv'],
    features: ['featAudio', 'featVideoOnly'],
    capabilities: {
      search: false, playlists: false, subtitles: false, thumbnail: true,
      qualities: true, audioExtract: true, videoOnly: true, collections: false,
    },
  },
  {
    // SoundCloud (v6.1.7, round 7).
    id: 'soundcloud',
    nameKey: 'svcSoundcloud',
    hosts: ['soundcloud.com'],
    features: ['featAudio'],
    capabilities: {
      search: false, playlists: false, subtitles: false, thumbnail: true,
      qualities: true, audioExtract: true, collections: false,
    },
  },
  {
    // Aparat (v6.1.7, round 7): the Iranian video service; its
    // route policy stays 'direct-first' in src/routes.js.
    id: 'aparat',
    nameKey: 'svcAparat',
    hosts: ['aparat.com'],
    features: ['featAudio', 'featVideoOnly'],
    capabilities: {
      search: false, playlists: false, subtitles: false, thumbnail: true,
      qualities: true, audioExtract: true, videoOnly: true, collections: false,
    },
  },
  {
    // Telegram (v6.1.7, round 7): public post/channel media.
    id: 'telegram',
    nameKey: 'svcTelegram',
    hosts: ['t.me', 'telegram.me'],
    features: ['featAudio', 'featVideoOnly'],
    capabilities: {
      search: false, playlists: false, subtitles: false, thumbnail: true,
      qualities: true, audioExtract: true, videoOnly: true, collections: false,
    },
  },
  {
    // Reddit (v6.1.7, round 7). Round 8: every reddit.com post
    // link needs a signed-in account (yt-dlp: "Account
    // authentication is required") - the in-app login in
    // src/weblogin.js is the path, and the flag below says so.
    // A bare v.redd.it media link is the exception: its files
    // serve anonymously (src/reddit.js).
    id: 'reddit',
    nameKey: 'svcReddit',
    hosts: ['reddit.com', 'redd.it'],
    features: ['featLogin', 'featAudio', 'featVideoOnly'],
    capabilities: {
      search: false, playlists: false, subtitles: false, thumbnail: true,
      qualities: true, audioExtract: true, videoOnly: true, collections: false,
      loginMayBeRequired: true,
    },
  },
  {
    // Vimeo (round 8): yt-dlp 2026.11.23 refuses every video
    // anonymously - "The web client only works when logged-in" -
    // so Vimeo is a login platform like Instagram, with its
    // in-app login in src/weblogin.js. Vimeo was pruned from the
    // Home grid in v4.7 (owner's order) and stays pruned: the
    // entry gives pasted links their platform page and login row,
    // not a tile.
    id: 'vimeo',
    nameKey: 'svcVimeo',
    hosts: ['vimeo.com'],
    features: ['featLogin', 'featAudio', 'featVideoOnly'],
    capabilities: {
      search: false, playlists: true, subtitles: false, thumbnail: true,
      qualities: true, audioExtract: true, videoOnly: true, collections: false,
      loginMayBeRequired: true,
    },
  },
  {
    // Dailymotion, Bilibili, TED, Archive.org (6.2.28): tiles since
    // 6.2.10 but no provider entry, so detect() fell back to 'web'
    // and every tag read "other sites" in the queue, on link entry
    // and on the site page. Entries give them their own identity
    // everywhere detect() is consulted.
    id: 'dailymotion',
    nameKey: 'svcDailymotion',
    hosts: ['dailymotion.com', 'dai.ly'],
    features: ['featAudio', 'featVideoOnly'],
    capabilities: {
      search: false, playlists: true, subtitles: false, thumbnail: true,
      qualities: true, audioExtract: true, videoOnly: true, collections: false,
    },
  },
  {
    id: 'bilibili',
    nameKey: 'svcBilibili',
    hosts: ['bilibili.com', 'b23.tv'],
    features: ['featAudio', 'featVideoOnly'],
    capabilities: {
      search: false, playlists: true, subtitles: false, thumbnail: true,
      qualities: true, audioExtract: true, videoOnly: true, collections: false,
    },
  },
  {
    id: 'ted',
    nameKey: 'svcTed',
    hosts: ['ted.com'],
    features: ['featAudio', 'featVideoOnly'],
    capabilities: {
      search: false, playlists: false, subtitles: true, thumbnail: true,
      qualities: true, audioExtract: true, videoOnly: true, collections: false,
    },
  },
  {
    id: 'archive',
    nameKey: 'svcArchive',
    hosts: ['archive.org'],
    features: ['featAudio', 'featVideoOnly'],
    capabilities: {
      search: false, playlists: true, subtitles: false, thumbnail: true,
      qualities: true, audioExtract: true, videoOnly: true, collections: true,
    },
  },
];

const FALLBACK = {
  id: 'web',
  nameKey: 'platformWeb',
  noteKey: 'noteWeb',
  hosts: [],
  features: ['featQualities', 'featPlaylists', 'featAudio', 'featVideoOnly'],
  capabilities: {
    search: false, playlists: true, subtitles: true, thumbnail: true,
    qualities: true, audioExtract: true, videoOnly: true, collections: true, images: true,
  },
};

/* Named provHostOf, never plain hostOf (v5.0.4, live finding):
 * in the renderer every src script shares ONE global scope, and
 * gplay/ig/github each declared their own global hostOf - the
 * last-loaded one silently replaced this one for every caller,
 * and theirs does not strip trailing dots, so the blocklist
 * mirror in the renderer waved pornhub.com. straight past.
 * A private name cannot be shadowed. */
function provHostOf(url) {
  // A trailing dot is the same host (pornhub.com. IS pornhub.com
  // to every resolver) - it must not walk past the blocklist or
  // provider matching (v5.0.3, fuzz finding).
  try { return new URL(String(url)).hostname.replace(/^www\./, '').replace(/\.+$/, '').toLowerCase(); }
  catch (_) { return ''; }
}

/**
 * SoundCloud multi-track pages (round 9, bug hunt): a user profile
 * (soundcloud.com/<user>) or a set (soundcloud.com/<user>/sets/<set>)
 * is a track list, not one track. The info endpoint fully extracts
 * every entry before answering - on a 356-track profile the DRM
 * tracks and the per-track 403s kill the whole call after minutes
 * of grinding, while the flat playlist endpoint lists it in
 * seconds. The renderer treats these shapes as playlist-shaped so
 * the flat endpoint is tried first (info stays the fallback).
 * A two-segment soundcloud.com/<user>/<track> is one track and
 * must NOT match.
 */
function isSoundCloudPlaylistUrl(url) {
  let u;
  try { u = new URL(String(url || '').trim()); } catch (_) { return false; }
  if (!/^(www\.)?soundcloud\.com$/i.test(u.hostname || '')) return false;
  const segs = (u.pathname || '').split('/').filter(Boolean);
  if (segs.length === 1) return true; // profile: all tracks
  if (segs.length >= 3 && segs[1] === 'sets') return true; // set
  return false;
}

function canHandle(provider, url) {
  const h = provHostOf(url);
  if (!h) return false;
  // A provider matches when its host pattern matches OR one of its
  // listed hosts does. (The pattern alone missed listed short-link
  // hosts such as pin.it, which fell through to the generic provider.)
  if (provider.hostPattern && provider.hostPattern.test(h)) return true;
  return provider.hosts.some((x) => h === x || h.endsWith('.' + x));
}

function detect(url) {
  if (!/^https?:\/\//i.test(String(url || '').trim())) return null;
  for (const p of PROVIDERS) if (canHandle(p, url)) return p.id;
  return 'web';
}

function getProvider(id) {
  return PROVIDERS.find((p) => p.id === id) || FALLBACK;
}

function getCapabilities(id) {
  return getProvider(id).capabilities;
}

/**
 * What kind of listing a URL points at, for the Playlists & Profiles
 * page: a real playlist, a channel, a user profile, or a board.
 * Returns an i18n key (kindPlaylist / kindChannel / kindProfile / kindBoard).
 */
function kindOf(url) {
  const id = detect(url);
  let path = '';
  try { path = new URL(String(url)).pathname; } catch (_) { return 'kindPlaylist'; }
  if (id === 'youtube') {
    if (/[?&]list=/.test(String(url)) || /\/playlist/.test(path)) return 'kindPlaylist';
    if (/^\/(channel|c|user|@)/.test(path)) return 'kindChannel';
    // A plain watch link is a video, not a playlist (v5.0.4,
    // team review): the kind line announced "playlist" for it
    // while the loader mounted a video.
    return 'kindVideo';
  }
  if (id === 'pinterest') {
    if (/\/pin\//.test(path)) return 'kindProfile'; // single pin, not a listing
    const seg = path.split('/').filter(Boolean);
    return seg.length >= 2 ? 'kindBoard' : 'kindProfile';
  }
  if (id === 'instagram' || id === 'tiktok' || id === 'x') return 'kindProfile';
  return 'kindPlaylist';
}

/* ---------------------------------------------------------- blocking -- */
/**
 * Built-in adult-site blocklist (hostnames; subdomains included).
 * The user explicitly asked that downloads from such platforms are
 * refused. Enforced in the main process for every info/playlist/
 * download call, and pre-checked in the renderer for instant feedback.
 * Product decision (v3.1, at the owner's order): the filter is built
 * in, comprehensive and ALWAYS on - there is no Settings section for
 * it and no user control can weaken or extend it.
 */
const ADULT_HOSTS = [
  // Free tube sites
  'pornhub.com', 'pornhubpremium.com', 'xvideos.com', 'xnxx.com',
  'xhamster.com', 'xhamsterlive.com', 'redtube.com', 'youporn.com',
  'spankbang.com', 'eporner.com', 'porntrex.com', 'faphouse.com',
  'tube8.com', 'beeg.com', 'txxx.com', 'porndig.com', 'porn.com',
  'sex.com', 'youjizz.com', 'drtuber.com', 'tnaflix.com', 'empflix.com',
  'keezmovies.com', 'extremetube.com', 'alphaporno.com', 'sunporno.com',
  'perfectgirls.net', 'cliphunter.com', 'pornhost.com',
  'largeporntube.com', 'watchmygf.com', 'porntube.com', 'jizzbunker.com',
  'fuq.com', 'zbporn.com', 'hqporner.com', 'pornerbros.com',
  'dinotube.com', 'uflash.com', 'vporn.com', 'nudevista.com',
  'fapster.com', 'ok.xxx', 'porn300.com', 'motherless.com',
  'efukt.com', 'imagefap.com', 'heavyr.com', 'xtube.com',
  // Live cam sites
  'chaturbate.com', 'livejasmin.com', 'stripchat.com', 'bongacams.com',
  'myfreecams.com', 'streamate.com', 'camsoda.com', 'flirt4free.com',
  'liveprivates.com', 'xlovecam.com', 'amateur.tv', 'imlive.com',
  'cams.com',
  // Pay / studio / subscription sites
  'brazzers.com', 'onlyfans.com', 'fansly.com', 'manyvids.com',
  'clips4sale.com', 'bangbros.com', 'mofos.com', 'realitykings.com',
  'naughtyamerica.com', 'digitalplayground.com', 'playboy.com',
  'penthouse.com', 'hustler.com', 'vivid.com', 'wicked.com',
  'twistys.com', 'babes.com', 'xart.com', 'metart.com', 'nubiles.com',
  'teamskeet.com', 'fakehub.com', 'letsdoeit.com', 'vixen.com',
  'blacked.com', 'tushy.com', 'deeper.com', 'slayed.com', 'mylf.com',
  'evilangel.com', 'kink.com', 'hardx.com', 'elegantangel.com',
  // Hentai / adult anime & boorus
  'hanime.tv', 'hentaihaven.xxx', 'rule34.xxx', 'rule34.paheal.net',
  'nhentai.net', 'e-hentai.org', 'exhentai.org', 'hitomi.la',
  'fakku.net', 'gelbooru.com', 'xbooru.com', 'danbooru.donmai.us',
  'hentai2read.com', 'hentai-foundry.com', 'sankakucomplex.com',
  // Erotica
  'literotica.com', 'asstr.org',
  // Adult extractors surfaced by the v3.3 directory audit (their sites
  // also appear in yt-dlp's extractor list, so their hosts block too)
  'cam4.com', 'cammodels.com', 'hellporno.com', 'lovehomeporn.com',
  'moviefap.com', 'pornbox.com', 'pornotube.com', 'webcamera.pl',
  'xxxymovies.com', 'zenporn.com', 'rule34video.com', 'pornflip.com',
  'porntop.com',
  // Adult platforms the app's own site catalogue lists as supported
  // (v5.0.4 team review): their names carry no adult token, which is how
  // earlier audits missed them - they block like every other entry here.
  'redgifs.com', '4tube.com', 'fux.com',
];

function hostBlocked(host, list) {
  if (!host) return false;
  return list.some((d) => host === d || host.endsWith('.' + d));
}

/** Always-on filter: the built-in list decides, nothing else. */
function isBlocked(url) {
  const host = provHostOf(url);
  if (!host) return false;
  return hostBlocked(host, ADULT_HOSTS);
}

/* ------------------------------------------------- sites directory -- */
/**
 * Adult sites in yt-dlp's extractor list, as normalized site keys
 * (lowercase, alphanumerics only). The Home directory never shows them;
 * ADULT_HOSTS above blocks their URLs at download time. Derived from the
 * ADULT_HOSTS stems plus the adult extractors yt-dlp ships whose hosts
 * were not in the download blocklist (added there too, v3.3).
 */
const ADULT_SITES = [
  'pornhub', 'xvideos', 'xnxx', 'xhamster', 'redtube', 'youporn',
  'spankbang', 'eporner', 'porntrex', 'faphouse', 'tube8', 'beeg', 'txxx',
  'porndig', 'porn', 'sex', 'youjizz', 'drtuber', 'tnaflix', 'empflix',
  'keezmovies', 'extremetube', 'alphaporno', 'sunporno', 'perfectgirls',
  'cliphunter', 'pornhost', 'largeporntube', 'watchmygf', 'porntube',
  'pornotube', 'jizzbunker', 'fuq', 'zbporn', 'hqporner', 'pornerbros',
  'dinotube', 'uflash', 'vporn', 'nudevista', 'fapster', 'porn300',
  'motherless', 'efukt', 'imagefap', 'heavyr', 'xtube', 'chaturbate',
  'livejasmin', 'stripchat', 'bongacams', 'myfreecams', 'streamate',
  'camsoda', 'flirt4free', 'liveprivates', 'xlovecam', 'amateurtv',
  'imlive', 'cams', 'brazzers', 'onlyfans', 'fansly', 'manyvids',
  'clips4sale', 'bangbros', 'mofos', 'realitykings', 'naughtyamerica',
  'digitalplayground', 'playboy', 'penthouse', 'hustler', 'vivid',
  'wicked', 'twistys', 'babes', 'xart', 'metart', 'nubiles', 'teamskeet',
  'fakehub', 'letsdoeit', 'vixen', 'blacked', 'tushy', 'deeper', 'slayed',
  'mylf', 'evilangel', 'kink', 'behindkink', 'hardx', 'elegantangel',
  'hanime', 'hentaihaven', 'rule34', 'rule34video', 'nhentai', 'ehentai',
  'exhentai', 'hitomi', 'fakku', 'gelbooru', 'xbooru', 'danbooru',
  'hentai2read', 'hentaifoundry', 'sankakucomplex', 'literotica', 'asstr',
  'cam4', 'cammodels', 'hellporno', 'lovehomeporn', 'moviefap',
  'nubilesporn', 'pornbox', 'webcamerapl', 'xxxymovies', 'zenporn',
  'pornflip', 'porntop',
  // v5.0.4 team review: catalogue-listed adult platforms (see ADULT_HOSTS)
  'redgifs', '4tube', 'fux',
];

/**
 * Reduce yt-dlp's raw extractor list to the main site of each service
 * (owner's v3.3 call): entries yt-dlp itself marks CURRENTLY BROKEN are
 * dropped, every "site:variant" entry folds into its base site, the
 * generic fallback (not a site) is dropped, and adult sites never
 * appear. A site's display name keeps the spelling of its bare
 * extractor when one exists.
 */
/**
 * Adult FAMILIES: sub-extractors of these services carry no colon
 * (PornHubUser, YouPornCategory...), so membership is a prefix test.
 * Every extractor under one of these names belongs to the adult
 * service itself - there are no innocent lookalikes under them.
 */
const ADULT_FAMILIES = [
  'pornhub', 'youporn', 'xvideos', 'xhamster', 'xnxx', 'redtube',
  'spankbang', 'chaturbate', 'stripchat', 'bongacams', 'camsoda',
  'tnaflix', 'eporner', 'brazzers', 'onlyfans', 'manyvids', 'clips4sale',
  'nhentai', 'rule34',
];

let SITEDATA = null;
try { SITEDATA = require('./sitedata'); } catch (_) { /* renderer: window global below */ }
if (!SITEDATA && typeof window !== 'undefined') SITEDATA = window.KamanSiteData;

function cleanSiteList(names) {
  const byKey = new Map();
  const put = (display) => {
    const key = String(display).toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!key || key === 'generic' || ADULT_SITES.includes(key)) return;
    // v4.5: entries the site audit proved are not destination sites
    // (yt-dlp-internal test extractors, embed technology, B2B
    // platforms) never reach the directory.
    if (SITEDATA && SITEDATA.isDroppedSite(display)) return;
    if (ADULT_FAMILIES.some((f) => key.startsWith(f))) return;
    if (!byKey.has(key)) byKey.set(key, display);
  };
  const usable = (Array.isArray(names) ? names : []).filter(
    (n) => typeof n === 'string' && !/currently broken/i.test(n));
  for (const n of usable) if (!n.includes(':')) put(n);
  for (const n of usable) if (n.includes(':')) put(n.split(':')[0]);
  return [...byKey.values()]
    .sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
}

const api = {
  PROVIDERS, FALLBACK, detect, getProvider, getCapabilities, canHandle, hostOf: provHostOf,
  kindOf, ADULT_HOSTS, isBlocked, ADULT_SITES, ADULT_FAMILIES, cleanSiteList, isSoundCloudPlaylistUrl,
};
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof window !== 'undefined') window.KamanProviders = api;

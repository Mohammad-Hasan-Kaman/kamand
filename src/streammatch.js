'use strict';
/**
 * KamanTube - Spotify / Apple Music stream matching (pure parts).
 *
 * Spotify and Apple Music are DRM-locked: no direct download exists
 * and yt-dlp has no extractor for their track pages. The standard
 * approach (used by the big downloader bots): read the track's title
 * and artist from public metadata, search YouTube for the same track,
 * and download THAT as audio.
 *
 * This module holds the pure, testable parts: URL detection and the
 * metadata parsers. The HTTP fetches happen in the main process
 * (Electron net, which follows the app session proxy / tunnel).
 */

function hostOf(url) {
  try { return new URL(String(url || '')).hostname.replace(/^www\./, '').toLowerCase(); }
  catch (_) { return ''; }
}

/** A Spotify URL the stream-match flow can read (6.2.9): track,
 * album, playlist, episode, show and artist pages all answer
 * oEmbed with a title (measured live 2026-12-14 for album and
 * playlist), and spotify.link short links redirect to one of
 * them. Before this only /track/ matched, so an album or
 * playlist link fell through to yt-dlp and the user got its raw
 * "[DRM] The requested site is known to use DRM protection"
 * error (owner report 2026-12-14). */
function isSpotifyUrl(url) {
  const h = hostOf(url);
  if (h === 'spotify.link') return true;
  if (h !== 'open.spotify.com' && h !== 'spotify.com' && h !== 'play.spotify.com') return false;
  try {
    return /\/(track|album|playlist|episode|show|artist)\//.test(new URL(String(url)).pathname);
  } catch (_) { return false; }
}


/** Spotify entity kind + id from a URL (incl. /intl-xx/ prefix). */
function spotifyEntity(url) {
  try {
    const m = /\/(track|album|playlist|episode|show|artist)\/([A-Za-z0-9]+)/.exec(new URL(String(url)).pathname);
    return m ? { kind: m[1], id: m[2] } : null;
  } catch (_) { return null; }
}

/**
 * "Name Subtitle" query from a Spotify embed page's __NEXT_DATA__.
 * oEmbed alone is not enough for shows/episodes: measured live
 * 2026-12-14, the show 6a2iplbs7jxkMdEbUNo17H answered oEmbed with
 * title "Carrie" and no author, so the YouTube search was the bare
 * word "Carrie" and every hit's info failed, surfacing the raw
 * "yt-dlp failed" error. The embed entity carries the subtitle
 * ("Stephen King"), which makes the search specific.
 */
function spotifyEmbedQuery(html) {
  const m = /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(String(html || ''));
  if (!m) return '';
  let data = null;
  try { data = JSON.parse(m[1]); } catch (_) { return ''; }
  const entity = data && data.props && data.props.pageProps && data.props.pageProps.state
    && data.props.pageProps.state.data && data.props.pageProps.state.data.entity;
  if (!entity) return '';
  const name = String(entity.name || entity.title || '').trim();
  const sub = String(entity.subtitle || '').trim();
  return [name, sub].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
}

/** An Apple Music song URL (music.apple.com/.../song/... or album ?i=). */
function isAppleMusicUrl(url) {
  if (hostOf(url) !== 'music.apple.com') return false;
  try {
    const u = new URL(String(url));
    return /\/song\//.test(u.pathname) || (/\/album\//.test(u.pathname) && u.searchParams.has('i'));
  } catch (_) { return false; }
}

function isStreamMatchUrl(url) {
  return isSpotifyUrl(url) || isAppleMusicUrl(url);
}

/** "Title Artist" search query from a Spotify oEmbed response object. */
function spotifyQuery(oembed) {
  const d = oembed || {};
  const title = String(d.title || '').trim();
  const author = String(d.author_name || '').trim();
  return [title, author].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
}

/**
 * "Name Artist" search query from an Apple Music song page's HTML:
 * the JSON-LD MusicRecording block first, the <title> tag (minus the
 * Apple Music suffix) as fallback - the same order the reference bot
 * uses.
 */
function appleQuery(html) {
  const s = String(html || '');
  const blocks = s.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g) || [];
  for (const b of blocks) {
    let data = null;
    try { data = JSON.parse(b.replace(/<[^>]+>/g, '')); } catch (_) { continue; }
    const items = Array.isArray(data) ? data : [data];
    for (const it of items) {
      if (!it || typeof it !== 'object') continue;
      if (it['@type'] !== 'MusicRecording' && it['@type'] !== 'MusicAlbum') continue;
      const name = String(it.name || '').trim();
      const by = it.byArtist && typeof it.byArtist === 'object' ? String(it.byArtist.name || '').trim() : '';
      if (name) return [name, by].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
    }
  }
  const t = /<title>([\s\S]*?)<\/title>/.exec(s);
  if (t) {
    const title = t[1].replace(/\s*[–—-]\s*Apple Music.*$/i, '').replace(/\s+/g, ' ').trim();
    if (title) return title;
  }
  return '';
}

/** Which streaming service a URL belongs to: 'spotify' | 'apple' | null. */
function streamSource(url) {
  if (isSpotifyUrl(url)) return 'spotify';
  if (isAppleMusicUrl(url)) return 'apple';
  return null;
}


/**
 * Relevance of a YouTube hit title to the searched query: shared
 * distinctive words. Without it the first hit whose info extraction
 * merely succeeds wins, however unrelated (measured 2026-12-14:
 * the Carrie show card landed on an Interview with the Vampire
 * clip). Hits sharing no distinctive word are not a match.
 */
const MATCH_STOP = new Set(['audio', 'official', 'video', 'the', 'and', 'feat', 'ft', 'remix', 'lyrics']);
function matchTokens(text) {
  return String(text || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9\u0600-\u06FF]+/).filter((w) => w.length > 2 && !MATCH_STOP.has(w));
}
function matchScore(query, title) {
  const q = new Set(matchTokens(query));
  if (!q.size) return 0;
  const t = new Set(matchTokens(title));
  let n = 0;
  for (const w of q) if (t.has(w)) n++;
  return n;
}
function rankHits(query, hits) {
  return (hits || [])
    .map((h, i) => ({ h, i, score: matchScore(query, h && h.title) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => (b.score - a.score) || (a.i - b.i))
    .map((x) => x.h);
}

/**
 * The info result when a track's title was read but YouTube has no
 * match for it (v6.1.7, round 7, item 32 contract): the UI shows a
 * "no match" state with the searched title and a real next step,
 * never a dead end. The renderer keys on matchStatus === 'none'.
 */
function noMatchInfo(source, query, url) {
  const q = String(query || '').trim();
  return {
    type: 'stream-match',
    matchStatus: 'none',
    streamMatch: { source: source || null, query: q },
    title: q,
    searchedTitle: q,
    url: url || '',
    uploader: '',
    views: 0,
    duration: 0,
    thumb: '',
    description: '',
    qualities: [],
    audio: null,
  };
}

module.exports = {
  isSpotifyUrl, isAppleMusicUrl, isStreamMatchUrl, spotifyQuery, spotifyEntity,
  spotifyEmbedQuery, appleQuery, streamSource, matchScore, rankHits,
  noMatchInfo,
};

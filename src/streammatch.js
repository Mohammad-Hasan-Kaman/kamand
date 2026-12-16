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
  if (!m) {
    // Region-walled embed pages can drop __NEXT_DATA__ entirely;
    // the raw HTML still carries name/subtitle JSON fields
    // (measured live 2026-12-14: embed query came back empty and
    // the long oEmbed marketing title was searched verbatim).
    const nm = /"name"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(String(html || ''));
    const sb = /"subtitle"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(String(html || ''));
    const un = (v) => { try { return JSON.parse('"' + v + '"'); } catch (_) { return v; } };
    const name = nm ? un(nm[1]).trim().split(/\s*[:\u2013\u2014]\s*/)[0].trim() : '';
    const sub = sb ? un(sb[1]).trim() : '';
    return [name, sub].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  }
  let data = null;
  try { data = JSON.parse(m[1]); } catch (_) { return ''; }
  const entity = data && data.props && data.props.pageProps && data.props.pageProps.state
    && data.props.pageProps.state.data && data.props.pageProps.state.data.entity;
  if (!entity) return '';
  // The entity name can be the long marketing title ("Carrie: An
  // iconic chiller from the No. 1 bestseller, now a major TV
  // series"); searching that verbatim finds nothing (6.2.11).
  // The part before the colon is the actual title.
  const name = String(entity.name || entity.title || '').trim().split(/\s*[:\u2013\u2014]\s*/)[0].trim();
  const sub = String(entity.subtitle || '').trim();
  return [name, sub].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
}

/** An Apple Music URL the stream-match flow can read (6.2.13):
 * song, album, playlist, artist, station and podcast pages.
 * Before this only song/album?i= matched, so a playlist link
 * fell through to yt-dlp and the user got its raw
 * "Unsupported URL" error (owner report 2026-12-14). */
function isAppleMusicUrl(url) {
  if (hostOf(url) !== 'music.apple.com') return false;
  try {
    return /\/(song|album|playlist|artist|station|podcast|music-video)\//.test(new URL(String(url)).pathname);
  } catch (_) { return false; }
}

/** Apple Music entity kind from a URL: 'song' | 'album' | ... */
function appleEntity(url) {
  try {
    const u = new URL(String(url));
    // 6.2.32: an album address carrying ?i=<song id> IS that
    // song's page (Apple's own title says "Song ... by ...").
    // Reading it as 'album' searched "<title> <artist>
    // playlist" and the card landed on an unrelated playlist
    // (measured live 2026-12-16: the chosen Rick Astley track
    // came back as a 15:47 pop-song playlist).
    if (u.searchParams.get('i')) return 'song';
    const m = /\/(song|album|playlist|artist|station|podcast|music-video)\//.exec(u.pathname);
    return m ? m[1] : '';
  } catch (_) { return ''; }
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
      if (!/MusicRecording|MusicAlbum|MusicPlaylist|MusicGroup|PodcastSeries/.test(String(it['@type'] || ''))) continue;
      const name = String(it.name || '').trim();
      const by = it.byArtist && typeof it.byArtist === 'object' ? String(it.byArtist.name || '').trim() : '';
      if (name) return [name, by].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
    }
  }
  const t = /<title>([\s\S]*?)<\/title>/.exec(s);
  if (t) {
    const title = t[1].replace(/\s*[–—-]\s*Apple Music.*$/i, '')
      .replace(/\s*[–—-]?\s*(Playlist|Album|Single|EP)$/i, '')
      .replace(/[\u200e\u200f]/g, '')
      .replace(/\s+/g, ' ').trim();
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
/**
 * Search variants for a stream-match query (6.2.11). A Spotify
 * show/episode is a podcast or audiobook, not a song: searching
 * "Carrie Stephen King audio" returned trailers and the Europe
 * song, none of which is the book, so the card said "not found
 * on YouTube" while full audiobooks exist (owner report
 * 2026-12-14). Show/episode searches try audiobook and podcast
 * first; tracks keep the plain audio search.
 */
function searchQueries(query, kind) {
  const q = String(query || '').trim();
  if (!q) return [];
  if (kind === 'show' || kind === 'episode' || kind === 'podcast') {
    return [`${q} audiobook`, `${q} podcast`, `${q} audio`, q];
  }
  if (kind === 'playlist' || kind === 'album' || kind === 'station') {
    return [`${q} playlist`, `${q} audio`, q];
  }
  return [`${q} audio`, q];
}
const TRAILER_RE = /\b(trailer|teaser|official video|music video|lyrics)\b/i;
function rankHits(query, hits, kind) {
  // 6.2.32: the kind decides what a long hit means. For a
  // show/episode/album/playlist the long hit IS the content;
  // for one chosen track/song a 15-minute "playlist" hit that
  // merely shares the title words is the wrong content, and
  // the old unconditional long-hit bonus crowned it over the
  // track itself (measured live 2026-12-16, Apple Music).
  const single = kind === 'track' || kind === 'song';
  return (hits || [])
    .map((h, i) => {
      let score = matchScore(query, h && h.title);
      // A long hit is the book/episode itself; a trailer or song
      // sharing the title word is not (6.2.11).
      if (score > 0 && h && Number(h.duration) >= 600) score += single ? -3 : 2;
      if (single && score > 0 && h && /\bplaylist\b/i.test(String(h.title || ''))) score -= 3;
      // The book/episode itself says so in the title; an interview
      // about it shares every query word and otherwise ties (6.2.11).
      if (score > 0 && h && /\b(audiobook|podcast|full book)\b/i.test(String(h.title || ''))) score += 3;
      if (score > 0 && h && TRAILER_RE.test(String(h.title || ''))) score -= 2;
      return { h, i, score };
    })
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

/** Short title for a show/episode query: drop the marketing
 * suffix after the colon ("Carrie: An iconic chiller..." ->
 * "Carrie"), keeping any author words after it out of the way.
 * Applied when the embed read fails and only the long oEmbed
 * title remains (6.2.11). */
function cleanShowQuery(query) {
  return String(query || '').trim().split(/\s*[:\u2013\u2014]\s*/)[0].trim();
}

module.exports = {
  isSpotifyUrl, isAppleMusicUrl, appleEntity, isStreamMatchUrl, spotifyQuery, spotifyEntity,
  spotifyEmbedQuery, appleQuery, streamSource, matchScore, rankHits,
  searchQueries, cleanShowQuery, noMatchInfo,
};

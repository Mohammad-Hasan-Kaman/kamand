'use strict';
/**
 * KamanTube - Aparat resolver.
 *
 * yt-dlp's Aparat extractor is broken against Aparat's current pages
 * (verified 2026-11-09 with the bundled yt-dlp 2026.10.26:
 * "Unable to extract og:title"), and the watch page itself is now a
 * Next.js SPA shell with no metadata in the HTML. Aparat's own JSON
 * API still answers, though:
 *
 *   GET https://www.aparat.com/etc/api/video/videohash/<hash>
 *
 * returns the title, poster, duration, view count and file_link_all:
 * a real quality ladder of direct signed .mp4 URLs. This module holds
 * the pure parts (hash extraction, response shaping); the fetch lives
 * in src/yt.js.
 */

function hostOf(url) {
  try { return new URL(String(url || '')).hostname.replace(/^www\./, '').toLowerCase(); }
  catch (_) { return ''; }
}

/** The video hash of an aparat.com/v/<hash> URL, or null. */
function aparatHash(url) {
  if (!/(^|\.)aparat\.com$/.test(hostOf(url))) return null;
  try {
    const seg = new URL(String(url)).pathname.split('/').filter(Boolean);
    if (seg[0] === 'v' && seg[1]) return seg[1];
  } catch (_) { /* not a URL */ }
  return null;
}

function isAparatUrl(url) {
  return !!aparatHash(url);
}

/**
 * Shape an /etc/api/video response into the info object the renderer
 * already understands (same shape as YtdlpService._videoShape), with
 * two additions:
 *   resolvedFrom: 'aparat'
 *   directMap: { <height>: <direct mp4 URL> } - the download step
 *   picks the URL for the chosen (or best) height from here.
 */
function parseAparatInfo(json, pageUrl) {
  const v = (json && json.video) || null;
  if (!v) return null;
  const ladder = Array.isArray(v.file_link_all) ? v.file_link_all : [];
  const directMap = {};
  const qualities = [];
  for (const item of ladder) {
    const m = /(\d{3,4})\s*p/i.exec(String(item && item.profile || ''));
    const url = item && Array.isArray(item.urls) ? item.urls[0] : '';
    if (!m || !url) continue;
    const height = parseInt(m[1], 10);
    if (directMap[height]) continue;
    directMap[height] = url;
    qualities.push({
      formatId: `aparat-${height}`,
      height,
      fps: 30,
      ext: 'mp4',
      size: 0,
      hdr: false,
    });
  }
  qualities.sort((a, b) => b.height - a.height);
  if (!qualities.length) {
    // No ladder: fall back to the single default file link, if any.
    if (v.file_link) {
      directMap[0] = String(v.file_link);
      qualities.push({ formatId: 'aparat-0', height: 0, fps: 30, ext: 'mp4', size: 0, hdr: false });
    } else {
      return null;
    }
  }
  const best = qualities[0];
  return {
    type: 'video',
    id: String(v.id || aparatHash(pageUrl) || ''),
    url: pageUrl,
    title: String(v.title || ''),
    uploader: String(v.username || v.sender_name || ''),
    views: Number(v.visit_cnt) || 0,
    duration: Number(v.duration) || 0,
    thumb: String(v.big_poster || v.small_poster || ''),
    uploadDate: '',
    description: String(v.description || '').slice(0, 1200),
    subtitles: [],
    autoSubtitles: [],
    qualities,
    audio: null,
    resolvedFrom: 'aparat',
    directMap,
    bestHeight: best ? best.height : 0,
  };
}

module.exports = { aparatHash, isAparatUrl, parseAparatInfo };

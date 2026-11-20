'use strict';
/**
 * KamanTube - GitHub release links (shared, pure parts).
 *
 * A github.com/<owner>/<repo>/releases link is a file list, not a
 * media page: yt-dlp can only shrug at it. The public REST API
 * answers anonymously (60 req/h per IP), so a release URL resolves
 * to its assets - name, size, direct download URL - and each asset
 * downloads through the plain-file path (src/files.js). A private
 * repository answers 404 to anonymous calls, which the UI states
 * plainly instead of dressing up as a media error.
 *
 * Pure module: URL parsing and response shaping only; the API call
 * lives in the main process.
 */

/* Private name (v5.0.4): a plain hostOf here would collide in
 * the renderer's shared global scope - see providers.js. */
function ghHostOf(url) {
  try { return new URL(String(url || '')).hostname.replace(/^www\./, '').toLowerCase(); }
  catch (_) { return ''; }
}

/**
 * Parse a GitHub release URL:
 *   /<o>/<r>/releases/tag/<tag>  -> { owner, repo, tag }
 *   /<o>/<r>/releases[/latest]   -> { owner, repo, tag: null } (latest)
 * Anything else (repo home, a single asset download link, other
 * hosts) -> null.
 */
function parseReleaseUrl(url) {
  if (ghHostOf(url) !== 'github.com') return null;
  let seg = [];
  try { seg = new URL(String(url)).pathname.split('/').filter(Boolean); } catch (_) { return null; }
  if (seg.length < 3 || seg[2] !== 'releases') return null;
  const [owner, repo] = seg;
  if (seg.length === 3 || (seg.length === 4 && seg[3] === 'latest')) {
    return { owner, repo, tag: null };
  }
  if (seg.length === 5 && seg[3] === 'tag' && seg[4]) {
    try { return { owner, repo, tag: decodeURIComponent(seg[4]) }; } catch (_) { return null; }
  }
  return null;
}

function isReleaseUrl(url) {
  return !!parseReleaseUrl(url);
}

/** The public REST endpoint for a parsed release URL. */
function apiUrlFor(parsed) {
  const base = `https://api.github.com/repos/${parsed.owner}/${parsed.repo}/releases`;
  return parsed.tag ? `${base}/tags/${encodeURIComponent(parsed.tag)}` : `${base}/latest`;
}

/**
 * Shape an API release object into the detail-page info object:
 * the asset list with the direct download URL of each file.
 * Assets without a download URL are dropped; a release with no
 * assets at all still shapes (the page can say so).
 */
function parseRelease(json, pageUrl, parsed) {
  if (!json || typeof json !== 'object') return null;
  const assets = (Array.isArray(json.assets) ? json.assets : [])
    .filter((a) => a && a.name && a.browser_download_url)
    .map((a) => ({
      name: String(a.name),
      size: Number(a.size) || 0,
      url: String(a.browser_download_url),
    }));
  return {
    type: 'github',
    title: `${parsed.owner}/${parsed.repo}`,
    name: String(json.name || json.tag_name || ''),
    tag: String(json.tag_name || parsed.tag || ''),
    url: pageUrl,
    assets,
  };
}

const githubApi = { parseReleaseUrl, isReleaseUrl, apiUrlFor, parseRelease };
if (typeof module !== 'undefined' && module.exports) module.exports = githubApi;
if (typeof window !== 'undefined') window.KamanGithub = githubApi;

'use strict';
/**
 * KamanTube - GitHub links (shared, pure parts).
 *
 * A github.com/<owner>/<repo> link - the repo page itself, its
 * releases page, one release, or one release file - is a file
 * list, not a media page: yt-dlp can only shrug at it ("Unsupported
 * URL", the owner's 6.1.50 final-test report). The public REST API
 * answers anonymously (60 req/h per IP), so every such URL
 * resolves to release assets - name, size, direct download URL -
 * and each asset downloads through the plain-file path
 * (src/files.js). A private repository answers 404 to anonymous
 * calls, which the UI states plainly instead of dressing up as a
 * media error. Beside the release files the card also offers
 * the source code as one zip (6.2.2, the owner's order): the
 * default branch on a repo card, the release's own tag on a
 * release card - and a public repo with no releases at all
 * still offers its source, with the plain ghNoReleases sentence
 * as a note on the card instead of an error that blocks it.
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

/* First path segments GitHub itself owns: github.com/settings is
 * not a repository, so a two-segment URL only counts as a repo
 * page when its first segment can be an owner. */
const ghReservedOwners = new Set([
  'about', 'account', 'apps', 'codespaces', 'collections', 'contact',
  'dashboard', 'explore', 'features', 'import', 'login', 'marketplace',
  'new', 'notifications', 'orgs', 'pricing', 'search', 'security',
  'settings', 'signup', 'site', 'sponsors', 'topics', 'trending', 'users',
]);

function ghSegments(url) {
  try { return new URL(String(url)).pathname.split('/').filter(Boolean); }
  catch (_) { return []; }
}

/**
 * Parse a repository page URL (6.2.0):
 *   /<o>/<r>  -> { owner, repo }   (a trailing .git is dropped)
 * Anything else (owner page, reserved GitHub pages, deeper paths)
 * -> null.
 */
function parseRepoUrl(url) {
  if (ghHostOf(url) !== 'github.com') return null;
  const seg = ghSegments(url);
  if (seg.length !== 2) return null;
  const owner = seg[0];
  const repo = seg[1].replace(/\.git$/i, '');
  if (ghReservedOwners.has(owner.toLowerCase())) return null;
  if (!/^[A-Za-z0-9-]+$/.test(owner)) return null;
  if (!repo || repo === '.' || repo === '..' || !/^[A-Za-z0-9_.-]+$/.test(repo)) return null;
  return { owner, repo };
}

/**
 * Parse a direct release-file URL (6.2.0):
 *   /<o>/<r>/releases/download/<tag>/<file>
 *     -> { owner, repo, tag, file }
 * A known file extension already routes these to the plain-file
 * card in the renderer; an extensionless or unknown-extension
 * asset (a bare binary, .AppImage, .deb) lands here instead of
 * dying in yt-dlp.
 */
function parseAssetUrl(url) {
  if (ghHostOf(url) !== 'github.com') return null;
  const seg = ghSegments(url);
  if (seg.length !== 6 || seg[2] !== 'releases' || seg[3] !== 'download') return null;
  try {
    return {
      owner: seg[0], repo: seg[1],
      tag: decodeURIComponent(seg[4]), file: decodeURIComponent(seg[5]),
    };
  } catch (_) { return null; }
}

/**
 * One parser for every GitHub link the app resolves itself:
 *   { kind: 'release', owner, repo, tag }  releases page / one release
 *   { kind: 'repo', owner, repo }          the repository page
 *   { kind: 'asset', owner, repo, tag, file }  one release file
 * Anything else -> null.
 */
function parseGithubUrl(url) {
  const asset = parseAssetUrl(url);
  if (asset) return { kind: 'asset', ...asset };
  const release = parseReleaseUrl(url);
  if (release) return { kind: 'release', ...release };
  const repo = parseRepoUrl(url);
  if (repo) return { kind: 'repo', ...repo };
  return null;
}

function isGithubUrl(url) {
  return !!parseGithubUrl(url);
}

/** The public REST endpoint for a parsed GitHub URL. A repo page
 * and a bare releases page both mean "the latest release"; one
 * release and one release file name their tag. */
function apiUrlFor(parsed) {
  const base = `https://api.github.com/repos/${parsed.owner}/${parsed.repo}/releases`;
  return parsed.tag ? `${base}/tags/${encodeURIComponent(parsed.tag)}` : `${base}/latest`;
}

/**
 * The releases-list endpoint (newest first, one entry). The
 * latest-release endpoint 404s both for a repo with no releases
 * at all and for one whose newest release is a prerelease; the
 * list tells them apart - [] is "no releases", a first entry is
 * the newest release there is.
 */
function releasesListUrlFor(parsed) {
  return `https://api.github.com/repos/${parsed.owner}/${parsed.repo}/releases?per_page=1`;
}

/** The repository endpoint: its answer carries default_branch,
 * which the source-code zip of a repo card is named and built
 * from. */
function repoApiUrlFor(parsed) {
  return `https://api.github.com/repos/${parsed.owner}/${parsed.repo}`;
}

/* A branch or tag as a file-name part: "feature/x" and "v1.2"
 * become "feature-x" and "v1.2". */
function sourceRefName(ref) {
  return String(ref || '').replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * The source-code zip as one more card asset (6.2.2): the whole
 * repository at one ref, from GitHub's own archive address (it
 * redirects to the zip; the plain-file path follows). The name
 * says what it is - <repo>-<ref>-source.zip - and `source: true`
 * lets the card label the row in the user's language instead of
 * showing only a file name. Size is unknown until it lands (0,
 * hidden by the card). A missing ref yields null, never a
 * guessed branch.
 */
/**
 * The card header image (6.2.2): the repository's social
 * preview (GitHub's og:image, 1200x630 like every other
 * platform's cover), with the owner's avatar as the fallback
 * the renderer's thumb chain already knows how to try. Both
 * load through the app session, i.e. the app's own connection
 * route, like every other thumbnail.
 */
function repoImage(parsed) {
  return {
    thumb: `https://opengraph.githubassets.com/1/${parsed.owner}/${parsed.repo}`,
    thumbFallback: `https://github.com/${parsed.owner}.png?size=460`,
  };
}

function sourceAsset(parsed, ref, isTag) {
  if (!ref) return null;
  const refPath = String(ref).split('/').map(encodeURIComponent).join('/');
  return {
    name: `${parsed.repo}-${sourceRefName(ref)}-source.zip`,
    size: 0,
    url: `https://github.com/${parsed.owner}/${parsed.repo}/archive/refs/${isTag ? 'tags' : 'heads'}/${refPath}.zip`,
    source: true,
  };
}

/**
 * Shape an API release object into the detail-page info object:
 * the asset list with the direct download URL of each file.
 * Assets without a download URL are dropped; a release with no
 * assets at all still shapes (the page can say so).
 */
function parseRelease(json, pageUrl, parsed, source) {
  if (!json || typeof json !== 'object') return null;
  const assets = (Array.isArray(json.assets) ? json.assets : [])
    .filter((a) => a && a.name && a.browser_download_url)
    .map((a) => ({
      name: String(a.name),
      size: Number(a.size) || 0,
      url: String(a.browser_download_url),
    }));
  // The source zip rides after the release files (6.2.2): the
  // caller passes the default branch's on a repo card; left
  // undefined it is this release's own tag. An explicit null
  // means no source row.
  const src = source === undefined
    ? sourceAsset(parsed, String(json.tag_name || parsed.tag || ''), true)
    : source;
  if (src && !assets.some((a) => a.name === src.name)) assets.push(src);
  return {
    type: 'github',
    title: `${parsed.owner}/${parsed.repo}`,
    ...repoImage(parsed),
    name: String(json.name || json.tag_name || ''),
    tag: String(json.tag_name || parsed.tag || ''),
    url: pageUrl,
    assets,
  };
}

/**
 * Shape a releases-list answer: the newest release as a
 * detail-page info object, or null when the list is empty (the
 * repo exists but has no releases - the caller says so plainly).
 */
function parseReleaseList(json, pageUrl, parsed, source) {
  if (!Array.isArray(json) || !json.length) return null;
  return parseRelease(json[0], pageUrl, parsed, source);
}

/**
 * Shape a repository with no releases (6.2.2): the card still
 * opens, offers the default branch's source zip, and carries
 * noReleases so the page can say plainly why there are no
 * release files - a note, not the old blocking error.
 */
function parseSourceInfo(parsed, pageUrl, branch) {
  const src = sourceAsset(parsed, branch, false);
  if (!src) return null;
  return {
    type: 'github',
    title: `${parsed.owner}/${parsed.repo}`,
    ...repoImage(parsed),
    name: '',
    tag: '',
    url: pageUrl,
    assets: [src],
    noReleases: true,
  };
}

/**
 * Shape a direct release-file link into the detail-page info
 * object: the one file, ready to download. When the release's API
 * answer is at hand the asset's real size and canonical URL ride
 * along; without it the link itself is the download URL and the
 * size stays unknown (0, hidden by the card) - the file must not
 * wait on an API call that may be rate-limited.
 */
function parseAssetInfo(parsed, pageUrl, releaseJson) {
  const assets = (releaseJson && Array.isArray(releaseJson.assets)) ? releaseJson.assets : [];
  const hit = assets.find((a) => a && String(a.name) === parsed.file && a.browser_download_url);
  const canonical = 'https://github.com/' + parsed.owner + '/' + parsed.repo
    + '/releases/download/' + encodeURIComponent(parsed.tag)
    + '/' + encodeURIComponent(parsed.file);
  return {
    type: 'github',
    title: `${parsed.owner}/${parsed.repo}`,
    ...repoImage(parsed),
    name: String((releaseJson && (releaseJson.name || releaseJson.tag_name)) || parsed.tag || ''),
    tag: String((releaseJson && releaseJson.tag_name) || parsed.tag || ''),
    url: pageUrl,
    assets: [{
      name: parsed.file,
      size: hit ? (Number(hit.size) || 0) : 0,
      url: hit ? String(hit.browser_download_url) : canonical,
    }, sourceAsset(parsed, parsed.tag, true)].filter(Boolean),
  };
}

/**
 * curl argv for one API call (v6.1.7, round 7): -i so the status
 * survives in the output, no redirect following (the API does not
 * redirect), 30 s cap. The proxy is one route's --proxy value
 * ('' = direct). The caller spawns curl per route and takes the
 * first 200.
 */
function curlArgsFor(apiUrl, proxy) {
  const args = ['-sS', '-i', '--max-time', '30'];
  if (proxy) args.push('--proxy', String(proxy));
  args.push('-H', 'Accept: application/vnd.github+json',
    '-H', 'User-Agent: Kamand');
  args.push(String(apiUrl));
  return args;
}

/**
 * Parse a `curl -i` stdout into { status, body, json } (v6.1.7,
 * round 7). Interim 1xx blocks and an HTTP proxy's CONNECT block
 * ("HTTP/1.1 200 Connection established") precede the real answer
 * and are skipped; the last header block is the response. Empty
 * or unparseable output (a curl-level failure) yields status 0.
 */
function parseCurlOutput(raw) {
  const out = { status: 0, body: '', json: null };
  let rest = String(raw || '');
  while (rest.startsWith('HTTP/')) {
    const end = /\r\n\r\n|\n\n/.exec(rest);
    if (!end) break;
    const head = rest.slice(0, end.index);
    const m = /^HTTP\/\S+\s+(\d{3})/.exec(head);
    if (m) out.status = Number(m[1]);
    rest = rest.slice(end.index + end[0].length);
    // A body that itself starts with HTTP/ is still the body: only
    // continue while what follows is a header block (a status line
    // followed by a blank line within a short window).
    if (!/^HTTP\/\S+\s+\d{3}[^\r\n]*\r?\n/.test(rest)) break;
  }
  out.body = rest;
  if (out.status === 200 && out.body) {
    try { out.json = JSON.parse(out.body); } catch (_) { out.json = null; }
  }
  return out;
}

const githubApi = {
  parseReleaseUrl, isReleaseUrl, parseRepoUrl, parseAssetUrl,
  parseGithubUrl, isGithubUrl, apiUrlFor, releasesListUrlFor,
  repoApiUrlFor, sourceAsset, repoImage,
  parseRelease, parseReleaseList, parseSourceInfo, parseAssetInfo,
  curlArgsFor, parseCurlOutput,
};
if (typeof module !== 'undefined' && module.exports) module.exports = githubApi;
if (typeof window !== 'undefined') window.KamanGithub = githubApi;

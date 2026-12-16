'use strict';
/**
 * KamanTube - direct file URL classification (shared, pure).
 *
 * A link that points straight at a non-media file (.zip, .pdf, .apk,
 * .torrent, ...) is not a media page: yt-dlp's generic extractor
 * rejects it ("Unsupported URL"). Such links download as plain files
 * instead - no quality picker, the file lands as-is. The extension
 * lists mirror the classification the reference Telegram bot uses;
 * media extensions are NOT here because yt-dlp handles those pages
 * and files better (formats, thumbnails, merging).
 *
 * Loaded by the renderer as a plain script (window.KamanFiles) and by
 * the unit tests through require().
 */

const FILE_EXTS = [
  'apk', 'zip', 'tar', 'gz', 'tgz', 'bz2', 'xz', 'rar', '7z',
  'pdf', 'epub', 'mobi', 'exe', 'msi', 'dmg', 'pkg', 'iso', 'img',
  'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'md', 'json',
  'csv', 'ttf', 'otf', 'torrent',
];

/** Lowercase extension of the URL's last path segment ('' when none). */
function urlExtension(url) {
  let path = '';
  try { path = new URL(String(url || '')).pathname; } catch (_) { return ''; }
  const name = path.split('/').pop() || '';
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

/** 'file' when the URL directly names a non-media file, else null. */
function classifyFileUrl(url) {
  return FILE_EXTS.includes(urlExtension(url)) ? 'file' : null;
}

/** Windows device names: illegal as a file name with ANY extension. */
const WIN_RESERVED = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/;

/**
 * Make a name Windows-legal, not merely separator-free (v5.0.3,
 * fuzz findings): the forbidden characters AND the control range
 * go, trailing dots/spaces go (Windows strips them itself, so a
 * name keeping them mismatches what lands on disk), a reserved
 * device name is prefixed out of the device namespace, and the
 * result is capped at the 255-character component limit with its
 * extension kept.
 */
function sanitizeFileName(name) {
  let n = String(name || '')
    .replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, '_')
    .trim()
    .replace(/[. ]+$/, '');
  if (WIN_RESERVED.test(n.split('.')[0].toUpperCase())) n = `_${n}`;
  if (n.length > 255) {
    const dot = n.lastIndexOf('.');
    const ext = dot > 0 && n.length - dot <= 10 ? n.slice(dot) : '';
    n = n.slice(0, 255 - ext.length).replace(/[. ]+$/, '') + ext;
  }
  return n;
}

/* 6.2.31: a page-scan pick is often named by its link text
 * ("lecture notes") while the real file hides behind a script
 * address (view.php?id=...) - the landed file then had NO
 * extension and would not open. The extension must come from
 * the answer itself: Content-Disposition first, then the final
 * address, then Content-Type. These pure helpers decide it. */
const CONTENT_TYPE_EXTS = {
  'application/pdf': 'pdf',
  'application/zip': 'zip', 'application/x-zip-compressed': 'zip',
  'application/x-rar-compressed': 'rar', 'application/vnd.rar': 'rar',
  'application/x-7z-compressed': '7z',
  'application/x-tar': 'tar', 'application/gzip': 'gz',
  'application/x-gzip': 'gz', 'application/x-bzip2': 'bz2',
  'application/x-xz': 'xz',
  'application/epub+zip': 'epub',
  'application/x-mobipocket-ebook': 'mobi',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'application/vnd.android.package-archive': 'apk',
  'application/x-msdownload': 'exe', 'application/x-msi': 'msi',
  'application/x-apple-diskimage': 'dmg',
  'application/x-iso9660-image': 'iso',
  'application/x-bittorrent': 'torrent',
  'application/json': 'json',
  'text/plain': 'txt', 'text/csv': 'csv', 'text/markdown': 'md',
  'video/mp4': 'mp4', 'video/webm': 'webm', 'video/x-matroska': 'mkv',
  'video/quicktime': 'mov', 'video/x-msvideo': 'avi',
  'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/aac': 'aac',
  'audio/ogg': 'ogg', 'audio/opus': 'opus', 'audio/wav': 'wav',
  'audio/x-wav': 'wav', 'audio/flac': 'flac',
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif',
  'image/webp': 'webp', 'image/svg+xml': 'svg', 'image/avif': 'avif',
  'font/ttf': 'ttf', 'font/otf': 'otf',
};

/** Extension a Content-Type names ('' when it names none). */
function extFromContentType(contentType) {
  const ct = String(contentType || '').split(';')[0].trim().toLowerCase();
  return CONTENT_TYPE_EXTS[ct] || '';
}

/** The filename a Content-Disposition header carries ('' when none). */
function dispositionFileName(header) {
  const h = String(header || '');
  const star = /filename\*\s*=\s*(?:[^']*'[^']*')?([^;]+)/i.exec(h);
  if (star) {
    let v = star[1].trim().replace(/^"|"$/g, '');
    try { v = decodeURIComponent(v); } catch (_) { /* keep raw */ }
    if (v) return v.split(/[\\/]/).pop() || '';
  }
  const plain = /filename\s*=\s*"([^"]+)"/i.exec(h)
    || /filename\s*=\s*([^;]+)/i.exec(h);
  if (plain) {
    let v = plain[1].trim().replace(/^"|"$/g, '');
    try { v = decodeURIComponent(v); } catch (_) { /* keep raw */ }
    return v.split(/[\\/]/).pop() || '';
  }
  return '';
}

/** Extensions that name a real file (not a script endpoint). */
const KNOWN_FILE_EXTS = new Set([
  ...FILE_EXTS,
  'mp4', 'webm', 'mkv', 'mov', 'avi', 'm4v', 'ts',
  'mp3', 'm4a', 'aac', 'ogg', 'opus', 'wav', 'flac',
  'jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'avif', 'bmp',
  'srt', 'vtt', 'ass', 'log', 'pcap', 'ova', 'vmdk', 'img',
]);

/** The real-file extension of a NAME ('' when none/script). */
function knownExtOfName(name) {
  const n = String(name || '');
  const dot = n.lastIndexOf('.');
  if (dot <= 0) return '';
  const ext = n.slice(dot + 1).toLowerCase();
  return KNOWN_FILE_EXTS.has(ext) ? ext : '';
}

/**
 * Give a landing name its real extension. A name that already
 * carries a known extension keeps it, unless the server's own
 * disposition name proves a different one. A script extension
 * (view.php) or no extension takes the proven extension.
 */
function fileNameWithExt(name, ext, provenExt) {
  const clean = sanitizeFileName(name) || 'download';
  const want = String(ext || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const proven = String(provenExt || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const have = knownExtOfName(clean);
  if (have && !(proven && proven !== have)) return clean;
  const use = proven || want;
  if (!use) return clean;
  // A name already ending in the wanted extension keeps it, even
  // when that extension is not a known one (file.bin + bin used
  // to land as file.bin.bin, stranding its file.bin.part).
  if (clean.toLowerCase().endsWith(`.${use}`)) return clean;
  const stem = have ? clean.slice(0, clean.length - have.length - 1)
    : clean.replace(/\.(?:php|aspx?|jsp|cfm|pl|py|rb)$/i, '');
  return sanitizeFileName(`${stem || 'download'}.${use}`) || clean;
}

/** The file name a direct download should land under. */
function fileNameFromUrl(url) {
  let name = '';
  try {
    const parts = new URL(String(url || '')).pathname.split('/').filter(Boolean);
    name = decodeURIComponent(parts[parts.length - 1] || '');
  } catch (_) { name = ''; }
  name = sanitizeFileName(name);
  return name || 'download';
}

/**
 * Every http(s) URL inside pasted text, in order, de-duplicated.
 * Mirrors the reference bot's extractor: URLs end at whitespace or
 * a bracket/quote character, and sentence punctuation stuck to the
 * end ("check this out: https://x.y/v.") is not part of the link.
 */
function extractUrls(text) {
  const found = String(text || '').match(/https?:\/\/[^\s<>()\[\]{}"']+/g) || [];
  const seen = new Set();
  const out = [];
  for (const raw of found) {
    const url = raw.replace(/[.,;:!?\u060c\u061b\u061f\u00bb]+$/, '');
    if (!url || seen.has(url)) continue;
    seen.add(url);
    out.push(url);
  }
  return out;
}

/**
 * Routing decision for text pasted into the Home input. The input
 * is single-line, so the browser rewrites pasted text before the
 * app can read the value - line breaks vanish and newline-
 * separated links glue into one unreadable string (the v4.1 live
 * caveat). Deciding on the clipboard text itself, at paste time:
 * 2+ links -> { type: 'batch', urls } (the caller intercepts the
 * paste and runs the batch path); anything else -> 'pass' (let
 * the paste land and the normal input/fetch flow handle it).
 */
function pasteAction(text) {
  const urls = extractUrls(text);
  return urls.length > 1 ? { type: 'batch', urls } : { type: 'pass', urls };
}

/**
 * Which BASE folder a new download starts from (v6.1.0): an
 * explicit folder chosen for this download wins; then the
 * platform's own folder when the user set one for that
 * platform; then the global downloads folder. The platform /
 * site subfolder and any caller tail are composed on top of
 * the base by composeJobDir.
 */
function pickDownloadDir(explicitDir, platformDir, globalDir) {
  return explicitDir || platformDir || globalDir || '';
}

/**
 * One folder level joined onto a base folder (v6.1.0, owner
 * addition): the name is made Windows-legal first (a site's host
 * carries a ':' in its port, an uploader name can carry anything),
 * and an empty name leaves the base untouched. The separator
 * follows the base path's own style (v6.1.1 fix): a Windows-style
 * base (D:\Downloads) keeps '\', a POSIX base (/home/x/Videos)
 * takes '/'. A hardcoded '\' created a folder literally named
 * `Videos\Aparat` on Linux/macOS instead of a nested folder.
 * This file also loads as a plain script in the renderer
 * (nodeIntegration off), so the separator is read off the base
 * string rather than from require('path').
 */
function subDirPath(base, name) {
  const b = String(base || '').replace(/[\\/]+$/, '');
  const n = sanitizeFileName(String(name || ''));
  if (!b) return n;
  if (!n) return b;
  const sep = b.includes('\\') ? '\\' : '/';
  return b + sep + n;
}

/**
 * The folder a job finally lands in (v6.1.0, owner addition):
 * downloads never mix with the user's other files - every
 * platform download goes into a subfolder named after its
 * platform (YouTube, Instagram, ...) and every download that
 * belongs to a known site into a subfolder named after that
 * site, inside whichever base folder applies (the global
 * folder or the platform's own folder from Settings). A
 * caller's own tail (a scan page's folder, an uploader's
 * folder, a store package's folder) nests inside it. A bare
 * link with no platform and no known site keeps the base
 * folder itself, exactly as before.
 */
function composeJobDir(base, ownerName, subDir) {
  let dir = String(base || '');
  if (ownerName) dir = subDirPath(dir, ownerName);
  if (subDir) dir = subDirPath(dir, subDir);
  return dir;
}

/**
 * True when a file name is a download intermediate, not a finished
 * download (round 19, item 12): yt-dlp's fragment streams
 * ("<stem>.f311.mp4", "<stem>.f604.mp4") and its part files
 * (".part", ".part-Frag3", ".ytdl"). A killed download leaves
 * the fragment behind while the matching .part audio is already
 * hidden - the library listed the fragment as a finished video
 * (round 19 hunt: "[720p].f311.mp4 | video | 159.9 MB" for a
 * 167,627,944-byte fragment). The main process's library walk
 * drops these; the renderer lists only what it returns.
 * No auto-delete: these files are resume state for an
 * interrupted job (the boot pump restarts it), so deleting them
 * would destroy resumable progress - they are hidden, not
 * removed.
 */
function isLibraryIntermediate(name) {
  const n = String(name || '');
  if (/\.part(-Frag\d*)?$/i.test(n)) return true;
  if (/\.ytdl$/i.test(n)) return true;
  // Round 24, N11: a finished part file (`[2160p].f315.webm`) or a
  // merge temp (`[2160p].temp.mp4`) is resume/merge debris, not a
  // video - the old numeric-only check also missed alphanumeric
  // format ids (`... .fV_HLSV4-1610.mp4`, Pinterest HLS).
  if (isIntermediateMedia(n)) return true;
  if (/\.f\d+\.[a-z0-9]{2,5}$/i.test(n)) return true;
  return false;
}

/**
 * Round 24, N11: a file that is yt-dlp's intermediate output, never a
 * finished download. Two shapes, both wearing the video id bracket
 * like a finished file, so a naive "largest file" probe answers with
 * them: a per-format part file (`Title [id] [2160p].f315.webm`,
 * `... .fV_HLSV4-1610.mp4` - a `.f<formatId>.` segment right after
 * the closing bracket) and a merge temp output
 * (`Title [id] [2160p].temp.mp4`). The app's own output template
 * never produces either name, so a finished file cannot match: the
 * bracket anchor keeps a legit title such as "report.final.mp4"
 * (no bracket before the segment) out of the rule.
 */
function isIntermediateMedia(name) {
  const n = String(name || '');
  if (/\]\.temp\./i.test(n)) return true;
  return /\]\.f[A-Za-z0-9_-]+\.[^.]+$/i.test(n);
}

/**
 * Round 24, N7/N28: the shared title-cap rule for the download
 * folder. _pinTitleArgs (yt.js) caps the pinned title so folder +
 * file + outDir fit under yt-dlp's --trim-filenames 200 with the
 * [id] intact; the folder-consolidation planner needs the SAME
 * number to recognise which folder a fresh download writes to
 * today. One formula, two callers - a drift here re-splits every
 * video's folders. outDirLength is the template base's length,
 * vidLength the video id's length.
 *
 * r6144 floor: the title never drops below 30 chars. A long-id host
 * (Mixcloud slugs reach 75 chars) would otherwise crush the title
 * to 10 chars and the folder turns anonymous; with the floor the
 * worst realistic total (outDir 32, vid 75) is 255 chars, still
 * under the classic 260 and under the 315 that yt-dlp wrote fine
 * for Mixcloud on 6.1.43. The floor only binds when the id is
 * huge; short-id hosts are unchanged.
 */
function pinnedTitleMax(outDirLength, vidLength) {
  const tailLen = 3 + Number(vidLength || 0) + 8;
  return Math.max(30, Math.floor((196 - Number(outDirLength || 0) - 2) / 2) - tailLen);
}

/** The pinned title itself: whitespace collapsed, capped, trailing dots/spaces stripped. */
function cappedPinTitle(title, outDirLength, vidLength) {
  const cleanTitle = String(title || '').replace(/\s+/g, ' ').trim();
  const maxTitle = pinnedTitleMax(outDirLength, vidLength);
  return cleanTitle.length > maxTitle
    ? cleanTitle.slice(0, maxTitle).replace(/[. ]+$/, '')
    : cleanTitle;
}

/**
 * The folder one content's files live in (r7c, #2): "<title> [<id>]",
 * the title the user reads (not an ID hash), made Windows-legal.
 * The title part is capped so the whole folder stays short enough
 * for the nesting under it (platform folder + file name) to fit
 * Windows' 260-character path limit: 120 characters total.
 * An empty title falls back to the bare "[<id>]" so the folder is
 * never anonymous; with neither, 'download'.
 * Round 19, item 21: runs of whitespace in the title collapse to
 * one space first - a source title can carry them (Aparat's API
 * returns "توسط  میمون" with two spaces), and the folder kept
 * them. Only the spacing changes; the title itself is not
 * rewritten.
 */
function contentFolderName(title, id) {
  const t = sanitizeFileName(String(title || '').trim().replace(/\s+/g, ' '));
  const tag = sanitizeFileName(String(id || '').trim());
  const base = t ? (tag ? `${t} [${tag}]` : t) : (tag ? `[${tag}]` : 'download');
  if (base.length <= 120) return base;
  // Keep the "[id]" tail: cut the title, not the identifier.
  const tail = tag ? ` [${tag}]` : '';
  const keep = Math.max(1, 120 - tail.length);
  return t.slice(0, keep).replace(/[. ]+$/, '') + tail;
}

/** The playlist's own folder (r7c, #26): same "<title> [<id>]" shape. */
function playlistFolderName(title, id) {
  return contentFolderName(title, id);
}

/**
 * A readable title from a bare URL slug (r7c, #25/#26): flat-playlist
 * entries (SoundCloud sets) arrive with no title at all - only the
 * track URL, whose last segment is the slug
 * ("lionhearted-feat-urban-cone"). Dashes/underscores become spaces;
 * a segment that is only digits stays empty so the caller can fall
 * back to something else instead of showing a number as a title.
 */
function titleFromSlug(url) {
  let seg = '';
  try {
    const parts = new URL(String(url || '')).pathname.split('/').filter(Boolean);
    seg = decodeURIComponent(parts[parts.length - 1] || '');
  } catch (_) { return ''; }
  seg = seg.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!seg || /^[\d]+$/.test(seg.replace(/\s/g, ''))) return '';
  return seg;
}

/** True for a bare stream URL (an HLS/DASH playlist) rather than a page. */
function isStreamUrl(url) {
  let p = '';
  try { p = new URL(String(url || '')).pathname.toLowerCase(); } catch (_) { return false; }
  return p.endsWith('.m3u8') || p.endsWith('.mpd');
}

/**
 * Which SoundCloud thing a URL + info shape is (r7c, #25): 'track' or
 * 'playlist', null when it is not SoundCloud at all. The origin/page
 * URL decides, not the job URL - a resolved stream URL lives on a CDN
 * host and says nothing about the service. A set (…/sets/…) or an
 * info shape of type 'playlist' is a playlist; any other SoundCloud
 * page is a track. An explicit infoType of 'track' wins over the
 * set URL - that is how a set's own items are labelled.
 */
function soundCloudKind(originUrl, infoType) {
  let host = '';
  let path = '';
  try {
    const u = new URL(String(originUrl || ''));
    host = u.hostname.replace(/^www\./, '').toLowerCase();
    path = u.pathname.toLowerCase();
  } catch (_) { return null; }
  if (host !== 'soundcloud.com') return null;
  // An explicit item kind wins over the URL: a playlist's own items
  // are tracks even when their origin URL is the set's URL, and a
  // shape that says 'playlist' is a playlist even off a track URL.
  if (infoType === 'track') return 'track';
  if (infoType === 'playlist' || /\/sets\//.test(path)) return 'playlist';
  return 'track';
}

/**
 * The unique folder in a listing whose name ends with the same
 * bracketed id as the wanted folder (r7c, #4): a download whose
 * title was garbled at download time (a Persian title through the
 * console codepage) still carries its "[<id>]" tail, so the folder
 * on disk today is findable by that tail. Returns the matching NAME
 * or null (none, or more than one - never guess between two).
 */
function matchFolderById(names, wantedName) {
  const m = /\[([^\[\]]+)\]\s*$/.exec(String(wantedName || ''));
  if (!m) return null;
  const tail = `[${m[1]}]`.toLowerCase();
  const hits = (names || []).filter((n) => String(n).toLowerCase().endsWith(tail));
  return hits.length === 1 ? hits[0] : null;
}

/**
 * Round 22, N21: stale .part cleanup. A .part file is a
 * download's resume state - never delete one a live row can
 * still resume from. The video id rides in the file name
 * ("Title [vid].f298.mp4.part", "Title [vid] [720p].mp4.part",
 * "Title [vid].mp4.part-Frag12.part"), so the file's bracketed
 * tokens name its video; a file with no bracketed token cannot
 * be attributed and is always kept. A .part is an orphan when
 * none of its tokens belongs to a resumable row.
 */
function partBracketIds(name) {
  const ids = [];
  const re = /\[([^\[\]]+)\]/g;
  let m;
  while ((m = re.exec(String(name || '')))) ids.push(m[1]);
  return ids;
}

/** True when the name is a .part whose video no live row owns. */
function isOrphanPart(name, keepIds) {
  const n = String(name || '');
  if (!/\.part$/i.test(n)) return false;
  const ids = partBracketIds(n);
  if (!ids.length) return false;
  const keep = keepIds instanceof Set ? keepIds : new Set(keepIds || []);
  return !ids.some((id) => keep.has(id));
}

/**
 * Candidate video ids for one job URL, for the cleanup's keep
 * set. Generous on purpose: an id that matches nothing only
 * keeps a file (the safe direction), while a missing id could
 * delete a live row's resume state. YouTube (watch v=, short
 * links, shorts/live/embed/v), Pinterest pins, and the last
 * path segment as a catch-all for other extractors.
 */
function videoIdsFromUrl(url) {
  const out = [];
  let u = null;
  try { u = new URL(String(url || '')); } catch (_) { return out; }
  const host = u.hostname.replace(/^www\./, '').toLowerCase();
  const segs = u.pathname.split('/').filter(Boolean);
  const push = (s) => { const v = String(s || '').trim(); if (v && !out.includes(v)) out.push(v); };
  if (host === 'youtu.be' && segs[0]) push(segs[0]);
  const v = u.searchParams.get('v');
  if (v) push(v);
  if (host.includes('youtube.com') || host.includes('youtube-nocookie.com')) {
    if ((segs[0] === 'shorts' || segs[0] === 'live' || segs[0] === 'embed' || segs[0] === 'v') && segs[1]) push(segs[1]);
  }
  if (host.includes('pinterest.')) {
    const i = segs.indexOf('pin');
    if (i >= 0 && segs[i + 1]) push(segs[i + 1]);
  }
  if (segs.length) push(segs[segs.length - 1]);
  return out;
}

/** Query keys that name the visit, not the resource: analytics / share
 * tokens. Two links that differ only by these point at the same
 * download, so they are dropped by canonicalJobUrl. Everything else
 * is kept (and sorted), so signed or otherwise parameterised URLs
 * that really are different resources stay different. */
const TRACKING_PARAMS = new Set([
  'si', 'fbclid', 'gclid', 'gbraid', 'wbraid', 'igshid', 'mc', 'mkt_tok',
  'yclid', 'dclid', 'vero_id', 'vero_conv', 'srsltid', 'msclkid',
  'twclid', 'li_fat_id', '_t', '_r',
]);
function isTrackingParam(key) {
  const k = String(key || '').toLowerCase();
  return k.startsWith('utm_') || TRACKING_PARAMS.has(k);
}

/**
 * Round 25, Q25-4: the queue's canonical URL for one job link.
 *
 * enqueue() used to compare the raw URL string, so the same video
 * pasted as `youtu.be/<id>`, `youtube.com/watch?v=<id>&t=30s` or
 * `www.youtube.com/watch?v=<id>` queued a second row - and pump()
 * then ran two yt-dlp processes onto one output file / shared
 * .part. One video must have one canonical shape:
 *  - YouTube (watch, youtu.be, shorts/live/embed/v, music/m):
 *    `https://www.youtube.com/watch?v=<id>` - the id alone names
 *    the video; playlist, timestamp and share parameters do not.
 *  - Pinterest pin: `https://www.pinterest.com/pin/<id>/`.
 *  - Everything else: scheme + lowercase host (no `www.`), path
 *    without a trailing slash, fragment dropped, tracking
 *    parameters dropped, the rest sorted. A URL that does not
 *    parse is returned trimmed, as-is.
 * The canonical form is used ONLY for the duplicate comparison -
 * the job keeps the URL the user pasted, so the engine, the
 * history and the display never see a rewritten link.
 */
function canonicalJobUrl(url) {
  const raw = String(url || '').trim();
  if (!raw) return '';
  let u;
  try { u = new URL(raw); } catch (_) { return raw; }
  const host = u.hostname.replace(/^www\./, '').toLowerCase();
  const segs = u.pathname.split('/').filter(Boolean);
  const isYt = host === 'youtu.be' || host.endsWith('youtube.com')
    || host === 'youtube-nocookie.com' || host.endsWith('.youtube-nocookie.com');
  if (isYt) {
    let id = u.searchParams.get('v') || '';
    if (!id && host === 'youtu.be' && segs[0]) id = segs[0];
    if (!id && (segs[0] === 'shorts' || segs[0] === 'live' || segs[0] === 'embed' || segs[0] === 'v') && segs[1]) id = segs[1];
    if (id) return `https://www.youtube.com/watch?v=${id}`;
  }
  if (host.includes('pinterest.')) {
    const i = segs.indexOf('pin');
    if (i >= 0 && segs[i + 1]) return `https://www.pinterest.com/pin/${segs[i + 1]}/`;
  }
  const params = new URLSearchParams(u.search);
  for (const k of [...params.keys()]) {
    if (isTrackingParam(k)) params.delete(k);
    else if (isYt && k.toLowerCase() === 'feature') params.delete(k);
  }
  params.sort();
  const path = u.pathname.replace(/\/+$/, '') || '/';
  const qs = params.toString();
  return `${u.protocol.toLowerCase()}//${host}${u.port ? `:${u.port}` : ''}${path}${qs ? `?${qs}` : ''}`;
}

/** True when two job links name the same download (Q25-4). Empty
 * canonical forms never match: two unparseable/empty links are not
 * the same video just because neither normalises. */
function sameJobUrl(a, b) {
  const x = canonicalJobUrl(a);
  const y = canonicalJobUrl(b);
  return x !== '' && x === y;
}

/**
 * Walk a downloads tree (depth 3, like the library listing) and
 * return the orphaned .part files: [{ path, name, size }].
 * Main-process only - the renderer never calls it (it has no
 * fs); the lazy require keeps the plain-script load intact.
 * Round 23, N21: retention is by the resumable row's EXACT
 * .part path now, not by video id - keepPaths is a Set (or
 * array) of absolute paths the engine reported for live rows.
 * A file whose absolute path is in keepPaths is kept even when
 * its video id is not in keepIds (two rows of one video: one
 * cancelled row's .part is an orphan while the other row's is
 * kept). keepIds stays as the fallback for legacy rows that
 * never reported paths - keeping too much rather than deleting
 * a live resume state. The caller must not put a video id in
 * keepIds when a row of that video reported paths: the id would
 * keep every .part of the video, including the orphan the paths
 * were meant to expose (the renderer builds keepIds only from
 * rows without paths).
 */
function findOrphanParts(dir, keepIds, keepPaths) {
  if (typeof require === 'undefined') return [];
  const fs = require('fs');
  const path = require('path');
  const keep = keepIds instanceof Set ? keepIds : new Set(keepIds || []);
  const keepP = keepPaths instanceof Set ? keepPaths : new Set(keepPaths || []);
  const norm = (p) => String(p || '').replace(/\\/g, '/');
  const keepNorm = new Set([...keepP].map(norm));
  const out = [];
  const walk = (d, depth) => {
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch (_) { return; }
    for (const e of entries) {
      if (out.length >= 5000) return;
      const full = path.join(d, e.name);
      if (e.isDirectory()) { if (depth < 3) walk(full, depth + 1); continue; }
      if (keepNorm.has(norm(full))) continue;
      if (!isOrphanPart(e.name, keep)) continue;
      try {
        const st = fs.statSync(full);
        if (st.isFile()) out.push({ path: full, name: e.name, size: st.size });
      } catch (_) { /* gone */ }
    }
  };
  if (dir) walk(dir, 0);
  return out;
}

/**
 * Delete the orphaned .part files under dir. Only ever deletes
 * inside dir (the caller passes the downloads root) and only
 * files findOrphanParts named - never a complete file, never a
 * .part a resumable row owns. keepPaths (round 23, N21) keeps
 * the exact .part paths of resumable rows. Returns
 * { deleted, bytes }.
 */
function deleteOrphanParts(dir, keepIds, keepPaths) {
  if (typeof require === 'undefined') return { deleted: [], bytes: 0 };
  const fs = require('fs');
  const found = findOrphanParts(dir, keepIds, keepPaths);
  const deleted = [];
  let bytes = 0;
  for (const f of found) {
    try { fs.rmSync(f.path, { force: true }); deleted.push(f); bytes += f.size; } catch (_) { /* keep going */ }
  }
  return { deleted, bytes };
}

/**
 * Round 23, N7 (reworked in round 24): plan moving one video's
 * files into a single folder. Returns { moves: [{ from, to,
 * name, size }], duplicates: [...], conflicts: [...],
 * contentDuplicates: [{ keep, remove: [], size, tag }],
 * deleteGroups: [{ keep, remove: [], size }], groups: n }. A
 * move never deletes a user file - it is a rename inside the
 * downloads tree, and only for names free at the destination.
 *
 * Round 24, N7: two changes.
 * (a) Canonical is the folder a fresh download writes to TODAY
 * (the pin-cap name), not the folder holding the most files.
 * The most-files folder is legacy - an older cap's truncation -
 * so consolidating into it left fresh downloads landing outside
 * it and re-splitting the video (BBB 240p landed in "Short Fi"
 * right after a merge into "Short Film"). The pin-cap name is
 * computable from the group's own folders: the longest title
 * part is the fullest title (truncation only shortens), capped
 * by the shared rule. When no folder matches the cap name, the
 * old most-files rule stands.
 * (b) Content duplicates: files of one video with the same
 * quality tag and the same size but DIFFERENT names (the title
 * part was truncated differently per folder: "...PC Ultimat
 * [id] [144p].mp4" vs "...PC [id] [144p].mp4") are the same
 * bytes under different names - the old plan only saw
 * same-name duplicates, so these triplets survived every
 * merge. They are reported as deleteGroups (keep the copy in
 * the canonical folder, else the first), deleted only by the
 * user's confirm and only after a hash check (see
 * deleteDuplicateFiles) - never on size alone. A file slated
 * for deletion is never ALSO planned as a move: the delete
 * step runs after the moves and would look for it at its old
 * path, so it would survive under its different name in the
 * canonical folder. The kept copy stays where it is for this
 * run; once the duplicates are gone a later consolidation
 * moves it (its name is then free in the canonical folder).
 * Follow-up (live test, H3b): same-folder triplets count too
 * (the BBB [240p] three all sit in "Short Film"); resume and
 * merge debris (.part, .temp, .f<id>) never count, so a .part
 * and its .resume-bak cannot be flagged as a duplicate pair.
 * Follow-up 2 (live test, H3c): the outer guard skipped a
 * video with a single folder entirely - after the H3b merge
 * the BBB [240p] three all sit in the one canonical folder
 * ("Short Fi"), so the planner never looked at them. A
 * single-folder video has nothing to move, but its
 * same-folder content duplicates are still planned.
 */
/**
 * Round 25, Q25-1: the real video id in one name - the LAST
 * bracket token, after dropping one trailing quality tag
 * ("[720p]", "[1080p 60]"). One tag only: an id itself can
 * start with digits + 'p'. Title phrases (whitespace) and
 * bare years (under five digits) are never ids; '' when no
 * spaceless token survives. A spaceless word such as
 * "[Remastered]" cannot be told apart from an id and is
 * accepted - see the report for that residual.
 */
function realVideoId(name) {
  const tokens = partBracketIds(name || '');
  if (!tokens.length) return '';
  if (/^\d+p/i.test(tokens[tokens.length - 1])) tokens.pop();
  for (let i = tokens.length - 1; i >= 0; i--) {
    const t = String(tokens[i] || '').trim();
    if (!t || /\s/.test(t) || /^\d{1,4}$/.test(t)) continue;
    return t;
  }
  return '';
}

function planFolderConsolidation(files) {
  const baseOf = (p) => String(p || '').split(/[\\/]/).pop() || '';
  const dirOf = (p) => {
    const s = String(p || '').replace(/[\\/]+$/, '');
    const i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
    return i >= 0 ? s.slice(0, i) : '';
  };
  const byId = new Map();
  for (const f of (files || [])) {
    // Round 25, Q25-1: group by the video's REAL id - the last
    // bracket token of the file name after the quality tag,
    // else the folder name's ("<title> [<id>]"). The old code
    // took the FIRST token, so a title phrase ("[Official
    // Video]") became a fake id and two different videos were
    // planned into one group, moving one video's file into the
    // other's folder with no hash check. A name truncated
    // before its [id] still falls back to its folder.
    const id = realVideoId(f.name) || realVideoId(baseOf(f.dir || ''));
    if (!id) continue;
    if (!byId.has(id)) byId.set(id, []);
    byId.get(id).push(f);
  }
  const moves = [];
  const duplicates = [];
  const conflicts = [];
  const contentDuplicates = [];
  const deleteGroups = [];
  let groups = 0;
  // (b) same content, different names: same video id, same
  // quality tag, same size, with different file names. The
  // canonical copy is kept; the rest are one deleteGroup.
  // Files already counted as same-name duplicates below are
  // not double-counted: a same-name duplicate shares its name,
  // so it never lands in a different-name group. Computed
  // BEFORE the move loop: a file slated for deletion is never
  // also planned as a move (see the doc above). Shared by the
  // multi-folder branch and the single-folder branch below -
  // a video whose files were all consolidated into one folder
  // can still hold same-folder triplets (live test, H3c: the
  // BBB [240p] three all sit in "Short Fi" after the H3b
  // merge, and the outer folders guard skipped the video
  // entirely). Resume/merge debris is excluded first: a .part
  // and its .resume-bak share tag and size by construction,
  // and deleting the backup would destroy resumable progress -
  // isLibraryIntermediate covers .part, .temp and .f<id>.
  const tagOf = (name) => {
    const stem = String(name || '').replace(/\.[^.]+$/, '');
    const m = /\[(\d+p)\]\s*$/.exec(stem) || /\[(\d+p)\]/.exec(stem);
    return m ? m[1].toLowerCase() : '';
  };
  const contentGroupsFor = (list, canonical) => {
    const byContent = new Map();
    for (const f of list) {
      if (isLibraryIntermediate(f.name)) continue;
      const key = `${tagOf(f.name)}|${Number(f.size) || 0}`;
      if (!byContent.has(key)) byContent.set(key, []);
      byContent.get(key).push(f);
    }
    const out = { contentDuplicates: [], deleteGroups: [], contentPaths: new Set() };
    for (const [key, g] of byContent) {
      const names = new Set(g.map((f) => f.name));
      if (g.length < 2 || names.size < 2) continue;
      const [tag] = key.split('|');
      const keep = (g.find((f) => f.dir === canonical) || g.slice().sort((a, b) => (a.path < b.path ? -1 : 1))[0]);
      const remove = g.filter((f) => f !== keep).map((f) => f.path);
      if (!remove.length) continue;
      out.contentDuplicates.push({ keep: keep.path, remove, size: Number(keep.size) || 0, tag });
      out.deleteGroups.push({ keep: keep.path, remove, size: Number(keep.size) || 0 });
      out.contentPaths.add(keep.path);
      for (const p of remove) out.contentPaths.add(p);
    }
    return out;
  };
  for (const [id, list] of byId) {
    const folders = [...new Set(list.map((f) => f.dir))];
    // A video in a single folder has nothing to move - but it
    // can still hold same-folder content duplicates (see the
    // helper above), so it is not skipped outright.
    if (folders.length < 2) {
      const single = contentGroupsFor(list, folders[0]);
      contentDuplicates.push(...single.contentDuplicates);
      deleteGroups.push(...single.deleteGroups);
      continue;
    }
    groups += 1;
    const counts = new Map();
    for (const f of list) counts.set(f.dir, (counts.get(f.dir) || 0) + 1);
    const mostFiles = [...counts.entries()]
      .sort((a, b) => (b[1] - a[1]) || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))[0][0];
    // (a) the pin-cap folder, when one of the group's folders
    // wears exactly that name.
    let canonical = mostFiles;
    {
      let longestTitle = '';
      for (const dir of folders) {
        const titlePart = baseOf(dir).replace(/\s*\[[^\[\]]+\]\s*$/, '');
        if (titlePart.length > longestTitle.length) longestTitle = titlePart;
      }
      if (longestTitle) {
        const outDir = dirOf(folders[0]);
        const capped = cappedPinTitle(longestTitle, outDir.length, id.length);
        const wanted = `${capped} [${id}]`;
        const hit = folders.find((dir) => baseOf(dir) === wanted);
        if (hit) canonical = hit;
      }
    }
    const canonicalNames = new Map();
    for (const f of list) if (f.dir === canonical) canonicalNames.set(f.name, f.size);
    const multi = contentGroupsFor(list, canonical);
    contentDuplicates.push(...multi.contentDuplicates);
    deleteGroups.push(...multi.deleteGroups);
    const contentPaths = multi.contentPaths;
    for (const f of list) {
      if (f.dir === canonical) continue;
      if (contentPaths.has(f.path)) continue;
      if (!canonicalNames.has(f.name)) {
        moves.push({ from: f.path, to: `${canonical}/${f.name}`, name: f.name, size: f.size || 0 });
      } else if (canonicalNames.get(f.name) === f.size) {
        duplicates.push({ path: f.path, name: f.name, size: f.size || 0, canonical: `${canonical}/${f.name}` });
      } else {
        conflicts.push({ path: f.path, name: f.name, size: f.size || 0, canonical: `${canonical}/${f.name}`, canonicalSize: canonicalNames.get(f.name) });
      }
    }
  }
  // Same-name duplicates delete as one group too: keep the
  // canonical copy, remove the rest. Once, AFTER the loop -
  // inside it the same group was re-pushed for every video id
  // after the first (with size 0, because the keep path was not
  // in that group's list), so the confirm counted one duplicate
  // twice and the delete step saw it as already gone.
  // The keep path is built as canonical + '/' + name while the
  // listing paths come from path.join - on Windows those differ
  // ('\' vs '/'), so the size lookup compares separator-
  // normalized strings (string-only, no path module, so this
  // still works in the renderer).
  {
    const allFiles = [];
    for (const list of byId.values()) allFiles.push(...list);
    const normPath = (p) => String(p || '').replace(/\\/g, '/');
    const dupByName = new Map();
    for (const d of duplicates) {
      if (!dupByName.has(d.canonical)) dupByName.set(d.canonical, []);
      dupByName.get(d.canonical).push(d.path);
    }
    for (const [keep, remove] of dupByName) {
      deleteGroups.push({ keep, remove, size: Number((allFiles.find((f) => normPath(f.path) === normPath(keep)) || {}).size) || 0 });
    }
  }
  return { moves, duplicates, conflicts, contentDuplicates, deleteGroups, groups };
}

/**
 * Round 23, N7: perform a planned consolidation (see
 * planFolderConsolidation). Only renames files the plan named
 * as moves, only inside the downloads root, and only when the
 * destination name is still free at move time (a race that
 * landed a file there skips the move instead of overwriting).
 * Returns { moved, skipped, bytes }.
 */
function consolidateFolders(dir, plan) {
  if (typeof require === 'undefined') return { moved: [], skipped: [], bytes: 0 };
  const fs = require('fs');
  const path = require('path');
  const root = path.resolve(String(dir || ''));
  const moved = [];
  const skipped = [];
  let bytes = 0;
  for (const m of ((plan && plan.moves) || [])) {
    const from = path.resolve(String(m.from || ''));
    const to = path.resolve(String(m.to || ''));
    if (!from.startsWith(root + path.sep) || !to.startsWith(root + path.sep)) { skipped.push(m); continue; }
    try {
      // Round 24, N7: the canonical folder is the pin-cap name,
      // which may not exist yet - a rename into a missing folder
      // fails instead of creating it.
      fs.mkdirSync(path.dirname(to), { recursive: true });
      if (!fs.existsSync(from) || fs.existsSync(to)) { skipped.push(m); continue; }
      fs.renameSync(from, to);
      moved.push(m);
      bytes += Number(m.size) || 0;
    } catch (_) { skipped.push(m); }
  }
  return { moved, skipped, bytes };
}

/**
 * Round 24, N7: delete the planner's duplicate groups - but only
 * after proving the bytes match. Size + tag alone is a candidate
 * filter, never proof: each extra is SHA-256-hashed (streamed,
 * so a 1.5 GB file costs seconds, not memory) and deleted only
 * when its hash equals the kept copy's. A hash mismatch, a
 * missing file, or a path outside the downloads root skips that
 * file instead of deleting it. The kept copy is never touched.
 * Async (hashing is I/O); returns { deleted: [], skipped: [],
 * bytes }. Node only.
 */
async function deleteDuplicateFiles(dir, deleteGroups) {
  if (typeof require === 'undefined') return { deleted: [], skipped: [], bytes: 0 };
  const fs = require('fs');
  const path = require('path');
  const crypto = require('crypto');
  const root = path.resolve(String(dir || ''));
  const deleted = [];
  const skipped = [];
  let bytes = 0;
  const hashFile = (p) => new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    const s = fs.createReadStream(p);
    s.on('data', (c) => h.update(c));
    s.on('error', reject);
    s.on('end', () => resolve(h.digest('hex')));
  });
  for (const g of ((deleteGroups) || [])) {
    const keep = path.resolve(String((g && g.keep) || ''));
    if (!keep.startsWith(root + path.sep)) continue;
    let keepHash = '';
    try {
      if (!fs.existsSync(keep)) continue;
      keepHash = await hashFile(keep);
    } catch (_) { continue; }
    for (const r of ((g && g.remove) || [])) {
      const p = path.resolve(String(r || ''));
      if (!p.startsWith(root + path.sep) || p === keep) { skipped.push(r); continue; }
      try {
        if (!fs.existsSync(p)) { skipped.push(r); continue; }
        const h = await hashFile(p);
        if (h !== keepHash) { skipped.push(r); continue; }
        const size = fs.statSync(p).size;
        fs.rmSync(p, { force: true });
        deleted.push(r);
        bytes += size;
      } catch (_) { skipped.push(r); }
    }
  }
  return { deleted, skipped, bytes };
}

const filesApi = { FILE_EXTS, CONTENT_TYPE_EXTS, extFromContentType, dispositionFileName, knownExtOfName, fileNameWithExt, urlExtension, classifyFileUrl, fileNameFromUrl, sanitizeFileName, extractUrls, pasteAction, pickDownloadDir, subDirPath, composeJobDir, contentFolderName, playlistFolderName, titleFromSlug, isStreamUrl, soundCloudKind, matchFolderById, isLibraryIntermediate, isIntermediateMedia, pinnedTitleMax, cappedPinTitle, partBracketIds, realVideoId, isOrphanPart, videoIdsFromUrl, canonicalJobUrl, sameJobUrl, findOrphanParts, deleteOrphanParts, planFolderConsolidation, consolidateFolders, deleteDuplicateFiles };
if (typeof module !== 'undefined' && module.exports) module.exports = filesApi;
if (typeof window !== 'undefined') window.KamanFiles = filesApi;

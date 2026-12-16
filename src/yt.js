'use strict';
/**
 * KamanTube - yt-dlp service (search / info / playlist / download queue).
 * Talks to the bundled yt-dlp.exe; every HTTP call optionally goes through
 * the local Aether SOCKS5 proxy.
 */
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { execFile, spawn } = require('child_process');
const { EventEmitter } = require('events');
const https = require('https');
const http = require('http');
const aparat = require('./aparat');
const pinterest = require('./pinterest');
const reddit = require('./reddit');
const x = require('./x');
const linkedin = require('./linkedin');
const telegram = require('./telegram');
const { isBlocked } = require('./providers');
const files = require('./files');
const apks = require('./apks');
const routes = require('./routes');
const { startHttpSocksBridge, ffmpegProxyArgs } = require('./http-socks-bridge');
const { isIntermediateMedia } = files;

/* ------------------------------------------- YouTube bot-wall rotation
 * When YouTube answers an extraction with its bot wall ("Sign in to
 * confirm you're not a bot" and friends), the same request through
 * another player client often goes through - the reference bot's
 * cheap trick, pure argument plumbing. Clients are tried in this
 * order after the default attempt. Rotation never applies when the
 * user configured account cookies (they take precedence and change
 * what YouTube sees entirely), nor when a caller pinned a client.
 */
const PLAYER_CLIENTS = ['tv', 'ios', 'web_safari'];

/**
 * Round 14, item 3: the whole info fetch - every route the ladder
 * tries, including the main process's second attempt - must end
 * inside this budget with a plain 'info-timeout' error instead of
 * spinning on "fetching info" until the user gives up. 60 s (round
 * 19, item 10; was 180 s): a fetch that finds nothing in 90 s is
 * already lost - the slowest successful cold fetch in the round-19
 * hunt was 38.3 s - and the 180 s budget left the page frozen on
 * one line for a minute and a half past that. A single route's
 * rotation race is capped at 90 s, so the budget, not the race,
 * is now the binding limit; the second route still gets its
 * chance inside it when the first fails fast. A healthy fetch
 * finishes in seconds, so the budget only cuts ladders that
 * were already lost.
 */
const INFO_TIMEOUT_MS = 60000;

function isBotWall(msg) {
  const m = String(msg || '');
  if (/sign in to confirm/i.test(m)) return true;
  if (/not a bot/i.test(m)) return true;
  if (/\b403\b/.test(m) && /(bot|sign in|confirm)/i.test(m)) return true;
  return false;
}

/**
 * A YouTube media-download 403 (v6.1.3): extraction succeeded but
 * the media CDN refused the format URL ("unable to download video
 * data: HTTP Error 403"). The wall in another form - the format
 * URL was minted for a different egress IP, or without a PO token
 * (verified on the PC 2026-12-02: the tunnel extraction of "Me at
 * the zoo" succeeded while its media download 403'd). A video that
 * is genuinely gone or region-locked fails at extraction, not
 * here, so this is a rotation/fallback signal, not a terminal
 * answer. Only used on the download path, where the job is known
 * to be a YouTube download - other sites' media 403s keep their
 * old behaviour.
 */
function isMedia403(msg) {
  return /unable to download (video|audio) data: HTTP Error 403/i.test(String(msg || ''));
}
/**
 * Round 25, YT-SKIP-2: the skip decision compared heights only,
 * so a 1080p30 file answered a "1080p 60" request - while the
 * button shows fps and HDR as part of the quality. The signature
 * is fps + HDR + codec family, next to height. Unknown on either
 * side never forces a download: a wrong re-download beats a miss.
 */
// yt-dlp's vcodec ('avc1.640028', 'vp09.00.51.08', 'av01.0.08M.08')
// and ffprobe's codec_name ('h264', 'vp9', 'av1') name the same
// families differently - both fold to one family string.
function codecFamily(v) {
  const s = String(v || '').toLowerCase();
  if (!s || s === 'none') return '';
  if (/^(avc1|avc|h264|x264)/.test(s)) return 'h264';
  if (/^(vp09|vp9)/.test(s)) return 'vp9';
  if (/^(av01|av1)/.test(s)) return 'av1';
  if (/^(hev1|hvc1|hevc|h265|x265)/.test(s)) return 'hevc';
  if (/^vp8/.test(s)) return 'vp8';
  if (/^(mpeg4|mp4v)/.test(s)) return 'mp4v';
  return s.split('.')[0] || '';
}

// ffprobe frame rates arrive as a fraction ('30000/1001',
// '60/1'); 0/0 means the stream declares none.
function parseFrameRate(v) {
  const m = /^(\d+)\/(\d+)$/.exec(String(v || '').trim());
  if (!m) { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0; }
  const den = Number(m[2]);
  return den > 0 ? Number(m[1]) / den : 0;
}

// The signature a job asked for: height (0 = none asked) plus
// fps (0 = unknown), HDR (null = unknown) and codec ('' =
// unknown). Only the detail picker stamps fps/HDR/codec; a
// 'best' pick, a playlist row and every pre-fix job leave them
// unknown, and the decision below then falls back to height.
function wantSignature(job) {
  return {
    height: parseInt(job && (job.requestedHeight || job.maxHeight), 10) || 0,
    fps: parseInt(job && job.requestedFps, 10) || 0,
    hdr: job && job.requestedHdr === true ? true
      : (job && job.requestedHdr === false ? false : null),
    codec: codecFamily(job && job.requestedCodec),
  };
}

// The signature a probe found: fps 0 / hdr null / codec '' all
// mean "could not read it" - including probes stubbed by older
// tests, which carry no such fields at all.
function probeSignature(probe) {
  return {
    fps: Math.round(Number((probe && probe.fps) || 0)) || 0,
    hdr: probe && probe.hdr === true ? true
      : (probe && probe.hdr === false ? false : null),
    codec: codecFamily(probe && probe.codec),
  };
}

// True when the two signatures differ on an attribute BOTH sides
// know. fps compares rounded (29.97 and 30 are the same rate);
// HDR and codec compare only when neither side is unknown.
function signaturesDiffer(have, want) {
  if (have.fps > 0 && want.fps > 0 && Math.round(have.fps) !== Math.round(want.fps)) return true;
  if (have.hdr !== null && want.hdr !== null && have.hdr !== want.hdr) return true;
  if (have.codec && want.codec && have.codec !== want.codec) return true;
  return false;
}

/**
 * A YouTube soft block (v6.1.3): the bot wall, the media-download
 * 403, the "page needs to be reloaded" player error, or "Video
 * unavailable" - the wall in another form (verified on the PC
 * 2026-12-02: the same public video flipped between it and working
 * across two tunnel connections minutes apart). All are YouTube
 * telling an anonymous client to go away in different words; none
 * is a terminal answer about the video itself (a deleted, private
 * or region-locked video fails with its own message at extraction).
 * Rotation and tunnel fallback treat them alike - verified on the
 * PC 2026-12-02: a "page needs to be reloaded" on the tunnel tv
 * run aborted a download that the next client would have saved.
 *
 * With youtube=true, "No video formats found!" counts too: on
 * YouTube it means the player answered but withheld every format
 * (verified on the PC 2026-12-02: a fresh tunnel connection's run
 * failed exactly so). It stays OUT of the match for other hosts:
 * a Pinterest image pin fails with the same words, and that is
 * the signal for the pin resolver, not for a tunnel bring-up.
 * "Video unavailable" is gated the same way: a genuinely removed
 * video fails with those words on any host, and only on YouTube
 * is it also a wall answer.
 */
function isSoftWall(msg, youtube) {
  const m = String(msg || '');
  return isBotWall(m) || isMedia403(m)
    || /the page needs to be reloaded/i.test(m)
    // HTTP 451 (v6.1.6, TikTok): the egress is geo-blocked for
    // this host - a route problem, not a video problem (verified
    // on the PC 2026-12-04: TikTok answers 451 on the tunnel
    // egress while the system proxy serves the same video).
    // Before, the ladder stopped at the 451 and the working
    // route was never tried.
    || /HTTP Error 451\b/i.test(m)
    // Round 17, item 1d: the TikTok-only 403 rule from round 16
    // (item 1j) is gone. Its hypothesis was wrong: the live
    // check on 2026-12-08 showed the app getting a 451, not a
    // 403, on the tunnel egress, while the same video worked
    // direct (5.0 s) and through the 10808 tunnel proxy (4.1 s).
    // No egress has ever answered a TikTok 403, and a 403 from
    // bot detection would repeat on every egress anyway, so the
    // rule only burned the whole ladder on a genuinely private
    // video. The 451 rule above is the observed egress refusal.
    || (!!youtube && /no video formats found/i.test(m))
    // "Video unavailable" on YouTube (v6.1.3 fix, run E/F): the
    // wall in another form - verified on the PC 2026-12-02, the
    // same public video flipped between "Video unavailable" and
    // working across two tunnel connections seven minutes apart
    // (different egress IPs). A genuinely removed or private
    // video fails with the same words, so it stays OUT of the
    // match for other hosts and the ladder still surfaces the
    // message - it only earns the rotation and tunnel retries
    // first, which are bounded (one tunnel attempt, one fresh).
    || (!!youtube && /video unavailable/i.test(m));
}

/**
 * Whether a failure means THIS egress is refused for this host
 * (round 25, Psiphon fallback): the platform answered, but it
 * refuses this exit IP. The ladder then earns the alternate
 * egress (Psiphon) - a different exit IP, not another draw from
 * the same pool.
 *   - HTTP 451, any host: the egress is geo-blocked (TikTok).
 *   - HTTP 403 on a Reddit host (reddit.com, v.redd.it,
 *     old.reddit.com): Reddit 403s the egress (r24 15/18).
 *   - HTTP 403 on an X host (x.com, twitter.com): X 403s the
 *     WARP-IR tunnel egress on metadata (6.1.49, below).
 *   - HTTP 403 with a location marker ('not available in your
 *     country/region', 'unavailable for legal reasons', 'geo'):
 *     the destination says so itself.
 * A bare 403 anywhere else is NOT one: TikTok 403s bot
 * detection and private videos (round 17, item 1d - it repeats
 * on every egress), and a YouTube media 403 is a format-URL
 * problem, not an egress refusal. Those keep the old ladder.
 */
function isEgressRejection(msg, url) {
  const m = String(msg || '');
  if (/HTTP Error 451\b/i.test(m) || /unavailable for legal reasons/i.test(m)) return true;
  let host = '';
  try { host = new URL(String(url || '')).hostname.replace(/^www\./, '').replace(/\.+$/, '').toLowerCase(); } catch (_) { host = ''; }
  // 6.2.29: Bilibili answers HTTP 412 (Precondition Failed, its
  // risk-control page) to egresses it refuses - probed live
  // 2026-12-16 on BV1xx411c7mD: direct timed out, the tunnel
  // egress got 412 on www and api alike, also under
  // --impersonate chrome, so it is the exit IP, not the client
  // or the video. The 412 was not an egress signal here, so the
  // ladder died on the normal route and the country exit and
  // Psiphon behind it were never tried. It earns the rest of
  // the ladder in the uniform order, like the 403 arms below.
  if (/\b412\b/.test(m) && (/(^|\.)bilibili\.com$/.test(host)
    || /(^|\.)bilibili\.tv$/.test(host) || host === 'b23.tv' || host.endsWith('.b23.tv'))) return true;
  if (!/\b403\b/.test(m)) return false;
  if (/not available in your (country|region)/i.test(m)
    || /geo[- ]?blocked/i.test(m) || /geographic/i.test(m)) return true;
  if (/(^|\.)reddit\.com$/.test(host) || host === 'v.redd.it' || host === 'old.reddit.com') return true;
  // 6.1.49: X 403s the WARP-IR tunnel egress on metadata
  // ("Unable to download JSON metadata: HTTP Error 403" -
  // probed live 2026-12-12 on tweet 2131687745214914763: the
  // direct route served it, the tunnel egress 403'd, exactly
  // the owner's final-test error). The bare 403 was terminal
  // in the ladder, so the working direct route was never
  // tried; it is an egress refusal, like Reddit's, and earns
  // the rest of the ladder (system proxy, direct, Psiphon).
  if (host === 'x.com' || host === 'twitter.com'
    || host.endsWith('.x.com') || host.endsWith('.twitter.com')) return true;
  // 6.2.23: Twitch's metadata endpoint (gql.twitch.tv) answers
  // a bare 403 to egresses it refuses, the same shape as X
  // above; the bare 403 was terminal in the ladder, so the
  // working route behind it was never tried and the card and
  // the download both died on it. It earns the rest of the
  // ladder (system proxy, direct, country exit, Psiphon).
  if (host === 'twitch.tv' || host.endsWith('.twitch.tv')) return true;
  // Round 29 (6.1.42): Mixcloud, Streamable and Audius 403 the
  // WARP-IR egress as a class (probed live 2026-12-11: 403 under
  // every impersonation; an alternate egress downloaded all
  // three) - a bare 403 on one of them is an egress refusal, so
  // the ladder earns the country exit and then Psiphon, in the
  // same order as every platform (6.2.1: no exception).
  if (routes.refusesNormalEgress(url)) return true;
  // 6.2.0: Rumble answers a bare 403 on every normal egress
  // (tunnel, direct and the Psiphon chain all probed 403) - the
  // same IP-class refusal, so it earns the country-exit step
  // (and then the chain) instead of failing at once.
  if (host === 'rumble.com' || host.endsWith('.rumble.com')) return true;
  return false;
}

/**
 * Round 29 (6.1.42): per-site yt-dlp --impersonate. Bandcamp
 * answers the tunnel egress with a client challenge unless the
 * request impersonates Firefox (probed live 2026-12-11: tunnel
 * + --impersonate firefox downloaded a real FLAC, 62,844,110
 * bytes; chrome/safari impersonation still hit the challenge -
 * the extractor's chrome-152 client is the one challenged).
 * The tunnel itself needs no change. Only hosts listed here
 * get the flag; everything else keeps yt-dlp's default client.
 */
const IMPERSONATE_BY_HOST = { 'bandcamp.com': 'firefox' };
function hostOf(url) {
  try { return new URL(String(url || '')).hostname.replace(/^www\./, '').replace(/\.+$/, '').toLowerCase(); }
  catch (_) { return ''; }
}
function hostMatches(url, base) {
  const h = hostOf(url);
  return !!h && (h === base || h.endsWith('.' + base));
}
function impersonationForUrl(url) {
  for (const [h, browser] of Object.entries(IMPERSONATE_BY_HOST)) {
    if (hostMatches(url, h)) return browser;
  }
  return '';
}

/** Round 29 (6.1.42): a direct image file URL (see _videoShape). */
const IMAGE_EXT_RE = /\.(jpe?g|png|webp|gif|avif)(\?|#|$)/i;
function isDirectImageUrl(url) {
  let u = String(url || '');
  try { u = new URL(u).pathname; } catch (_) { /* keep the raw string */ }
  return IMAGE_EXT_RE.test(u);
}

/** Round 29 (6.1.42): Audius serves a single mp3 format (see _downloadArgs). */
function isAudiusUrl(url) { return hostMatches(url, 'audius.co'); }

/**
 * Pinterest hosts (6.1.47): the pin page (any regional TLD) and
 * its image CDN. Pinterest video is byte-range HLS over one .cmfv
 * file, and --http-chunk-size breaks it outright - probed live
 * 2026-12-12 on pin 1138566349548464988: with the 10M chunk size
 * every fragment request conflicts ("Conflicting range.
 * start=203667 > end=203666"), yt-dlp retries each fragment five
 * times APPENDING the same segment to its .part-Frag file every
 * time, and the landed file carried every segment six times
 * (45,872,990 bytes, 4,440 frames for a 24.667 s / 740-frame
 * video - the owner watched it stop at ~8 s). Without the chunk
 * size the same download is clean in one attempt: 7,657,185
 * bytes, 740 frames, full duration. Chunked reads are for plain
 * HTTP files; a fragmented HLS/DASH format never needs them, so
 * they are omitted for Pinterest, for an HLS format pick, and for
 * a direct stream URL alike.
 */
function isPinterestUrl(url) {
  const h = hostOf(url);
  return /(^|\.)pinterest\.[a-z.]+$/.test(h) || h === 'pinimg.com' || h.endsWith('.pinimg.com');
}
/**
 * 6.2.24: which HLS downloader a run may use. yt-dlp hands a live
 * HLS stream to ffmpeg by default, and ffmpeg never receives the
 * --proxy yt-dlp was given (it cannot speak SOCKS at all - probed
 * live 2026-12-15: -http_proxy socks5h://... is "Invalid
 * argument"). On a tunnel route the live download therefore left
 * through the direct connection, bypassing the tunnel: the Twitch
 * live row sat at "starting download" for 7+ minutes while ffmpeg
 * trickled ~42 KB/s direct (427 MB recorded, none of it shown).
 * The native HLS downloader rides yt-dlp's own proxy, so any
 * proxied run prefers it; direct runs keep yt-dlp's default, and
 * the Pinterest range-conflict retry still forces ffmpeg.
 */
function hlsDownloaderArgs(proxy, preferFfmpegHls) {
  if (preferFfmpegHls) return ['--hls-prefer-ffmpeg'];
  return proxy ? ['--hls-prefer-native'] : [];
}

/**
 * 6.2.24: one ffmpeg stats line ("frame= 26381 fps= 56 q=-1.0
 * size= 427264KiB time=00:07:19.59 bitrate=7962.2kbits/s ...").
 * A live download prints no [download] % lines at all - these
 * stats are its only progress signal, and without parsing them
 * the row read "starting download" for the whole recording.
 * Returns { sizeKb, timeSec, speedKb } or null.
 */
function parseFfmpegStats(line) {
  const t = String(line || '');
  const sm = /\bsize=\s*([\d.]+)\s*(KiB|MiB|GiB|B)\b/.exec(t);
  const tm = /\btime=(\d+):(\d+):([\d.]+)/.exec(t);
  if (!sm || !tm) return null;
  const units = { B: 1 / 1024, KiB: 1, MiB: 1024, GiB: 1024 * 1024 };
  const bm = /\bbitrate=\s*([\d.]+)\s*kbits\/s/.exec(t);
  return {
    sizeKb: (parseFloat(sm[1]) || 0) * units[sm[2]],
    timeSec: (+tm[1]) * 3600 + (+tm[2]) * 60 + parseFloat(tm[3]),
    speedKb: bm ? (parseFloat(bm[1]) || 0) / 8 : 0,
  };
}

function shouldOmitHttpChunkSize(job, dlUrl) {
  if (!job) return false;
  if (isPinterestUrl(job.url) || isPinterestUrl(dlUrl)) return true;
  if (bilibiliVideoId(job.url)) return true; // CDN range reads refuse chunked resumes (6.2.29 live)
  if (/hls/i.test(String(job.formatId || ''))) return true;
  return /\.(m3u8|mpd)(\?|#|$)/i.test(String(dlUrl || job.url || ''));
}

/**
 * Round 29 (6.1.42): Bandcamp's per-format JSON fetches time out
 * at 15 s each from Iranian egresses (measured live 2026-12-11:
 * all 8 timed out on the tunnel and on direct, while the page
 * itself loads in ~2 s and the media URL downloads at full
 * speed) - 8 x 15 s = ~120 s of dead time, over the 60 s info
 * budget and the 90 s stall watchdog, so the app could never
 * fetch Bandcamp at all. The requests never answer from these
 * egresses, so failing them fast (5 s) loses nothing and lets
 * the extraction finish inside the budgets with the format that
 * does resolve (mp3-128).
 */
const SOCKET_TIMEOUT_BY_HOST = { 'bandcamp.com': 5 };
function socketTimeoutForUrl(url, fallback) {
  for (const [h, t] of Object.entries(SOCKET_TIMEOUT_BY_HOST)) {
    if (hostMatches(url, h)) return t;
  }
  return fallback;
}

/**
 * Round 27, P1-1: hosts whose egress refusal is documented past
 * behaviour, not a guess. TikTok answers the tunnel egress with
 * HTTP 451 (observed live 2026-12-08; the ladder's 451 rule and
 * errTikTokBlocked exist for it), and on some egresses it hangs
 * instead of answering at all. A timeout on such a host earns the
 * alternate-egress arm; a timeout anywhere else does not. Reddit
 * is NOT in the seed: its egress signal is a fast 403, not a
 * hang, so it already reaches the Psiphon leg through the 451/403
 * refusal path.
 */
function isKnownEgressRefusedHost(url) {
  let host = '';
  try { host = new URL(String(url || '')).hostname.replace(/^www\./, '').toLowerCase(); } catch (_) { host = ''; }
  // 6.2.29: Bilibili joins the seed - its documented refusal is
  // the 412 above, but on the owner's connection the direct
  // route hangs instead of answering, so a ladder that only
  // ever times out must still earn the alternate egress.
  return /(^|\.)tiktok\.com$/.test(host)
    || /(^|\.)bilibili\.com$/.test(host) || /(^|\.)bilibili\.tv$/.test(host)
    || host === 'b23.tv' || host.endsWith('.b23.tv');
}

/** Round 27, P1-1: a timeout (or stall) failure of a run. */
function isTimeoutFailure(msg) {
  const m = String(msg || '');
  return /exec-timeout/i.test(m) || /info-timeout/i.test(m)
    || /download stalled/i.test(m) || /timed? ?out/i.test(m);
}

/**
 * A transient transport error on the route (v6.1.3): the request
 * itself broke - the server or a middlebox closed the connection
 * mid-response (requests' EOFError), the connection was reset, or
 * DNS/routing failed for a moment. Verified on the PC 2026-12-02:
 * the tunnel transport glitched twice in one session ("EOFError:
 * 4 bytes missing"), each time killing a call whose very next
 * attempt on the same tunnel worked. A dead route fails fast per
 * attempt, so retrying costs little; a one-off glitch must not
 * kill the call.
 */
function isTransportError(msg) {
  const m = String(msg || '');
  return /EOFError/i.test(m)
    || /connection (reset|aborted|timed out)/i.test(m)
    || /remote end closed connection/i.test(m)
    || /read timed out/i.test(m)
    // urllib's timeout wording (v6.1.6, YouTube): "Connection to
    // www.youtube.com timed out. (connect timeout=15.0)" - the
    // same dead route as curl's "Connection timed out after N
    // milliseconds", which the pattern above already catches,
    // but in words the old patterns miss, so the ladder stopped
    // before trying the tunnel (verified on the PC 2026-12-04).
    || /connection to \S+ timed out/i.test(m)
    || /\(connect timeout=/i.test(m)
    || /temporary failure in name resolution/i.test(m)
    || /name or service not known/i.test(m)
    || /network is unreachable/i.test(m)
    || /no route to host/i.test(m)
    // A dead route (v6.1.7, round 7): the SOCKS listener is gone,
    // so urllib refuses the connection and curl cannot connect
    // over the proxy at all. Neither wording matched the old
    // patterns, so the download ladder treated a down tunnel as
    // terminal and never tried the system proxy - batch 6 failed
    // 8/8 downloads in ~4 s while the system proxy was alive.
    || /failed to establish a new connection/i.test(m)
    || /actively refused/i.test(m)
    || /could not connect to server/i.test(m)
    // A TLS failure is a route property, not a video property
    // (round 8, bug sweep): a middlebox doing TLS interception
    // (corporate MITM proxy, some ISPs/VPNs) makes the direct
    // attempt die with CERTIFICATE_VERIFY_FAILED / WRONG_VERSION_
    // NUMBER while the tunnel egress or the system proxy serves
    // the same URL fine - verified on the VM 2026-12-04, where
    // every urllib-based extractor failed direct with a self-
    // signed-certificate error and the same URLs extracted
    // cleanly through the proxy. Before, the ladder treated the
    // SSL error as terminal and never tried another route, so
    // the user only ever saw yt-dlp's raw SSL message.
    || /certificate verify failed/i.test(m)
    || /self-signed certificate/i.test(m)
    || /WRONG_VERSION_NUMBER/i.test(m)
    || /SSL routines/i.test(m)
    || /SSL connect error/i.test(m)
    // Round 15, item 2: the _exec timeout kill (see _exec) -
    // yt-dlp never answered inside its per-attempt budget, so
    // the next route earns its turn instead of the call dying.
    || /^exec-timeout$/.test(m);
}

/**
 * Whether a failed attempt is worth rotating / falling back for
 * (v6.1.3): a YouTube soft block or a transient transport error.
 * Anything else - a dead route that stays dead, a removed video -
 * fails the call outright. youtube=true lets the YouTube-only
 * "No video formats found!" count (see isSoftWall).
 */
function isRetryable(msg, youtube) {
  return isSoftWall(msg, youtube) || isTransportError(msg);
}

/**
 * A YouTube "no formats" answer (v6.1.5, round 5): yt-dlp reports
 * "Requested format is not available" when the player response
 * carries no usable formats at all - the wall in another form
 * (verified on the PC 2026-12-04: Big Buck Bunny, downloaded whole
 * at 1080p through the tunnel the day before, extracted with ZERO
 * formats on the current egress, and a music video the same way;
 * "Me at the zoo" kept only its genuine 240p/144p). It is NOT a
 * terminal answer about the video: the formats exist, this egress
 * is being throttled. It stays OUT of isSoftWall/isRetryable on
 * purpose: the download path's relaxed-format retry fires only
 * when the error is NOT a wall, and a genuinely format-less
 * download (a Pinterest HLS audio track the pinned selector
 * cannot match) must keep that retry. The info/playlist/direct-
 * URL ladders below use isInfoRetryable instead, so a no-formats
 * answer rotates clients and tries the tunnel and a fresh egress
 * like any other soft block.
 */
function isNoFormats(msg, youtube) {
  return !!youtube && /requested format is not available/i.test(String(msg || ''));
}

/** Retryable for an info-style call: a soft block, a transport
 *  break, a YouTube no-formats answer (see isNoFormats), or an
 *  egress refusal (see isEgressRejection) - a refused egress is
 *  worth another egress, never a verdict on the video. The url
 *  is optional: without it only the host-free rules (451 and
 *  location markers) apply, so the old two-arg calls - and the
 *  round-16 TikTok-403 pin - are unchanged. */
function isInfoRetryable(msg, youtube, url) {
  return isRetryable(msg, youtube) || isNoFormats(msg, youtube) || isEgressRejection(msg, url);
}

/**
 * Aggregate one total per destination file (round 19, item 2
 * remainder): yt-dlp re-prints a Destination line when it
 * restarts a file inside one run, so the same file can hold two
 * part slots - summing both counted its total twice (the
 * verifier already dedupes destinations the same way). The
 * latest slot per destination wins; a slot with no destination
 * (progress before the first Destination line) counts once.
 * Each part contributes its LATEST estimate (finalKb), not its
 * biggest (totalKb): HLS/DASH totals balloon mid-download.
 * Pure (no I/O), exported for the unit test.
 */
/**
 * Round 21, item 2: a thumbnail sidecar is not media. yt-dlp
 * fetches it as its own Destination part (--write-thumbnail),
 * so its bytes ride the same parts aggregation as the video
 * and audio - and when the media part has no total yet (an
 * HLS/DASH total still unknown) the thumbnail's 21 KB is the
 * ONLY total, so the row reads "99% | 21 KB / 21 KB" for the
 * ~18 s the media takes to start reporting. The same rule
 * guards the verifier's merged-size sum below: a thumbnail
 * part counted there inflates the expected total, which can
 * condemn a genuinely complete (but small) merged file.
 * An image job's own file IS its media, so the rule never
 * applies to it - callers pass the job kind through.
 */
const THUMB_EXT_RE = /\.(jpe?g|png|webp|gif|avif|bmp|image)$/i;
function isThumbnailDest(dest, kind) {
  return kind !== 'image' && THUMB_EXT_RE.test(String(dest || ''));
}

/**
 * 6.2.8: the real image format from magic bytes, or '' when the
 * head is not a known image. TikTok's cover URL ends in
 * "~tplv-tiktokx-origin.image", so yt-dlp names the thumbnail
 * sidecar ".image" - JPEG bytes under an extension nothing
 * opens (owner report 2026-12-13). The same bogus extension can
 * land on an image job itself when the source URL ends that
 * way. Pure, exported for the unit test.
 */
function sniffImageExt(buf) {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf || []);
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png';
  if (b.length >= 6 && b.toString('ascii', 0, 6).startsWith('GIF8')) return 'gif';
  if (b.length >= 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  if (b.length >= 12 && b.toString('ascii', 4, 8) === 'ftyp'
    && /^(avif|avis|mif1|mif2|miaf)$/.test(b.toString('ascii', 8, 12))) return 'avif';
  if (b.length >= 2 && b[0] === 0x42 && b[1] === 0x4d) return 'bmp';
  return '';
}

const KNOWN_IMAGE_EXT_RE = /\.(jpe?g|png|webp|gif|avif|bmp)$/i;

/**
 * 6.2.8: rename one landed file whose extension is not a real
 * image extension (".image", or none) to the extension its
 * bytes actually are. Never overwrites: a taken target gets a
 * " (2)" suffix. Returns the final path (renamed or original).
 */
function fixBogusImageExt(file) {
  try {
    if (!file || KNOWN_IMAGE_EXT_RE.test(file)) return file;
    const fd = fs.openSync(file, 'r');
    const head = Buffer.alloc(16);
    const n = fs.readSync(fd, head, 0, 16, 0);
    fs.closeSync(fd);
    const ext = sniffImageExt(head.subarray(0, n));
    if (!ext) return file;
    const dir = path.dirname(file);
    const stem = path.basename(file).replace(/\.[^.]+$/, '');
    let target = path.join(dir, `${stem}.${ext}`);
    for (let i = 2; fs.existsSync(target); i++) target = path.join(dir, `${stem} (${i}).${ext}`);
    fs.renameSync(file, target);
    return target;
  } catch (_) { return file; }
}

/**
 * 6.2.31: the real format of a landed file from its first
 * bytes, for the page-scan picks whose link text named them
 * and whose script address named nothing - they landed with
 * NO extension and would not open (the owner's Ravin PDF,
 * 5,448,116 bytes of %PDF under a bare Persian title). The
 * disposition/content-type name is preferred upstream; this
 * sniff is the last honest witness. Pure, exported for tests.
 */
function sniffFileExt(buf) {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf || []);
  const img = sniffImageExt(b);
  if (img) return img;
  if (b.length >= 5 && b.toString('ascii', 0, 5) === '%PDF-') return 'pdf';
  if (b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b
    && (b[2] === 0x03 || b[2] === 0x05 || b[2] === 0x07)) return 'zip';
  if (b.length >= 7 && b.toString('ascii', 0, 7) === 'Rar!\x1a\x07') return 'rar';
  if (b.length >= 6 && b[0] === 0x37 && b[1] === 0x7a && b[2] === 0xbc
    && b[3] === 0xaf && b[4] === 0x27 && b[5] === 0x1c) return '7z';
  if (b.length >= 3 && b[0] === 0x1f && b[1] === 0x8b) return 'gz';
  if (b.length >= 12 && b.toString('ascii', 4, 8) === 'ftyp') {
    const brand = b.toString('ascii', 8, 12);
    if (/^(M4A |M4B |mp4a)$/.test(brand)) return 'm4a';
    if (/^(qt  )$/.test(brand)) return 'mov';
    return 'mp4';
  }
  if (b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'mkv';
  if (b.length >= 12 && b.toString('ascii', 0, 4) === 'RIFF'
    && b.toString('ascii', 8, 12) === 'AVI ') return 'avi';
  if (b.length >= 12 && b.toString('ascii', 0, 4) === 'RIFF'
    && b.toString('ascii', 8, 12) === 'WAVE') return 'wav';
  if (b.length >= 4 && b.toString('ascii', 0, 4) === 'OggS') return 'ogg';
  if (b.length >= 4 && b.toString('ascii', 0, 4) === 'fLaC') return 'flac';
  if (b.length >= 3 && b.toString('ascii', 0, 3) === 'ID3') return 'mp3';
  if (b.length >= 2 && b[0] === 0xff && (b[1] & 0xe0) === 0xe0) return 'mp3';
  if (b.length >= 2 && b[0] === 0x4d && b[1] === 0x5a) return 'exe';
  return '';
}

/**
 * Rename a landed file that carries no real extension (or a
 * script one) to the extension its bytes prove. A name with a
 * known extension is never touched here. Never overwrites.
 */
function fixExtensionlessFile(file) {
  try {
    if (!file || files.knownExtOfName(path.basename(file))) return file;
    const fd = fs.openSync(file, 'r');
    const head = Buffer.alloc(16);
    const n = fs.readSync(fd, head, 0, 16, 0);
    fs.closeSync(fd);
    const ext = sniffFileExt(head.subarray(0, n));
    if (!ext) return file;
    const dir = path.dirname(file);
    const stem = path.basename(file).replace(/\.(?:php|aspx?|jsp|cfm|image)$/i, '');
    let target = path.join(dir, `${stem}.${ext}`);
    for (let i = 2; fs.existsSync(target); i++) target = path.join(dir, `${stem} (${i}).${ext}`);
    fs.renameSync(file, target);
    return target;
  } catch (_) { return file; }
}

/** Remaining time as mm:ss (h:mm:ss past an hour); '' when unknown. */
function etaText(seconds) {
  const s = Math.round(Number(seconds) || 0);
  if (!(s > 0) || !Number.isFinite(s)) return '';
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
  return `${h > 0 ? h + ':' : ''}${mm}:${String(sec).padStart(2, '0')}`;
}

function sumPartTotals(parts, partDests, excludeThumb) {
  const seen = new Set();
  let tot = 0;
  let down = 0;
  for (let i = (parts || []).length - 1; i >= 0; i--) {
    const d = partDests ? partDests[i] : '';
    if (d) { if (seen.has(d)) continue; seen.add(d); }
    // Round 21, item 2: a thumbnail part's total must not
    // become (or inflate) the progress denominator - see
    // THUMB_EXT_RE above. excludeThumb is false for image
    // jobs, whose own file is the thumbnail extension.
    if (excludeThumb && d && THUMB_EXT_RE.test(String(d))) continue;
    const p = parts[i] || {};
    const t = p.finalKb || p.totalKb || 0;
    tot += t;
    down += Math.min(p.downKb || 0, t);
  }
  return { tot, down };
}

/**
 * Round 16, item 3: a stabilizer for the queue row's
 * "downloaded / total". yt-dlp's per-part total estimate jumps
 * mid-download (observed: 144.7 -> 125.4 -> 94.5 -> 77.9 ->
 * 81.8 MB, the final value correct), so summing the latest
 * estimates makes the denominator jump. Keeping the plain
 * maximum is wrong the other way: HLS/DASH totals balloon
 * (12 -> 47 MB before settling at 6.18 for a 5.64 MB file),
 * and the max would keep the phantom peak (round 8, item 5).
 * So: one instance per run, fed the aggregate estimate on
 * every progress line. A new estimate at or above the shown
 * total applies at once (a joining part legitimately raises
 * it); a lower one applies only once the same value (±10%)
 * repeats on 3 consecutive lines, then locks onto it. Pure
 * (no I/O), exported for the unit test.
 *
 * Round 17, item 2: the 3-repeat gate alone cannot hold a
 * spike, because an inflated estimate repeats on consecutive
 * progress lines too - each fresh plateau passed the gate
 * (observed: 74.6 -> 109.0 -> 246.7 -> 341.3 -> 59.6 -> 44.2
 * -> 50.6 -> 47.4 -> 49.4 MB for a 46.0 MB file, a 7.4x peak).
 * The gate now has a ceiling, and repetition is no longer the
 * only evidence a rise is real. capBytes is the sum of the
 * selected formats' sizes in the same units as the fed
 * estimates (0 when unknown): no estimate above cap x 1.25 is
 * ever shown, so a joining part (inside the cap) still applies
 * at once while same-part inflation (above it) is clamped.
 * Without a cap the ceiling is 2x the first estimate - looser,
 * but it still blocks the 246.7/341.3 plateaus. The repeat
 * band is ±10%, not ±1%: the tail above wobbles ~±10% line to
 * line, so a 1% band never locked onto the settled total.
 *
 * Round 18, item 2: the ceiling above is only as tight as the
 * yt-dlp estimate it is anchored to, and that estimate itself
 * overshoots: on the PC (round 17, Rick Astley 1080p) the
 * formats summed to ~122.3 MB against a real 84.5 MB file, so
 * the cap x 1.25 ceiling let the shown total peak at 152.9 MB
 * (1.81x real) - the clamp worked, the anchor was loose. A
 * second anchor now holds big rises to the same evidence a dip
 * needs: a rise of more than 25% over the shown total does NOT
 * apply at once, it goes through the pending/repeat gate (3
 * repeats inside ±10%) first. A one-off spike (152.9, seen
 * once, followed by 114.9) never confirms and never shows;
 * the settled tail still locks on, and a genuine big join
 * (audio landing late on a small video) confirms after three
 * repeats of the new total, a couple of progress lines late.
 * Small rises (<=25%) still apply at once, so an ordinary
 * joining part is not delayed. A downloaded-bytes anchor was
 * considered and rejected: yt-dlp's percentage is computed
 * from the same estimate, so downloaded / pct just reproduces
 * the estimate - it cannot bound it from above.
 *
 * Round 19, item 2: the first estimate showed at once, so a
 * loose first line (round 18, Rick Astley 720p: 43.7 MB
 * against a real 30.0 MB file, 1.53x) displayed unconfirmed.
 * The first value now needs the same evidence a dip or a big
 * rise needs - three repeats inside ±10% - before it shows:
 * the 43.7 spike never repeats (31.1 follows) and never
 * shows, and the settled 30.5 locks on instead. The total
 * appears a couple of progress lines late; a download that
 * ends before then simply completes without ever showing one.
 */
function createTotalStabilizer(capBytes) {
  const cap = Number(capBytes) || 0;
  let first = 0;
  // Round 23, N25: the ceiling multiplier is 2x the first
  // estimate for the opening scope, but only 1.25x after a part
  // joins (see notePartJoined): the join-time aggregate already
  // holds the joining part's real scale, so a second 2x on top
  // of it lets a ballooned HLS estimate through (pin 498: the
  // join re-anchored the ceiling to 2x ~23 MB and the row showed
  // a 45.7 MB denominator for a 23.7 MB file).
  let ceilingMult = 2;
  // The ceiling is fixed by the first estimate, never by the
  // shown total: a ceiling of 2x the current total would ratchet
  // up with every clamped spike and stop bounding anything.
  const ceiling = () => (cap > 0 ? cap * 1.25 : first * ceilingMult);
  let shown = 0;
  let pending = 0;
  let pendingCount = 0;
  // Round 24, N25: the ceiling is fixed by the first estimate -
  // except when the first estimate is a fragment-scale artifact.
  // An HLS part's first progress lines carry totals extrapolated
  // from one fragment (pin 498: 10.44 KiB, then 20.90 KiB, then
  // 2.03 MiB and climbing to tens of MiB) - anchoring the ceiling
  // at 2x 10 KiB pinned the row at "99% | 21 KB / 21 KB" while
  // the fragments honestly grew on disk, until the audio part
  // joined and re-anchored it. A spike must still never ratchet
  // the ceiling (round 17: 74.6 -> 341.3 for a 46 MB file), so a
  // re-anchor needs a CONFIRMED plateau (3 repeats within 10%,
  // the same band as the display gate) that is more than 10x the
  // current ceiling: a real spike climbs ~2-5x, the HLS ramp
  // climbs ~100x from the artifact. With a cap the ceiling comes
  // from the cap and this tracker stays off.
  let ceilPending = 0;
  let ceilPendingCount = 0;
  const fn = (estimate) => {
    let est = Number(estimate) || 0;
    if (est <= 0) return shown;
    // Round 19, item 2: the first estimate no longer shows at
    // once - with shown still 0 it falls through to the repeat
    // gate below, like any other unconfirmed value.
    if (!first) first = est;
    if (cap <= 0 && first > 0) {
      if (est > ceiling() * 10) {
        if (ceilPending && Math.abs(est - ceilPending) <= ceilPending * 0.10) ceilPendingCount += 1;
        else { ceilPending = est; ceilPendingCount = 1; }
        if (ceilPendingCount >= 3) {
          first = est;
          ceilPending = 0;
          ceilPendingCount = 0;
          pending = 0;
          pendingCount = 0;
          // The plateau already confirmed (that is what fired
          // the re-anchor), so the display takes it at once
          // instead of waiting out the gate again under the new
          // ceiling - otherwise the row wears the stale tiny
          // ceiling for three more lines while the real bytes
          // clamp against it at 99%.
          shown = est;
        }
      } else if (ceilPending && Math.abs(est - ceilPending) > ceilPending * 0.10) {
        ceilPending = 0;
        ceilPendingCount = 0;
      }
    }
    if (est > ceiling()) est = ceiling();
    if (est >= shown) {
      // Round 18, item 2: a small rise is a joining part and
      // applies at once; a big one (>25%) is an unconfirmed
      // spike until it repeats like a dip does.
      if (est <= shown * 1.25) {
        shown = est;
        pending = 0;
        pendingCount = 0;
        return shown;
      }
      if (pending && Math.abs(est - pending) <= pending * 0.10) pendingCount += 1;
      else { pending = est; pendingCount = 1; }
      if (pendingCount >= 3) {
        shown = est;
        pending = 0;
        pendingCount = 0;
      }
      return shown;
    }
    if (pending && Math.abs(est - pending) <= pending * 0.10) pendingCount += 1;
    else { pending = est; pendingCount = 1; }
    if (pendingCount >= 3) {
      // The freshest reading of the repeated value wins.
      shown = est;
      pending = 0;
      pendingCount = 0;
    }
    return shown;
  };
  // Round 24, N25: is the current raw estimate still in the
  // fragment-scale ramp-up (more than 10x the ceiling the first
  // estimate anchored)? While it is, no displayed total is honest
  // - the caller suppresses the progress event instead of showing
  // a pinned 99% on a 21 KB total. With a cap the ceiling is
  // anchored on real data and this is never true.
  fn.isRamping = (estimate) => {
    if (cap > 0 || !first) return false;
    return Number(estimate) > ceiling() * 10;
  };
  // Round 21, N1 (b): a media part joined after progress was
  // already shown - the scope grew, so the ceiling anchored on
  // the first (video-only) estimate no longer bounds the new
  // total: without a cap it would clamp the true total to 2x
  // the video part. The next estimate re-anchors the ceiling
  // (2x the new first value when no cap is known); the repeat
  // gate still has to confirm the new total before it shows,
  // so a spike still cannot jump the display. With a cap the
  // ceiling comes from the cap and the re-anchor is a no-op.
  //
  // Round 23, N25: the caller now passes the joined aggregate
  // estimate (video + joining part, as summed at the join), so
  // the re-anchor is 1.25x THAT - the joining part's scale is
  // already in the number, and a second 2x let pin 498's
  // ballooned HLS estimate (45.7 MB shown for a 23.7 MB file)
  // through. Called with no argument it keeps the old reset
  // (first = 0, 2x multiplier) for the direct unit tests.
  fn.notePartJoined = (joined) => {
    if (Number(joined) > 0) { first = Number(joined); ceilingMult = 1.25; }
    else { first = 0; ceilingMult = 2; }
    pending = 0; pendingCount = 0;
  };
  return fn;
}

/**
 * Decode one chunk of yt-dlp console output (v6.1.3 fix, TikTok /
 * SoundCloud 2026-12-02). The bundled yt-dlp.exe prints in the
 * Windows console codepage, not UTF-8: ø arrives as the single
 * byte 0xF8 and ’ as 0x92, and Node's UTF-8 decode turns both
 * into U+FFFD - which then corrupts every stdout-derived path
 * (the Destination line no longer names the file on disk).
 * Neither PYTHONIOENCODING=utf-8 nor PYTHONUTF8=1 changes what
 * the exe emits (probe 2026-12-02: identical bytes under all
 * three env variants). So decode defensively: valid UTF-8 passes
 * through untouched, anything else is read as windows-1252 -
 * the codepage those bytes came from. Single-byte decoding is
 * also chunk-safe, unlike UTF-8 (no multi-byte sequence can
 * split across a chunk boundary).
 */
const CP1252_HIGH = {
  0x80: '€', 0x82: '‚', 0x83: 'ƒ', 0x84: '„', 0x85: '…', 0x86: '†',
  0x87: '‡', 0x88: 'ˆ', 0x89: '‰', 0x8A: 'Š', 0x8B: '‹', 0x8C: 'Œ',
  0x8E: 'Ž', 0x91: '‘', 0x92: '’', 0x93: '“', 0x94: '”', 0x95: '•',
  0x96: '–', 0x97: '—', 0x98: '˜', 0x99: '™', 0x9A: 'š', 0x9B: '›',
  0x9C: 'œ', 0x9E: 'ž', 0x9F: 'Ÿ',
};
const _utf8Strict = new TextDecoder('utf-8', { fatal: true });
function decodeConsoleText(chunk) {
  const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk || ''));
  try { return _utf8Strict.decode(buf); }
  catch (_) {
    let out = '';
    for (const b of buf) out += b < 0x80 ? String.fromCharCode(b) : (CP1252_HIGH[b] || String.fromCharCode(b));
    return out;
  }
}

function isYouTubeHost(url) {
  let h = '';
  try { h = new URL(String(url || '')).hostname.replace(/^www\./, '').toLowerCase(); }
  catch (_) { return false; }
  return ['youtube.com', 'youtu.be', 'music.youtube.com', 'youtube-nocookie.com']
    .some((x) => h === x || h.endsWith('.' + x));
}

/** The rotation sequence for one operation, or [] when rotation is off. */
function rotationClients(url, src) {
  if (!isYouTubeHost(url)) return [];
  if (src && (src.cookiesFile || src.cookiesBrowser || src.playerClient)) return [];
  return [...PLAYER_CLIENTS];
}

/**
 * The JavaScript runtime yt-dlp may use (v6.1.3): since yt-dlp
 * 2025.11.12, YouTube extraction without a JS runtime is
 * deprecated - some formats (android, signature-deciphered ones)
 * go missing and the web client cannot run its challenges.
 * Deno is yt-dlp's default runtime, so when it is on PATH nothing
 * has to be passed. Node 22+ is the only other runtime yt-dlp
 * accepts, and only when asked for explicitly (--js-runtimes node).
 * Detected once per process (two short spawns); a constructor
 * option overrides it (tests pass '' to force it off).
 */
let _jsRuntimeCache = null;
function detectJsRuntime() {
  if (_jsRuntimeCache !== null) return _jsRuntimeCache;
  _jsRuntimeCache = '';
  try {
    const { spawnSync } = require('child_process');
    const deno = spawnSync('deno', ['--version'], { timeout: 5000, windowsHide: true });
    if (!deno.error && deno.status === 0) return _jsRuntimeCache; // Deno is the default: no arg
    const node = spawnSync('node', ['--version'], { timeout: 5000, windowsHide: true });
    if (!node.error && node.status === 0) {
      const m = /v(\d+)\./.exec(String(node.stdout || ''));
      if (m && Number(m[1]) >= 22) _jsRuntimeCache = 'node';
    }
  } catch (_) { /* no usable runtime on PATH */ }
  return _jsRuntimeCache;
}

/**
 * The size of one format in bytes: the real filesize when yt-dlp
 * knows it, its approximation when it only estimates, else the
 * bitrate x duration product - flagged `estimated` so the UI can
 * prefix '~'. Zero when nothing can be said.
 */
/**
 * Display height for a height-less video format id (v6.1.7, round 7):
 * Facebook's sd/hd formats carry no height metadata - sd is the
 * ~360p rendition, hd the ~720p one. Anything else stays 0 (the
 * download still uses the format id, the height is display-only).
 */
function guessedHeightFor(formatId) {
  const id = String(formatId || '').toLowerCase();
  if (id === 'sd') return 360;
  if (id === 'hd') return 720;
  return 0;
}

function estimateFormatSize(f, durationSec) {
  if (!f) return { size: 0, estimated: false };
  const dur = Number(durationSec) || 0;
  // 6.2.36: some player clients report tbr in bit/s, not the
  // kbit/s yt-dlp documents (measured live 2026-12-16 on
  // aqz-KE-bpKQ: the 2160p row read 601.40 GB for a 596 s
  // video). No real rendition runs past ~200 Mbit/s, so a
  // larger tbr is bit/s and is scaled down before use.
  let tbr = Number(f.tbr) || 0;
  if (tbr > 200000) tbr /= 1000;
  const byBitrate = (tbr > 0 && dur > 0)
    ? Math.round((tbr * 1000 / 8) * dur) : 0;
  const known = Number(f.filesize) || Number(f.filesize_approx) || 0;
  if (known > 0) {
    // A stated size wildly beyond what the bitrate and duration
    // can hold is the same unit slip in another field; the
    // bitrate product is the honest number then.
    if (byBitrate > 0 && known > byBitrate * 20) {
      return { size: byBitrate, estimated: true };
    }
    return { size: known, estimated: false };
  }
  if (byBitrate > 0) return { size: byBitrate, estimated: true };
  return { size: 0, estimated: false };
}

class YtdlpService extends EventEmitter {
  constructor(vendorDir, hooks = {}) {
    super();
    this.vendorDir = vendorDir;
    this._bin = null;
    this._ffmpeg = null;
    this._aria2 = undefined;
    this._jobs = new Map(); // id -> child process
    // Round 19, item 14: ids between the double-spawn guard and
    // the first spawn - the guard below used to check _jobs only,
    // but _jobs is filled inside run(), after the async skip
    // check, so two calls for one id both passed it and spawned
    // two identical yt-dlp processes.
    this._startingJobs = new Set();
    // Round 25, E2: job ids whose latest fresh download failed
    // verification - the next attempt must not delete the file
    // that run just produced and download it again forever.
    // Set in the close handler when a run that freshly
    // produced media fails its verdict; read by the skip
    // shortcut and the run verifier (preserveAlready), and
    // cleared when the job ends done or terminally failed.
    this._verifyFailedFresh = new Set();
    // Cancellation registry (v5.0.4, team review F1/F2): every run of
    // download()/_downloadFile() creates a fresh control object and
    // registers it here; cancel() flips its flag. Engine close/error
    // handlers close over THEIR run's object, so a run the user
    // cancelled stays silent (no retry-ladder resurrection, no
    // spurious error event) while a later legitimate re-run of the
    // same job id - which creates a new object - is unaffected.
    this._ctls = new Map(); // id -> { canceled: boolean }
    this._subJobs = new Map(); // id -> subtitle-pass child process
    // Round 15, item 1: AbortControllers of the in-flight info /
    // playlist rotations - cancelInfo aborts them, so the detail
    // page's cancel ends the engine call, not just the wait.
    this._infoCtls = new Set();
    this._destClaims = new Map(); // id -> landing path claimed in _activeDests
    // Optional main-process hook (v4.9): fetch a page-scan file
    // through the scan session itself - see _downloadFile.
    this._fetchViaSession = hooks.fetchViaSession || null;
    // Optional main-process hook (v6.1.3): bring the tunnel up on
    // demand and return its SOCKS proxy URL ('' when it cannot be
    // brought up, or when the user chose 'direct' mode). Used by
    // the bot-wall tunnel fallback - see _withTunnelFallback.
    this._getTunnelProxy = hooks.getTunnelProxy || null;
    // Optional main-process hook (v6.1.6, TikTok): return the
    // user's own live OS proxy as a yt-dlp --proxy URL ('' when
    // none is configured, when it is not reachable, or when the
    // user chose 'tunnel' mode). The hook resolves the proxy for
    // the destination and probes it live, so a dead proxy is
    // never offered - see _withTunnelFallback and the download
    // route ladder. Without it the ladder is the old
    // tunnel-only one.
    this._getSystemProxy = hooks.getSystemProxy || null;
    // Optional main-process hook (round 25, B1): whether the
    // info ladder may try the direct route ('') as a leg - see
    // _withTunnelFallback. Main answers from the connection
    // mode: every mode except 'tunnel' (in 'tunnel' the mode
    // is the user's explicit choice, so direct is never used -
    // round 17, item 1b) and never while separated from the
    // system VPN. Unwired (standalone use, unit tests)
    // the leg stays off, so the ladder keeps its old shape.
    this._allowDirectFallback = (hooks && typeof hooks.allowDirectFallback === 'function')
      ? hooks.allowDirectFallback : null;
    // Optional main-process hook (round 25, Psiphon fallback):
    // return the alternate egress's SOCKS proxy URL ('' when it
    // cannot be brought up, when the Psiphon core is not
    // shipped, or when the user chose 'direct' mode). The hook
    // spawns the Psiphon chain on demand - the ladder asks for
    // it only after a platform refused the normal egress, so
    // without it the ladder keeps its old shape. Used by
    // _withTunnelFallback and the download route ladder.
    this._getPsiphonProxy = hooks.getPsiphonProxy || null;
    // Optional main-process hook (6.2.0, country exit): return
    // the country exit's SOCKS proxy URL ('' when it cannot be
    // brought up or the user chose 'direct' mode). The ladder
    // asks for it after a platform refused the normal egress
    // and BEFORE the Psiphon chain - the owner's order: normal
    // routes, then a country exit, then Psiphon. Without it the
    // ladder keeps its old shape.
    this._getCountryProxy = hooks.getCountryProxy || null;
    // Round 27, P1-1: hosts that refused this egress, seen in this
    // session - the timeout arm consults it (see
    // _hasEgressBlockHistory). A timeout carries no HTTP answer,
    // so without this memory the arm could never tell a blocked
    // host from a merely slow one.
    this._egressBlockedHosts = new Set();
    // The JS runtime for yt-dlp (v6.1.3): '' means none detected
    // (yt-dlp runs as before, with its deprecation warning) or
    // Deno is present (its default, no arg needed); 'node' means
    // pass --js-runtimes node. Overridable per construction.
    this._jsRuntime = (hooks && typeof hooks.jsRuntime === 'string')
      ? hooks.jsRuntime : detectJsRuntime();
  }

  /** Fresh cancellation control for one run of a job id. */
  _newCtl(id) {
    const ctl = { canceled: false };
    this._ctls.set(id, ctl);
    return ctl;
  }

  _isCanceled(id) {
    const ctl = this._ctls.get(id);
    return !!(ctl && ctl.canceled);
  }

  binPath() {
    if (this._bin && fs.existsSync(this._bin)) return this._bin;
    const candidates = [
      path.join(this.vendorDir, 'yt-dlp', 'yt-dlp.exe'),
      path.join(this.vendorDir, 'yt-dlp.exe'),
    ];
    for (const c of candidates) {
      if (fs.existsSync(c)) { this._bin = c; return c; }
    }
    return 'yt-dlp.exe'; // hope it is on PATH (dev runs)
  }

  ffmpegDir() {
    if (this._ffmpeg) return this._ffmpeg;
    const d = path.join(this.vendorDir, 'ffmpeg');
    if (fs.existsSync(path.join(d, 'ffmpeg.exe'))) { this._ffmpeg = d; return d; }
    return null;
  }

  /** Path of the bundled aria2c (multi-connection downloader), or null. */
  aria2Path() {
    if (this._aria2 !== undefined) return this._aria2;
    const candidates = [
      path.join(this.vendorDir, 'aria2', 'aria2c.exe'),
      path.join(this.vendorDir, 'aria2c.exe'),
    ];
    for (const c of candidates) {
      if (fs.existsSync(c)) { this._aria2 = c; return c; }
    }
    this._aria2 = null;
    return null;
  }

  hasAria2() { return !!this.aria2Path(); }

  /**
   * Spawn environment for a yt-dlp call (v6.1.3 hardening, run C):
   * yt-dlp inherits the Windows system proxy when no --proxy is
   * given, so a dead system proxy (a VPN that died with its proxy
   * setting still on, or a killed tunnel) breaks even DIRECT
   * downloads. NO_PROXY=* makes the direct route truly direct.
   * It must NEVER be set on a tunnel run: it would bypass the
   * explicit --proxy too. A tunnel run therefore gets an explicit
   * copy of the ambient environment (the same values inheritance
   * would give) minus NO_PROXY.
   * PYTHONIOENCODING=utf-8 rides every spawn (v6.1.3 fix,
   * TikTok/SoundCloud 2026-12-02): yt-dlp.exe on Windows prints
   * non-ASCII in the console codepage, so a title like "I've"
   * came back with its U+2019 as U+FFFD and the parsed
   * Destination path matched no file on disk. Forcing the
   * child's stdio to UTF-8 makes the bytes Node decodes the
   * same bytes yt-dlp printed.
   */
  _spawnEnv(routeProxy) {
    const env = { ...process.env, PYTHONIOENCODING: 'utf-8' };
    if (routeProxy) return env;
    return { ...env, NO_PROXY: '*', no_proxy: '*' };
  }

  _exec(args, timeoutMs, signal) {
    return new Promise((resolve, reject) => {
      const child = execFile(this.binPath(), args, {
        windowsHide: true,
        maxBuffer: 256 * 1024 * 1024,
        timeout: timeoutMs || 120000,
        env: this._spawnEnv(args.includes('--proxy') ? 'x' : ''),
        ...(signal ? { signal } : {}),
      }, (err, stdout, stderr) => {
        // A timed-out yt-dlp is a PyInstaller one-file build: killing
        // the bootloader alone can leave its inner process running
        // (v5.0.4 team review F13). Take the whole tree down.
        if (err && child.pid && process.platform === 'win32') {
          try { spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }); } catch (_) { /* ignore */ }
        }
        const out = String(stdout || '').trim();
        // Round 15, item 2: a timeout kill is Node-side - the error
        // only says "Command failed:" with killed=true, so the ladder
        // stopped after one route at ~90 s. Name it plainly.
        if (err && (err.code === 'ABORT_ERR' || /the operation was aborted/i.test(err.message || ''))) {
          return reject(new Error('info-cancelled'));
        }
        if (err && err.killed) return reject(new Error('exec-timeout'));
        // yt-dlp prints a literal `null` on some failures
        if (err || !out || out === 'null' || out.toLowerCase().startsWith('error:')) {
          // A literal `null` answer means the extractor found no
          // media at all (a text-only Telegram post, a removed
          // item) - not a connection failure. Say so plainly
          // instead of the generic fetch error (v6.1.7, round 7).
          if (!err && out === 'null') return reject(new Error('no-media-found'));
          const msg = (out && out.startsWith('ERROR:') ? out : stderr || err?.message || 'yt-dlp failed').slice(0, 300);
          return reject(new Error(msg));
        }
        resolve(out);
      });
    });
  }

  /**
   * Run attemptFn(null) first (default player client); while it
   * fails with a retryable error (v6.1.3: a YouTube soft block -
   * the bot wall, a media 403, or "the page needs to be
   * reloaded" - or a transient transport error; see isRetryable)
   * and rotation clients remain, retry with the next client. Any
   * other error aborts immediately - a dead route or a removed
   * video is not retryable.
   *
   * budgetMs (optional) bounds the WHOLE rotation: each attempt
   * receives the remaining budget as its timeout (attemptFn's
   * second argument, capped at 90 s), and when the budget runs out
   * mid-rotation the bot-wall error - the actionable answer - is
   * thrown in preference to a bare timeout. Without a budget the
   * behaviour is exactly the unbounded original.
   * (Field report, v5.0.1 stress campaign: one bot-walled video's
   * preview spun past 15 minutes - four clients x 90 s x two
   * routes plus the playlist probe - with no process alive at
   * check time and no error ever surfacing.)
   *
   * Parallel race (v6.1.3, slow info 2026-12-02): the attempts
   * used to run one after another, so a walled direct route burned
   * ~26 s - four client attempts back to back, each failing with
   * the same wall - before the tunnel fallback even started (cold
   * info: 45 s; warm tunnel info: 12 s). All attempts now run at
   * once; the first success wins and the rest are aborted through
   * the signal attemptFn receives as its third argument. When
   * every attempt fails, the bot-wall error wins as before. The
   * budget still bounds the wall-clock: every attempt starts
   * together, so each one's timeout is the budget (capped at 90 s).
   */
  async _runWithRotation(clients, attemptFn, budgetMs) {
    const sequence = [null, ...(Array.isArray(clients) ? clients : [])];
    // Rotation clients only ever exist for YouTube (rotationClients
    // returns [] for every other host), so a non-empty list is the
    // YouTube signal for the "No video formats found!" rule.
    const youtube = sequence.length > 1;
    if (!sequence.length) throw new Error('request failed');
    const attemptTimeout = budgetMs ? Math.min(90000, budgetMs) : undefined;
    // The budget bounds the race's wall-clock, not the attempt
    // count (the old sequential rotation gated starts on the
    // remaining budget; the race starts every client at once).
    // A bot wall recorded before the budget ran out still beats
    // a late timeout - the wall is the actionable answer, and
    // the old rotation surfaced it over a timeout for the same
    // reason.
    const deadline = budgetMs ? Date.now() + budgetMs : Infinity;
    const controllers = sequence.map(() => new AbortController());
    // Round 15, item 1: the rotation's controllers are the cancel
    // handle for this check - cancelInfo aborts them all.
    for (const c of controllers) this._infoCtls.add(c);
    let done = false;
    let failures = 0;
    let firstErr = null;
    let botErr = null;
    const abortRest = () => {
      for (const c of controllers) { try { c.abort(); } catch (_) { /* ignore */ } }
    };
    // Round 15, item 1: the controllers leave the registry
    // however the race settles, so a later check is unaffected.
    try {
      return await new Promise((resolve, reject) => {
      sequence.forEach((client, i) => {
        attemptFn(client, attemptTimeout, controllers[i].signal).then((value) => {
          if (done) return;
          done = true;
          abortRest();
          resolve(value);
        }).catch((e) => {
          if (done) return;
          // A non-retryable error aborts the race at once, as the
          // sequential ladder did: for YouTube it is about the video
          // (unavailable, private), not the client, so the other
          // attempts would only repeat it. (The retryable test
          // here is the info one: a YouTube no-formats answer is
          // a throttled egress, not a verdict on the video - see
          // isNoFormats.)
          if (!isInfoRetryable(e && e.message, youtube)) {
            done = true;
            abortRest();
            // A bot wall recorded before the budget ran out
            // still beats a late timeout: the wall is the
            // actionable answer, and the old rotation surfaced
            // it over a timeout for the same reason. A
            // definitive error with the budget unspent wins,
            // as before (a private video is the real answer
            // even after a wall).
            if (botErr && Date.now() >= deadline) reject(botErr);
            else reject(e);
            return;
          }
          if (!firstErr) firstErr = e;
          botErr = e;
          failures += 1;
          if (failures === sequence.length) {
            done = true;
            abortRest();
            reject(botErr || firstErr || new Error('request failed'));
          }
        });
      });
      });
    } finally {
      for (const c of controllers) this._infoCtls.delete(c);
    }
  }

  /**
   * Route ladder for an info-style call (v6.1.3 bot-wall tunnel
   * fallback, extended v6.1.6 for the system proxy): run
   * fn(routeProxy); when it fails with a retryable error (see
   * isInfoRetryable), try the next route. The order is the tunnel
   * (the app's own connection, whose egress may be walled per
   * IP), then the user's own OS proxy (v6.1.6, TikTok: the one
   * route the ladder never tried - on the owner's PC the direct
   * route is dead and the tunnel egress times out for TikTok,
   * while his VPN proxy answers in ~2 s), then the direct route
   * (round 25, B1 - only when the allowDirectFallback hook says
   * so, i.e. every connection mode except 'tunnel', and never
   * while separated from the system VPN), then the alternate
   * egress (round 25, Psiphon fallback - only when a platform
   * refused the normal egress), then one fresh tunnel draw (a new
   * egress from the pool). Each route runs at most
   * once; a route that cannot offer a new proxy is skipped, and
   * a failure that is not retryable ends the call at once with
   * that error. When every retryable attempt fails, the FIRST
   * error is rethrown (the actionable answer, as before).
   *
   * The system step needs the URL (the hook resolves the OS
   * proxy for that destination and probes it live) and a wired
   * _getSystemProxy hook; without either it is skipped, so
   * callers that cannot name the destination keep the old
   * tunnel-only ladder. The hook never offers a dead proxy (it
   * probes liveness first), so this cannot resurrect the
   * dead-proxy failure the NO_PROXY hardening (see _spawnEnv)
   * protects the direct route against - and in 'tunnel' mode
   * the hook returns '' outright, so the user's connection is
   * never used there.
   *
   * A fresh proxy is trusted as a new connection even when its
   * URL matches an old one: the fresh draw rebuilds the tunnel,
   * so the same local port fronts a new egress behind it (round
   * 17, item 1b - the tried set used to discard exactly that
   * draw, so the rebuilt tunnel's route was never tried and the
   * 451 on the old egress looked like a dead end; the old
   * process dying slowly could still hand out a new port, which
   * is why the draw sometimes worked). The fresh step runs once
   * per call, so allowing the repeat URL cannot loop.
   */
  /** Round 27, P1-1: remember a host that refused this egress. */
  _noteEgressBlocked(url) {
    try {
      const host = new URL(String(url || '')).hostname.replace(/^www\./, '').toLowerCase();
      if (host) this._egressBlockedHosts.add(host);
    } catch (_) { /* unparseable: nothing to remember */ }
  }

  /** Round 27, P1-1: does this host have an egress-block history -
   * a refusal seen in this session, or a known egress-refusing
   * host (TikTok, documented 451)? Only then does a timeout earn
   * the alternate-egress arm. */
  _hasEgressBlockHistory(url) {
    if (isKnownEgressRefusedHost(url)) return true;
    try {
      const host = new URL(String(url || '')).hostname.replace(/^www\./, '').toLowerCase();
      return !!(host && this._egressBlockedHosts && this._egressBlockedHosts.has(host));
    } catch (_) { return false; }
  }

  async _withTunnelFallback(fn, proxy, youtube, url, deadline) {
    const tried = new Set([proxy || '']);
    let firstErr = null;
    // 6.2.36: "Video unavailable" on YouTube is a soft wall, so
    // it earns another route - but when two distinct routes
    // (each already a full client rotation) answer it, the
    // video is gone, not walled. Measured live 2026-12-16: an
    // invalid id walked the whole ladder for 241 s before the
    // plain not-found message. Two routes is the verdict.
    let unavailableRoutes = 0;
    let firstErrProxy = '';
    // Round 25: whether any attempt so far failed because the
    // platform refused this egress - the only signal that earns
    // the alternate-egress leg below. A bot wall or a transport
    // break never sets it, so healthy platforms never spawn
    // the Psiphon chain.
    let sawEgressRejection = false;
    // The Psiphon chain resolves at most once per call, and
    // only as the last alternate egress (6.2.1: no platform
    // starts on it - the ladder is uniform).
    let psiphonTried = false;
    // 6.2.0: the country-exit step runs at most once per call,
    // before the Psiphon leg (owner's ladder order).
    let countryTried = false;
    // Round 14, item 3: an overall deadline for the whole ladder
    // (see INFO_TIMEOUT_MS). Each attempt receives the time left
    // as its budget, so a slow route is cut short instead of
    // burning its full 90 s after the budget is already gone;
    // when nothing is left the ladder stops with the plain
    // 'info-timeout' error instead of trying another route. No
    // deadline (every caller outside info/playlist) keeps the old
    // unbounded ladder exactly.
    const remainingMs = () => (deadline ? deadline - Date.now() : undefined);
    // Round 25, B3: a spent budget must not bury a diagnosed
    // cause. The ladder already keeps the first failure in
    // firstErr, but every budget-exhaustion throw below used to
    // raise a plain 'info-timeout' - so a TikTok 451 diagnosed
    // on the first route surfaced as "fetch took too long"
    // whenever the fresh tunnel draw (a 2.5-4.5 min bring-up
    // against a 60 s budget) ate the time left, and the user
    // saw the generic timeout text with its misleading "check
    // your connection" advice instead of the blocked message.
    // When the recorded cause is the 451 egress refusal,
    // re-throw it - but only when it was diagnosed on a
    // proxied route (the tunnel, or the user's own proxy).
    // A 451 on the direct route with the tunnel still
    // untried keeps the timeout (round 16, item 1b): the
    // tunnel might have worked, and the ladder simply ran
    // out of time before it could be tried, so the timeout
    // is the honest answer there. Every other first error
    // keeps the old behaviour too, so the round 14/15
    // timeout guarantees for transport and exec-timeout
    // failures are untouched.
    const spentError = () => {
      if (firstErr && firstErrProxy && (/HTTP Error 451\b/i.test(String(firstErr.message || ''))
        || isEgressRejection(firstErr.message, url))) return firstErr;
      return new Error('info-timeout');
    };
    const attempt = async (p, capMs) => {
      const left = remainingMs();
      if (left !== undefined && left <= 0) throw spentError();
      const budget = (left !== undefined && capMs) ? Math.min(left, capMs) : left;
      try {
        return { ok: true, value: await fn(p, budget) };
      } catch (e) {
        if (youtube && /video unavailable/i.test(String((e && e.message) || ''))) {
          unavailableRoutes += 1;
          if (unavailableRoutes >= 2) throw e;
        }
        if (!isInfoRetryable(e && e.message, youtube, url)) throw e;
        if (isEgressRejection(e && e.message, url)) { sawEgressRejection = true; this._noteEgressBlocked(url); }
        if (!firstErr) { firstErr = e; firstErrProxy = p || ''; }
        return { ok: false };
      }
    };
    // Round 16, item 1b: a hook between attempts (tunnel
    // bring-up, up to 300 s in main, or the system-proxy probe)
    // used to run unbounded against the deadline - a slow tunnel
    // start between routes could push the whole call past the
    // budget without ever producing info-timeout. Each hook now races
    // the time left; on expiry it yields '' so the ladder moves
    // on, and a spent budget after the hook ends the ladder with
    // info-timeout. Without a deadline the race is skipped, so
    // the old unbounded ladder is untouched.
    const raceHook = async (hook) => {
      const left = remainingMs();
      if (left === undefined) return hook();
      if (left <= 0) throw spentError();
      // The fallback timer is unref'd: once the race has
      // settled it must not keep the process alive for the
      // whole budget on its own (an info-timeout test file
      // used to sit out the full 60 s after its assertions
      // had already passed). Unref changes nothing while the
      // call is live - the timer still fires on schedule.
      const fallback = new Promise((res) => {
        const t = setTimeout(() => res(''), left);
        if (typeof t.unref === 'function') t.unref();
      });
      return Promise.race([hook(), fallback]);
    };
    const checkLeft = () => {
      const left = remainingMs();
      if (left !== undefined && left <= 0) throw spentError();
    };
    let r = await attempt(proxy);
    if (r.ok) return r.value;
    // The tunnel: the app's own connection. Skipped when the
    // call already started on it (its proxy is in `tried`).
    if (this._getTunnelProxy) {
      const tp = await raceHook(() => this._getTunnelProxy()).catch(() => '');
      checkLeft();
      if (tp && !tried.has(tp)) {
        tried.add(tp);
        r = await attempt(tp);
        if (r.ok) return r.value;
      }
    }
    // The user's own OS proxy (their VPN): the route the ladder
    // never tried. Only when the destination is known, so the
    // hook can resolve and probe the proxy for that host.
    if (this._getSystemProxy && url) {
      const sp = await raceHook(() => this._getSystemProxy(url)).catch(() => '');
      checkLeft();
      if (sp && !tried.has(sp)) {
        tried.add(sp);
        r = await attempt(sp);
        if (r.ok) return r.value;
      }
    }
    // The direct route (round 25, B1): in 'auto' mode a fetch
    // pinned to the tunnel (the renderer pins the live tunnel
    // proxy, so main's withRouteFallback never runs) used to
    // end here - TikTok answers the tunnel egress with HTTP 451
    // while the same video works direct, and this ladder had no
    // direct leg at all. The direct attempt runs AFTER the system
    // proxy (a configured VPN is the user's own explicit network)
    // and BEFORE the fresh draw (a rebuild takes minutes; one
    // direct extraction is cheap). Skipped when the call already
    // started direct ('' is in `tried`), and skipped entirely in
    // 'tunnel' mode: the hook answers false there, so the mode's
    // explicit choice is honoured (round 17, item 1b). The
    // Psiphon chain is untouched - this leg is the bare direct
    // route only, no proxy of any kind.
    if (this._allowDirectFallback && !tried.has('')) {
      let allowed = false;
      try { allowed = !!(await this._allowDirectFallback()); } catch (_) { allowed = false; }
      if (allowed) {
        checkLeft();
        tried.add('');
        // 6.2.1: once a platform has refused the normal egress,
        // the direct leg is a bounded probe, not the whole
        // budget - Streamable's direct route TCP-times-out, and
        // an unbounded direct attempt would eat the time the
        // country-exit and Psiphon steps behind it need. A
        // direct route that answers (X) answers in seconds.
        r = await attempt('', sawEgressRejection ? 30000 : undefined);
        if (r.ok) return r.value;
      }
    }
    // The country exit (6.2.0): the step between the normal
    // routes and the Psiphon chain. Same earning signal as the
    // chain - a platform refused the normal egress - and at
    // most once per call. Returns the attempt result when the
    // step ran, null when it did not (no hook, already tried,
    // or the exit could not be brought up).
    const countryLeg = async () => {
      if (countryTried || !this._getCountryProxy) return null;
      countryTried = true;
      // 6.2.1: the 60 s info budget was sized for the normal
      // routes; an alternate egress is a cold process bring-up
      // (country exit measured 41-147 s, the chain ~30 s), so
      // once the ladder has earned this step the deadline
      // stretches to cover it and the Psiphon step behind it.
      // Without this, a host refusing the normal egress could
      // never reach the steps that serve it inside one call.
      if (deadline) deadline = Math.max(deadline, Date.now() + 300000);
      const cp = await raceHook(() => this._getCountryProxy()).catch(() => '');
      checkLeft();
      if (!cp) return null;
      tried.add(cp);
      return attempt(cp);
    };
    if (sawEgressRejection) {
      const cr = await countryLeg();
      if (cr && cr.ok) return cr.value;
    }
    // The alternate egress (round 25, Psiphon fallback): only
    // when a platform refused the normal egress - never for a
    // bot wall or a transport break, and never as the first
    // route (6.2.1: for every platform, no exception). The
    // hook spawns the Psiphon chain on demand; a
    // spawn that outruns the remaining budget yields '' (the
    // chain keeps warming up in the background for the next
    // call) and the ladder moves on. Like the fresh draw, the
    // leg runs even when its URL equals one already tried: a
    // new process behind the same port is a new egress, not
    // the same route. At most once per call - there is no loop
    // back to it.
    if (!psiphonTried && sawEgressRejection && this._getPsiphonProxy) {
      const pp = await raceHook(() => this._getPsiphonProxy()).catch(() => '');
      checkLeft();
      if (pp) {
        psiphonTried = true;
        tried.add(pp);
        r = await attempt(pp);
        if (r.ok) return r.value;
      }
    }
    // One fresh tunnel draw: a new egress from the pool. The
    // draw is attempted even when its URL equals one already
    // tried (see the note above): the rebuild puts a new egress
    // behind the same local port, and skipping it would throw
    // away the draw the ladder just paid for.
    if (this._getTunnelProxy) {
      const fp = await raceHook(() => this._getTunnelProxy(true)).catch(() => '');
      checkLeft();
      if (fp) {
        r = await attempt(fp);
        if (r.ok) return r.value;
      }
    }
    // Round 15, item 2: every route timed out inside a deadline
    // (exec-timeout as firstErr) - the fetch timed out, so the
    // caller reports the bright timeout, not the generic error.
    // Round 27, P1-1: the timeout arm - when every route timed
    // out (firstErr is a timeout) and this host has an egress-block
    // history (a refusal seen in this session, or a known
    // egress-refusing host like TikTok), try the alternate egress
    // once in the remaining budget before reporting the timeout.
    // A timeout carries no HTTP answer, so it can never set
    // sawEgressRejection - without this arm the Psiphon leg above
    // never runs for a host the egress hangs instead of refusing
    // with 451. Once per call: psiphonTried is set by the leg
    // above, so the arm never runs after it. Fallback-only:
    // Psiphon never runs first, and never for a host without
    // that history. A 451 diagnosed on a proxied route still
    // surfaces instead of the timeout (B3, spentError above).
    if (!psiphonTried && firstErr && (firstErr.message === 'exec-timeout' || firstErr.message === 'info-timeout')
      && this._hasEgressBlockHistory(url)) {
      checkLeft();
      // 6.2.0: the country exit earns this arm too, before the
      // chain - same order as the refusal leg above.
      const cr = await countryLeg();
      if (cr && cr.ok) return cr.value;
      if (!this._getPsiphonProxy) {
        if (deadline && firstErr && firstErr.message === 'exec-timeout') throw new Error('info-timeout');
        throw firstErr || new Error('request failed');
      }
      const pp = await raceHook(() => this._getPsiphonProxy()).catch(() => '');
      checkLeft();
      if (pp) {
        psiphonTried = true;
        tried.add(pp);
        r = await attempt(pp);
        if (r.ok) return r.value;
      }
    }
    if (deadline && firstErr && firstErr.message === 'exec-timeout') throw new Error('info-timeout');
    throw firstErr || new Error('request failed');
  }

  /**
   * The signed direct stream URL of one format (the yt-dlp -g
   * equivalent), for "copy direct link". Signed URLs expire; the UI
   * says so. Returns the first URL line.
   */
  // Round 22, N13: "copy direct link" always handed back a
  // 360p (itag 18) URL - with no selection AND with 720p
  // picked. Three causes, all here. (1) 'best' is yt-dlp's
  // best SINGLE file with video and audio, which on YouTube
  // is at most the 720p progressive and often only 360p
  // itag 18 - never the best quality in the list. It now
  // resolves bestvideo+bestaudio and returns the video line.
  // (2) An explicit itag resolved alone (-f 136) returns the
  // video-only stream, and an HLS itag (232, the 720p row's
  // pick by bitrate) returns a playlist manifest, not a
  // playable file - so the itag now resolves the way the
  // download does (itag+bestaudio) and a manifest answer, or
  // an itag this extraction does not know (the detail page's
  // client and this call's client can disagree), falls back
  // to the best https video at the chosen height. (3) The
  // height the button showed is passed in by the renderer -
  // without it there is no fallback to aim at.
  async directUrl(url, proxy, opts, formatId, height) {
    url = bilibiliCanonicalUrl(url) || url;
    const h = Number(height) || 0;
    // Round 26 (6.1.41): same tail as the download selector -
    // a picked format that does not resolve must fall back to
    // the height-capped best, never to bare best.
    const capSel = h > 0 ? `bestvideo[height<=${h}]+bestaudio/best[height<=${h}]` : 'bestvideo+bestaudio/best';
    const primary = !formatId || formatId === 'best' ? 'bestvideo+bestaudio/best'
      : formatId === 'audio' ? 'bestaudio/best'
      : formatId === 'video-only' ? 'bestvideo/best'
      : `${formatId}+bestaudio[ext=m4a]/${formatId}+bestaudio/${capSel}`;
    const byHeight = h > 0 ? `bestvideo[height<=${h}][protocol=https]+bestaudio/best` : null;
    const isManifest = (u) => /manifest\.googlevideo\.com|\.m3u8(\?|$)/i.test(String(u || ''));
    // Built by hand, not via _commonArgs: that helper's
    // --skip-download flag must not sit next to -g.
    const resolve = async (routeProxy, sel) => {
      const args = [
        '--no-warnings', '--no-playlist',
        '--socket-timeout', '15', '--retries', '2',
        ...(this._jsRuntime ? ['--js-runtimes', this._jsRuntime] : []),
        ...(impersonationForUrl(url) ? ['--impersonate', impersonationForUrl(url)] : []),
        '-g', '-f', sel,
        ...(routeProxy ? ['--proxy', routeProxy] : []),
        ...(opts && opts.cookiesFile ? ['--cookies', String(opts.cookiesFile)] : []),
        ...(opts && opts.cookiesBrowser ? ['--cookies-from-browser', String(opts.cookiesBrowser)] : []),
        url,
      ];
      const stdout = await this._exec(args, 90000);
      return stdout.split('\n').map((s) => s.trim()).find((s) => /^https?:\/\//.test(s)) || '';
    };
    const run = async (routeProxy) => {
      // The primary resolve's failure splits two ways. A
      // route-level failure (bot wall, transport break) belongs
      // to the ladder: rethrow it at once, so the next route
      // gets its turn instead of burning a second -g call on
      // the same dead route. Any other failure is selector-level
      // (this extraction does not know the itag, or serves no
      // usable formats for it): fall through to the height
      // fallback on this same route, and only rethrow the
      // original error if that fails too, so the ladder still
      // gets its turn. isRetryable is the splitter on purpose -
      // isNoFormats stays out of it (see its note above).
      // 6.2.31: on SoundCloud and Dailymotion the ONLY direct
      // address the site offers is an HLS manifest (.m3u8) -
      // rejecting it made "copy direct link" fail outright on
      // those popular platforms while the card itself worked.
      // A plain https file still wins when one exists (the
      // height fallback hunts for it); the manifest is kept as
      // the honest direct link when it is all there is. The
      // selector ladder also covers a format id this extraction
      // does not know (native-resolver ids, a stale pick).
      const selectors = [...new Set([
        primary, byHeight, capSel,
        'bestvideo+bestaudio/best', 'best', 'bestaudio/best',
      ].filter(Boolean))];
      let manifest = '';
      let primaryErr = null;
      for (let i = 0; i < selectors.length; i++) {
        let line = '';
        try {
          line = await resolve(routeProxy, selectors[i]);
        } catch (e) {
          if (i === 0) {
            // 6.2.29: an egress refusal (Bilibili 412) is a route
            // verdict too - rethrow so the ladder moves on instead
            // of burning the fallbacks on the refused egress.
            if (isRetryable(e && e.message, isYouTubeHost(url))
              || isEgressRejection(e && e.message, url)) throw e;
            primaryErr = e;
          }
          continue;
        }
        if (!line) continue;
        if (!isManifest(line)) return line;
        if (!manifest) manifest = line;
        // A manifest in hand: only the https height hunt is
        // still worth one more call, not the whole ladder.
        if (byHeight && selectors[i] !== byHeight
          && selectors.indexOf(byHeight) > i) continue;
        break;
      }
      if (manifest) return manifest;
      throw primaryErr || new Error('no direct URL in yt-dlp output');
    };
    return this._withTunnelFallback(run, proxy, isYouTubeHost(url), url);
  }

  _commonArgs(proxy, extra, opts, url) {
    // Round 29 (6.1.42): per-site impersonation (see
    // impersonationForUrl) - only when the caller knows the URL.
    const imp = url ? impersonationForUrl(url) : '';
    return [
      '--no-warnings',
      '--no-playlist',
      '--skip-download',
      // Info/search only: a video whose formats are all SABR or
      // storyboard-only must still return its metadata instead of
      // failing the whole card with 'Requested format is not
      // available' (Spotify match, 2026-12-14).
      '--ignore-no-formats-error',
      // Fail fast on a dead route: without these, yt-dlp retries stretch
      // one extraction toward the full _exec timeout (60-120 s) before
      // the route fallback in main ever gets its turn.
      '--socket-timeout', String(socketTimeoutForUrl(url, 15)),
      '--retries', '2',
      '--extractor-retries', '1',
      // JS runtime (v6.1.3): without one, YouTube extraction is
      // deprecated and signature-deciphered formats go missing.
      // Only passed when a usable runtime was detected (Node 22+);
      // Deno needs no arg - it is yt-dlp's default.
      ...(this._jsRuntime ? ['--js-runtimes', this._jsRuntime] : []),
      ...(imp ? ['--impersonate', imp] : []),
      ...(extra || []),
      ...(proxy ? ['--proxy', proxy] : []),
      // Optional, explicit user opt-in only: use the signed-in session from
      // the user's own browser or their own cookies.txt file (account
      // access). The app never asks for or stores a password; cookie
      // values are never logged.
      ...(opts && opts.cookiesFile ? ['--cookies', String(opts.cookiesFile)] : []),
      ...(opts && opts.cookiesBrowser ? ['--cookies-from-browser', String(opts.cookiesBrowser)] : []),
    ];
  }

  /* -------------------------------------------------------------- search */

  _searchShape(o) {
    const isPlaylist = o.type === 'playlist';
    return {
      id: o.id,
      url: (o.url && o.url.startsWith('http')) ? o.url : `https://www.youtube.com/watch?v=${o.id}`,
      title: o.title || '',
      uploader: o.uploader || o.channel || '',
      duration: o.duration || 0,
      thumb: o.thumbnail || o.thumbnails?.[o.thumbnails?.length - 1]?.url || '',
      views: o.view_count || 0,
      type: isPlaylist ? 'playlist' : 'video',
      isPlaylist,
      count: isPlaylist ? o.playlist_count || o.n_entries || 0 : 0,
    };
  }

  async search(query, proxy, opts) {
    const args = this._commonArgs(proxy, [
      '--dump-json',
      '--flat-playlist',
      `ytsearch20:${query}`,
    ], opts);
    const stdout = await this._exec(args, 60000);
    return stdout.split('\n')
      .filter((l) => l.trim().startsWith('{'))
      .map((l) => {
        try { return JSON.parse(l); } catch (_) { return null; }
      })
      .filter((o) => o && (o.type === 'video' || o.type === 'playlist' || !o.type))
      .map((o) => this._searchShape(o));
  }

  /** First video result for a query, or null (stream matching). */
  async searchFirst(query, proxy, opts) {
    const args = this._commonArgs(proxy, [
      '--dump-json',
      '--flat-playlist',
      `ytsearch5:${query}`,
    ], opts);
    const stdout = await this._exec(args, 60000);
    const hits = stdout.split('\n')
      .filter((l) => l.trim().startsWith('{'))
      .map((l) => {
        try { return JSON.parse(l); } catch (_) { return null; }
      })
      .filter((o) => o && o.type !== 'playlist')
      .map((o) => this._searchShape(o));
    return hits[0] || null;
  }

  /* ------------------------------------------------------ video info ---- */

  async info(url, proxy, opts) {
    // A streamscharts.com clip link is really a Twitch clip (see
    // streamschartsClipUrl): resolve it before any extraction, so
    // the info - and the download that follows it - runs on the
    // real clip instead of the Cloudflare-walled aggregator.
    url = streamschartsClipUrl(url) || url;
    url = bilibiliCanonicalUrl(url) || url;
    // Aparat: the stock extractor is broken against Aparat's current
    // pages (verified 2026-11-09) - resolve through Aparat's own JSON
    // API instead. A resolver failure falls through to the stock path,
    // which then errors exactly as it did before.
    // Round 25, A4: the resolver controller and the info budget
    // are created BEFORE the Aparat branches, not after them.
    // The branches used to run outside both, so a channel fetch
    // could run ~120 s (profile + 5 pages x 20 s) with cancel
    // ignored and no info-timeout at 60 s. The branches now
    // receive the signal and the deadline; a spent budget or a
    // cancel answers info-timeout / info-cancelled instead of
    // falling through to the stock extractor (the route ladder
    // rethrows both at once, so no second budget is burned).
    // An early return from a branch deletes the controller here
    // - the IIFE below (which owns the finally) never runs on
    // that path.
    // Round 16, item 7: cancelInfo aborts it, so a cancel
    // mid-resolver ends the call at once instead of waiting out
    // the fetch timeouts. Registered in _infoCtls like the
    // rotation controllers; removed when the check settles, so
    // a later check is unaffected. Created outside the IIFE so
    // the cleanup below can see it.
    // REMAINING GAP (documented): tunnel bring-up inside
    // _getTunnelProxy (up to 300 s in main) has no abort - a
    // cancel during that phase still waits it out. Closing it
    // needs an abort at the hook level, outside this fix.
    const resolverCtl = new AbortController();
    this._infoCtls.add(resolverCtl);
    const resolverSignal = resolverCtl.signal;
    // Round 14, item 3: the whole info fetch - every route the
    // ladder tries - ends inside INFO_TIMEOUT_MS with a plain
    // 'info-timeout' instead of spinning on "fetching info"
    // for minutes (a TikTok fetch sat past 2:53 with no error:
    // four routes x ~90 s inside, times the main process's
    // second attempt outside). Each route's rotation gets the
    // time left as its budget, so the second route is cut short
    // once the budget is gone.
    const deadline = Date.now() + INFO_TIMEOUT_MS;
    // LinkedIn posts (6.2.21): resolve natively FIRST. The stock
    // extractor answers a video post with height-less formats
    // (qualities [0,0,0] live 2026-12-15) and fails outright on
    // image posts and the signed-in variant, so the owner saw
    // neither video nor photo identified. The post page names
    // its own media (src/linkedin.js); a resolver miss still
    // falls through to the stock extractor below.
    if (linkedin.isLinkedInPostUrl(url)) {
      try {
        const resolved = await this._linkedinInfo(url, proxy, resolverSignal, opts);
        if (resolved) { this._infoCtls.delete(resolverCtl); return resolved; }
      } catch (e) {
        if (e && e.message === 'info-cancelled') {
          this._infoCtls.delete(resolverCtl); throw e;
        }
        /* fall through to the stock extractor */
      }
    }
    if (bilibiliVideoId(url)) {
      try {
        const resolved = await this._bilibiliApiInfo(url, proxy, resolverSignal, deadline);
        if (resolved && resolved.notFound) {
          this._infoCtls.delete(resolverCtl);
          throw new Error('video unavailable');
        }
        if (resolved) { this._infoCtls.delete(resolverCtl); return resolved; }
      } catch (e) {
        if (e && (e.message === 'info-timeout' || e.message === 'info-cancelled'
          || e.message === 'video unavailable')) {
          this._infoCtls.delete(resolverCtl); throw e;
        }
        if (isEgressRejection(e && e.message, url)) {
          this._infoCtls.delete(resolverCtl);
          throw new Error('bilibili-egress-blocked (HTTP 412)');
        }
        /* fall through to the stock extractor */
      }
    }
    if (aparat.isAparatUrl(url)) {
      try {
        const resolved = await this._aparatInfo(url, resolverSignal, deadline);
        if (resolved) { this._infoCtls.delete(resolverCtl); return resolved; }
      } catch (e) {
        if (e && (e.message === 'info-timeout' || e.message === 'info-cancelled')) {
          this._infoCtls.delete(resolverCtl); throw e;
        }
        /* fall through to the stock extractor */
      }
    }
    // Aparat channel page (round 8): aparat.com/<username> lists
    // the channel's videos as a pick-list (the playlist shape the
    // renderer already mounts). A channel that does not exist
    // throws aparat-channel-not-found - a terminal answer the
    // renderer maps to its own message, never the stock
    // extractor's generic failure. Any other failure (network)
    // falls through to the stock path, as the video branch does.
    if (aparat.isAparatChannelUrl(url)) {
      try {
        const resolved = await this._aparatChannelInfo(url, resolverSignal, deadline);
        if (resolved) { this._infoCtls.delete(resolverCtl); return resolved; }
      } catch (e) {
        if (e && (e.message === 'aparat-channel-not-found' || e.message === 'info-timeout' || e.message === 'info-cancelled')) {
          this._infoCtls.delete(resolverCtl); throw e;
        }
        /* fall through to the stock extractor */
      }
    }
    // A bare Reddit media link (round 8): v.redd.it/<id> resolves
    // through its DASH manifest, which serves anonymously - the
    // post page itself is login-walled, so this is the only
    // anonymous Reddit path. Round 25 (T2): the manifest fetch
    // rides the route ladder (_redditMpdLadder, like the
    // Pinterest pin page) instead of a single shot on the first
    // route - a 403 on the tunnel egress used to end the whole
    // fetch before any other route was tried. A manifest miss
    // still falls through to the stock extractor, which reports
    // the login error; a refusal no route could serve is the
    // answer instead (see the catch below).
    if (reddit.isRedditMediaUrl(url)) {
      try {
        const resolved = await this._redditMpdLadder(url, proxy, Date.now() + 45000);
        if (resolved) return resolved;
      } catch (e) {
        // A refusal the ladder could not route around is the
        // answer: the stock extractor cannot read Reddit
        // without a login, so falling through would only swap
        // it for a misleading login error. A spent budget is
        // the answer too - the stock path cannot save a
        // v.redd.it link inside the same budget. Anything else
        // (a missing manifest) falls through exactly as before.
        if (e && e.message === 'info-timeout') throw e;
        if (isEgressRejection(e && e.message, url)) throw new Error('reddit-egress-blocked (HTTP 403)');
        /* fall through to the stock extractor */
      }
    }
    // Short-lived cache + in-flight dedupe: the preview, the quality
    // picker and the detail view all ask for the same URL within seconds
    // of each other, and a full extraction is the slowest call in the app.
    if (!this._infoCache) this._infoCache = new Map();
    const key = `${url}|${proxy || ''}|${(opts && opts.cookiesFile) || ''}|${(opts && opts.cookiesBrowser) || ''}`;
    const hit = this._infoCache.get(key);
    // Round 23, N18: a capped YouTube list is not a fact about
    // the video - the same video caps on one egress/client and
    // shows the full list on another minutes later (the round-22
    // hunt watched exactly that flip). A capped result is
    // therefore cached for 120 s only, not the full 5 minutes,
    // so a later fetch re-extracts instead of serving the stale
    // cap; a full list keeps the 5-minute cache. The flag is set
    // when the fetch resolves (an in-flight entry has none yet
    // and is still deduped through its promise).
    if (hit && Date.now() - hit.t < 300000) {
      if (!(hit.capped && Date.now() - hit.t > 120000)) return hit.p;
    }
    const p = (async () => {
      // (deadline is defined above, before the Aparat branches -
      // round 25, A4 - so the branches share the same budget.)
      // One rotation ladder per route: the direct route first, then
      // (v6.1.3) the tunnel route when the direct one is bot-walled.
      const runRotation = async (routeProxy, remainingMs) => {
        const budget = remainingMs == null ? 150000 : Math.min(150000, remainingMs);
        const started = Date.now();
        // Round 22, N18: the winner's client is captured here,
        // in the wrapper - _runWithRotation keeps its raw-value
        // contract (its tests assert the value, not a wrapper).
        // The first success wins the capture too, so a late
        // second success cannot overwrite the real winner.
        let winnerClient = null;
        const value = await this._runWithRotation(rotationClients(url, opts), async (client, attemptTimeout, signal) => {
          const extra = ['--dump-single-json', url];
          if (client) extra.push('--extractor-args', `youtube:player_client=${client}`);
          const stdout = await this._exec(this._commonArgs(routeProxy, extra, opts, url), attemptTimeout || 90000, signal);
          const o = JSON.parse(stdout);
          const r = o._type === 'playlist' && o.entries
            ? { shape: this._playlistShape(o), raw: null }
            : { shape: this._videoShape(o, url), raw: o };
          if (winnerClient === null) winnerClient = client;
          return r;
        }, budget);
        const { shape, raw } = value || {};
        // Round 22, N18 (reworked in round 23): the rotation is
        // a race and the first success wins - when a capping
        // client wins it, the quality list caps there even though
        // the same video offers more. Round 22 only retried
        // when the winner was tv/ios, but the round-23 hunt
        // watched Mario cap at 1080p in 2 of 2 fetches while
        // Rick never capped: the cap is per-video/per-egress,
        // and the winner is as often the DEFAULT client (whose
        // capped list earned no retry at all) as a capping one.
        // So a capped win now earns a retry with the OTHER
        // clients, whichever client won - each attempt inside
        // the remaining budget, unioned by format id (preferring
        // the entry that knows its size, else the new client's),
        // stopping as soon as the list tops out above 1080p. A
        // video that genuinely tops out at 1080p pays the extra
        // extractions and keeps its list; a failed retry keeps
        // the capped shape, never an error. YouTube only: the
        // rotation clients ARE YouTube player clients, and the
        // cap is their phenomenon - a TikTok video topping at
        // 1080p is genuine, and retrying it would burn three
        // extra extractions on every capped non-YouTube video.
        if (shape && shape.type === 'video' && raw && isYouTubeHost(url)) {
          const topOf = (s) => (s.qualities || []).reduce((m, q) => Math.max(m, q.height || 0), 0);
          let top = topOf(shape);
          let mergedAny = false;
          const mergeInto = (o2) => {
            if (!o2 || !Array.isArray(o2.formats)) return;
            const merged = new Map();
            for (const f of (raw.formats || [])) if (f && f.format_id) merged.set(String(f.format_id), f);
            for (const f of o2.formats) {
              if (!f || !f.format_id) continue;
              const id = String(f.format_id);
              const cur = merged.get(id);
              if (!cur) { merged.set(id, f); mergedAny = true; continue; }
              const curSized = !!(cur.filesize || cur.filesize_approx);
              const newSized = !!(f.filesize || f.filesize_approx);
              if (newSized && !curSized) { merged.set(id, f); mergedAny = true; }
              else if (newSized === curSized) merged.set(id, f);
            }
            raw.formats = [...merged.values()];
          };
          const extractWith = async (client, timeoutMs) => {
            const extra = ['--dump-single-json', url];
            if (client) extra.push('--extractor-args', `youtube:player_client=${client}`);
            const stdout = await this._exec(this._commonArgs(routeProxy, extra, opts, url), timeoutMs || 90000);
            return JSON.parse(stdout);
          };
          // The race already ran the default client plus every
          // rotation client in parallel; the ones that lost were
          // aborted mid-flight, so a capped win may simply mean
          // the full list never got to finish. Retry the other
          // clients one by one (default first - it is the client
          // likeliest to serve the full list), each inside the
          // remaining budget.
          // 6.2.32: a list with NO qualities earns the retry too.
          // --ignore-no-formats-error lets a client that YouTube
          // served no video formats (ios/tv, measured live
          // 2026-12-16: 4 storyboard formats, no heights) answer
          // successfully with metadata only, so that empty shape
          // can WIN the race and the card showed no quality
          // picker at all for every YouTube video tried, while
          // the default client held the full list. An empty win
          // stops as soon as any real height lands - the goal
          // was a picker, not the tallest possible list.
          const wasEmpty = top === 0;
          if (top <= 1080) {
            const others = [null, ...PLAYER_CLIENTS].filter((c) => c !== winnerClient);
            for (const client of others) {
              if (top > 1080 || (wasEmpty && top > 0)) break;
              const left = budget - (Date.now() - started);
              if (left <= 5000) break;
              try {
                const o2 = await extractWith(client, Math.min(90000, left));
                if (o2 && o2._type === 'playlist' && o2.entries) break;
                mergeInto(o2);
                top = topOf(this._videoShape(raw, url));
              } catch (_) { /* keep the capped shape */ }
            }
          }
          if (mergedAny) return this._videoShape(raw, url);
        }
        return shape;
      };
      try {
        const shape = await this._withTunnelFallback(runRotation, proxy, isYouTubeHost(url), url, deadline);
        // A video pin's page carries its cover image too (v6.1.5,
        // round 5): offer the pin as a pick-list - the video with
        // its qualities, and the picture - instead of silently
        // taking the video alone. A page that yields no picture
        // keeps the plain video shape; the image fetch never
        // fails the video.
        if (shape && shape.type === 'video' && pinterest.isPinterestPinUrl(url)) {
          try {
            // Round 25, P25-2: the cover picture used to be fetched
            // on the first route only, outside any budget - on a
            // network where that route is dead for pinterest.com
            // but yt-dlp succeeded on a later route, the picture
            // row silently vanished, and a slow fetch added up to
            // 20 s past the 60 s INFO_TIMEOUT_MS. It now rides the
            // route ladder inside the same deadline (see
            // _pinterestVideoPin); a miss still keeps the plain
            // video shape, never fails the video.
            const pin = await this._pinterestVideoPin(url, proxy, resolverSignal, deadline);
            if (pin && pin.imageUrl) {
              return {
                type: 'pin',
                platform: 'pinterest',
                id: shape.id,
                url: shape.url,
                title: shape.title,
                uploader: shape.uploader,
                thumb: shape.thumb,
                duration: shape.duration || 0,
                views: shape.views || 0,
                description: shape.description || '',
                uploadDate: shape.uploadDate || '',
                items: [
                  {
                    kind: 'video', title: shape.title, duration: shape.duration || 0,
                    thumb: shape.thumb, qualities: shape.qualities || [],
                    // 6.1.48: the audio track rides the pin item too -
                    // the pin card's audio-only button names its size
                    // when the extractor reported one. Null when the
                    // pin serves video+audio muxed only; extraction
                    // still works (the engine falls back to the muxed
                    // format and ffmpeg pulls the track out).
                    audio: shape.audio || null,
                    subtitles: shape.subtitles || [], autoSubtitles: shape.autoSubtitles || [],
                  },
                  {
                    kind: 'image', title: shape.title, thumb: pin.thumb || shape.thumb,
                    url: pin.imageUrl, ext: pin.ext,
                    formatId: 'pinterest-0', sourceId: shape.id,
                  },
                ],
              };
            }
          } catch (e) {
            // Round 16, item 7: a cancel is not a missing
            // picture - rethrow it instead of falling through
            // to the plain video shape.
            if (e && e.message === 'info-cancelled') throw e;
            /* plain video shape below */
          }
        }
        return shape;
      } catch (e) {
        // Round 14, item 3: a timed-out fetch is the answer, not
        // a cue to try the pin/X resolvers on the same dead route.
        // A cancelled fetch is the same: the user already stopped it.
        if (e && (e.message === 'info-timeout' || e.message === 'info-cancelled')) throw e;
        // Pinterest image pins: yt-dlp only knows video pins, so an
        // image pin dies above with "No video formats found!". Resolve
        // the pin page itself instead - video pins never reach this
        // branch because their extraction succeeds, so their path is
        // untouched. A resolver miss rethrows the original error.
        if (pinterest.isPinterestPinUrl(url)) {
          try {
            const resolved = await this._pinterestInfo(url, proxy, resolverSignal);
            if (resolved) return resolved;
          } catch (e) {
            // Round 16, item 7: a cancel is not a resolver
            // miss - rethrow it instead of the original error.
            if (e && e.message === 'info-cancelled') throw e;
            /* fall through to the original error */
          }
        }
        // X photo/text posts: yt-dlp only knows video posts, so a
        // photo or text post dies above with "No video could be
        // found in this tweet". Resolve it through the X resolver
        // (src/x.js) instead - video posts never reach this branch
        // because their extraction succeeds, so their path is
        // untouched. A resolver miss rethrows the original error;
        // a confirmed text-only post throws 'no-media-found', the
        // specific answer, not the generic fetch error.
        if (x.isXStatusUrl(url)) {
          try {
            const resolved = await this._xInfo(url, proxy, resolverSignal);
            if (resolved) return resolved;
          } catch (err) {
            if (err && err.message === 'no-media-found') throw err;
            // Round 16, item 7: a cancel is not a resolver
            // miss - rethrow it instead of the original error.
            if (err && err.message === 'info-cancelled') throw err;
            /* fall through to the original error */
          }
        }
        // LinkedIn posts (6.2.18): yt-dlp only knows video posts
        // whose page carries data-sources, and it fails on the
        // logged-in variant and on every image post ("Unable to
        // extract video") - the owner's quote-image post answered
        // "no video or photo" while its feedshare photo sat in
        // og:image. Resolve the post page itself instead
        // (src/linkedin.js): data-sources renditions for a video
        // post, the feedshare photo for an image post. The
        // signed-in cookies file rides along when the main
        // process attached one, so a restricted post resolves on
        // the same session yt-dlp just tried. A resolver miss
        // rethrows the original error.
        if (linkedin.isLinkedInPostUrl(url)) {
          try {
            const resolved = await this._linkedinInfo(url, proxy, resolverSignal, opts);
            if (resolved) return resolved;
          } catch (err) {
            if (err && err.message === 'info-cancelled') throw err;
            /* fall through to the original error */
          }
        }
        // Telegram photo posts (6.2.33): yt-dlp only knows video
        // posts, so a photo post answered "this post has no
        // video or photo" while its photo sat in the embed page
        // (measured live 2026-12-16 on the owner's channel posts
        // 352/353). Resolve the embed page itself
        // (src/telegram.js); a miss rethrows the original error.
        if (telegram.isTelegramPostUrl(url)) {
          try {
            const resolved = await this._telegramInfo(url, proxy, resolverSignal);
            if (resolved) return resolved;
          } catch (err) {
            if (err && err.message === 'info-cancelled') throw err;
            /* fall through to the original error */
          }
        }
        throw e;
      }
    })();
    this._infoCache.set(key, { t: Date.now(), p });
    // Round 23, N18: when the fetch resolves, mark the entry
    // capped if the YouTube list tops out at 1080p - the cache
    // read above then expires it after 120 s instead of 300 s.
    // (The entry is stamped here, when the promise is stored,
    // and the flag is added on resolution; the age still counts
    // from the store time, so a slow fetch does not stretch it.)
    p.then((shape) => {
      const c = this._infoCache.get(key);
      // YouTube only (see the N18 union retry above): the cap
      // is a YouTube player-client phenomenon; other hosts'
      // lists are stable and keep the 5-minute cache.
      if (c && c.p === p && shape && shape.type === 'video' && isYouTubeHost(url)) {
        const top = (shape.qualities || []).reduce((m, q) => Math.max(m, q.height || 0), 0);
        // 6.2.32: an empty list is capped too (see the retry
        // above) - it must not sit in the cache for 5 minutes.
        if (top <= 1080) c.capped = true;
      }
    }).catch(() => {});
    // The finally chain rejects with the same reason as p -
    // swallow it here, or the rejection surfaces as an
    // unhandled one (the p.catch below handles the cache).
    p.finally(() => this._infoCtls.delete(resolverCtl)).catch(() => {});
    p.catch(() => {
      const c = this._infoCache.get(key);
      if (c && c.p === p) this._infoCache.delete(key);
    });
    return p;
  }

  /** Every extractor the bundled yt-dlp ships - its supported-sites list. */
  async extractors() {
    if (this._extractorsCache) return this._extractorsCache;
    const stdout = await this._exec(['--list-extractors'], 30000);
    const names = stdout.split('\n').map((s) => s.trim()).filter(Boolean);
    this._extractorsCache = names;
    return names;
  }

  async playlist(url, proxy, opts) {
    url = bilibiliCanonicalUrl(url) || url;
    // Round 14, item 3: same overall budget as info() - a playlist
    // fetch on a dead route hung across the ladder's routes the
    // same way, and the detail page probes it right after info.
    // Round 25, A4: created BEFORE the Aparat branch, for the
    // same reason as in info() - the channel fetch used to run
    // outside the budget and outside cancel.
    const deadline = Date.now() + INFO_TIMEOUT_MS;
    // Round 15, item 1: the playlist probe is part of the same
    // check, so the same cancel reaches it.
    const ctl = new AbortController();
    this._infoCtls.add(ctl);
    // Aparat channel pages resolve through Aparat's own API, not
    // yt-dlp (round 8) - the same pick-list shape info() returns.
    if (aparat.isAparatChannelUrl(url)) {
      try {
        const resolved = await this._aparatChannelInfo(url, ctl.signal, deadline);
        if (resolved) { this._infoCtls.delete(ctl); return resolved; }
      } catch (e) {
        // Terminal answers only ever leave this resolver
        // (unknown channel / spent budget / cancel) - none of
        // them reaches the stock extractor.
        this._infoCtls.delete(ctl);
        throw e;
      }
    }
    try {
      return await this._withTunnelFallback(async (routeProxy, remainingMs) => {
        const args = this._commonArgs(routeProxy, ['--dump-single-json', '--flat-playlist', url], opts, url);
        const stdout = await this._exec(args, remainingMs == null ? 120000 : Math.min(120000, remainingMs), ctl.signal);
        const o = JSON.parse(stdout);
        return this._playlistShape(o);
      }, proxy, isYouTubeHost(url), url, deadline);
    } finally {
      this._infoCtls.delete(ctl);
    }
  }

  // 6.1.41: the titles a flat playlist dump cannot give. A
  // SoundCloud set's flat entries carry no title at all, so
  // the rows fall back to the raw api-v2 URL as the title. A
  // second, non-flat dump of the same set returns every title
  // (verified on the NASA set: 31/31 titled, ~60-75 s for 31
  // tracks) - it runs in the background after the list renders,
  // so the list itself never waits for it. Returns [{ id,
  // title }] only; any failure yields [] and the rows keep
  // their URL fallback.
  async playlistTitles(url, proxy, opts) {
    url = bilibiliCanonicalUrl(url) || url;
    const deadline = Date.now() + 180000;
    const ctl = new AbortController();
    this._infoCtls.add(ctl);
    try {
      if (aparat.isAparatChannelUrl(url)) {
        const resolved = await this._aparatChannelInfo(url, ctl.signal, deadline).catch(() => null);
        if (!resolved) return [];
        return (resolved.entries || []).filter((e) => e.title).map((e) => ({ id: e.id, title: e.title }));
      }
      return await this._withTunnelFallback(async (routeProxy, remainingMs) => {
        const args = this._commonArgs(routeProxy, ['--dump-single-json', url], opts, url);
        const stdout = await this._exec(args, remainingMs == null ? 180000 : Math.min(180000, remainingMs), ctl.signal);
        const o = JSON.parse(stdout);
        return this._playlistShape(o).entries.filter((e) => e.title).map((e) => ({ id: e.id, title: e.title }));
      }, proxy, isYouTubeHost(url), url, deadline);
    } catch (_) {
      return [];
    } finally {
      this._infoCtls.delete(ctl);
    }
  }

  _playlistShape(o) {
    return {
      type: 'playlist',
      title: o.title || '',
      url: o.webpage_url || o.original_url || '',
      uploader: o.uploader || o.channel || '',
      description: (o.description || '').slice(0, 1200),
      entries: (o.entries || []).filter(Boolean).map((e, i) => ({
        idx: i,
        id: e.id,
        url: e.url && e.url.startsWith('http') ? e.url : `https://www.youtube.com/watch?v=${e.id}`,
        title: e.title || '',
        uploader: e.uploader || e.channel || o.uploader || '',
        duration: e.duration || 0,
        thumb: e.thumbnail || e.thumbnails?.[e.thumbnails?.length - 1]?.url || '',
        views: e.view_count || 0,
      })),
    };
  }

  /** Normalise a yt-dlp subtitle map ({ lang: [tracks] }) to [{lang, name}]. */
  _subList(map) {
    return Object.entries(map || {})
      .filter(([, tracks]) => Array.isArray(tracks) && tracks.length)
      .map(([lang]) => {
        try {
          const r = new Intl.DisplayNames(['fa'], { type: 'language' });
          return { lang, name: r.of(lang) || lang };
        } catch (_) { return { lang, name: lang }; }
      });
  }

  /**
   * Subtitle arguments for a download job. Subtitles are always a
   * separate .srt file next to the video - embedding was removed in
   * v3.2, and a legacy 'embedded' mode value behaves exactly like
   * 'separate'. A requested language the video only has as an
   * auto-generated caption (listed in job.subAutoLangs and not in
   * job.subLangs) is fetched with --write-auto-subs. A job carrying no
   * language lists at all is treated as manual, exactly as before.
   */
  _subArgs(job, subsMode) {
    if (job.kind === 'image' || !job.subLang || subsMode === 'disabled') return [];
    const manual = Array.isArray(job.subLangs) && job.subLangs.includes(job.subLang);
    const autoOnly = !manual
      && Array.isArray(job.subAutoLangs) && job.subAutoLangs.includes(job.subLang);
    const out = ['--sub-langs', job.subLang, '--convert-subs', 'srt'];
    if (autoOnly) {
      out.unshift('--write-auto-subs');
      return out;
    }
    out.unshift('--write-sub');
    return out;
  }

  _videoShape(o, url) {
    const allFormats = o.formats || [];
    // A video format is one with a video codec, a picture height,
    // or no codec info at all in a video container. The last leg
    // matters: Facebook's sd/hd formats declare neither vcodec
    // nor height, and Twitch clips declare a height but no vcodec
    // - the old filter (vcodec AND height) dropped both, so their
    // info came back with zero qualities (v6.1.7, round 7).
    // Audio-only formats (acodec, no vcodec, no height) stay out.
    const isVideoFormat = (f) => {
      if (!f) return false;
      // An image file is never a video stream, whatever dimensions
      // it carries (round 7 merge fix: a Pinterest image pin's jpg
      // format reports width/height, and the height leg below
      // admitted it as video - the media kind, not the height,
      // decides).
      if (/^(jpe?g|png|webp|gif|avif)$/i.test(f.ext || '')) return false;
      if (f.vcodec && f.vcodec !== 'none') return true;
      if (f.acodec && f.acodec !== 'none') return false;
      // An explicit vcodec:'none' is an audio-only format even
      // when it carries no acodec field (a Pinterest audio
      // rendition) - never a video row. This check must run BEFORE
      // the height leg: image/audio formats can carry a height.
      if (f.vcodec === 'none') return false;
      if (f.height) return true;
      return /^(mp4|webm|mkv|mov|m4v)$/i.test(f.ext || '');
    };
    const formats = allFormats.filter(isVideoFormat);

    // Image-only media (e.g. a Pinterest image pin): no video streams,
    // but a downloadable image format exists.
    if (!formats.length) {
      const img = allFormats.find((f) => (!f.vcodec || f.vcodec === 'none')
        && (!f.acodec || f.acodec === 'none')
        && /^(jpe?g|png|webp|gif|avif)$/i.test(f.ext || ''));
      if (img) {
        return {
          type: 'image',
          id: o.id,
          url: o.webpage_url || o.original_url || '',
          title: o.title || '',
          uploader: o.uploader || o.channel || '',
          views: o.view_count || 0,
          likes: o.like_count || 0,
          duration: 0,
          thumb: o.thumbnail || img.url || '',
          uploadDate: o.upload_date || '',
          description: (o.description || '').slice(0, 1200),
          subtitles: [],
          autoSubtitles: [],
          qualities: [],
          audio: null,
          image: {
            formatId: img.format_id, ext: img.ext || 'jpg',
            width: img.width || 0, height: img.height || 0,
            size: img.filesize || img.filesize_approx || 0,
          },
        };
      }
      // Round 29 (6.1.42): a direct file URL has no formats array
      // at all - yt-dlp returns the single file on the top level
      // (format_id '0', ext 'png', _type 'video'). The scan above
      // only reads o.formats, so such a URL shaped as video and
      // its job retried for ever: the download landed fine but
      // ffprobe could not read a PNG back as media, and the
      // re-queue deleted the complete file each cycle (verified
      // live 2026-12-11, valid-xhtml10.png, attempt 16). A
      // single-format result whose top-level ext is an image is
      // an image.
      const topExt = String(o.ext || o.video_ext || '').toLowerCase();
      if (/^(jpe?g|png|webp|gif|avif)$/.test(topExt) && (o.url || o.webpage_url)) {
        return {
          type: 'image',
          id: o.id,
          url: o.webpage_url || o.original_url || '',
          title: o.title || '',
          uploader: o.uploader || o.channel || '',
          views: o.view_count || 0,
          likes: o.like_count || 0,
          duration: 0,
          thumb: o.thumbnail || o.url || '',
          uploadDate: o.upload_date || '',
          description: (o.description || '').slice(0, 1200),
          subtitles: [],
          autoSubtitles: [],
          qualities: [],
          audio: null,
          image: {
            formatId: o.format_id || 'x-0', ext: topExt || 'jpg',
            width: o.width || 0, height: o.height || 0,
            size: o.filesize || o.filesize_approx || 0,
          },
        };
      }
    }

    // best variant per height: prefer muxed (has audio), then a
    // format whose size is known (filesize/filesize_approx), then
    // highest bitrate. Round 19, item 11: the old tbr-only score
    // picked a bitrate-only rendition (Rick 2160p: format 625,
    // tbr 19117, no size) while a sized rendition of the same
    // height existed (401, 240 MB) - the button showed the
    // tbr x duration guess, ~2x the file the download lands.
    // A sized format's size is exact, and it is also the format
    // the button downloads, so the label and the file agree.
    //
    // Round 23, N24: a format that declares a height but no
    // codec at all (Pinterest's V_720P: width 1080, height 1920,
    // vcodec/acodec both null) must not outrank the tallest
    // REAL video track - the file it downloads probes at
    // 720x1280, so the picker offered "1920p", the first
    // download landed untagged at 1280p, and the re-add saw
    // have=1280 != want=1920 and duplicated the file as
    // [1920p]. When a codec-bearing track exists, a codec-less
    // format's height is capped at the tallest such track
    // (proven live on the VM: V_720P downloads as 720x1280,
    // 4,147,791 B). When no codec-bearing track exists at all
    // (Twitch clips declare height but no vcodec), the heights
    // stand as-is - there is nothing real to cap against.
    const maxCodecHeight = formats.reduce((m, f) => (
      (f.vcodec && f.vcodec !== 'none' && f.height) ? Math.max(m, Number(f.height) || 0) : m
    ), 0);
    const byHeight = {};
    for (const f of formats) {
      const effH = (!f.vcodec && !f.acodec && maxCodecHeight > 0 && f.height)
        ? Math.min(Number(f.height) || 0, maxCodecHeight) : (f.height || 0);
      f._capH = effH;
      const key = effH || ('id:' + (f.format_id || ''));
      const muxed = f.acodec && f.acodec !== 'none';
      const sized = (f.filesize || f.filesize_approx) ? 1e6 : 0;
      const score = (muxed ? 1e9 : 0) + sized + (f.tbr || f.fps || 0);
      const cur = byHeight[key];
      if (!cur || score > cur._s) { f._s = score; byHeight[key] = f; }
    }
    const rows = Object.values(byHeight)
      // Sort by the height the user sees (raw, else the guessed
      // height for a height-less format id) - sorting on the raw
      // value alone left Facebook's sd ahead of hd (both raw 0).
      // A codec-less format sorts on its capped height (see N24
      // above), never on the height it merely declares.
      .sort((a, b) => ((b._capH || guessedHeightFor(b.format_id) || 0) - (a._capH || guessedHeightFor(a.format_id) || 0)));
    // 6.2.32: a format with no height at all (Instagram's extra
    // renditions, TED's combined file, TikTok's 'download'
    // fallback next to real heights) is not another quality the
    // user can tell apart - the picker rendered each one as a
    // duplicate "Best quality" button with no height (measured
    // live 2026-12-16: Instagram showed three, TED and TikTok
    // one extra each). When real heights exist, height-less
    // rows drop out; when none do, the single best row stands
    // alone as the fixed stream it is.
    const rowHeight = (f) => f._capH || guessedHeightFor(f.format_id) || 0;
    const realRows = rows.filter((f) => rowHeight(f) > 0);
    const pickedRows = realRows.length ? realRows : rows.slice(0, 1);
    const qualities = pickedRows.slice(0, 8).map((f) => {
      // A size for every row: real filesize, yt-dlp's approximation,
      // or a bitrate x duration estimate shown with a '~' prefix.
      const sz = estimateFormatSize(f, o.duration);
      return {
        formatId: f.format_id,
        height: f._capH || guessedHeightFor(f.format_id) || 0,
        fps: f.fps || 30,
        ext: f.video_ext || 'mp4',
        size: sz.size,
        sizeEstimated: sz.estimated,
        hdr: (f.dynamic_range || 'SDR') !== 'SDR',
        // Round 25, YT-SKIP-2: the row's codec rides along, so a
        // re-download can tell a VP9 file from the AV1 row it asked for.
        codec: codecFamily(f.vcodec),
        // Round 20, item 11: the button shows this row's video
        // size only, but the download merges the best audio track
        // too - at low heights the audio dwarfs the video (Big
        // Buck Bunny 144p: 5.2 MB video, 30.6 MB audio, 36.6 MB
        // file), so the label understates the file up to 7x. The
        // renderer adds the audio size for video-only rows; a
        // muxed row already holds its audio and shows as-is.
        muxed: !!(f.acodec && f.acodec !== 'none'),
      };
    });

    const audioFormats = (o.formats || []).filter((f) => f.acodec && f.acodec !== 'none'
      && (!f.vcodec || f.vcodec === 'none'));
    let bestAudio = null;
    for (const f of audioFormats) {
      const score = (f.abr || f.tbr || 0) + (f.filesize ? -1 : 0);
      if (!bestAudio || score > bestAudio._s) { f._s = score; bestAudio = f; }
    }

    // Real available subtitles (language + human name). Manual tracks and
    // auto-generated captions are separate lists; a language present in
    // both stays manual-only, because the manual track is the real one.
    const subtitles = this._subList(o.subtitles);
    const manualLangs = new Set(subtitles.map((s) => s.lang));
    const autoSubtitles = this._subList(o.automatic_captions)
      .filter((s) => !manualLangs.has(s.lang));

    return {
      type: 'video',
      id: o.id,
      url: o.webpage_url || o.original_url || url,
      title: o.title || '',
      uploader: o.uploader || o.channel || '',
      views: o.view_count || 0,
      likes: o.like_count || 0,
      duration: o.duration || 0,
      thumb: o.thumbnail || o.thumbnails?.[o.thumbnails?.length - 1]?.url || '',
      uploadDate: o.upload_date || '',
      description: (o.description || '').slice(0, 1200),
      subtitles,
      autoSubtitles,
      qualities,
      audio: bestAudio && {
        formatId: bestAudio.format_id,
        abr: bestAudio.abr || Math.round(bestAudio.tbr || 0),
        ext: bestAudio.ext || 'm4a',
        size: bestAudio.filesize || bestAudio.filesize_approx || 0,
      },
    };
  }

  /**
   * Per-call timeout inside the caller's info budget (round 25,
   * A4): a fetch never outlives the budget, and a spent budget
   * answers info-timeout instead of starting another 20 s
   * fetch. Without a budget the old fixed 20 s stands, so the
   * download-time refresh calls (no deadline) are untouched.
   */
  _timeoutInBudget(deadline, fallbackMs) {
    if (!deadline) return fallbackMs;
    const left = deadline - Date.now();
    if (left <= 0) throw new Error('info-timeout');
    return Math.min(fallbackMs, left);
  }

  /** Resolve an Aparat watch URL via Aparat's JSON API (direct fetch:
   *  Aparat is a domestic service, reachable without the tunnel). */
  async _aparatInfo(url, signal, deadline) {
    const hash = aparat.aparatHash(url);
    if (!hash) return null;
    const json = await this._fetchJson(
      `https://www.aparat.com/etc/api/video/videohash/${encodeURIComponent(hash)}`,
      this._timeoutInBudget(deadline, 20000), signal, deadline);
    return aparat.parseAparatInfo(json, url);
  }

  /**
   * Round 25, A2: (re)resolve an Aparat job's signed direct-URL
   * ladder and put the fresh map on the job. The signed links
   * live ~5 h (wmsAuthSign exp), so a map fetched long ago is
   * dead by download time; a fresh resolve mints new links and
   * the .part resumes against them. True when the job now
   * carries a fresh map; false (old map kept) when the URL is
   * not Aparat or the resolve failed. Never throws.
   */
  async _refreshAparatDirectMap(job) {
    if (!job || !aparat.isAparatUrl(job.url)) return false;
    try {
      const info = await this._aparatInfo(job.url);
      if (!info || info.notFound || !info.directMap) return false;
      job.directMap = info.directMap;
      if (!job.title && info.title) job.title = info.title;
      if (!job.duration && info.duration) job.duration = info.duration;
      return true;
    } catch (_) { return false; }
  }

  /**
   * Resolve an Aparat channel page into the playlist shape the
   * renderer mounts as a pick-list (round 8): the profile for the
   * channel's name, then the newest videos, five pages of ten.
   * Throws Error('aparat-channel-not-found') when the profile
   * endpoint answers 404 (unknown username); any other failure
   * returns null so the caller falls through to the stock path.
   */
  async _aparatChannelInfo(url, signal, deadline) {
    const user = aparat.aparatChannelUser(url);
    if (!user) return null;
    let profile = null;
    try {
      profile = await this._fetchJson(
        `https://www.aparat.com/api/v0/users/username/${encodeURIComponent(user)}`,
        this._timeoutInBudget(deadline, 20000), signal, deadline);
    } catch (e) {
      if (e && /HTTP 404/.test(String(e.message || ''))) throw new Error('aparat-channel-not-found');
      if (e && (e.message === 'info-timeout' || e.message === 'info-cancelled')) throw e;
      return null;
    }
    const prof = aparat.parseAparatChannelProfile(profile);
    if (!prof) return null;
    const entries = [];
    for (let page = 1; page <= 5 && entries.length < 50; page++) {
      // Round 25, A4: the budget is checked before every page -
      // a spent budget ends the fetch here, with the entries
      // gathered so far, instead of starting another 20 s page
      // against a dead budget. No entries yet means there is
      // nothing to show, so the budget answers info-timeout.
      let timeout;
      try {
        timeout = this._timeoutInBudget(deadline, 20000);
      } catch (e) {
        if (entries.length) break;
        throw e;
      }
      let json = null;
      try {
        json = await this._fetchJson(
          `https://www.aparat.com/api/fa/v1/user/video/last_videos_more/username/${encodeURIComponent(user)}/page/${page}/perpage/10`,
          timeout, signal, deadline);
      } catch (e) {
        if (e && /HTTP 404/.test(String(e.message || ''))) throw new Error('aparat-channel-not-found');
        if (e && (e.message === 'info-timeout' || e.message === 'info-cancelled')) throw e;
        break;
      }
      const videos = aparat.parseAparatChannelVideos(json);
      if (!videos.length) break;
      for (const v of videos) {
        if (entries.some((e) => e.id === v.uid)) continue;
        entries.push({
          idx: entries.length,
          id: v.uid,
          // Round 25, A3: the numeric video id - the same id
          // the single-video card stamps as sourceId, so a
          // channel pick lands in the same [id] folder and
          // the skip/variant probe finds the file. The hash
          // alone (id above) would pin a different folder.
          videoId: v.id,
          url: v.url,
          title: v.title,
          uploader: v.uploader || prof.name,
          duration: v.duration,
          thumb: v.thumb,
          views: v.views,
        });
      }
      if (videos.length < 10) break;
    }
    if (!entries.length) return null;
    return {
      type: 'playlist',
      id: user,
      title: prof.name,
      url,
      uploader: prof.name,
      entries,
    };
  }

  /**
   * Resolve a bare v.redd.it media link through its DASH manifest
   * (round 8): the manifest is the only anonymous Reddit read.
   * The download runs yt-dlp on the manifest URL (directManifest),
   * so the info carries the manifest as the direct URL for every
   * height it lists. Returns null when the manifest cannot be
   * fetched or parsed - the caller then falls through to the
   * stock extractor and its login error.
   */
  /**
   * The Reddit manifest fetch on the route ladder (round 25, T2):
   * the manifest used to be fetched once, on the first route only,
   * so a 403 on the tunnel egress ended the whole Reddit fetch
   * before any other route was tried - and the fall-through stock
   * extractor cannot read Reddit without a login, so every route
   * died with the login error. Like the Pinterest pin page (round
   * 19, item 19), the fetch now rides _withTunnelFallback: the
   * tunnel, the user's own connection, the alternate egress when
   * the platform refused the normal one, then one fresh draw.
   * Returns the shape, or null when the manifest is genuinely
   * absent (the caller falls through to the stock extractor).
   * Throws when the ladder is exhausted on a route error, so the
   * caller can tell a refused egress from a missing manifest.
   */
  async _redditMpdLadder(url, proxy, deadline) {
    return this._withTunnelFallback(async (routeProxy) => {
      const r = await this._redditMpdInfo(url, routeProxy);
      if (!r) throw new Error('reddit manifest unavailable');
      return r;
    }, proxy, false, url, deadline);
  }

  async _redditMpdInfo(url, proxy) {
    const id = reddit.redditVideoId(url);
    if (!id) return null;
    const mpdUrl = reddit.redditMpdUrl(id);
    const res = await this._fetchTextStatus(mpdUrl, proxy);
    // The manifest answer decides the route, so the fetch reports
    // its status instead of collapsing everything to null. A 403
    // is the egress refusing this platform (the ladder's Psiphon
    // leg earns its turn); a transport break is retryable the same
    // way; anything else (404, an unparsable page) is a missing
    // manifest and falls through to the stock extractor as before.
    if (!res) throw new Error('Connection timed out');
    if (res.status === 403) throw new Error('HTTP Error 403');
    if (res.status !== 200) return null;
    const parsed = res.body ? reddit.parseRedditMpd(res.body) : null;
    if (!parsed) return null;
    const qualities = parsed.heights.map((h) => ({
      formatId: `reddit-mpd-${h}`,
      height: h,
      fps: 30,
      ext: 'mp4',
      size: 0,
      hdr: false,
    }));
    const directMap = {};
    for (const h of parsed.heights) directMap[h] = mpdUrl;
    return {
      type: 'video',
      id,
      url,
      title: `Reddit video ${id}`,
      uploader: '',
      views: 0,
      duration: parsed.duration,
      thumb: '',
      uploadDate: '',
      description: '',
      subtitles: [],
      autoSubtitles: [],
      qualities,
      audio: null,
      resolvedFrom: 'reddit-mpd',
      directMap,
      directManifest: true,
      bestHeight: parsed.heights[0],
    };
  }

  /**
   * Bilibili through its own JSON API (6.2.29). The stock
   * extractor downloads the watch page first, and Bilibili's
   * risk control answers that page HTTP 412 on every egress
   * the app has (direct times out; tunnel IR, country GB and
   * the chain all probed 412 on 2026-12-16, also under
   * --impersonate chrome and with cookies) - so the ladder
   * alone can never land a Bilibili video. The API is a
   * different door: with a buvid3/b_nut cookie pair (the pair
   * the localized page sets for any visitor) the view and
   * playurl endpoints answer 200 on those same egresses, and
   * fnval=1 returns one progressive mp4 per quality. The
   * fetch rides the same route ladder as everything else
   * (normal, country exit, Psiphon only on refusal); a 412
   * here is the egress refusal the ladder walks past. Returns
   * the info shape with a directMap, or null on a miss (the
   * caller falls through to the stock extractor).
   */
  async _bilibiliApiInfo(url, proxy, signal, deadline) {
    const vid = bilibiliVideoId(url);
    if (!vid) return null;
    return this._withTunnelFallback(async (routeProxy) => {
      const r = await this._bilibiliApiOnce(url, vid, routeProxy, signal);
      if (!r) throw new Error('Connection timed out');
      return r;
    }, proxy, false, url, deadline);
  }

  async _bilibiliApiOnce(url, vid, proxy, signal) {
    const buvid = crypto.randomUUID().toUpperCase() + 'infoc';
    const headers = [
      `Cookie: buvid3=${buvid}; b_nut=${Math.floor(Date.now() / 1000)}`,
      'Referer: https://www.bilibili.com/',
    ];
    const idParam = vid.startsWith('BV') ? `bvid=${vid}` : `aid=${vid.slice(2)}`;
    const viewRes = await this._fetchJsonCurl(
      `https://api.bilibili.com/x/web-interface/view?${idParam}`, proxy, signal, headers);
    if (!viewRes) return null;
    if (viewRes.status === 412) throw new Error('HTTP Error 412: Precondition Failed');
    if (viewRes.status !== 200) return null;
    let view = null;
    try { view = JSON.parse(viewRes.body); } catch (_) { return null; }
    // 6.2.33: the API answered and the video is not there
    // (code -404 and friends) - a verdict, not a route miss.
    // Returning null here made the ladder retry every route
    // and then the stock extractor too, minutes of "checking"
    // for a link that is simply dead.
    if (view && view.code !== 0) return { notFound: true };
    if (!view || !view.data || !view.data.cid) return null;
    const d = view.data;
    let pageNo = 1;
    try { pageNo = parseInt(new URL(url).searchParams.get('p'), 10) || 1; } catch (_) { pageNo = 1; }
    const pages = Array.isArray(d.pages) && d.pages.length ? d.pages : [{ cid: d.cid, part: '', duration: d.duration }];
    const page = pages[Math.min(Math.max(pageNo, 1), pages.length) - 1] || pages[0];
    const cid = page.cid || d.cid;
    // One playurl call per advertised quality; anonymous
    // answers cap below the advertised list (720p on the
    // owner's video, 2026-12-16), so a quality only enters
    // the card when the answer really carries it.
    const probe = await this._fetchJsonCurl(
      `https://api.bilibili.com/x/player/playurl?${idParam}&cid=${cid}&qn=112&fnval=1&fourk=1`,
      proxy, signal, headers);
    if (!probe) return null;
    if (probe.status === 412) throw new Error('HTTP Error 412: Precondition Failed');
    if (probe.status !== 200) return null;
    let first = null;
    try { first = JSON.parse(probe.body); } catch (_) { return null; }
    if (!first || first.code !== 0 || !first.data) return null;
    const accept = Array.isArray(first.data.accept_quality) && first.data.accept_quality.length
      ? first.data.accept_quality : [first.data.quality];
    const byHeight = new Map();
    const take = (play) => {
      const q = play && play.data && play.data.quality;
      const height = BILIBILI_QN_HEIGHT[q] || 0;
      const durl = play && play.data && Array.isArray(play.data.durl) ? play.data.durl[0] : null;
      if (!height || !durl || !durl.url || byHeight.has(height)) return;
      byHeight.set(height, { url: durl.url, size: Number(durl.size) || 0 });
    };
    take(first);
    for (const qn of accept) {
      if (qn === first.data.quality) continue;
      const res = await this._fetchJsonCurl(
        `https://api.bilibili.com/x/player/playurl?${idParam}&cid=${cid}&qn=${qn}&fnval=1&fourk=1`,
        proxy, signal, headers).catch(() => null);
      if (!res || res.status !== 200) continue;
      try { take(JSON.parse(res.body)); } catch (_) { /* a bad quality answer is skipped */ }
    }
    if (!byHeight.size) return null;
    const heights = [...byHeight.keys()].sort((a, b) => b - a);
    const directMap = {};
    for (const h of heights) directMap[h] = byHeight.get(h).url;
    const title = pages.length > 1 && page.part ? `${d.title} - ${page.part}` : String(d.title || vid);
    return {
      type: 'video',
      id: vid,
      url,
      title,
      uploader: (d.owner && d.owner.name) || '',
      views: (d.stat && d.stat.view) || 0,
      duration: page.duration || d.duration || 0,
      thumb: d.pic || '',
      uploadDate: d.pubdate ? new Date(d.pubdate * 1000).toISOString().slice(0, 10).replace(/-/g, '') : '',
      description: d.desc || '',
      subtitles: [],
      autoSubtitles: [],
      qualities: heights.map((h) => ({
        formatId: `bilibili-${h}`, height: h, fps: 30, ext: 'mp4',
        size: byHeight.get(h).size, hdr: false,
      })),
      audio: null,
      resolvedFrom: 'bilibili-api',
      directMap,
      bestHeight: heights[0],
    };
  }

  /** Refresh a Bilibili job's direct map at download start:
   *  the CDN links are signed and short-lived, and a restored
   *  job carries none - the same choke point Aparat uses. */
  async _refreshBilibiliDirectMap(job, proxy) {
    if (!job || !bilibiliVideoId(job.url)) return false;
    try {
      const info = await this._bilibiliApiInfo(job.url, proxy, null, Date.now() + 300000);
      if (!info || !info.directMap) return false;
      job.directMap = info.directMap;
      return true;
    } catch (_) { return false; }
  }

  /**
   * Plain-text GET with system curl (the same transport _fetchPinPage
   * uses: curl speaks the SOCKS tunnel natively, node https does
   * not). Returns the body text, or null on any failure. Used for
   * small manifests, never for media.
   */
  _fetchText(url, proxy) {
    const exe = process.platform === 'win32' ? 'curl.exe' : 'curl';
    const args = ['-sS', '-L', '--max-time', '20',
      '-A', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'];
    if (proxy) args.push('-x', String(proxy));
    args.push(String(url));
    return new Promise((resolve) => {
      execFile(exe, args, { windowsHide: true, timeout: 25000, maxBuffer: 16 * 1024 * 1024 },
        (err, stdout) => {
          if (err || !stdout) { resolve(null); return; }
          resolve(String(stdout));
        });
    });
  }

  /**
   * Plain-text GET with the HTTP status attached (round 25): the
   * Reddit manifest fetch must tell a 403 (the egress is refused)
   * from a missing manifest (404) and from a transport break, so
   * the route ladder can treat each one right. Returns
   * { status, body } or null when curl itself failed. The status
   * is the last line curl's -w appends; a body that ends in a
   * bare number cannot fake it, because the marker line is split
   * off before the body is used.
   */
  _fetchTextStatus(url, proxy) {
    const exe = process.platform === 'win32' ? 'curl.exe' : 'curl';
    const args = ['-sS', '-L', '--max-time', '20',
      '-A', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      '-w', '\n%{http_code}'];
    if (proxy) args.push('-x', String(proxy));
    args.push(String(url));
    return new Promise((resolve) => {
      execFile(exe, args, { windowsHide: true, timeout: 25000, maxBuffer: 16 * 1024 * 1024 },
        (err, stdout) => {
          if (err || !stdout) { resolve(null); return; }
          const text = String(stdout);
          const m = /\n(\d{3})\s*$/.exec(text);
          if (!m) { resolve(null); return; }
          resolve({ status: parseInt(m[1], 10), body: text.slice(0, m.index) });
        });
    });
  }

  /** Resolve a Pinterest image pin via the pin page itself (see
   *  src/pinterest.js). Video pins never get here - their yt-dlp
   *  extraction succeeds and info() returns before this fallback.
   *  A resolver miss returns null so the caller rethrows the
   *  original yt-dlp error. */
  /**
   * The pin page's own picture (v6.1.5, round 5): fetch the pin
   * page and parse out its image (the pin's picture, at original
   * size) - or null when the page cannot be fetched or carries no
   * pin image. Shared by the image-pin resolver below and by the
   * video-pin pick-list: a video pin's page carries its cover
   * image too, so the user can choose the picture instead of (or
   * next to) the video. Pure parsing lives in src/pinterest.js;
   * this is only the fetch + shape.
   */
  /**
   * The pin page's own picture for a VIDEO pin (round 25,
   * P25-2): the same fetch _pinterestPin does, but riding the
   * route ladder inside the caller's INFO deadline - the mirror
   * of _pinterestInfo for image pins (round 19, item 19).
   * Returns the parsed pin or null; never throws except
   * info-cancelled - the video shape is already in hand, so a
   * missing picture must not fail it, and a spent budget must
   * not turn into an info-timeout for a video that succeeded.
   * Two guards keep the fetch inside the deadline:
   * (1) when less than the _fetchPinPage floor (5 s) is left,
   * the picture is skipped outright - an attempt started that
   * late could only overshoot; (2) the ladder's own deadline
   * sits 5 s inside the caller's, so a final attempt's 5 s curl
   * floor still ends inside the caller's budget.
   */
  async _pinterestVideoPin(url, proxy, signal, deadline) {
    if (!deadline || deadline - Date.now() <= 5000) return null;
    const pinDeadline = deadline - 5000;
    try {
      return await this._withTunnelFallback(async (routeProxy, remainingMs) => {
        const p = await this._pinterestPin(url, routeProxy, signal, remainingMs);
        if (!p) throw new Error('Connection timed out');
        return p;
      }, proxy, false, url, pinDeadline);
    } catch (e) {
      if (e && e.message === 'info-cancelled') throw e;
      return null;
    }
  }

  async _pinterestPin(url, proxy, signal, maxTimeMs) {
    if (!pinterest.isPinterestPinUrl(url)) return null;
    const page = await this._fetchPinPage(url, proxy, signal, maxTimeMs);
    if (!page) return null;
    const pin = pinterest.parsePinterestPin(page.html, page.finalUrl || url);
    if (!pin) return null;
    return { ...pin, pageUrl: page.finalUrl || url };
  }

  async _pinterestInfo(url, proxy, signal) {
    // Round 19, item 19: the pin page used to be fetched on the
    // first route only - a dead tunnel egress ended an image-only
    // pin with yt-dlp's raw "No video formats found!" (30.2 s on
    // the PC, pin 244812929739519212). The page fetch now rides
    // the route ladder (tunnel, system proxy, fresh draw), so a
    // walled egress is not the end of the pin; a page that no
    // route serves still returns null, and the caller rethrows
    // the original extractor error as before.
    let pin = null;
    try {
      pin = await this._withTunnelFallback(async (routeProxy, remainingMs) => {
        const p = await this._pinterestPin(url, routeProxy, signal, remainingMs);
        if (!p) throw new Error('Connection timed out');
        return p;
      }, proxy, false, url, Date.now() + 45000);
    } catch (e) {
      if (e && e.message === 'info-cancelled') throw e;
      pin = null;
    }
    if (!pin) return null;
    return {
      type: 'image',
      id: pin.id,
      url: pin.pageUrl,
      title: pin.title,
      uploader: pin.uploader,
      views: 0,
      duration: 0,
      thumb: pin.thumb,
      uploadDate: '',
      description: pin.description || '',
      subtitles: [],
      autoSubtitles: [],
      qualities: [],
      audio: null,
      image: {
        formatId: 'pinterest-0', ext: pin.ext,
        width: 0, height: 0, size: 0,
      },
      resolvedFrom: 'pinterest',
      directMap: { 0: pin.imageUrl },
    };
  }

  /**
   * JSON GET with system curl that reports the HTTP status (the
   * same transport _fetchPinPage uses: curl speaks the SOCKS
   * tunnel natively, node https does not). Returns { status, body }
   * or null when the request itself failed (transport error - the
   * caller decides whether that is worth another route). A
   * non-200 status is an answer, not a failure: a 404 says the
   * post is gone or protected, a 429 says the mirror is limiting
   * this egress.
   */
  _fetchJsonCurl(url, proxy, signal, headers) {
    const exe = process.platform === 'win32' ? 'curl.exe' : 'curl';
    const args = ['-sS', '-L', '--max-time', '20',
      '-A', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'];
    for (const h of headers || []) args.push('-H', String(h));
    if (proxy) args.push('-x', String(proxy));
    args.push('-w', '\n%{http_code}', String(url));
    return new Promise((resolve, reject) => {
      // Round 16, item 7: the resolver phase carries the same
      // cancel as the rotation - an aborted signal rejects with
      // info-cancelled (never resolve-null: the caller reads
      // null as "not found" and would surface the original
      // error instead of the cancel).
      if (signal && signal.aborted) { reject(new Error('info-cancelled')); return; }
      const child = execFile(exe, args, { windowsHide: true, timeout: 25000, maxBuffer: 16 * 1024 * 1024, signal },
        (err, stdout) => {
          if (signal && signal.aborted) { reject(new Error('info-cancelled')); return; }
          if (err || stdout === undefined || stdout === null) { resolve(null); return; }
          const text = String(stdout);
          const cut = text.lastIndexOf('\n');
          const status = cut >= 0 ? parseInt(text.slice(cut + 1).trim(), 10) : NaN;
          const body = cut >= 0 ? text.slice(0, cut) : text;
          if (!Number.isFinite(status)) { resolve(null); return; }
          resolve({ status, body });
        });
      if (signal && child) {
        signal.addEventListener('abort', () => {
          try { child.kill(); } catch (_) { /* already gone */ }
        }, { once: true });
      }
    });
  }

  /**
   * Resolve an X status URL through the X resolver (see src/x.js).
   * Returns null when the post is a video post (yt-dlp owns those),
   * when the post is gone/protected, or when every source failed -
   * the caller then rethrows the original yt-dlp error. Throws
   * Error('no-media-found') when the post is confirmed text-only.
   */
  async _xInfo(url, proxy, signal) {
    if (!x.isXStatusUrl(url)) return null;
    // Primary: the FxTwitter post API, across the route ladder
    // (a transport failure tries the next route; a 429 stops the
    // ladder - the mirror is limiting this egress, and the page
    // fallback below is cheaper than a tunnel restart).
    let fx = null;
    try {
      fx = await this._withTunnelFallback(async (routeProxy) => {
        const r = await this._fetchJsonCurl(x.fxApiUrl(url), routeProxy, signal);
        if (!r) throw new Error('Connection timed out');
        if (r.status === 404) return { notFound: true };
        if (r.status === 429 || r.status >= 500) throw new Error(`HTTP ${r.status}`);
        if (r.status !== 200) return { notFound: true };
        return { json: r.body };
      }, proxy, false, url);
    } catch (e) {
      // Round 16, item 7: a cancel is not a resolver miss -
      // rethrow it so info() ends cancelled, not with the
      // original extractor error.
      if (e && e.message === 'info-cancelled') throw e;
      fx = null;
    }
    if (fx && fx.notFound) return null;
    if (fx && fx.json) {
      const shaped = x.parseFxTweet(fx.json);
      if (shaped) {
        if (shaped.status === 'video') return null;
        if (shaped.status === 'text') throw new Error('no-media-found');
        if (shaped.status === 'photos') return this._xPhotosShape(shaped, url);
      }
    }
    // Fallback: the post's own x.com page, og:image only (one
    // photo). The page fetch rides the same ladder: direct is
    // dead for x.com from the owner's network, so a single-route
    // attempt would miss what the system proxy serves. A page
    // that fetches but carries no /media/ og:image proves
    // nothing (it may be a wall), so it never throws
    // no-media-found - only the API's confirmed text verdict does.
    try {
      const page = await this._withTunnelFallback(async (routeProxy) => {
        const p = await this._fetchPinPage(x.canonicalXUrl(url), routeProxy, signal);
        if (!p) throw new Error('Connection timed out');
        return p;
      }, proxy, false, url);
      if (page) {
        const one = x.parseXPagePhoto(page.html, page.finalUrl || url);
        if (one) return this._xSinglePhotoShape(one, url);
      }
    } catch (e) {
      // Round 16, item 7: same cancel rethrow as the Fx leg
      // above - the page fallback must not swallow it either.
      if (e && e.message === 'info-cancelled') throw e;
      /* fall through to null below */
    }
    return null;
  }

  /** One photo -> the plain image shape (like a Pinterest image pin). */
  _xSinglePhotoShape(one, url) {
    const parts = x.xStatusParts(url);
    const id = parts ? parts.id : '';
    const title = one.title || (id ? `X post ${id}` : 'X photo');
    return {
      type: 'image',
      id,
      url: x.canonicalXUrl(url),
      title,
      uploader: one.uploader || '',
      views: 0,
      duration: 0,
      thumb: one.thumb,
      uploadDate: '',
      description: '',
      subtitles: [],
      autoSubtitles: [],
      qualities: [],
      audio: null,
      image: { formatId: 'x-0', ext: one.ext || 'jpg', width: 0, height: 0, size: 0 },
      resolvedFrom: 'x-page',
      directMap: { 0: one.imageUrl },
    };
  }

  /**
   * The photo list shape: one photo is the plain image shape
   * above; two or more are the pick-list card (the Pinterest
   * pin card's shape, generalized - see mountPin). Each photo
   * carries its own formatId ('x-0', 'x-1', ...) and sourceId
   * (tweet id, suffixed per photo) so the queue's duplicate
   * check - same URL + same formatId - does not collapse the
   * four photos of one post into one job, and each lands under
   * its own file name instead of overwriting its siblings.
   */
  _xPhotosShape(shaped, url) {
    const title = shaped.text || (shaped.id ? `X post ${shaped.id}` : 'X photo');
    const pageUrl = x.canonicalXUrl(url);
    if (shaped.photos.length === 1) {
      const p = shaped.photos[0];
      return {
        type: 'image',
        id: shaped.id,
        url: pageUrl,
        title,
        uploader: shaped.author || '',
        views: shaped.views || 0,
        likes: shaped.likes || 0,
        duration: 0,
        thumb: p.thumb,
        uploadDate: x.fxDateString(shaped.created) || '',
        description: '',
        subtitles: [],
        autoSubtitles: [],
        qualities: [],
        audio: null,
        image: { formatId: 'x-0', ext: p.ext, width: p.width, height: p.height, size: 0 },
        resolvedFrom: 'x',
        directMap: { 0: p.url },
      };
    }
    return {
      type: 'pin',
      platform: 'x',
      id: shaped.id,
      url: pageUrl,
      title,
      uploader: shaped.author || '',
      thumb: shaped.thumb,
      duration: 0,
      views: shaped.views || 0,
      likes: shaped.likes || 0,
      // Round 25, X1: title already IS the tweet text - the same
      // text as description showed it twice on the card.
      description: '',
      uploadDate: x.fxDateString(shaped.created) || '',
      items: shaped.photos.map((p, i) => ({
        kind: 'image',
        // Round 25, X1: was `${title} (${i + 1})` - the full text
        // on every row, differing only in a suffix lost at the end.
        title: `Photo ${i + 1}`,
        thumb: p.thumb,
        url: p.url,
        ext: p.ext,
        formatId: `x-${i}`,
        sourceId: `${shaped.id}-${i + 1}`,
      })),
    };
  }

  /**
   * Resolve a LinkedIn post through its own page (6.2.18, see
   * src/linkedin.js). The page fetch rides the route ladder like
   * the Pinterest pin page, with the signed-in cookies file when
   * one is attached. Returns the video shape (qualities +
   * directMap of the dms.licdn renditions) or the plain image
   * shape (directMap { 0: photo }), or null on a miss.
   */
  async _linkedinInfo(url, proxy, signal, opts) {
    if (!linkedin.isLinkedInPostUrl(url)) return null;
    const cookiesFile = opts && opts.cookiesFile ? String(opts.cookiesFile) : '';
    let post = null;
    try {
      post = await this._withTunnelFallback(async (routeProxy, remainingMs) => {
        // 6.2.19: read the single-post embed page first, without
        // cookies. The signed-in post page is an app shell full
        // of OTHER posts' media, which mis-detected an image
        // post as a video; the embed names only this post. A
        // restricted post that the embed cannot name falls back
        // to the post page on the signed-in session.
        const embedUrl = linkedin.linkedInEmbedUrl(url);
        if (embedUrl && embedUrl !== url) {
          const embedPage = await this._fetchPinPage(embedUrl, routeProxy, signal, remainingMs, '');
          if (embedPage) {
            const parsedEmbed = linkedin.parseLinkedInPost(embedPage.html, url);
            if (parsedEmbed) return { ...parsedEmbed, pageUrl: url };
          }
        }
        const page = await this._fetchPinPage(url, routeProxy, signal, remainingMs, cookiesFile);
        if (!page) throw new Error('Connection timed out');
        const parsed = linkedin.parseLinkedInPost(page.html, page.finalUrl || url);
        if (!parsed) throw new Error('Connection timed out');
        return { ...parsed, pageUrl: page.finalUrl || url };
      }, proxy, false, url, Date.now() + 45000);
    } catch (e) {
      if (e && e.message === 'info-cancelled') throw e;
      post = null;
    }
    if (!post) return null;
    if (post.kind === 'image') {
      return {
        type: 'image',
        id: post.id,
        url: post.pageUrl,
        title: post.title,
        uploader: post.uploader,
        views: 0,
        duration: 0,
        thumb: post.thumb,
        uploadDate: '',
        description: post.description || '',
        subtitles: [],
        autoSubtitles: [],
        qualities: [],
        audio: null,
        image: { formatId: 'linkedin-0', ext: 'jpg', width: 0, height: 0, size: 0 },
        resolvedFrom: 'linkedin',
        directMap: { 0: post.imageUrl },
      };
    }
    const directMap = {};
    const qualities = [];
    for (const v of post.videos) {
      const h = v.height || 0;
      if (h && !directMap[h]) directMap[h] = v.url;
      qualities.push({
        formatId: h ? `linkedin-${h}` : 'linkedin-best',
        height: h,
        fps: 30,
        ext: 'mp4',
        size: 0,
        sizeEstimated: false,
        hdr: false,
        codec: '',
        muxed: true,
      });
    }
    if (!Object.keys(directMap).length && post.videos.length) {
      directMap[0] = post.videos[0].url;
    }
    return {
      type: 'video',
      id: post.id,
      url: post.pageUrl,
      title: post.title,
      uploader: post.uploader,
      views: 0,
      likes: 0,
      duration: 0,
      thumb: post.thumb || '',
      uploadDate: '',
      description: post.description || '',
      subtitles: [],
      autoSubtitles: [],
      qualities,
      audio: null,
      resolvedFrom: 'linkedin',
      directMap,
    };
  }

  /**
   * Resolve a Telegram photo post through its embed page
   * (6.2.33, see src/telegram.js). The page fetch rides the
   * route ladder like the Pinterest pin page. One photo is the
   * plain image shape; a grouped album is the pick-list shape
   * the pin card already renders. Null on a miss.
   */
  async _telegramInfo(url, proxy, signal) {
    if (!telegram.isTelegramPostUrl(url)) return null;
    let post = null;
    try {
      post = await this._withTunnelFallback(async (routeProxy, remainingMs) => {
        const page = await this._fetchPinPage(
          telegram.telegramEmbedUrl(url), routeProxy, signal, remainingMs, '');
        if (!page) throw new Error('Connection timed out');
        const parsed = telegram.parseTelegramEmbed(page.html, url);
        if (!parsed) throw new Error('Connection timed out');
        return parsed;
      }, proxy, false, url, Date.now() + 45000);
    } catch (e) {
      if (e && e.message === 'info-cancelled') throw e;
      post = null;
    }
    if (!post) return null;
    if (post.photos.length === 1) {
      return {
        type: 'image',
        id: post.id,
        url,
        title: post.title,
        uploader: post.channel,
        views: 0,
        duration: 0,
        thumb: post.photos[0].thumb,
        uploadDate: '',
        description: post.description || '',
        subtitles: [],
        autoSubtitles: [],
        qualities: [],
        audio: null,
        image: { formatId: 'telegram-0', ext: 'jpg', width: 0, height: 0, size: 0 },
        resolvedFrom: 'telegram',
        directMap: { 0: post.photos[0].url },
      };
    }
    return {
      type: 'pin',
      platform: 'telegram',
      id: post.id,
      url,
      title: post.title,
      uploader: post.channel,
      thumb: post.photos[0].thumb,
      duration: 0,
      views: 0,
      description: post.description || '',
      uploadDate: '',
      items: post.photos.map((p, i) => ({
        kind: 'image',
        title: post.title,
        thumb: p.thumb,
        url: p.url,
        ext: 'jpg',
        formatId: `telegram-${i}`,
        sourceId: `${post.id}-${i + 1}`,
      })),
    };
  }

  /**
   * Fetch a pin page's HTML with system curl (the same transport
   * ig.js uses for Instagram's api: curl speaks the SOCKS tunnel
   * natively, node https does not). A browser User-Agent is required
   * - Pinterest answers curl's default UA with 403 (verified
   * 2026-12-02). Returns { html, finalUrl } (finalUrl follows
   * redirects, so pin.it short links resolve to the pin page) or
   * null on any fetch failure.
   */
  _fetchPinPage(url, proxy, signal, maxTimeMs, cookiesFile) {
    const exe = process.platform === 'win32' ? 'curl.exe' : 'curl';
    // Round 22, pin 244: the fetch honours the caller's remaining
    // budget instead of a fixed 20 s - the page ladder's 45 s
    // deadline used to be checked only BETWEEN attempts, so four
    // routes x 20 s ran ~80 s against it (the pin-244 fetch took
    // 162.3 s on a slow egress). A caller without a budget keeps
    // the old 20 s. The floor is 5 s: a shorter budget would fail
    // every attempt before the page can answer at all.
    const maxTime = Math.max(5, Math.min(20, Math.floor((Number(maxTimeMs) || 20000) / 1000)));
    const args = ['-sS', '-L', '--max-time', String(maxTime),
      '-A', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'];
    if (proxy) args.push('-x', String(proxy));
    // 6.2.18: a signed-in page fetch (LinkedIn) rides the same
    // cookies file yt-dlp was handed; absent, the fetch is
    // anonymous exactly as before.
    if (cookiesFile) args.push('-b', String(cookiesFile));
    args.push('-w', '\n%{url_effective}', String(url));
    return new Promise((resolve, reject) => {
      // Round 16, item 7: same cancel contract as
      // _fetchJsonCurl above - abort rejects info-cancelled,
      // never resolve-null.
      if (signal && signal.aborted) { reject(new Error('info-cancelled')); return; }
      const child = execFile(exe, args, { windowsHide: true, timeout: (maxTime + 5) * 1000, maxBuffer: 16 * 1024 * 1024, signal },
        (err, stdout) => {
          if (signal && signal.aborted) { reject(new Error('info-cancelled')); return; }
          if (err || !stdout) { resolve(null); return; }
          const text = String(stdout);
          const cut = text.lastIndexOf('\n');
          const finalUrl = cut >= 0 ? text.slice(cut + 1).trim() : '';
          const html = cut >= 0 ? text.slice(0, cut) : text;
          if (!html || html.length < 1000) { resolve(null); return; }
          resolve({ html, finalUrl: finalUrl || String(url) });
        });
      if (signal && child) {
        signal.addEventListener('abort', () => {
          try { child.kill(); } catch (_) { /* already gone */ }
        }, { once: true });
      }
    });
  }

  /** Minimal JSON GET with redirect following (node https). */
  _fetchJson(url, timeoutMs, signal, deadline) {
    return new Promise((resolve, reject) => {
      // Round 25, A4: the signal aborts the request at once -
      // cancelInfo rejects with info-cancelled instead of
      // waiting out the per-call timeout (same contract as
      // _fetchJsonCurl / _fetchPinPage). A timeout that fires
      // on the caller's budget answers info-timeout, not the
      // generic 'request timed out' - the caller then ends the
      // check instead of falling through to the stock path.
      if (signal && signal.aborted) { reject(new Error('info-cancelled')); return; }
      let current = null;
      if (signal) {
        signal.addEventListener('abort', () => {
          if (current) { try { current.destroy(new Error('info-cancelled')); } catch (_) { /* already gone */ } }
        }, { once: true });
      }
      const get = (u, hops) => {
        if (hops > 3) { reject(new Error('too many redirects')); return; }
        const req = https.get(u, {
          headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
        }, (res) => {
          if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
            res.resume();
            get(new URL(res.headers.location, u).toString(), hops + 1);
            return;
          }
          if (res.statusCode !== 200) {
            res.resume();
            reject(new Error(`HTTP ${res.statusCode}`));
            return;
          }
          let body = '';
          res.setEncoding('utf8');
          res.on('data', (c) => { body += c; });
          res.on('end', () => {
            try { resolve(JSON.parse(body)); } catch (e) { reject(e); }
          });
          res.on('error', reject);
        });
        current = req;
        req.on('error', reject);
        req.setTimeout(timeoutMs || 20000, () => req.destroy(
          deadline && Date.now() >= deadline - 250
            ? new Error('info-timeout')
            : new Error('request timed out')));
      };
      get(url, 0);
    });
  }

  /* ------------------------------------------------------------ download */


  /**
   * 6.2.25: the thumbnail sidecar for a resolved direct-file
   * job (Aparat, Reddit manifest, LinkedIn). yt-dlp receives
   * the direct media URL, so its generic extractor has no
   * thumbnail metadata and --write-thumbnail writes nothing
   * ("There are no video thumbnails to download" - owner
   * report 2026-12-15: Aparat folder held the mp4 and no
   * image, with the thumbnail setting on). The job already
   * carries the poster's URL (info.thumb), so fetch that file
   * and land it next to the media under the media's own stem,
   * exactly where --write-thumbnail would have put it.
   * Route: an Iranian thumbnail host (Aparat's CDN) is fetched
   * DIRECT in every mode - the direct-first rule for Iranian
   * sites; any other host rides the job's own route (curl
   * speaks the SOCKS proxy, node https does not). Best-effort:
   * a failed fetch never fails the finished download, and an
   * existing sidecar is never rewritten. Returns the landed
   * path or ''.
   */
  async _fetchThumbnailSidecar(job, mediaFile, proxy) {
    try {
      const thumbUrl = job && typeof job.thumb === 'string' ? job.thumb.trim() : '';
      if (!thumbUrl || !/^https?:\/\//i.test(thumbUrl) || !mediaFile) return '';
      const dir = path.dirname(mediaFile);
      const stem = path.basename(mediaFile).replace(/\.[^.]+$/, '');
      for (const ext of ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'bmp']) {
        const cand = path.join(dir, `${stem}.${ext}`);
        try { if (fs.statSync(cand).size > 0) return cand; } catch (_) { /* not there */ }
      }
      const iranian = routes.isIranianHost(thumbUrl);
      let buf = null;
      if (proxy && !iranian) {
        buf = await new Promise((resolve) => {
          const exe = process.platform === 'win32' ? 'curl.exe' : 'curl';
          const args = ['-sS', '-L', '--max-time', '20', '--max-filesize', '10485760',
            '-A', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            '-x', String(proxy), String(thumbUrl)];
          execFile(exe, args, { windowsHide: true, timeout: 30000, maxBuffer: 12 * 1024 * 1024, encoding: 'buffer' },
            (err, stdout) => resolve(!err && stdout && stdout.length ? stdout : null));
        });
      } else {
        buf = await new Promise((resolve) => {
          const get = (u, hops) => {
            if (hops > 3) { resolve(null); return; }
            let parsed;
            try { parsed = new URL(u); } catch (_) { resolve(null); return; }
            const lib = parsed.protocol === 'http:' ? http : https;
            const req = lib.get(u, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' } }, (res) => {
              if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
                res.resume();
                get(new URL(res.headers.location, u).toString(), hops + 1);
                return;
              }
              if (res.statusCode !== 200) { res.resume(); resolve(null); return; }
              const chunks = [];
              let n = 0;
              res.on('data', (c) => {
                n += c.length;
                if (n > 10 * 1024 * 1024) { req.destroy(); resolve(null); return; }
                chunks.push(c);
              });
              res.on('end', () => resolve(Buffer.concat(chunks)));
              res.on('error', () => resolve(null));
            });
            req.on('error', () => resolve(null));
            req.setTimeout(20000, () => { req.destroy(); resolve(null); });
          };
          get(thumbUrl, 0);
        });
      }
      if (!buf || !buf.length) return '';
      const ext = sniffImageExt(buf.subarray(0, 16));
      if (!ext) return ''; // not an image - never land a fake sidecar
      const target = path.join(dir, `${stem}.${ext}`);
      const tmp = `${target}.thumb-tmp`;
      fs.writeFileSync(tmp, buf);
      try { fs.renameSync(tmp, target); }
      catch (_) {
        try { fs.copyFileSync(tmp, target); fs.rmSync(tmp, { force: true }); }
        catch (_) { try { fs.rmSync(tmp, { force: true }); } catch (_) { /* gone */ } return ''; }
      }
      return target;
    } catch (_) { return ''; }
  }

  /**
   * The direct file URL for a resolved download (Aparat, Reddit
   * manifest): the info step resolved the page into a { height:
   * direct URL } map, and the job's formatId picks the height
   * ('aparat-720', 'reddit-mpd-720'); 'best' takes the highest.
   * Returns null for ordinary jobs.
   */
  _directUrlFor(job) {
    const map = job && job.directMap;
    if (!map || typeof map !== 'object') return null;
    const heights = Object.keys(map).map(Number).filter((n) => Number.isFinite(n)).sort((a, b) => b - a);
    if (!heights.length) return null;
    const m = /^(?:aparat|reddit-mpd|linkedin|bilibili)-(\d+)$/.exec(String(job.formatId || ''));
    if (m && map[m[1]]) return map[m[1]];
    // A quality cap (the playlist pick-list's selector) takes the
    // highest height at or under it; without one, the highest.
    const cap = parseInt(job.maxHeight, 10) || 0;
    if (cap) {
      const under = heights.filter((h) => h <= cap);
      if (under.length) return map[under[0]];
    }
    return map[heights[0]];
  }

  /**
   * True when this job's format selection is the default constrained
   * selector (bestvideo[ext=mp4]+bestaudio[ext=m4a]/best) - the only
   * one the relaxed-format retry may replace. Explicit format picks,
   * quality caps (whose selector already falls back to /best) and
   * direct-URL jobs (no format selection at all) are never relaxed.
   */
  _usesDefaultFormat(job, dlUrl) {
    return !!job && job.kind === 'video' && !dlUrl
      && (!job.formatId || job.formatId === 'best') && !job.maxHeight;
  }

  /**
   * Round 24, N28: the pinned title + id, shared by the
   * --replace-in-metadata args below and by the run-folder
   * computation (resumeStateFiles must know which folder THIS
   * run writes into - see downloadYt). Returns { title, vid }
   * or null. The cap reserves the WORST-CASE variant tail on
   * every run - a 4-digit height plus ' [p]' is 8 chars -
   * instead of the tag the current run happens to wear: the old
   * cap shrank with the variant, so the same video's qualities
   * landed in differently-truncated folders ("Short Fil" vs
   * "Short Film"), orphaning old .part files and hiding old
   * complete files from the skip. A plain run's title is a few
   * chars shorter than strictly needed; every quality shares one
   * folder name. Returns null when nothing is safe to pin.
   * A bare stream URL pins too (r7c, #2/#27; r10, #1): yt-dlp
   * names a stream extraction "playlist", so without the pin
   * the outtmpl's title folder would be "playlist [playlist]".
   * Round 31 (6.1.44): the pin covers EVERY host now, not just
   * YouTube / direct / stream - the old host gate left any
   * other site unpinned, so a 240-char title rode the -o
   * template raw and the output path blew past Windows'
   * 260-char MAX_PATH (Streamable Adebayor: 484-char file
   * path, yt-dlp [Errno 22] on every attempt, 70 retries,
   * 0 bytes). The vid chain gains the URL slug as its last
   * resort, so a host with no dedicated extractor still pins.
   */
  _urlSlugId(url) {
    let seg = '';
    try {
      const parts = new URL(String(url || '')).pathname.split('/').filter(Boolean);
      seg = decodeURIComponent(parts[parts.length - 1] || '');
    } catch (_) { return ''; }
    seg = seg.replace(/\.[a-z0-9]{2,5}$/i, '');
    const clean = files.sanitizeFileName(seg).replace(/[^A-Za-z0-9_-]/g, '');
    return clean ? clean.slice(0, 32) : '';
  }

  _pinnedTitle(job, outDir, qualityVariant, dlUrl) {
    const isStreamUrl = /\.(m3u8|mpd)(\?|#|$)/i.test(job.url || '');
    let vid = (job.sourceId && String(job.sourceId)) || '';
    if (!vid) {
      vid = aparat.aparatHash(job.url)
        || reddit.redditVideoId(job.url)
        || this._youTubeIdFromUrl(job.url)
        || '';
    }
    if (!vid && (dlUrl || isStreamUrl)) vid = isStreamUrl ? 'stream' : 'aparat';
    // Round 31 (6.1.44): the slug is the LAST resort, after the
    // stream/dlUrl fallback above - a bare stream URL must keep
    // pinning as 'stream' (r10-item1), not as its URL slug.
    if (!vid) vid = this._urlSlugId(job.url) || '';
    const hasTitle = typeof job.title === 'string' && job.title.trim().length > 0;
    const pinTitle = hasTitle ? String(job.title) : ((dlUrl || isStreamUrl) ? 'video' : '');
    if (!vid || !pinTitle) return null;
    return { title: files.cappedPinTitle(pinTitle, String(outDir).length, String(vid).length), vid: String(vid) };
  }

  _pinTitleArgs(job, outDir, qualityVariant, dlUrl) {
    const pinned = this._pinnedTitle(job, outDir, qualityVariant, dlUrl);
    if (!pinned) return [];
    const safeTitle = pinned.title.replace(/\\/g, '\\\\');
    return ['--replace-in-metadata', 'title', '^.*$', safeTitle,
      '--replace-in-metadata', 'id', '^.*$', String(pinned.vid)];
  }

  /**
   * Build the yt-dlp argument list for a download job.
   * useAria: run the transfer through the bundled aria2c (multi-
   * connection) - only ever true on the direct route, because aria2c
   * has no SOCKS support and the tunnel is SOCKS5. Native runs get
   * --concurrent-fragments 12 instead, which speeds up DASH/HLS
   * fragment downloads on both routes.
   */
  _downloadArgs(job, proxy, useAria, dlUrl, client, relaxedFormat, preferFfmpegHls, forceOverwrite, skipThumbnail, qualityVariant, omitChunkSize, bridgeUrl) {
    const outDir = job.outDir || process.env.USERPROFILE;
    const isAudio = job.kind === 'audio';
    const isVideoOnly = job.kind === 'video' && !!job.videoOnly;
    // Round 29 (6.1.42): per-site impersonation (see impersonationForUrl).
    const imp = impersonationForUrl(job.url);
    const normMode = (m, legacyOff) => (m === 'disabled' || legacyOff ? 'disabled' : 'separate');
    const thumbMode = normMode(job.thumbMode, !job.thumbMode && job.embedThumb === false);
    const args = [
      '--no-warnings',
      '--newline',
      '--no-playlist',
      '--continue',
      // Round 22, N11: the flag is kept for the positional
      // parameter, but downloadYt never passes true anymore - a
      // re-download at a different quality lands as its own
      // tagged file instead of overwriting the one on disk.
      ...(forceOverwrite ? ['--force-overwrites'] : []),
      '--socket-timeout', String(socketTimeoutForUrl(job.url, 20)),
      // Cut resilience (v6.0.0): more in-engine chances before
      // the queue's own auto-retry has to step in - every retry
      // resumes the same .part / fragment set via --continue,
      // so a dropped connection costs seconds, not the file.
      '--retries', '5',
      '--fragment-retries', '10',
      '--extractor-retries', '3',
      // JS runtime (v6.1.3): see _commonArgs - without one, YouTube
      // extraction is deprecated and signature-deciphered formats
      // go missing.
      ...(this._jsRuntime ? ['--js-runtimes', this._jsRuntime] : []),
      ...(imp ? ['--impersonate', imp] : []),
      // Bigger read chunks for plain HTTP downloads (v6.0.0):
      // the 1 MB default request size leaves fast links idle
      // between requests; 10 MB keeps them fed. Fragmented
      // (HLS/DASH) downloads use --concurrent-fragments below.
      // Round 22, N8: omitted when the job has a .part to resume
      // - a chunked resume demands the server's Content-Range
      // end match the chunk end exactly, while an unchunked one
      // only needs the right start, so a resumed run takes the
      // shape likelier to pick up where it left off.
      // 6.1.47: also omitted for Pinterest / HLS (see
      // shouldOmitHttpChunkSize) - chunked reads corrupt
      // byte-range HLS fragments by appending each segment once
      // per retry.
      ...(omitChunkSize || shouldOmitHttpChunkSize(job, dlUrl) ? [] : ['--http-chunk-size', '10M']),
      '--merge-output-format', 'mp4',
      // Filename trim (v6.1.3): yt-dlp cuts the whole path-minus-
      // extension to this many characters, folder included - at
      // 110 a real title squeezed to a few characters ("Major L.m4a"
      // for a 54-char title in a deep verify dir). 200 keeps full
      // titles in any realistic download folder while staying well
      // under Windows' 260-char MAX_PATH.
      '--trim-filenames', '200',
      // One folder per content, always (r10, #1): a bare stream URL
      // used to take the flat template, so the file landed loose in
      // the job's folder - and its subtitles, whose own pass already
      // uses the title folder below, landed in a different folder
      // from the media. The flat form dated from before the
      // title/id pinning further down: yt-dlp names a stream
      // extraction "playlist", so the folder would have been
      // "playlist [playlist]". The pinning replaces title/id with
      // the job's real values first, so %(title)s [%(id)s] is the
      // content's own folder for streams exactly as for page URLs.
      // Round 14, item 2: a deliberate downgrade lands in a
      // distinct file tagged with the asked quality, in the same
      // folder - `Title [id] [144p].mp4` - so the better file
      // already there is never touched. Every other download
      // keeps the plain template (round 12: no quality tag in
      // the normal filename).
      // 6.1.48: an audio job's file carries an [audio] tag. A
      // muxed source (Pinterest's mp4 audio track, Instagram's
      // single file) downloads to the plain stem first and the
      // extract-audio postprocessor then deletes that source -
      // on the plain template that source IS the video file the
      // user already has, so taking the sound would eat the
      // video. The tag keeps the two files side by side.
      // 6.1.49: a video-only job's file carries a [video] tag
      // for the same reason - the silent picture must never
      // land on (or be mistaken for) the plain video file.
      '-o', path.join(outDir, '%(title)s [%(id)s]', qualityVariant
        ? `%(title)s [%(id)s] [${parseInt(qualityVariant, 10)}p].%(ext)s`
        : isAudio ? '%(title)s [%(id)s] [audio].%(ext)s'
        : isVideoOnly ? '%(title)s [%(id)s] [video].%(ext)s'
        : '%(title)s [%(id)s].%(ext)s'),
      ...(this.ffmpegDir() ? ['--ffmpeg-location', this.ffmpegDir()] : []),
      ...(proxy ? ['--proxy', proxy] : []),
      ...(job.rateLimitKb && job.rateLimitKb > 0 ? ['--limit-rate', `${job.rateLimitKb}K`] : []),
      ...(job.cookiesFile ? ['--cookies', String(job.cookiesFile)] : []),
      ...(job.cookiesBrowser ? ['--cookies-from-browser', String(job.cookiesBrowser)] : []),
    ];

    if (useAria) {
      args.push('--external-downloader', this.aria2Path(),
        '--external-downloader-args', 'aria2c:-x 16 -s 16 -k 1M --file-allocation=none --summary-interval=0 --connect-timeout=20 --timeout=60');
    } else {
      args.push('--concurrent-fragments', '16');
    }

    // HLS via ffmpeg (v6.1.3 fix, Pinterest video 2026-12-02):
    // some HLS streams report fragment byte-ranges off by one
    // (start = end + 1), so yt-dlp's native HLS downloader rejects
    // every fragment with "Conflicting range" and the merge ends
    // empty. ffmpeg fetches the stream without byte-range fragment
    // requests, so it is the retry downloader for that error only.
    args.push(...hlsDownloaderArgs(proxy, preferFfmpegHls));
    // 6.2.24: ffmpeg (live HLS, ffmpeg-HLS retry) must ride the
    // same route as yt-dlp - via the local HTTP->SOCKS bridge on
    // a tunnel route, never direct (see http-socks-bridge.js).
    if (!useAria) args.push(...ffmpegProxyArgs(proxy, bridgeUrl));

    // Bot-wall rotation (info/download): a non-default player client
    // for this attempt. Null/absent means yt-dlp's default client.
    if (client) {
      args.push('--extractor-args', `youtube:player_client=${client}`);
    }

    // The title/id pin (round 20 item 21, round 21 item 4,
    // round 22 N7): see _pinTitleArgs - the title rides the
    // output template twice (folder + file), and --trim-filenames
    // 200 cuts the whole path-minus-extension to 200 chars from
    // the END, so an unpinned long title eats the file's [id]
    // tail. The pin caps the title so folder + file + outDir
    // fit under the trim with the [id] intact (same rule as
    // contentFolderName: cut the title, never the identifier),
    // and collapses whitespace runs first - Aparat titles carry
    // double spaces, and the round-19 folder fix only covers
    // app-built names, not yt-dlp's template.
    args.push(...this._pinTitleArgs(job, outDir, qualityVariant, dlUrl));
    if (dlUrl && bilibiliVideoId(job.url)) {
      // Bilibili's CDN only serves the signed file to requests
      // carrying the site referer (6.2.29 live: bare generic
      // download died mid-file and every resume was refused).
      args.push('--add-header', 'Referer:https://www.bilibili.com/');
    }

    if (dlUrl) {
      // Resolved direct file (Aparat): the URL IS the file; no format
      // selection applies. Audio jobs still extract the audio track.
      if (isVideoOnly) {
        // 6.1.49: video-only (owner's order) - the picture
        // without the sound, on every popular platform. A
        // separate video stream when served, the muxed file
        // otherwise; the verifier strips any sound track the
        // landed file still carries (see _verifyYtOutput).
        const cap = parseInt(job.maxHeight, 10) || 0;
        args.push('-f', job.directManifest
          ? (cap ? `bestvideo[height<=${cap}]/best` : 'bestvideo/best')
          : 'best',
          '--remux-video', 'mp4', '--postprocessor-args', 'ffmpeg:-an');
      } else if (isAudio) {
        args.push('-f', job.directManifest ? 'bestaudio/best' : 'best',
          '--extract-audio', '--audio-format', 'm4a',
          '--audio-quality', '0', '-x');
      } else if (job.directManifest) {
        // A DASH manifest (Reddit): the URL is a ladder, not one
        // file - '-f best' would take the best video-only format
        // and drop the audio. Pick video+audio, capped at the
        // height the job names (quality pick or playlist cap).
        const pick = /^(?:reddit-mpd)-(\d+)$/.exec(String(job.formatId || ''));
        const cap = (pick && parseInt(pick[1], 10))
          || parseInt(job.maxHeight, 10) || 0;
        args.push('-f', cap
          ? `bestvideo[height<=${cap}]+bestaudio/best`
          : 'bestvideo+bestaudio/best');
      } else {
        args.push('-f', 'best');
      }
    } else if (job.kind === 'image') {
      args.push('-f', job.formatId && job.formatId !== 'best' ? String(job.formatId) : 'best');
    } else if (isAudio) {
      // Round 29 (6.1.42): Audius serves a single mp3 format (id
      // 0); the bestaudio selector resolves to nothing there
      // ("Requested format is not available" - probed live
      // 2026-12-11), so the default format IS the audio format.
      args.push('-f', isAudiusUrl(job.url) ? 'best' : 'bestaudio[ext=m4a]/bestaudio/best',
        '--extract-audio', '--audio-format', 'm4a',
        '--audio-quality', '0', '-x');
    } else if (isVideoOnly) {
      // 6.1.49: see the direct-file branch above. The height
      // cap is the playlist picker's; a detail-page job asks
      // for the best picture, like audio-only asks for the
      // best sound.
      const cap = parseInt(job.maxHeight, 10) || 0;
      args.push('-f', cap
        ? `bestvideo[height<=${cap}][ext=mp4]/bestvideo[height<=${cap}]/best[height<=${cap}]/best`
        : 'bestvideo[ext=mp4]/bestvideo/best',
        '--remux-video', 'mp4', '--postprocessor-args', 'ffmpeg:-an');
    } else if (job.formatId && job.formatId !== 'best') {
      // Round 26 (6.1.41): the trailing '/best' silently
      // downloaded the best quality whenever the picked
      // format id did not resolve at download time
      // (Dailymotion 288p 'hls-380' landed as 720p, 30.9 MB).
      // The fallback for an explicit pick is the height-
      // capped best, never bare best - a failed pick
      // degrades to the same height, never to best.
      const capH = parseInt(job.requestedHeight, 10) || parseInt(job.maxHeight, 10) || 0;
      const capSel = capH > 0
        ? `bestvideo[height<=${capH}]+bestaudio/best[height<=${capH}]`
        : 'bestvideo+bestaudio/best';
      args.push('-f', `${job.formatId}+bestaudio[ext=m4a]/${job.formatId}+bestaudio/${capSel}`);
    } else if (job.maxHeight) {
      const h = parseInt(job.maxHeight, 10);
      args.push('-f', `bestvideo[height<=${h}][ext=mp4][filesize>0]+bestaudio[ext=m4a]/bestvideo[height<=${h}][filesize>0]+bestaudio[ext=m4a]/bestvideo[height<=${h}][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=${h}]+bestaudio/best[height<=${h}]/best`);
    } else if (job.requestedHeight) {
      // Round 19, item 5 (hunt #5, critical): 'best' must
      // download what the picker showed, not the true best. When
      // the info fetch resolves with a degraded format list (top
      // height 360p on a 2160p video), the picker labels the job
      // "Best (360p)" and requestedHeight is 360 - but the
      // default selector below ignored it and downloaded the true
      // best (2160p av1, 732 MB) into a file tagged [360p],
      // with a 35.9 MB ceiling (28.7 x 1.25) that froze the row
      // at 99% for four minutes. Capping 'best' at the requested
      // height makes the download match its label and its tag;
      // for a complete info list the cap equals the true top
      // height, so a normal download is unchanged. The relaxed
      // retry form is capped the same way, or a retry would
      // silently download the true best again. Explicit format
      // picks and the playlist maxHeight cap above are unaffected.
      const h = parseInt(job.requestedHeight, 10);
      args.push('-f', relaxedFormat
        ? `bestvideo[height<=${h}]+bestaudio/best[height<=${h}]/best`
        : `bestvideo[height<=${h}][ext=mp4][filesize>0]+bestaudio[ext=m4a]/bestvideo[height<=${h}][filesize>0]+bestaudio[ext=m4a]/bestvideo[height<=${h}][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=${h}]+bestaudio/best[height<=${h}]/best`);
    } else {
      // Relaxed form (v6.1.3 fix, Pinterest video 2026-12-02): the
      // pinned mp4+m4a selector matches nothing on sites whose only
      // audio track is mp4 - the retry ladder re-runs with this.
      // 6.1.47: Pinterest takes the relaxed form on the FIRST run -
      // its only audio track is mp4, so the pinned selector was a
      // guaranteed "Requested format is not available" error before
      // every Pinterest video download could start.
      args.push('-f', (relaxedFormat || isPinterestUrl(job.url)) ? 'bestvideo+bestaudio/best' : 'bestvideo[ext=mp4][filesize>0]+bestaudio[ext=m4a]/bestvideo[filesize>0]+bestaudio[ext=m4a]/bestvideo[ext=mp4]+bestaudio[ext=m4a]/best');
    }

    // Round 13, item 2: --write-thumbnail deletes the existing
    // thumbnail and writes it again on EVERY run, even one that
    // skips the media ("has already been downloaded") - verified
    // against the vendored yt-dlp, run 2 rewrote the .webp while
    // the .mp4 kept its mtime. When the media is already on disk
    // and its sidecar thumbnail is already there too, the flag
    // is dropped, so a skipped re-download touches nothing.
    // A missing sidecar keeps the flag: the thumbnail is still
    // fetched, exactly as before.
    if (job.kind !== 'image' && thumbMode === 'separate' && !skipThumbnail) {
      args.push('--write-thumbnail');
    }
    args.push(dlUrl || job.url);
    return args;
  }

  /**
   * Parse one aria2c console readout line (the format yt-dlp passes
   * through verbatim when aria2c is the external downloader):
   *   [#2089b6 5.2MiB/20MiB(26%) CN:16 DL:1.4MiB ETA:10s]
   * Returns { downKb, totalKb, pct, speedKb, eta } or null.
   */
  _parseAriaLine(line) {
    const m = /\[#\w+\s+([\d.]+)\s*(B|KiB|MiB|GiB)\/([\d.]+)\s*(B|KiB|MiB|GiB)\((\d+)%\)\s+CN:\d+\s+DL:([\d.]+)\s*(B|KiB|MiB|GiB)(?:\s+ETA:(\S+))?\]/.exec(String(line || ''));
    if (!m) return null;
    const units = { B: 1 / 1024, KiB: 1, MiB: 1024, GiB: 1024 * 1024 };
    return {
      downKb: (parseFloat(m[1]) || 0) * units[m[2]],
      totalKb: (parseFloat(m[3]) || 0) * units[m[4]],
      pct: parseInt(m[5], 10) || 0,
      speedKb: (parseFloat(m[6]) || 0) * units[m[7]],
      eta: m[8] || '',
    };
  }

  /**
   * One queue item for a multi-part file set (v6.1.7, round 7,
   * item 12: a Google Play app is a base APK plus splits, and the
   * old per-file enqueue downloaded them as unrelated parallel
   * jobs). Parts download SEQUENTIALLY into one folder under this
   * job's id, with aggregate progress; a part failure ends the
   * bundle with an error (already-landed parts stay on disk).
   * Each part is a plain-file job (see _downloadFile), so
   * verification, resume and cancel work exactly as for a lone
   * file. Job shape: { id, kind: 'play-bundle', title, pkg,
   * outDir, subDir?, parts: [{ url, name, size?, sha256?, sha1?,
   * headers? }] }.
   */
  async downloadPlayBundle(job, proxy) {
    const parts = Array.isArray(job && job.parts) ? job.parts : [];
    const id = (job && job.id) || ('j' + Date.now() + Math.random().toString(36).slice(2, 6));
    if (this._jobs.has(id)) return id;
    const outDir = (job && job.outDir) || process.env.USERPROFILE;
    // One folder per app (r10, #1): a single-file app used to land
    // its file loose in the platform folder - the renderer only
    // names a folder for multi-part apps, and the queue pump never
    // passes subDir through anyway (it is not in the IPC payload),
    // so the subDir branch is dead for renderer jobs. The engine
    // defaults to the app's own "<title> [<pkg>]" folder, the same
    // name the renderer uses for multi-part apps, and skips the
    // nesting when outDir already ends in that folder (a
    // multi-part job, whose folder the renderer baked in).
    const bundleFolder = job && job.pkg
      ? (files.sanitizeFileName(`${job.title || job.pkg} [${job.pkg}]`) || job.pkg)
      : (job && job.title ? files.contentFolderName(job.title, '') : '');
    const folder = job && job.subDir ? path.join(outDir, String(job.subDir))
      : (bundleFolder && path.basename(outDir) !== bundleFolder ? path.join(outDir, bundleFolder) : outDir);
    if (!fs.existsSync(folder)) fs.mkdirSync(folder, { recursive: true });
    const ctl = this._newCtl(id);
    const send = (e) => this.emit('event', { id, ...e, url: (job && job.url) || (job && job.pkg) || '', title: job && job.title });
    let current = null;
    this._jobs.set(id, { kill: () => { if (current) this._killChild(current); } });
    const finish = (e) => { this._jobs.delete(id); this._ctls.delete(id); send(e); };
    // Split apps land as ONE .apks bundle (6.2.0, see
    // src/apks.js): base + splits packed for a split installer
    // (SAI / APKMirror Installer), loose parts removed. The
    // bundle name carries the version code, so a bundle already
    // on disk at full size is this exact app version - skip the
    // whole download instead of fetching parts that were packed
    // away last time.
    const plan = apks.planBundle(parts, job && job.pkg);
    const bundlePath = plan ? path.join(folder, plan.bundleName) : '';
    if (plan) {
      const wantBytes = plan.apkParts.reduce((a, p) => a + (Number(p && p.size) || 0), 0);
      try {
        const st = fs.statSync(bundlePath);
        if (st.isFile() && wantBytes > 0 && st.size >= wantBytes) {
          send({ type: 'start' });
          finish({
            type: 'done', skipped: true, title: job.title,
            dir: folder, file: bundlePath, size: st.size,
          });
          return id;
        }
      } catch (_) { /* no bundle yet: download the parts */ }
    }
    send({ type: 'start' });
    const total = parts.reduce((a, p) => a + (Number(p && p.size) || 0), 0);
    let doneBase = 0;
    // The file each part actually landed as. A part whose
    // canonical name already sits in the folder (an earlier
    // loose-parts download) lands as "name (2).apk" - packing
    // must read and remove THAT file, not the older namesake
    // (the 6.2.0 live probe packed the old parts and left the
    // fresh duplicates loose).
    const landed = new Array(parts.length).fill('');
    for (let i = 0; i < parts.length; i++) {
      if (ctl.canceled) { this._jobs.delete(id); this._ctls.delete(id); return id; }
      const part = parts[i] || {};
      const partJob = {
        id: id + '-p' + i,
        url: part.url, title: job.title, platform: 'play',
        kind: 'file', formatId: 'file',
        fileName: part.name, outDir: folder,
        headers: part.headers || null,
        sha256: part.sha256 || '', sha1: part.sha1 || '',
        expectedSize: part.size || 0,
      };
      const result = await new Promise((resolve) => {
        const onEv = (e) => {
          if (!e || e.id !== partJob.id) return;
          if (e.type === 'progress') {
            const down = doneBase + (Number(e.downloaded) || 0) * 1024;
            send({
              type: 'progress',
              pct: total > 0 ? Math.min(99, Math.round((down / total) * 100)) : 0,
              downloaded: Math.round(down / 1024),
              total: Math.round(total / 1024),
              speed: e.speed || 0, eta: e.eta || '',
            });
          } else if (e.type === 'done') {
            this.off('event', onEv);
            landed[i] = e.file ? path.join(folder, String(e.file)) : path.join(folder, part.name);
            resolve({ ok: true });
          }
          else if (e.type === 'error') { this.off('event', onEv); resolve({ ok: false, message: e.message || 'part download failed' }); }
        };
        this.on('event', onEv);
        this._downloadFile(partJob, proxy);
        current = this._jobs.get(partJob.id) || null;
      });
      current = null;
      if (!result.ok) {
        // A cancel already emitted 'canceled' for this id (see
        // cancel()) - stay silent instead of adding an error.
        if (ctl.canceled) { this._jobs.delete(id); this._ctls.delete(id); return id; }
        finish({ type: 'error', message: result.message }); return id;
      }
      doneBase += Number(part.size) || 0;
    }
    // Pack the APK parts into the single bundle file and remove
    // the loose parts. A packing failure must not fail a finished
    // download: the parts stay on disk exactly as before 6.2.0.
    if (plan) {
      send({
        type: 'progress', pct: 99,
        downloaded: Math.round(total / 1024), total: Math.round(total / 1024),
        speed: 0, eta: '',
      });
      try {
        const packed = await apks.writeApksBundle(
          plan.apkParts.map((p) => ({
            name: p.name,
            filePath: landed[parts.indexOf(p)] || path.join(folder, p.name),
          })),
          bundlePath,
          { isCanceled: () => ctl.canceled },
        );
        if (ctl.canceled) { this._jobs.delete(id); this._ctls.delete(id); return id; }
        for (const p of plan.apkParts) {
          const landedPath = landed[parts.indexOf(p)] || path.join(folder, p.name);
          try { fs.unlinkSync(landedPath); } catch (_) { /* a leftover part is harmless */ }
          // A canonical namesake from an earlier loose-parts
          // download is the same part (name + exact size) and the
          // bundle supersedes it: remove it too, so the folder
          // ends with the one bundle file the card promised.
          const canonical = path.join(folder, p.name);
          if (canonical !== landedPath && Number(p.size) > 0) {
            try {
              if (fs.statSync(canonical).size === Number(p.size)) fs.unlinkSync(canonical);
            } catch (_) { /* already gone */ }
          }
        }
        finish({
          type: 'done', title: job.title,
          dir: folder, file: bundlePath, size: packed.size,
        });
        return id;
      } catch (e) {
        if (ctl.canceled) { this._jobs.delete(id); this._ctls.delete(id); return id; }
        // fall through to the plain done below, parts intact
      }
    }
    finish({ type: 'done', title: job.title, dir: folder });
    return id;
  }

  async download(job, proxy) {
    // A Play bundle rides its own sequential downloader (see
    // downloadPlayBundle) instead of the single-media run below.
    if (job && job.kind === 'play-bundle') {
      // 6.2.3: a bundle downloads its parts sequentially and its
      // promise resolves only at the end, unlike every other kind
      // (run()/_downloadFile return the id at spawn). Returning
      // that promise made the renderer's pump await the whole
      // bundle, so downloads added beside a running bundle sat
      // queued until it finished. Spawn it like the other kinds:
      // return the id now; progress and the terminal event ride
      // the event channel as they already did.
      const id = (job && job.id) || ('j' + Date.now() + Math.random().toString(36).slice(2, 6));
      job.id = id;
      this.downloadPlayBundle(job, proxy).catch((e) => {
        this.emit('event', {
          id, type: 'error',
          message: String(e && e.message || e),
          url: (job && job.url) || (job && job.pkg) || '',
          title: job && job.title,
        });
      });
      return id;
    }
    // Same aggregator resolution as info(): a paste-and-go or
    // queue-restored job can carry the raw aggregator URL.
    if (job && job.url) {
      const resolved = streamschartsClipUrl(job.url) || bilibiliCanonicalUrl(job.url);
      if (resolved) job.url = resolved;
    }
    // Round 29 (6.1.42): a direct image URL misclassified as
    // video (see _videoShape: the single-format case) must run
    // as an image job - a PNG verified as video fails ffprobe
    // and the queue re-downloads and deletes it for ever
    // (valid-xhtml10, attempt 16). This also rescues jobs
    // restored from the old queue, whose kind is already
    // 'video' on disk.
    if (job && job.kind === 'video' && isDirectImageUrl(job.url)) job.kind = 'image';
    const outDir = job.outDir || process.env.USERPROFILE;
    if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });

    // Direct non-media files (.zip/.pdf/.apk/...) never reach yt-dlp.
    if (job.kind === 'file') return this._downloadFile(job, proxy);

    // Subtitle / thumbnail placement: 'separate' | 'disabled'. Embedding
    // was removed in v3.2 (owner's call: muxing subs or the thumbnail into
    // the media file proved unreliable) - subs and the thumbnail are
    // separate files next to the video. A legacy 'embedded' value, or the
    // old embed flags, therefore mean 'separate'.
    const normMode = (m, legacyOff) => (m === 'disabled' || legacyOff ? 'disabled' : 'separate');
    const subsMode = normMode(job.subsMode, !job.subsMode && job.embedSubs === false);
    // Subtitles are NOT part of the main run (v3.3): they are fetched as
    // their own step after the media lands (see the close handler). A
    // subtitle failure - classically YouTube's HTTP 429 on the captions
    // endpoint - used to fail the whole download with it.
    const subArgs = this._subArgs(job, subsMode);
    const thumbMode = normMode(job.thumbMode, !job.thumbMode && job.embedThumb === false);
    // Aparat: the stock extractor is broken ("Unable to extract
    // og:title"), so a download needs the direct-URL ladder from
    // Aparat's own JSON API. The renderer and the main process
    // usually attach it, but a job that reaches the engine
    // without it must not fall back to yt-dlp's broken
    // extractor - resolve it here, at the choke point, before
    // the run is built. A resolver failure falls through: the
    // run then reports the extractor error exactly as before
    // (v6.1.3 fix, 2026-12-02). Round 25, A2: the signed links
    // live ~5 h, so a map that is merely PRESENT is not enough
    // - a deferred / restored / retried job whose map expired
    // resolves again here, before the run is built, and the
    // .part resumes against the fresh link.
    if (aparat.isAparatUrl(job.url)
      && (!job.directMap || aparat.aparatDirectMapExpired(job.directMap))) {
      await this._refreshAparatDirectMap(job);
    }
    if (bilibiliVideoId(job.url)) {
      await this._refreshBilibiliDirectMap(job, proxy);
    }
    let dlUrl = this._directUrlFor(job);

    // Round 22, N11: ONE quality decision replaces the round-12
    // force-overwrite and the round-14 downgrade variant (and the
    // round-18 preserve move between them). When a file already
    // on disk probes at a DIFFERENT height than the job asked
    // for - higher OR lower - the run downloads the asked
    // quality as its own tagged file (`Title [id] [Np].mp4`) in
    // the same folder, and the file on disk is never touched:
    // the round-21 human test watched a 2160p download overwrite
    // the 1080p base in place because the upgrade path only knew
    // how to overwrite, and the preserve move that was supposed
    // to save it bailed whenever a variant of that quality
    // already existed. Same quality still skips (see the
    // shortcut below), and a probe that cannot run still
    // resolves 0, which keeps the old skip. Decided once per
    // job, before the first run - every retry reuses it.
    // Round 15, item 4: one shared probe feeds both checks
    // below, not two sequential ffprobe spawns of the same file.
    let preProbe = await this._existingMediaProbe(job, outDir).catch(() => null);
    const qualityVariant = await this._qualityVariantForDownload(job, outDir, preProbe).catch(() => 0);
    // Round 25, E3: a lying tag can occupy the variant run's own
    // destination (see _retitleLyingVariant) - move it aside under
    // its true height tag before anything below (thumbnail check,
    // resume snapshot, spawn) reads the destination. The shared
    // probe is updated when the occupant was the probed file.
    preProbe = await this._retitleLyingVariant(job, outDir, qualityVariant, preProbe, dlUrl).catch(() => preProbe);
    // Round 22, N11: the force-overwrite flag is gone - no run
    // ever overwrites the file on disk anymore. _downloadArgs
    // keeps its forceOverwrite parameter (positional call sites
    // in tests), but downloadYt always passes false.
    const forceOverwrite = false;
    // Round 13, item 2: a run that will skip the media must not
    // rewrite the thumbnail either. A fresh variant fetches its
    // own thumbnail, a repeat variant skips it too (round 15,
    // item 3).
    const skipThumbnail = await this._thumbnailAlreadyOnDisk(job, outDir, qualityVariant, preProbe).catch(() => false);

    // Round 22, N8: the resume-state snapshot. yt-dlp wipes a
    // .part file it cannot resume ("[download] Unable to resume"
    // - a tunnel egress that refuses byte ranges) and restarts
    // the download from byte 0; the round-21 human test watched
    // a 418 MB .part shrink to 10 MB on a retry. Before each
    // run, the job's existing .part/.ytdl files are copied aside
    // to .resume-bak siblings (same folder, names ending .part/
    // .ytdl, so every existing filter and library-hiding rule
    // already skips them). A run that reports resume-lost hands
    // the snapshot back before the next run and before any
    // terminal failure, so the next attempt resumes from the
    // old size instead of the wiped one; a run that lands the
    // file deletes the snapshots. Best-effort throughout: a
    // snapshot failure never blocks the download, and a file is
    // only restored when the current one is SMALLER than the
    // snapshot (progress made since is kept).
    const resumeVid = () => (job.sourceId && String(job.sourceId))
      || aparat.aparatHash(job.url)
      || reddit.redditVideoId(job.url)
      || this._youTubeIdFromUrl(job.url)
      || '';
    // Round 24, N28: the folder THIS run writes into. The
    // template folder is the pinned title (YouTube / direct /
    // stream jobs) or the raw title (everything else); either
    // way it is computable from the job, and it must exist on
    // disk already - a resume's parts were written there by the
    // previous run. When it cannot be computed or does not
    // exist, there is no resume state to show (a fresh run's
    // first progress line corrects the row within seconds) -
    // never fall back to the all-folders glob below.
    const runFolder = (() => {
      const vid = resumeVid();
      if (!vid || !job.title) return '';
      const pinned = this._pinnedTitle(job, outDir, qualityVariant, dlUrl);
      const title = pinned ? pinned.title : String(job.title).replace(/\s+/g, ' ').trim();
      if (!title) return '';
      const name = files.sanitizeFileName(`${title} [${vid}]`);
      if (!name) return '';
      const dir = path.join(outDir, name);
      try { return fs.existsSync(dir) && fs.statSync(dir).isDirectory() ? dir : ''; } catch (_) { return ''; }
    })();
    // Round 24, N28: resume state belongs to THIS run only - its
    // own folder, and its own variant tag (or the untagged stem
    // for a variant-0 run). The old glob counted every .part of
    // the video in every folder: 707 MB of orphans from older
    // title caps read as "674.6 MB resumed" (51-54% on a fresh
    // Mario 720p row) and masked the N17 stall behind a fake
    // percentage. A part of another quality in this same folder
    // is another run's resume state, not this one's.
    // Round 25, P2: an HLS/DASH fragment (`.part-FragN.part`) is
    // never resume state. yt-dlp's FragmentFD writes each fragment
    // as `<dest>.part-Frag<N>.part` and appends it to the assembled
    // `.part`; a dead attempt's fragments resume nothing, yet the old
    // filter counted them all - the pin-498 folder read as 24 files /
    // 19,365,288 B "resumed" (phantom retry percentage, 2x disk copy
    // into `.resume-bak`, retention lock on orphans). Only the
    // assembled `.part` (+ `.ytdl`) of this variant counts. The bare
    // `.part-FragN` shape is excluded too: it can never be an
    // assembled `.part`.
    const isFragmentPartName = (name) => /\.part-Frag\d+(\.part)?$/i.test(String(name || ''));
    const resumeStateFiles = () => {
      const vid = resumeVid();
      if (!vid || !runFolder) return [];
      const tag = qualityVariant > 0 ? `[${parseInt(qualityVariant, 10)}p]` : '';
      let names = [];
      try { names = fs.readdirSync(runFolder); } catch (_) { return []; }
      const files = [];
      for (const name of names) {
        if (/\.resume-bak\.(part|ytdl)$/i.test(name)) continue;
        if (isFragmentPartName(name)) continue;
        if (!/\.part$/i.test(name) && !/\.ytdl$/i.test(name)) continue;
        if (tag ? !name.includes(tag) : /\[\d+p\]/.test(name)) continue;
        files.push(path.join(runFolder, name));
      }
      return files;
    };
    // Round 27, P0-2: the run-folder media scan for the disk
    // ticker (see diskBytesKb below). Every file of THIS run's
    // folder whose name carries the video id [vid] - the final
    // file and its .part alike - except fragments, .ytdl state
    // files and .resume-bak backups. The Destination lines alone
    // cannot feed the ticker: in the ffmpeg-HLS retry the
    // Destination may arrive late (or name a path ffmpeg never
    // writes), and then partDests is empty (or stale) and the
    // ticker is blind for the whole silent phase. Deliberately
    // NO variant-tag filter here (unlike resumeStateFiles):
    // qualityVariant is 0 whenever the existing file already
    // matches the request - the common case - so a tag rule
    // would exclude exactly the files the retry writes. Growth
    // is detected off deltas, and the event caps at the last
    // known total, so a static file of another variant can only
    // inflate the shown bytes, never freeze the row.
    const runFolderMediaFiles = () => {
      const vid = resumeVid();
      if (!vid) return [];
      // 6.2.25: runFolder is computed once, before the spawn,
      // and only counts when it already exists - a fresh
      // download's folder is created BY the run, so the ticker
      // was blind for the whole first download of a video
      // (live: diskKb=0 grew=false while aria2c moved bytes,
      // the Destination path's Persian title mangled to spaces
      // in yt-dlp's console output). Discover the folder by
      // its [vid] tail on every tick instead; the id is ASCII
      // and survives any title mangling.
      let folders = runFolder ? [runFolder] : [];
      if (!folders.length) {
        try {
          folders = fs.readdirSync(outDir, { withFileTypes: true })
            .filter((e) => e.isDirectory() && e.name.includes(`[${vid}]`))
            .map((e) => path.join(outDir, e.name));
        } catch (_) { return []; }
      }
      const out = [];
      for (const folder of folders) {
      let names = [];
      try { names = fs.readdirSync(folder); } catch (_) { continue; }
      for (const name of names) {
        if (!name.includes(`[${vid}]`)) continue;
        if (/\.resume-bak\.(part|ytdl)$/i.test(name)) continue;
        if (isFragmentPartName(name)) continue;
        if (/\.ytdl$/i.test(name)) continue;
        out.push(path.join(folder, name));
      }
      }
      return out;
    };
    // The old all-folders glob, kept for ONE decision only: whether
    // the run has anything to resume at all (the --http-chunk-size
    // flag below). A chunked resume demands the server's
    // Content-Range end match the chunk end exactly, so any resumable
    // .part anywhere for this video keeps the run unchunked - the byte
    // count and the snapshot above still use the scoped list.
    const resumeStateFilesAny = () => {
      const vid = resumeVid();
      if (!vid) return [];
      const needle = `[${vid}]`;
      let entries = [];
      try { entries = fs.readdirSync(outDir, { withFileTypes: true }); } catch (_) { return []; }
      const files = [];
      for (const e of entries) {
        if (!e.isDirectory() || !e.name.includes(needle)) continue;
        const dir = path.join(outDir, e.name);
        let names = [];
        try { names = fs.readdirSync(dir); } catch (_) { continue; }
        for (const name of names) {
          if (/\.resume-bak\.(part|ytdl)$/i.test(name)) continue;
          if (isFragmentPartName(name)) continue;
          if (!/\.part$/i.test(name) && !/\.ytdl$/i.test(name)) continue;
          files.push(path.join(dir, name));
        }
      }
      return files;
    };
    const resumeBackupFor = (file) => file.replace(/(\.part|\.ytdl)$/i, '.resume-bak$1');
    const resumeSnapshot = new Map(); // file -> { backup, size }
    const snapshotResumeState = async () => {
      for (const file of resumeStateFiles()) {
        try {
          const st = fs.statSync(file);
          if (!st.isFile() || st.size === 0) continue;
          const prev = resumeSnapshot.get(file);
          if (prev && prev.size === st.size && fs.existsSync(prev.backup)) continue;
          const backup = resumeBackupFor(file);
          await fs.promises.copyFile(file, backup);
          resumeSnapshot.set(file, { backup, size: st.size });
        } catch (_) { /* best-effort: never block the download */ }
      }
    };
    const restoreResumeSnapshot = () => {
      for (const [file, s] of resumeSnapshot) {
        try {
          let cur = -1;
          try { cur = fs.statSync(file).size; } catch (_) { cur = -1; }
          if (cur < s.size && fs.existsSync(s.backup)) fs.copyFileSync(s.backup, file);
        } catch (_) { /* best-effort */ }
      }
    };
    const clearResumeSnapshot = () => {
      for (const s of resumeSnapshot.values()) {
        try { fs.rmSync(s.backup, { force: true }); } catch (_) { /* ignore */ }
      }
      resumeSnapshot.clear();
    };

    const id = job.id || `j${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
    // Never run the same job twice at once: the renderer's pump can be
    // re-entered while a spawn is in flight, and two yt-dlp processes on
    // one output file interleave their progress lines (the bar jumped
    // back and forth) and corrupt each other's .part files.
    // Round 19, item 14: the check used to cover _jobs only, but
    // _jobs is filled inside run() - after the async skip check
    // below - so two calls for one id both passed it. The marker
    // is set here, synchronously, and cleared when run() takes
    // the job over or when the skip shortcut returns instead.
    if (this._jobs.has(id) || this._startingJobs.has(id)) return id;
    this._startingJobs.add(id);
    const ctl = this._newCtl(id);

    const send = (e) => this.emit('event', { id, ...e, url: job.url, title: job.title });

    // Bot-wall rotation state for this download: the clients left
    // to try after the default attempt (empty when the job carries
    // account cookies or is not YouTube), and the client the current
    // run is using (also handed to the subtitle pass, which would
    // otherwise hit the same wall the rotation just bypassed).
    const rotClients = rotationClients(job.url, job);
    let clientIdx = -1;
    let activeClient = null;
    // The route this run is on (v6.1.3): starts on the caller's
    // route, flips to the tunnel proxy when the bot-wall ladder
    // below brings the tunnel up - the subtitle pass and any
    // re-run read it, so the whole job rides one route at a time.
    let routeProxy = proxy;
    // Whether the run is currently on the app's tunnel (its proxy is
    // the local SOCKS endpoint). A job may already start there when
    // the queue flipped the route before the download began.
    let routeIsTunnel = /^socks5h:\/\/127\.0\.0\.1:/i.test(proxy || '');
    // The route ladder below runs each route at most once per
    // job. A job that STARTS on the tunnel has already tried
    // that route, so tunnelTried starts true for it (v6.1.6:
    // without this the fresh draw was unreachable after the
    // system-proxy step moved the job off the tunnel - the old
    // code gated it on routeIsTunnel, which the move clears).
    let tunnelTried = routeIsTunnel;
    // ...and its fresh-connection retry at most once per job.
    let tunnelFreshTried = false;
    // The system-proxy step (v6.1.6, TikTok): at most once per job.
    let systemTried = false;
    // The alternate-egress step (round 25, Psiphon fallback): at
    // most once per job.
    let psiphonTried = false;
    // The country-exit step (6.2.0): at most once per job, and
    // always before the Psiphon step (owner's ladder order).
    let countryTried = false;
    // The relaxed-format retry (v6.1.3, Pinterest video): at most once per job.
    let formatRelaxed = false;
    // The ffmpeg-HLS retry (v6.1.3, Pinterest video): at most once
    // per job - a run that hit the HLS "Conflicting range" error
    // retries once with ffmpeg as the HLS downloader.
    let ffmpegHls = false;
    // Round 25, N25b: cross-attempt progress memory. A retry run
    // starts with fresh per-run state, but the ROW still wears the
    // dead attempt's last numbers until a new event arrives - and
    // the ffmpeg-HLS retry prints no progress lines at all, so the
    // row froze at 8% / 3.1 MB / 36.7 MB for 16.4 s on pin 498.
    // lastTotalKb is the last stabilized total any run showed (the
    // disk ticker's denominator, and the retry reset's total);
    // anyProgressSent says a row already has numbers to reset;
    // attemptCount numbers the runs (0 = first).
    // Round 28, N25b hold: lastShownPct / lastShownDownKb are the
    // row's last shown numbers, across attempts. The ffmpeg-HLS
    // retry reset holds these (phase 'ffmpeg') instead of zeroing
    // the row: the video bytes are already on disk and the retry
    // reuses them, so 0% was a lie the user watched for ~11 s
    // while .part stayed flat (r28 probe: disk grew 786 KB in
    // 11.3 s at 0%). noteShown records every progress send below
    // (resume, ticker, pushProgress) so the reset always holds the
    // freshest numbers.
    let lastShownPct = 0;
    let lastShownDownKb = 0;
    const noteShown = (pct, downKb) => { lastShownPct = pct; lastShownDownKb = downKb; };
    // Round 28, N25b: ffmpeg remux clock (see the stderr handler):
    // ffmpegDurationSec is the longest input Duration seen, and
    // ffmpegLastTimeSec the latest time= frame clock. The retry's
    // row walks from ffmpegHoldPct (the held pct at the retry
    // start) to 99% as time advances over the duration.
    let ffmpegDurationSec = 0;
    let ffmpegLastTimeSec = -1;
    let ffmpegLastSentPct = -1;
    let ffmpegHoldPct = 0;
    // Round 28, N25b: ffmpeg input-opening milestones (see the
    // stderr handler) - the [in#N] indices ffmpeg has already
    // opened in this retry, so each input steps the row once.
    let ffmpegOpenedInputs = new Set();
    let attemptCount = 0;
    // 6.1.41: whether any run of this job already moved media
    // bytes (VK 144p: the first attempt downloaded the file, a
    // retry fired, and the second attempt found the file and
    // reported 'skipped' - the row read "already downloaded"
    // for a file this job itself had just fetched). Spans every
    // run of this job, like sawWall - never reset inside run().
    // The done event's skipped flag is gated on it below.
    let jobMovedMedia = false;
    // 6.2.25: seed the ticker's denominator from the promised
    // total when the renderer knew it, so a silent phase (aria2c
    // readout buffering) still moves the row off disk bytes
    // instead of waiting for the first progress line to name a
    // total. 0 stays 0 - no invented denominator.
    let lastTotalKb = (job && job.expectedTotal ? Number(job.expectedTotal) / 1024 : 0)
      || (job && job.sizeCap ? Number(job.sizeCap) / 1024 : 0) || 0;
    let anyProgressSent = false;
    // Mid-download wall memory (v6.1.3 fix, run C): YouTube walls
    // the egress IP mid-download - the run already saw the wall
    // ("Sign in to confirm you're not a bot", media 403s, reloads)
    // before its final line became the mask "Requested format is
    // not available". The ladder must remember the wall, not just
    // read the last line: a genuinely-gone video fails with the
    // same final line but never shows a wall, so the two stay
    // distinguishable. Spans every run of this job (rotation,
    // aria retry, tunnel retry) - never reset inside run().
    let sawWall = false;
    // Round 25: whether any run of this job saw an egress refusal
    // (see isEgressRejection) - the only signal that earns the
    // alternate-egress step. Spans every run of this job, like
    // sawWall: the final line alone may be its mask.
    let sawEgressRejection = false;
    // HLS range-conflict memory (v6.1.3 fix, run C): some HLS
    // streams report fragment byte-ranges off by one, so the native
    // downloader rejects every fragment ("Conflicting range") and
    // the merge ends empty. Spans every run of this job, like
    // sawWall - the final line alone may be its mask ("The
    // downloaded file is empty").
    let sawRangeConflict = false;
    // Round 22, N8: yt-dlp refused the byte range and restarted
    // the .part from 0 ("[download] Unable to resume"). Spans
    // every run of this job, like sawWall - the next run restores
    // the resume snapshot first (see run()), and a terminal
    // failure restores it too, so the .part the next attempt
    // resumes from is the pre-wipe one.
    let sawResumeLost = false;

    // One subtitle-only pass: same output template, same route and
    // account options as the main run, media skipped.
    // v5.0.4 (team review F3): the pass is TRACKED - registered in
    // _subJobs so cancel()/killAll() can reach it, bounded by a
    // 120 s timeout, and its stdout is drained (an undrained pipe
    // blocks the child mid-write at 64 KB). Before this the pass
    // could hang forever: the job sat in "merging", its queue slot
    // leaked, cancel was a no-op, and the child survived app quit.
    const fetchSubsOnce = () => new Promise((resolve) => {
      const sArgs = [
        '--no-warnings', '--skip-download', '--no-playlist',
        '--socket-timeout', '20', '--trim-filenames', '200', // same trim as the main run - the subtitle name must match the video name
        ...(this._jsRuntime ? ['--js-runtimes', this._jsRuntime] : []),
        ...(impersonationForUrl(job.url) ? ['--impersonate', impersonationForUrl(job.url)] : []),
        // Round 22, N7: the same title/id pin as the media run,
        // so the subtitles land in the media's own folder even
        // for a long title - the pass used to be unpinned, and
        // its folder could differ from the media folder.
        ...this._pinTitleArgs(job, outDir, 0, dlUrl),
        '-o', path.join(outDir, '%(title)s [%(id)s]', '%(title)s [%(id)s].%(ext)s'),
        ...(routeProxy ? ['--proxy', routeProxy] : []),
        ...(job.cookiesFile ? ['--cookies', String(job.cookiesFile)] : []),
        ...(job.cookiesBrowser ? ['--cookies-from-browser', String(job.cookiesBrowser)] : []),
        ...(activeClient ? ['--extractor-args', `youtube:player_client=${activeClient}`] : []),
        ...subArgs,
        job.url,
      ];
      let errText = '';
      let sChild;
      try { sChild = spawn(this.binPath(), sArgs, { windowsHide: true, env: this._spawnEnv(routeProxy) }); } catch (_) {
        resolve({ ok: false, rateLimited: false });
        return;
      }
      this._subJobs.set(id, sChild);
      let doneOnce = false;
      const finish = (r) => {
        if (doneOnce) return;
        doneOnce = true;
        clearTimeout(killTimer);
        if (this._subJobs.get(id) === sChild) this._subJobs.delete(id);
        resolve(r);
      };
      const killTimer = setTimeout(() => {
        this._killChild(sChild);
        finish({ ok: false, rateLimited: false });
      }, 120000);
      if (sChild.stdout) sChild.stdout.on('data', () => { /* drain */ });
      if (sChild.stderr) sChild.stderr.on('data', (c) => { errText += decodeConsoleText(c); });
      sChild.on('error', () => finish({ ok: false, rateLimited: false }));
      sChild.on('close', (c) => finish({
        ok: c === 0,
        rateLimited: /429|Too Many Requests/i.test(errText),
      }));
    });

    send({ type: 'start', routeIsTunnel });

    // Round 16, item 2: the full shortcut for a skipped row -
    // the file is already on disk at the asked quality, so no
    // yt-dlp spawn at all. Video only: _existingMediaProbe
    // only covers video. The on-disk file is verified with the
    // same checks as a finished run (_verifyYtOutput); a
    // rejected verdict falls through to the old path (the
    // verifier deletes a corrupt already-file, so the run below
    // re-downloads it) - unless the file is the product of a
    // fresh download that already failed verification once
    // (round 25, E2: _verifyFailedFresh), in which case the
    // verifier keeps the file and the row fails at once
    // instead of burning another full download per cycle.
    // The subtitle step runs only when its .srt is missing.
    if (job.kind === 'video' && preProbe && qualityVariant === 0
      && (thumbMode !== 'separate' || skipThumbnail)) {
      const existing = preProbe.existing;
      const verdict = await this._verifyYtOutput({
        job, outDir, alreadyPath: existing, sawAlready: true,
        lastDest: existing, parts: [], partDests: [],
        preserveAlready: this._verifyFailedFresh.has(id),
      }).catch(() => ({ ok: false }));
      if (verdict.ok) {
        // Round 25, E2: the on-disk file passed after an
        // earlier fresh download failed it - the job is done
        // and the repeat marker is spent.
        this._verifyFailedFresh.delete(id);
        // Round 20, item 2: the skipped row shows the file that
        // is actually on disk, not the last progress estimate.
        const doneEv = { type: 'done', title: job.title, dir: path.dirname(existing), skipped: true, size: verdict.size || 0 };
        // Round 23, N26: the file is verified complete on disk,
        // so a stale .resume-bak from an earlier run of this
        // (untagged, variant 0) job goes too.
        this._clearResumeBackups(outDir, resumeVid(), 0);
        const stem = path.basename(existing).replace(/\.[^.]+$/, '');
        // Round 25, E1: the subtitle pass writes the plain stem
        // (its -o template has no variant tag), so a tagged
        // variant's .srt is 'Title [id].en.srt' - check both.
        const plainStem = stem.replace(/ \[\d+p\]$/, '');
        const srtMissing = subArgs.length > 0 && job.subLang
          && !fs.existsSync(path.join(path.dirname(existing), `${stem}.${job.subLang}.srt`))
          && !fs.existsSync(path.join(path.dirname(existing), `${plainStem}.${job.subLang}.srt`));
        if (srtMissing) {
          send({ type: 'merging', message: 'subtitles' });
          let r = await fetchSubsOnce();
          if (!r.ok && r.rateLimited && !ctl.canceled) {
            await new Promise((res) => setTimeout(res, 8000));
            if (!ctl.canceled) r = await fetchSubsOnce();
          }
          this._ctls.delete(id);
          this._startingJobs.delete(id);
          if (ctl.canceled) return id;
          if (!r.ok) send({ type: 'warning', message: 'subtitles-failed' });
          send(doneEv);
          return id;
        }
        this._ctls.delete(id);
        this._startingJobs.delete(id);
        if (ctl.canceled) return id;
        send(doneEv);
        return id;
      }
      if (/repeated verification failure/.test(String(verdict.message || ''))) {
        // Round 25, E2: this file is the product of a fresh
        // download that already failed verification once - the
        // verifier kept it on disk (preserveAlready) and marked
        // the verdict, so there is nothing to re-download: the
        // same file would fail the same check again. Fail the
        // row at once instead of falling through to a run that
        // burns another full download per cycle. The marker in
        // the message makes the queue treat it as a hard
        // failure (see HARD_FAILURE in queue.js).
        this._verifyFailedFresh.delete(id);
        this._ctls.delete(id);
        this._startingJobs.delete(id);
        if (ctl.canceled) return id;
        send({ type: 'error', message: verdict.message });
        return id;
      }
    }

    // Round 20, item 13 follow-up: the image twin of the video
    // shortcut above - a pin's cover picture already on disk at
    // the plain name skips without spawning yt-dlp at all (the
    // old code re-downloaded it on every re-run: same bytes,
    // fresh mtime). No subtitle step for pictures.
    if (job.kind === 'image') {
      const existingImg = this._findExistingImage(outDir, job);
      if (existingImg) {
        this._ctls.delete(id);
        this._startingJobs.delete(id);
        if (ctl.canceled) return id;
        let imgSize = 0;
        try { imgSize = fs.statSync(existingImg).size; } catch (_) { /* size stays 0 */ }
        send({ type: 'done', title: job.title, dir: path.dirname(existingImg), skipped: true, size: imgSize });
        return id;
      }
    }

    // aria2c acceleration applies on the direct route only (aria2c has
    // no SOCKS support). If an aria2c run fails, the job retries once
    // with the native downloader before it may error out.
    let ariaRetried = false;
    // Round 25, A2: the signed Aparat link was refreshed once
    // mid-download (see the close handler) - a second 403 on a
    // fresh link is not expiry, so it falls through to the
    // normal ladder instead of refreshing forever.
    let aparatRefreshed = false;
    // The HLS fragment recovery (v6.1.4, PIN1): at most once per job.
    let hlsRecovered = false;
    const run = async (useAria, client) => {
      // Round 19, item 14: this run owns the job from here - the
      // _jobs entry below is the guard from now on.
      this._startingJobs.delete(id);
      // Round 25, N25b: which run of the job this is (0 = first).
      const isRetryAttempt = attemptCount > 0;
      attemptCount += 1;
      activeClient = client || null;
      // Round 22, N8: a previous run may have wiped the .part
      // (resume-lost) - hand the snapshot back before this run
      // spawns, then re-snapshot the (restored) state. The
      // snapshot is awaited: a spawn that races the copy could
      // wipe the file before it is backed up. The chunk-size
      // flag follows the same check: a run with a .part to resume
      // drops --http-chunk-size, whose exact chunk-end demand a
      // range-refusing server can never meet.
      if (sawResumeLost) restoreResumeSnapshot();
      await snapshotResumeState();
      // Round 23, N17/N21: report the exact .part files this
      // run resumes from (plus their .resume-bak siblings) so
      // the renderer can keep them by path, not by video id -
      // and, when a total is known, show the resumed bytes at
      // once instead of "0% | / 1.29 GB" while extraction runs
      // silently (the hunt watched 219 MB sit on disk behind a
      // 0% row for 150 s). The total is the button-promised one
      // (expectedTotal) or the size cap; without either, no
      // initial event - an invented total would be worse than 0%.
      try {
        const resumeFiles = resumeStateFiles();
        const resumeBaks = resumeFiles.map((f) => resumeBackupFor(f))
          .filter((b) => { try { return fs.existsSync(b); } catch (_) { return false; } });
        if (resumeFiles.length || resumeBaks.length) send({ type: 'parts', paths: [...resumeFiles, ...resumeBaks] });
        if (resumeFiles.length) {
          const resumedKb = resumeFiles.reduce((s, f) => {
            try { return s + fs.statSync(f).size / 1024; } catch (_) { return s; }
          }, 0);
          const totalKb = (job.expectedTotal ? Number(job.expectedTotal) / 1024 : 0)
            || (job.sizeCap ? Number(job.sizeCap) / 1024 : 0);
          if (resumedKb > 0 && totalKb > resumedKb) {
            noteShown(Math.min(99, (resumedKb / totalKb) * 100), resumedKb);
            send({ type: 'progress', pct: Math.min(99, (resumedKb / totalKb) * 100), downloaded: resumedKb, total: totalKb, speed: 0, eta: '' });
          }
        }
      } catch (_) { /* best-effort: never block the spawn */ }
      // Round 27, P0-2: the ticker's silence clock and dedup
      // state. Declared up here, before the ffmpeg reset below -
      // the reset re-arms them, and a `let` declared below the
      // reset would throw a TDZ error when the reset assigns it.
      let lastSentBucket = -1;
      let lastSentDownKb = 0; // 6.2.12: bytes of the last sent event
      let lastSentTot = 0;
      let lastSentAt = Date.now();
      // Round 28, N25b: when the row last actually ADVANCED (pct or
      // downloaded rose) - the disk ticker's gate. Re-printed HLS
      // lines with new speed/total but the same pct refresh
      // lastSentAt without moving the row, so a send-silence gate
      // starves the ticker (pin 498 froze 18 s at 23%).
      let lastRowAdvanceAt = Date.now();
      // Round 25, N25b: the ffmpeg-HLS retry downloads silently
      // (no progress lines) - without this the row wears the dead
      // attempt's last numbers (pin 498: 8% / 3.1 MB / 36.7 MB)
      // for the whole retry. Round 28: hold the last shown numbers
      // instead of zeroing - the video bytes are already on disk
      // and the retry reuses them, so 0% was a lie the user watched
      // for ~11 s while .part stayed flat (r28 probe). The disk
      // ticker below keeps it moving off real bytes once they pass
      // the held numbers. Native retries keep their resume display
      // above (their .part state is real resume state; the ffmpeg
      // retry rewrites from scratch, so its orphans are not).
      if (ffmpegHls && isRetryAttempt && anyProgressSent && lastTotalKb > 0) {
        send({ type: 'progress', pct: lastShownPct, downloaded: lastShownDownKb, total: lastTotalKb, speed: 0, eta: '', rescaled: true, phase: 'ffmpeg' });
        ffmpegDurationSec = 0;
        ffmpegLastTimeSec = -1;
        ffmpegLastSentPct = -1;
        ffmpegHoldPct = lastShownPct;
        ffmpegOpenedInputs.clear();
        // Round 27, P0-2: re-arm the ticker's silence clock and
        // dedup state from the reset, not from the run start - the
        // row was just refreshed by this event, so the 5 s silence
        // window and the bucket/total dedup measure from here.
        lastSentAt = Date.now();
        lastSentTot = 0;
        lastSentBucket = -1;
        lastSentDownKb = 0;
      }
      // 6.2.24: one HTTP->SOCKS bridge per run on a SOCKS route,
      // so the ffmpeg yt-dlp spawns for live HLS rides the tunnel
      // instead of leaving direct. Closed with the child.
      let bridge = null;
      try { bridge = await startHttpSocksBridge(routeProxy); } catch (_) { bridge = null; }
      const args = this._downloadArgs(job, routeProxy, useAria, dlUrl, activeClient, formatRelaxed, ffmpegHls, forceOverwrite, skipThumbnail, qualityVariant, resumeStateFilesAny().length > 0, bridge ? bridge.url : '');
      const child = spawn(this.binPath(), args, { windowsHide: true, env: this._spawnEnv(routeProxy) });
      if (bridge) {
        child.once('exit', () => bridge.close());
        child.once('error', () => bridge.close());
      }
      this._jobs.set(id, child);
      let settled = false;
      // Stall watchdog measures PROGRESS, not output: yt-dlp retry warnings
      // on stderr used to reset the old activity timer forever, so a job on
      // a dead route sat at 0% indefinitely and held its queue slot.
      // v5.0.4 (team review F4): two healthy phases emit no parsable
      // progress lines and were killed as "stalled" - extraction before
      // the first progress line (its real work shows on stdout, so any
      // stdout activity refreshes the timer; stderr deliberately does
      // not) and post-processing (a long merge / audio re-encode runs
      // minutes after its single log line, so that phase gets a
      // 10-minute budget instead of 3).
      // Round 24, N17: the round-23 watchdog (90 s, 15 s checks)
      // NEVER fired on the live PC - Mario 720p sat 150 s on a dead
      // direct route with the .part locked and the row frozen at
      // 54%. The timer measured chunk arrival, and yt-dlp keeps
      // printing the SAME progress line (and retry lines) while the
      // bytes stand still, so every chunk refreshed it forever.
      // The watchdog now measures a CHANGE in the progress values
      // (downloaded bytes, total) - a re-printed line is not
      // progress. Only the pre-progress extraction phase still
      // counts stdout activity (F4), and a merge still refreshes
      // with its 10-minute budget.
      let lastRealProgress = Date.now();
      let lastRealDown = -1;
      let lastRealTot = -1;
      // Round 23, N17: the budget was 180 s with a 30 s check
      // interval - a dead direct route sat silent for 150 s on
      // the hunt (the .part locked at 219,380,000 B in all 31
      // samples) while the row still read 0%. A stuck download
      // must now fail visibly after 90 s of no progress, checked
      // every 15 s, so the queue's retry can take over instead
      // of silence. The message is the one the queue treats as
      // retryable (not a soft wall and not a hard failure), so
      // the row is requeued with backoff rather than failed.
      let stallBudget = 90000;
      const hangWatch = setInterval(() => {
        if (ctl.canceled) { clearInterval(hangWatch); clearDiskWatch(); return; }
        if (Date.now() - lastRealProgress > stallBudget) {
          clearInterval(hangWatch);
          clearDiskWatch();
          this._jobs.delete(id);
          this._ctls.delete(id);
          settled = true;
          // Round 20, item 6 follow-up: taskkill is a Windows-only
          // binary, and a spawn of a missing binary does NOT throw -
          // it emits an async 'error' event with no listener, which
          // crashes the whole process with an unhandled 'error'.
          // The VM suite caught it: cancelling a download on Linux
          // killed the test process outright. Tree-kill only on
          // Windows (where taskkill always exists, and the
          // PyInstaller bootloader needs it); everywhere else a
          // plain SIGTERM reaches the real child.
          if (process.platform === 'win32') {
            const { spawn: sp } = require('child_process');
            try {
              const tk = sp('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
              tk.on('error', () => { try { child.kill('SIGTERM'); } catch (_) {} });
            } catch (_) { child.kill('SIGTERM'); }
          } else {
            child.kill('SIGTERM');
          }
          send({ type: 'error', message: 'download stalled (no progress for 90 s) - tunnel reconnecting' });
        }
      }, 15000);
      child.once('exit', () => clearInterval(hangWatch));
      // Round 25, N25b: the ffmpeg-HLS retry prints no progress
      // lines at all (ffmpeg downloads silently) - the row froze
      // at the dead attempt's last values for 16.4 s on pin 498
      // while the file grew on disk. A disk ticker keeps the row
      // alive through any silent phase: every 3 s, when no
      // progress event has gone out for 5 s, it sums the bytes
      // actually on disk for this run's Destination files (the
      // file itself, plus its .part sibling - the assembled .part
      // stays 0 bytes during native HLS, the fragments live in
      // .part-FragN.part files until assembly, so those are
      // deliberately NOT counted: a retry orphans them, and
      // counting them would resurrect the dead attempt's bytes).
      // Growth refreshes the watchdog (a long silent ffmpeg phase
      // is not a stall) and emits a progress event off the disk
      // truth, capped at the last known total. Quiet while lines
      // flow; cleared with the watchdog.
      let diskWatch = null;
      const clearDiskWatch = () => { if (diskWatch) { clearInterval(diskWatch); diskWatch = null; } };
      child.once('exit', () => clearDiskWatch());
      let prevDiskKb = -1;
      let prevDiskAt = 0;
      let tickerSent = false;
      // Round 28, N25b: the ticker's baseline - the disk size and
      // the shown numbers as of the row's last advance. Only bytes
      // arriving AFTER that advance count toward the climb (see
      // the delta below); the folder total carries stale bytes
      // from dead attempts, so an absolute diskKb/tot would jump
      // the row to 99% at the first fire.
      let tickBaseDiskKb = -1;
      let tickBaseDownKb = 0;
      let tickBasePct = 0;
      // Round 27, P0-2: the watch-set counts of the last ticker
      // evaluation, for the diagnostic log line below.
      let lastDiskDestCount = 0;
      let lastDiskFolderCount = 0;
      let lastDiskFragCount = 0;
      let lastDiskDiagKey = '';
      const diskBytesKb = () => {
        const seen = new Set();
        let sum = 0;
        const addFile = (p) => {
          if (!p || seen.has(p)) return;
          seen.add(p);
          try { const st = fs.statSync(p); if (st.isFile()) sum += st.size / 1024; } catch (_) { /* missing */ }
        };
        for (const d of partDests) { if (!d) continue; addFile(d); addFile(`${d}.part`); }
        // Round 28, N25b: HLS fragment files of this run's parts -
        // the ffmpeg-HLS retry downloads its 24 fragments as
        // `<dest>.part-Frag<N>.part` and only muxes them into the
        // .part at the end, so the .part (and the folder scan, which
        // excludes fragments) stays flat for the whole fragment
        // download while the row sits at the held pct (pin 498:
        // diskKb flat at 72,170 KB for 8 s, row frozen at 44.6%).
        // Fragments ARE real downloaded bytes for the ticker's
        // progress signal (the round-25 P2 exclusion is about
        // RESUME state, not progress). Scoped to this run's
        // partDests so stale fragments of other variants never
        // count.
        let fragAdded = 0;
        for (const d of partDests) {
          if (!d) continue;
          try {
            const dir = path.dirname(d);
            const base = path.basename(d);
            for (const name of fs.readdirSync(dir)) {
              if (name.startsWith(`${base}.part-Frag`) && /\.part$/i.test(name)) {
                const before = seen.size;
                addFile(path.join(dir, name));
                if (seen.size > before) fragAdded += 1;
              }
            }
          } catch (_) { /* best-effort */ }
        }
        lastDiskFragCount = fragAdded;
        try { for (const f of resumeStateFiles()) addFile(f); } catch (_) { /* best-effort */ }
        // Round 27, P0-2: the run-folder scan - a Destination line
        // may arrive late or name a path ffmpeg never writes, and
        // then the two sources above are empty (or stale) and the
        // ticker is blind for the whole silent phase. The scan
        // counts this run's variant files in its own folder; the
        // `seen` set keeps the union exact (no double count).
        let folderAdded = 0;
        try {
          for (const f of runFolderMediaFiles()) {
            const before = seen.size;
            addFile(f);
            if (seen.size > before) folderAdded += 1;
          }
        } catch (_) { /* best-effort */ }
        lastDiskDestCount = partDests.filter(Boolean).length;
        lastDiskFolderCount = folderAdded;
        return sum;
      };
      diskWatch = setInterval(() => {
        if (settled || ctl.canceled) { clearDiskWatch(); return; }
        if (child.exitCode !== null && child.exitCode !== undefined) { clearDiskWatch(); return; }
        const now = Date.now();
        const diskKb = diskBytesKb();
        const prevKb = prevDiskKb;
        if (prevDiskKb < 0) { prevDiskKb = diskKb; prevDiskAt = now; tickBaseDiskKb = diskKb; tickBaseDownKb = lastShownDownKb; tickBasePct = lastShownPct; return; }
        const grew = diskKb > prevDiskKb;
        const speedKb = grew && now > prevDiskAt ? (diskKb - prevDiskKb) / ((now - prevDiskAt) / 1000) : 0;
        prevDiskKb = diskKb; prevDiskAt = now;
        // Round 27, P0-2: diagnostic - during a silent phase (no
        // progress event for 5 s) log the watch set when it
        // changes, so a blind ticker can be told apart live: an
        // empty partDests with a growing run-folder file means the
        // Destination arrived late; a non-empty partDests with a
        // flat diskKb means it named a path ffmpeg never writes.
        // Gated on silence and on change, so a normal download
        // never sees it and a long stall logs one line, not one
        // per tick.
        if (now - lastSentAt >= 5000) {
          const diagKey = `${lastDiskDestCount}:${lastDiskFolderCount}:${lastDiskFragCount}:${Math.round(diskKb)}`;
          if (diagKey !== lastDiskDiagKey) {
            lastDiskDiagKey = diagKey;
            send({ type: 'log', message: `disk ticker: partDests=${lastDiskDestCount} runFolderFiles=${lastDiskFolderCount} frags=${lastDiskFragCount} diskKb=${Math.round(diskKb)} grew=${grew}` });
          }
        }
        // Round 28, N25b: the gate is the ROW's stall, not the
        // send silence - yt-dlp re-prints the same HLS progress
        // line (new speed/total, same pct) for seconds while the
        // video leg grows, and each re-print refreshed lastSentAt
        // so the ticker never fired (pin 498 froze 18 s at 23%
        // while .part grew 17.9 -> 19.36 MB). lastRowAdvanceAt
        // moves only when a send actually lifts the row.
        if (now - lastRowAdvanceAt < 5000) return;
        // Round 28, N25b: re-anchor the baseline whenever the row
        // moved since the last tick - the baseline is the disk size
        // as of the PREVIOUS tick, so only bytes arriving after the
        // row's last advance count toward the climb. The folder
        // total carries stale bytes from dead attempts (pin 498:
        // 72,170 KB of old parts), so an absolute diskKb/tot would
        // jump the row to 99% at the first fire; the delta keeps it
        // honest (and never double-counts bytes the lines already
        // reported, because the baseline re-anchors on every
        // advance).
        if (lastShownPct > tickBasePct || lastShownDownKb > tickBaseDownKb) {
          tickBaseDiskKb = prevKb;
          tickBaseDownKb = lastShownDownKb;
          tickBasePct = lastShownPct;
        }
        const deltaKb = Math.max(0, diskKb - tickBaseDiskKb);
        if (deltaKb <= 0) return;
        // Disk growth is real progress even when yt-dlp is silent.
        lastRealProgress = now;
        const tot = lastTotalKb;
        if (!tot) return;
        const down = Math.min(tickBaseDownKb + deltaKb, tot);
        const pct = Math.min(99, (down / tot) * 100);
        // Round 28: never move the row backwards - the ffmpeg retry
        // holds the last shown numbers (see the reset above) and the
        // disk sum starts below them while the retry reuses the
        // .part bytes; a ticker fire here would drop the bar.
        if (pct <= lastShownPct && down <= lastShownDownKb) return;
        const bucket = Math.floor(pct * 10);
        if (tickerSent && bucket === lastSentBucket && Math.abs(tot - lastSentTot) <= Math.max(1, lastSentTot * 0.02)) return;
        lastSentBucket = bucket;
        lastSentTot = tot;
        lastSentAt = now;
        lastRowAdvanceAt = now;
        progressSent = true;
        tickerSent = true;
        anyProgressSent = true;
        noteShown(pct, down);
        send({ type: 'progress', pct, downloaded: down, total: tot, speed: speedKb, eta: '', rescaled: true, ...(ffmpegHls ? { phase: 'ffmpeg' } : {}) });
      }, 3000);

      // Progress is aggregated across every file of the job (video, audio,
      // thumbnail...): yt-dlp reports a per-file percentage, so the raw
      // number restarts at 0 when the audio part begins and the bar visibly
      // ran backwards (owner's report). Parts are weighted by their totals
      // and the reported percentage never decreases within a run.
      const parts = []; // { totalKb, downKb } per Destination file
      let curPart = -1;
      let shownPct = 0;
      // Round 16, item 3: one stabilizer per run (see
      // createTotalStabilizer) - the displayed total is the
      // stabilized one, so pct and "X / Y" never disagree.
      // Round 17, item 2: the job carries the selected formats'
      // size sum when the renderer knew it (job.sizeCap, bytes),
      // which becomes the stabilizer's ceiling - without it the
      // ceiling falls back to 2x the first estimate.
      const totalStabilizer = createTotalStabilizer(
        job && job.sizeCap ? Number(job.sizeCap) / 1024 : 0);
      // Round 21, N1 (a): the full expected total (video+audio,
      // bytes) the renderer knew from the button it showed - the
      // promised file size, muxed-aware, exact sizes only. It
      // floors the progress denominator from the first line; 0
      // when the sizes were unknown or guessed, and the honest
      // join path below takes over instead.
      const expectedTotalKb = job && job.expectedTotal ? Number(job.expectedTotal) / 1024 : 0;
      // Round 21, N1 (b): a media part joined after progress was
      // already shown (its Destination line arrived while the row
      // already had numbers). The stabilizer needs a couple of
      // lines to confirm the bigger total, so the flag waits
      // until the total actually grows, then pushProgress
      // consumes it - round 27, P1-2 (join-hold): by HOLDING the
      // peak the old scope reached, not by rescaling down to the
      // honest pct (pin 498 fell 47% -> 8% when the audio part
      // joined, and the row looked broken). pctPeakBeforeJoin is
      // that peak; while pct holds at it and the audio part is
      // the active one, the event carries phase 'audio' so the
      // row can say what it is doing.
      let joinPending = false;
      // Round 23, N25: which part joined (its first total must
      // exist before the re-anchor fires, or the ceiling anchors
      // on a video-only total and the true muxed total overflows
      // it), and whether the re-anchor has fired for this join.
      let joinPartIdx = -1;
      let joinAnchored = false;
      let progressSent = false;
      let liveStatsSizeKb = 0;
      let liveStatsSentAt = 0;
      let pctPeakBeforeJoin = 0;
      // Round 20, item 6: the values the row shows, and when
      // they last changed - see pushProgress below.
      let lastShown = null;
      let shownSince = 0;
      let frozenSent = false;
      let lastDest = '';
      // Round 25, N25b: per-run progress-truth state. downMaxKb is
      // the aggregate-downloaded high-water mark (see the clamp in
      // pushProgress); restartObserved says a real restart was
      // seen, so one honest drop may pass; seenDests is the set of
      // Destination paths this run already printed (a re-print is
      // the restart signal); lastSentAt is when the last progress
      // event went out (the disk ticker's silence clock).
      let restartObserved = false;
      let downMaxKb = 0;
      // 6.2.8: EMA speed for the ETA - yt-dlp's own ETA is for
      // the current part at its instantaneous speed, so next
      // to the row's smoothed speed and the whole-job total it
      // read minutes wrong and jumped line to line (YouTube).
      let speedEmaKb = 0;
      const seenDests = new Set();
      // Round 22, Pinterest 498: has any Destination line been
      // seen in this run? A progress line before the first one
      // is a sidecar (the thumbnail), never media - see the
      // guard in the progress branch below.
      let sawDestination = false;
      // Round 22: the stdout tail - a line split across two
      // chunks must be re-joined before matching, or a split
      // Destination line is lost and the progress guard above
      // would swallow the run's real progress with it.
      let stdoutTail = '';
      // Completion evidence (v6.1.0): where the run's output
      // actually landed. lastDest is the last part yt-dlp wrote;
      // a merge produces a DIFFERENT final file (its line names
      // it), and a part yt-dlp found already on disk was never
      // written by this run at all - the three are verified
      // differently in _verifyYtOutput, so they are tracked
      // separately here.
      const partDests = []; // destination path per part index
      let mergedPath = '';
      let alreadyPath = '';
      let sawAlready = false;
      // Round 13, item 2: did this run move 0 bytes of media?
      // The "already" line alone does not say so - a merged run
      // can skip the video part yet freshly fetch the audio part,
      // and --write-thumbnail always re-fetches the thumbnail
      // (it deletes and rewrites it every run). So the media
      // skip is tracked separately from the thumbnail: a part
      // whose destination is a sidecar image never counts as
      // media, in either direction. An image job's own file IS
      // its media, so the thumbnail rule does not apply to it.
      let mediaAlready = false;
      let mediaDownloaded = false;
      const isThumbDest = (p) => isThumbnailDest(p, job.kind);
      // Round 21, N1 (b): is the part currently downloading an
      // audio track of a multi-part job? The audio extensions
      // are the verifier's own set (see _verifyYtOutput) - a
      // webm audio track (opus in webm) is not recognised here,
      // so it rescales honestly without the label, never with a
      // wrong one. A single-part job is never "the audio phase".
      const AUDIO_EXT_RE = /\.(m4a|opus|weba|mp3|aac|ogg|wma)$/i;
      const activeIsAudioPart = () => {
        if (curPart < 0) return false;
        let mediaParts = 0;
        for (const d of partDests) if (d && !isThumbDest(d)) mediaParts += 1;
        return mediaParts > 1 && AUDIO_EXT_RE.test(String(partDests[curPart] || ''));
      };
      const ensurePart = () => {
        if (curPart < 0) { curPart = 0; parts.push({ totalKb: 0, downKb: 0 }); }
        return parts[curPart];
      };
      const pushProgress = (speedKb, eta) => {
        // Round 19, item 2 remainder: one total per destination
        // (see sumPartTotals) - a re-printed Destination line
        // used to double-count the restarted file's total.
        // Round 21, item 2: thumbnail parts are excluded from
        // the total (job.kind !== 'image') - a finished 21 KB
        // thumbnail must not become the whole denominator while
        // the media part still has no total.
        const summed = sumPartTotals(parts, partDests, job.kind !== 'image');
        let tot = summed.tot;
        let down = summed.down;
        // Round 21, item 2 (unchanged): with no media total yet
        // (a thumbnail alone) there is no honest progress to
        // show - the floor below must not resurrect the fake
        // event for a thumbnail-only line.
        if (!tot) return;
        // Round 21, N1 (a): the denominator is the full expected
        // total from the first line, when the renderer knew it -
        // the video-only scope never shows, so the audio phase
        // is ordinary progress instead of a pinned 99%.
        // 6.2.8: no expectedTotal floor here - see the comment
        // at the selector: a promised total larger than the
        // fetched format pinned the row far below the truth
        // for the whole download (YouTube, owner report).
        // Round 23, N25: a part joined after progress was shown,
        // and its first total is now in the aggregate - re-anchor
        // the stabilizer's ceiling on the JOINED aggregate (1.25x
        // it), once, before the stabilizer runs on this line.
        // The old reset (first = 0, 2x) let the ceiling re-anchor
        // at 2x the already-ballooned ~23 MiB and pin 498 showed
        // a 45.7 MB denominator for a 23.7 MB file. The joining
        // part must have a total first: anchoring on a video-only
        // aggregate would cap the ceiling below the true muxed
        // total. The rescale block below still consumes the join
        // (joinPending) when the shown total has grown past it.
        if (joinPending && !joinAnchored && joinPartIdx >= 0
          && parts[joinPartIdx] && parts[joinPartIdx].totalKb > 0
          && tot > lastSentTot * 1.05) {
          if (typeof totalStabilizer.notePartJoined === 'function') totalStabilizer.notePartJoined(tot);
          joinAnchored = true;
        }
        // Round 16, item 3: the total on screen is the
        // stabilized one (see createTotalStabilizer), and pct
        // is computed from that same total.
        const rawTot = tot;
        tot = totalStabilizer(tot);
        if (!tot) return;
        // Round 24, N25: while the raw estimate is still in the
        // fragment-scale ramp-up, no total is honest - suppress
        // the event (the row keeps its starting state) instead
        // of showing a pinned 99% on a 21 KB total. The
        // stabilizer call above already fed the ceiling tracker,
        // so the ramp ends as soon as a plateau confirms.
        if (typeof totalStabilizer.isRamping === 'function' && totalStabilizer.isRamping(rawTot)) return;
        // Round 18, item 2: the downloaded figure is computed
        // from the RAW estimate, so when the stabilizer holds
        // an old total against a ballooned line (50% of a 47
        // MiB phantom is 23.5 MiB against a held 12 MiB total)
        // the event would carry downloaded > total. Clamp the
        // aggregate downloaded to the stabilized total, like
        // each part already is to its own display total above.
        down = Math.min(down, tot);
        // Round 25, N25b: HLS/DASH progress lines wobble - the
        // line's pct x latest estimate goes up AND down (pin 498:
        // 2.5 -> 1.7 MB while the total held 6.4 MB), and the
        // rescale below read each dip as a restart, so the row's
        // pct fell 38 -> 26 -> 8. Within one run the aggregate
        // downloaded bytes never honestly fall: hold them at
        // their max unless a restart was actually observed (a
        // Destination re-printed for a seen path, or an
        // "Unable to resume" line). A real restart still drops
        // through once (round 22, N17) and re-arms the max.
        if (restartObserved) { restartObserved = false; downMaxKb = down; }
        else { down = Math.max(down, downMaxKb); downMaxKb = down; }
        // Round 24, N17: only a CHANGED (downloaded, total)
        // counts as progress for the watchdog - a re-printed
        // line with identical values (the frozen row's diet,
        // and the dead route's) must not refresh it. A line
        // whose total is unknown (live/HLS) still refreshes
        // through the change below whenever its numbers move.
        if (down !== lastRealDown || tot !== lastRealTot) {
          lastRealDown = down;
          lastRealTot = tot;
          lastRealProgress = Date.now();
        }
        // Round 21, N1 (b): a part joined after progress was
        // shown, and the total has now caught up with the bigger
        // scope - consume the join. Round 27, P1-2 (join-hold):
        // the drop comes only from the join - the total grew,
        // the bytes did not fall - so the bar HOLDS at the peak
        // the old scope reached instead of wearing the honest
        // pct (pin 498 fell 47% -> 8% when the audio part
        // joined). Remember the peak; the update below holds it
        // (max(shownPct, honestPct)) until the honest pct
        // catches up, then releases it. No rescaled flag:
        // nothing was rescaled. If the join coincides with a
        // real restart (the bytes fell), the N17 block below
        // still passes the drop once - this block only ever
        // holds, never drops. The update below is the single
        // place pct otherwise moves (round 16, item 3 wiring -
        // keep its shape).
        const honestPct = (down / tot) * 100;
        let phase = '';
        let rescaled = false;
        if (joinPending && tot > lastSentTot * 1.05) {
          joinPending = false;
          joinAnchored = false;
          if (honestPct < shownPct) {
            pctPeakBeforeJoin = shownPct;
          }
        }
        // Round 22, N17: the download restarted from 0 mid-run
        // (the server refused the byte range and yt-dlp wiped the
        // .part) - the downloaded bytes fell back while the pinned
        // pct stayed at its old peak, so the row read 32% next to
        // 11.7 MB of a 157.7 MB file. A real drop in the
        // downloaded bytes resets the pin to the honest pct,
        // flagged rescaled so the renderer lets the bar fall with
        // it. The 10% threshold keeps ordinary jitter (a part
        // total revising down) from ever moving the bar.
        if (!rescaled && lastShown && down < lastShown.down * 0.9) {
          pctPeakBeforeJoin = 0;
          shownPct = Math.min(99, honestPct);
          rescaled = true;
        }
        if (!rescaled) shownPct = Math.min(99, Math.max(shownPct, (down / tot) * 100));
        if (pctPeakBeforeJoin > 0) {
          // Round 27, P1-2: strictly greater - with the hold,
          // shownPct sits exactly at the peak for the whole
          // joined part, so >= would clear it on the join event
          // itself and the audio phase would never be tagged.
          // (The 99% cap can keep the peak past the audio part;
          // that is honest - the row is still on the audio part
          // - and the peak is per-run state, so it never leaks.)
          if (shownPct > pctPeakBeforeJoin) pctPeakBeforeJoin = 0;
          else if (activeIsAudioPart()) phase = 'audio';
        }
        // Round 20, item 6: the 99% freeze - yt-dlp keeps
        // printing the SAME progress line (same pct, sizes,
        // speed, ETA) for seconds while the last fragment or
        // the merge prep runs, and the row wears those frozen
        // numbers as if they were live. The bucket gate below
        // swallows identical lines, so the renderer never
        // learns they repeat - and the 15 s no-event staleness
        // is longer than the freeze (8-12 s), so it never fires
        // either. When the displayed values repeat unchanged
        // for 5 s, one frozen progress event goes out; the
        // renderer hides the speed and ETA at once instead of
        // waiting out the staleness. A changed value re-arms it.
        const now = Date.now();
        if (speedKb > 0) speedEmaKb = speedEmaKb ? speedEmaKb * 0.7 + speedKb * 0.3 : speedKb;
        const etaSecs = speedEmaKb > 0 && tot > down ? Math.round((tot - down) / speedEmaKb) : 0;
        const etaText = etaSecs > 0
          ? (etaSecs >= 3600
            ? `${Math.floor(etaSecs / 3600)}:${String(Math.floor((etaSecs % 3600) / 60)).padStart(2, '0')}:${String(etaSecs % 60).padStart(2, '0')}`
            : `${String(Math.floor(etaSecs / 60)).padStart(2, '0')}:${String(etaSecs % 60).padStart(2, '0')}`)
          : '';
        const values = { pct: shownPct, down, tot, speed: speedKb || 0, eta: etaText };
        const same = lastShown
          && lastShown.pct === values.pct && lastShown.down === values.down
          && lastShown.tot === values.tot && lastShown.speed === values.speed
          && lastShown.eta === values.eta;
        if (same) {
          if (!frozenSent && now - shownSince >= 5000) {
            frozenSent = true;
            progressSent = true;
            lastTotalKb = tot; anyProgressSent = true; lastSentAt = now;
            noteShown(shownPct, down);
            send({ type: 'progress', pct: shownPct, downloaded: down, total: tot, speed: speedKb || 0, eta: etaText, frozen: true, ...(phase ? { phase } : {}) });
          }
        } else {
          lastShown = values;
          shownSince = now;
          frozenSent = false;
        }
        // Round 15, item 4: the bucket alone swallows a whole part -
        // the audio joins after the video is done, so the total moves
        // ~10.7 MB to ~11.5 MB inside one bucket. A total moved >2% earns a send too.
        const bucket = Math.floor(shownPct * 10);
        // 6.2.12 (owner report 2026-12-14, Spotify show download
        // "does not start"): while the join-hold pins shownPct at
        // the 99% peak for the whole audio part, the bucket never
        // moves and the total never changes, so this gate swallowed
        // EVERY progress event of the audio phase - the row sat
        // frozen at "96.2 MB / 458.8 MB" for minutes while bytes
        // were flowing. Downloaded bytes advancing meaningfully
        // earn a send too, whatever the held percentage does.
        const downMoved = down - lastSentDownKb >= Math.max(512, tot * 0.005);
        if (bucket === lastSentBucket && !downMoved && Math.abs(tot - lastSentTot) <= Math.max(1, lastSentTot * 0.02)) return;
        lastSentBucket = bucket;
        lastSentTot = tot;
        lastSentDownKb = down;
        progressSent = true;
        lastTotalKb = tot; anyProgressSent = true; lastSentAt = now;
        // Round 28, N25b: only a send that actually moves the row
        // re-arms the ticker's clock (see lastRowAdvanceAt).
        if (shownPct > lastShownPct || down > lastShownDownKb) lastRowAdvanceAt = now;
        noteShown(shownPct, down);
        send({ type: 'progress', pct: shownPct, downloaded: down, total: tot, speed: speedKb || 0, eta: etaText, ...(rescaled ? { rescaled: true } : {}), ...(phase ? { phase } : {}) });
      };
      child.stdout.on('data', (chunk) => {
        // Round 24, N17: stdout activity is extraction-phase life
        // ONLY while no progress event has gone out yet (F4) - once
        // the run has shown progress, a re-printed line (same
        // values) is not progress, and the watchdog must not be
        // blinded by it. The value-change refresh lives in
        // pushProgress; stderr never refreshes it.
        if (!progressSent) lastRealProgress = Date.now();
        // 6.2.25: aria2c readouts are \r-separated, not
        // \n-separated - splitting on \n alone left every
        // readout sitting in the tail buffer until a newline
        // finally arrived (the Aparat timeline bug above).
        const lines = (stdoutTail + decodeConsoleText(chunk)).split(/\r\n|\r|\n/);
        stdoutTail = lines.pop() || '';
        for (const line of lines) {
          // An HLS range conflict can surface on either stream (see
          // sawRangeConflict): remember it wherever it appears.
          if (/Conflicting range/i.test(line)) sawRangeConflict = true;
          // Round 22, N8: yt-dlp refused the byte range and
          // restarted the .part from 0 - remember it for the
          // snapshot restore (see sawResumeLost), and say so in
          // the log once per job: the row's byte count restarting
          // is otherwise silent.
          if (/\[download\] Unable to resume/i.test(line)) restartObserved = true;
          if (/\[download\] Unable to resume/i.test(line) && !sawResumeLost) {
            sawResumeLost = true;
            send({ type: 'log', message: 'resume lost: the server refused the byte range, the partial file restarted from 0' });
          }
          const dest = /\[download\] Destination: (.+)$/.exec(line);
          if (dest) {
            sawDestination = true;
            // Round 25, N25b: a Destination re-printed for a path
            // this run already saw means yt-dlp restarted that file
            // from 0 (round 22, N17) - the aggregate-down clamp in
            // pushProgress lets the drop through once. A first
            // Destination never counts as a restart.
            if (seenDests.has(dest[1].trim())) restartObserved = true;
            seenDests.add(dest[1].trim());
            curPart = parts.length;
            parts.push({ totalKb: 0, downKb: 0 });
            // Round 24, N17: a NEW part starting is real forward
            // movement (the previous part finished); a re-printed
            // Destination for the same path is not.
            if (dest[1].trim() !== lastDest) lastRealProgress = Date.now();
            lastDest = dest[1].trim();
            partDests[curPart] = lastDest;
            // Round 21, N1 (b): a media part joining after the row
            // already has numbers grows the scope - arm the honest
            // rescale in pushProgress. A thumbnail sidecar is not
            // media and never arms it; the first part never arms
            // it either (nothing was shown yet). Round 23, N25:
            // the stabilizer re-anchor no longer fires here - it
            // fires in pushProgress, once the joining part's first
            // total exists, on the joined aggregate (see
            // notePartJoined): re-anchoring here reset the
            // ceiling to 2x the new scope's ballooned estimate
            // and let pin 498 show a 45.7 MB denominator.
            if (progressSent && !isThumbDest(lastDest)) {
              joinPending = true;
              joinPartIdx = curPart;
              joinAnchored = false;
            }
            continue;
          }
          const already = /\[download\] (.+) has already been downloaded/.exec(line);
          if (already) {
            alreadyPath = already[1].trim();
            sawAlready = true;
            if (!isThumbDest(alreadyPath)) mediaAlready = true;
            const p = ensurePart();
            if (!p.totalKb) { p.totalKb = 1; p.downKb = 1; }
            continue;
          }
          const merging = /\[Merger\] Merging formats into "(.+)"/.exec(line)
            || /\[Merger\] Merging formats into (.+)$/.exec(line);
          if (merging) { mergedPath = merging[1].trim(); }
          const extracted = /\[ExtractAudio\] Destination: (.+)$/.exec(line);
          if (extracted) { mergedPath = extracted[1].trim(); }
          // aria2c readout (external downloader): one file per line set,
          // fed into the same parts aggregation as native progress.
          const aria = this._parseAriaLine(line);
          if (aria) {
            const p = ensurePart();
            // Round 23, N25: same sidecar guard as the native
            // branch - a line whose total is under a tenth of
            // the part's established total is not the part
            // shrinking, so it must not rewrite finalKb/downKb.
            if (p.totalKb > 0 && aria.totalKb > 0 && aria.totalKb < p.totalKb * 0.1) { continue; }
            if (aria.totalKb > p.totalKb) p.totalKb = aria.totalKb;
            // The latest total, not the max (v6.1.3): HLS/DASH totals
            // balloon mid-download, so the completion size check must
            // use the last estimate, not the biggest one.
            p.finalKb = aria.totalKb;
            // Downloaded is the aria2c figure, clamped to the LATEST
            // total (round 8, item 5): the old Math.max against the
            // max total kept the inflated peak on screen.
            p.downKb = Math.min(aria.downKb, p.finalKb || aria.totalKb);
            // Round 13, item 2: a re-fetched thumbnail is not media.
            if (!isThumbDest(partDests[curPart])) { mediaDownloaded = true; jobMovedMedia = true; }
            pushProgress(aria.speedKb, aria.eta);
            continue;
          }
          // Round 25, N25b: yt-dlp prints "at N/A/s ETA -1:56:12"
          // while HLS fragments retry (383 of 912 lines in the pin
          // 498 VM repro) - the old regex demanded a numeric speed
          // and dropped every one, even though the line still
          // carries pct and total. N/A speed reads as 0, a
          // negative ETA as none. Same family: a missing speed is
          // spelled "Unknown B/s" and a missing ETA "ETA Unknown"
          // (yt-dlp's None spellings; ETA Unknown is in the pin
          // 498 repro log twice) - both read as 0 / none too.
          const m = /\[download\]\s+([\d.]+)% of\s+~?\s*([\d.]+)(KiB|MiB|GiB) at\s+(?:([\d.]+)(KiB|MiB|GiB)|N\/A|Unknown B)\/s ETA (?:(-?\d+):(\d+)|Unknown)/.exec(line)
            || /\[download\]\s+([\d.]+)% of\s+~?\s*([\d.]+)(KiB|MiB|GiB) at\s+(?:([\d.]+)(KiB|MiB|GiB)|N\/A|Unknown B)\/s/.exec(line);
          if (m) {
            // Round 22, Pinterest 498: a progress line with no
            // Destination before it is a sidecar, not media.
            // The vendored yt-dlp prints the thumbnail's progress
            // without a Destination line, and the old code counted
            // its 21 KB as the whole download - the stabilizer's
            // ceiling then pinned the total at the thumbnail's
            // size and the row sat at 99% for the whole download.
            // Media always announces its Destination first, so a
            // progress line before any Destination is ignored,
            // never a part. (The stdout tail above makes a split
            // Destination line impossible to lose.)
            if (!sawDestination) continue;
            const units = { KiB: 1, MiB: 1024, GiB: 1024 * 1024 };
            const p = ensurePart();
            const totalKb = (parseFloat(m[2]) || 0) * units[m[3]];
            // Round 23, N25: the round-22 guard only covers
            // lines before the FIRST Destination. A thumbnail
            // progress line can also land while the current part
            // is a media part (its Destination already arrived):
            // it rewrote that part's finalKb/downKb with ~21 KB
            // and the row froze at "99% | 21 KB / 21 KB" while
            // the fragments kept growing on disk. Two guards:
            // a line for a thumbnail part is sidecar activity,
            // and a line whose total is under a tenth of the
            // part's established total is a sidecar's activity,
            // not the part shrinking 10x in one line. Either
            // way the line is skipped. Round 24, N17: a skipped
            // sidecar line is NOT progress - once the run has shown
            // progress, only a changed (downloaded, total) refreshes
            // the watchdog, so a live thumbnail must not mask a
            // stalled media part. (Before any progress event, the
            // stdout handler above still counts the chunk.)
            if (isThumbDest(partDests[curPart])) { continue; }
            if (p.totalKb > 0 && totalKb > 0 && totalKb < p.totalKb * 0.1) { continue; }
            if (totalKb > p.totalKb) p.totalKb = totalKb;
            p.finalKb = totalKb; // latest estimate (see the aria branch)
            // Downloaded from the LATEST total, not the max (round 8,
            // item 5): the old (p.totalKb * pct) kept the ballooned
            // peak - e.g. 50% of a 47 MiB phantom total for a 6 MiB file.
            p.downKb = (p.finalKb || totalKb) * (parseFloat(m[1]) / 100);
            // Round 13, item 2: a re-fetched thumbnail is not media.
            if (!isThumbDest(partDests[curPart])) { mediaDownloaded = true; jobMovedMedia = true; }
            pushProgress((parseFloat(m[4]) || 0) * units[m[5] || 'KiB'], m[6] && !String(m[6]).startsWith('-') ? `${m[6]}:${m[7]}` : '');
          } else if (line.includes('[Merger]') || line.includes('[ExtractAudio]')) {
            lastRealProgress = Date.now();
            stallBudget = 600000; // post-processing may run silently for minutes (F4)
            send({ type: 'merging', message: 'merging' });
          }
        }
      });

      let lastError = '';
      child.stderr.on('data', (chunk) => {
        const t = decodeConsoleText(chunk);
        for (const line of t.split('\n')) {
          if (/ERROR/i.test(line)) {
            lastError = line.trim().slice(0, 240);
            // Remember the wall for the whole job (see sawWall):
            // the final line alone may be its mask.
            if (isRetryable(line, isYouTubeHost(job.url))) sawWall = true;
            // Remember an egress refusal for the whole job (see
            // sawEgressRejection): the final line alone may be
            // its mask, like sawWall.
            if (isEgressRejection(line, job.url)) { sawEgressRejection = true; this._noteEgressBlocked(job.url); }
            // Remember an HLS range conflict for the whole job
            // (see sawRangeConflict): the final line alone may be
            // its mask ("The downloaded file is empty").
            if (/Conflicting range/i.test(line)) sawRangeConflict = true;
          }
        }
        // Round 28, N25b: the ffmpeg-HLS retry is NOT silent at the
        // child level - ffmpeg prints `frame=... time=HH:MM:SS.xx ...`
        // progress to stderr (and its input `Duration:` lines first),
        // which yt-dlp forwards to its own stderr. The retry's row
        // used to freeze at the held pct for ~22 s while ffmpeg
        // remuxed (r28 probe: 23% for 22.6 s). Parse the remux
        // clock into row movement: pct walks from the held pct to
        // 99% as time advances over the duration. Only in the retry
        // (ffmpegHls) - the merge phase of a normal attempt already
        // sits at 99% and must not be re-driven.
        // 6.2.24: a live/stream download (no known total) prints
        // no [download] % lines - ffmpeg's stats are the only
        // signal bytes are moving. Parse them into a real
        // progress event (downloaded + speed, total unknown,
        // phase 'live') so the row stops reading "starting
        // download" for the whole recording, and refresh the
        // stall watchdog on growth. Gated on lastTotalKb === 0:
        // a merge / audio-extract after a normal download has a
        // total and must not be re-driven by its stats. Throttled
        // to one event per 2 s; stats arrive every ~0.5 s.
        if (!ffmpegHls && lastTotalKb === 0) {
          for (const seg of t.split(/[\r\n]+/)) {
            const st = parseFfmpegStats(seg);
            if (!st || !(st.sizeKb > 0)) continue;
            if (st.sizeKb > liveStatsSizeKb) {
              liveStatsSizeKb = st.sizeKb;
              lastRealProgress = Date.now();
              const nowMs = Date.now();
              if (nowMs - liveStatsSentAt >= 2000) {
                liveStatsSentAt = nowMs;
                progressSent = true;
                anyProgressSent = true;
                lastSentAt = nowMs;
                lastRowAdvanceAt = nowMs;
                noteShown(0, st.sizeKb);
                send({ type: 'progress', pct: 0, downloaded: st.sizeKb, total: 0, speed: st.speedKb, eta: '', phase: 'live' });
              }
            }
          }
        }
        if (ffmpegHls && isRetryAttempt) {
          for (const seg of t.split(/[\r\n]+/)) {
            const dm = seg.match(/Duration: (\d+):(\d+):([\d.]+)/);
            if (dm) {
              const d = (+dm[1]) * 3600 + (+dm[2]) * 60 + parseFloat(dm[3]);
              if (d > 0 && d > ffmpegDurationSec) ffmpegDurationSec = d;
            }
            const tm = seg.match(/time=(\d+):(\d+):([\d.]+)/);
            if (tm) {
              const ts = (+tm[1]) * 3600 + (+tm[2]) * 60 + parseFloat(tm[3]);
              if (ts > ffmpegLastTimeSec) ffmpegLastTimeSec = ts;
            }
            // Round 28, N25b: ffmpeg opens each HLS input (video,
            // audio) with an `[in#N @ ...] Opening '<url>' for
            // reading` line before it fetches that stream's
            // segments - and it fetches the segments silently (no
            // frame= lines, no disk growth, no fragment files;
            // live, pin 498: the row sat at 44.6% for ~8 s with
            // frags=0 and a flat disk). Each newly opened input
            // is a real milestone of the retry, so the row steps
            // a third of the way from the held pct to 99% per
            // input (two inputs -> ~2/3, the remux clock carries
            // the last third to 99%). Same monotonic guards as
            // the remux clock, so a late Opening can never pull
            // the row back.
            const im = seg.match(/\[in#(\d+)\s+@[^\]]*\]\s+Opening\s+'/);
            if (im && !ffmpegOpenedInputs.has(im[1])) {
              ffmpegOpenedInputs.add(im[1]);
              if (lastTotalKb > 0) {
                const step = Math.min(ffmpegOpenedInputs.size, 2);
                const mpct = Math.min(99, ffmpegHoldPct + (step / 3) * (99 - ffmpegHoldPct));
                if (mpct > ffmpegLastSentPct + 0.5 && mpct > lastShownPct) {
                  ffmpegLastSentPct = mpct;
                  const mdown = (mpct / 100) * lastTotalKb;
                  lastRealProgress = Date.now();
                  lastSentAt = Date.now();
                  lastRowAdvanceAt = Date.now();
                  noteShown(mpct, mdown);
                  send({ type: 'progress', pct: mpct, downloaded: mdown, total: lastTotalKb, speed: 0, eta: '', rescaled: true, phase: 'ffmpeg' });
                }
              }
            }
          }
          if (ffmpegDurationSec > 0 && ffmpegLastTimeSec >= 0 && lastTotalKb > 0) {
            const frac = Math.min(1, ffmpegLastTimeSec / ffmpegDurationSec);
            const pct = Math.min(99, ffmpegHoldPct + frac * (99 - ffmpegHoldPct));
            if (pct > ffmpegLastSentPct + 0.5 && pct > lastShownPct) {
              ffmpegLastSentPct = pct;
              const down = (pct / 100) * lastTotalKb;
              lastRealProgress = Date.now();
              lastSentAt = Date.now();
              lastRowAdvanceAt = Date.now();
              noteShown(pct, down);
              send({ type: 'progress', pct, downloaded: down, total: lastTotalKb, speed: 0, eta: '', rescaled: true, phase: 'ffmpeg' });
            }
          }
        }
        if (t.trim()) send({ type: 'log', message: t.trim().slice(0, 300) });
      });

      child.on('error', (err) => {
        // Spawn itself failed (missing/corrupt binary): without this handler
        // no terminal event ever reaches the renderer, the job stays
        // 'downloading' forever and its queue slot leaks.
        clearInterval(hangWatch);
        clearDiskWatch();
        this._jobs.delete(id);
        // A cancelled run stays silent (F1/F2): cancel() already
        // emitted the only terminal event this run may produce.
        if (ctl.canceled) { settled = true; return; }
        if (!settled) {
          settled = true;
          if (useAria && !ariaRetried) { ariaRetried = true; run(false, activeClient); return; }
          this._ctls.delete(id);
          restoreResumeSnapshot();
          send({ type: 'error', message: `failed to start yt-dlp: ${(err && err.message) || err}` });
        }
      });

      child.on('close', async (code) => {
        this._jobs.delete(id);
        // Round 23, N21: the run's .part files may have been
        // created after the spawn (or restored after a cancel) -
        // report the current set so retention keeps exactly
        // these paths, not the whole video id. Best-effort.
        try {
          const curParts = resumeStateFiles();
          const curBaks = curParts.map((f) => resumeBackupFor(f))
            .filter((b) => { try { return fs.existsSync(b); } catch (_) { return false; } });
          if (curParts.length || curBaks.length) send({ type: 'parts', paths: [...curParts, ...curBaks] });
        } catch (_) { /* best-effort */ }
        if (ctl.canceled) {
          settled = true;
          // Round 22, N8: a cancelled run that wiped the .part
          // hands the snapshot back, so a later resume starts
          // from the pre-wipe size instead of the wiped one.
          restoreResumeSnapshot();
          return;
        } // F1/F2: no ladder, no error, no done
        if (settled) return;
        settled = true;
        if (code !== 0) {
          // Round 22, Pinterest 498: the HLS fragment recovery
          // attempt for a run that died non-zero. The native HLS
          // run can exit 1 ("The downloaded file is empty") with
          // the complete fragments still on disk, and the recovery
          // used to run only on the exit-0 path - so the job
          // bounced back to the queue instead of landing the file
          // it already had. Returns true when the file was
          // rebuilt and the done event sent; a failed recovery
          // returns false and the caller fails the job as before,
          // so this can only turn a failure into a success, never
          // the reverse. At most once per job.
          const tryHlsRecovery = async () => {
            if (hlsRecovered || (job.kind !== 'video' && job.kind !== 'audio')) return false;
            if (!sawRangeConflict && !/downloaded file is empty/i.test(lastError || '')) return false;
            hlsRecovered = true;
            const rec = await this._recoverHlsFragments({ job, outDir, lastDest }).catch(() => null);
            if (!rec || !rec.ok) return false;
            this._ctls.delete(id);
            clearResumeSnapshot();
            // Round 23, N26: the recovered file is complete -
            // this job's .resume-bak files on disk go too (the
            // in-memory snapshot above only covers this run).
            this._clearResumeBackups(outDir, resumeVid(), qualityVariant);
            send({ type: 'log', message: `recovered the complete file from ${rec.fragments} HLS fragments (${rec.duration}s, ${rec.size} bytes)` });
            // 6.1.47: the done dir is the recovered file's real
            // folder, never the stdout-parsed lastDest - that path
            // can lose a non-ASCII segment in the console codepage
            // and then "Open download folder" points nowhere.
            send({ type: 'done', title: job.title, dir: rec.file ? path.dirname(rec.file) : (lastDest ? path.dirname(lastDest) : outDir), skipped: false, size: rec.size || 0 });
            return true;
          };
          // The failure is retryable when extraction was walled,
          // the media CDN refused the format URL, the player page
          // needs reloading, YouTube withheld every format, or the
          // request broke mid-flight (v6.1.3, see isRetryable): a
          // video that is genuinely gone fails at extraction with
          // its own message, so these earn the same rotation and
          // tunnel fallback as the wall itself. The wall is read
          // from the whole run (sawWall), not just the last line:
          // a mid-download wall ends masked as "Requested format
          // is not available" (run C), which alone is terminal.
          // Round 25, A2: a direct-URL run that dies with a
          // media 403 on Aparat is an expired signed link
          // (wmsAuthSign exp ~5 h) - rotating clients or
          // routes would only re-hit the same dead URL.
          // Refresh the ladder once and re-run on the fresh
          // link; the .part resumes. A failed refresh, or a
          // second 403 on the fresh link, falls through below.
          if (dlUrl && aparat.isAparatUrl(job.url) && !aparatRefreshed
            && (isMedia403(lastError) || /\bHTTP (Error )?403\b/.test(lastError || ''))) {
            aparatRefreshed = true;
            if (await this._refreshAparatDirectMap(job)) {
              dlUrl = this._directUrlFor(job);
              if (dlUrl) { run(useAria, activeClient); return; }
            }
          }
          const wall = sawWall || isRetryable(lastError, isYouTubeHost(job.url));
          // Whether an egress refused this platform (see
          // sawEgressRejection): only then does the job earn the
          // alternate egress - a bot wall or a transport break
          // never spawns it.
          const egressRej = sawEgressRejection || isEgressRejection(lastError, job.url);
          if (egressRej) this._noteEgressBlocked(job.url);
          // Bot wall: extraction died before any byte moved, so the
          // downloader choice is irrelevant - rotate the player
          // client first (tv -> ios -> web_safari, three attempts).
          if (wall && clientIdx + 1 < rotClients.length) {
            clientIdx += 1;
            run(useAria, rotClients[clientIdx]);
            return;
          }
          // Format fallback (v6.1.3 fix, Pinterest video 2026-12-02):
          // the default selector pins mp4 video + m4a audio, but some
          // sites serve their only audio track as mp4 (Pinterest's HLS
          // audio) so the pinned selector matches nothing and yt-dlp
          // fails with "Requested format is not available" - while the
          // relaxed selector resolves fine. A mid-download wall wears
          // the same final line, so this fires only when no wall was
          // seen anywhere in the run (sawWall): a walled video keeps
          // its rotation and tunnel ladder instead of burning its one
          // relaxed attempt on the wrong cause.
          if (!wall && /Requested format is not available/i.test(lastError)
            && !formatRelaxed && this._usesDefaultFormat(job, dlUrl)) {
            formatRelaxed = true;
            ariaRetried = false;
            run(useAria, activeClient);
            return;
          }
          // HLS range-conflict retry (v6.1.3 fix, Pinterest video
          // 2026-12-02): the run's fragments were all rejected with
          // "Conflicting range" (start = end + 1 on every fragment),
          // so the native HLS downloader can never fetch this stream.
          // ffmpeg does not request byte ranges per fragment, so the
          // job retries once with ffmpeg as the HLS downloader. It
          // fires after the relaxed-format retry (a run that never
          // resolved a format has no fragments to conflict over),
          // and before the aria retry (the native downloader would
          // only repeat the same range failure).
          if (sawRangeConflict && !ffmpegHls) {
            ffmpegHls = true;
            ariaRetried = false;
            run(useAria, activeClient);
            return;
          }
          // 6.1.47: a walled / egress-refused run goes to the route
          // ladder BEFORE the aria retry. The downloader choice
          // cannot fix an unreachable host - a Pinterest image on
          // the direct route timed out under aria2c, timed out
          // again natively on the same dead route, and only then
          // earned the tunnel: two visible errors for one image.
          if (useAria && !ariaRetried && !wall && !egressRej) { ariaRetried = true; run(false, activeClient); return; }
          // Route ladder after a retryable failure (v6.1.6,
          // TikTok): the tunnel, then the user's own OS proxy
          // (their VPN - the one route the ladder never tried),
          // then the alternate egress when an egress refused this
          // platform (round 25, Psiphon fallback), then one fresh
          // tunnel draw. Each step runs at most
          // once per job; a step that cannot offer a new route
          // falls through to the next instead of failing the job.
          // A failure that is not retryable never reaches here
          // (wall is false for it) - except a bare 403 on an
          // egress-refusing host (round 29, 6.1.42): it is not
          // retryable either, but the egress refusal earns the
          // route ladder (country exit, then Psiphon) all the
          // same, in the uniform order (6.2.1).
          // A cancel during any bring-up stays silent (F1/F2).
          // Runs after a route move use the native downloader
          // only - aria2c has no SOCKS support, and the system
          // proxy may be SOCKS.
          if (wall || egressRej) {
            const failJob = async () => {
              if (await tryHlsRecovery()) return;
              this._ctls.delete(id);
              restoreResumeSnapshot();
              // Round 25: a Reddit fetch the alternate egress
              // also refused is not a login problem - report it
              // in one code the renderer maps to a human message.
              const finalErr = (reddit.isRedditMediaUrl(job.url) && egressRej)
                ? 'reddit-egress-blocked (HTTP 403)'
                // 6.2.29: same for Bilibili - every ladder route
                // was refused (412), so the row reports the plain
                // site-refused message and the queue stops
                // instead of re-queueing the whole ladder forever.
                : (egressRej && /\b412\b/.test(lastError || '')
                    && /(^|\.)bilibili\.(com|tv)$|(^|\.)b23\.tv$/i.test((() => { try { return new URL(job.url).hostname; } catch (_) { return ''; } })()))
                  ? 'bilibili-egress-blocked (HTTP 412)'
                  : (lastError || `exited with code ${code}`);
              send({ type: 'error', message: finalErr });
            };
            const tryFreshOrFail = () => {
              if (tunnelTried && !tunnelFreshTried && this._getTunnelProxy) {
                tunnelFreshTried = true;
                this._getTunnelProxy(true).then((fp) => {
                  if (ctl.canceled) return;
                  // Round 17, item 1b: the fresh draw rebuilds the
                  // tunnel behind the same local port, so its URL
                  // equals the failed route's - that is a new egress,
                  // not the same route, and discarding it (the old
                  // `fp === routeProxy` check) failed the job on a
                  // draw that was never tried. Only an empty draw
                  // fails the job now.
                  if (!fp) { failJob(); return; }
                  routeProxy = fp;
                  routeIsTunnel = true;
                  // The job moved routes mid-download (v6.1.5):
                  // the queue row's connection label follows the
                  // move.
                  send({ type: 'route', routeIsTunnel: true });
                  clientIdx = -1;
                  run(false, null);
                }).catch(() => { if (!ctl.canceled) failJob(); });
                return;
              }
              failJob();
            };
            // The alternate egress (round 25, Psiphon fallback):
            // only when an egress refused this platform, and at
            // most once per job. It runs between the system proxy
            // and the fresh WARP draw: the user's own connection
            // goes first, and a fresh draw from the same pool
            // that just refused the platform goes last. A draw
            // that hands back the current route's URL is still
            // attempted - a new process behind the same port is
            // a new egress, not the same route (round 17, 1b).
            // Round 27, P1-1: the timeout arm - a run that died by
            // timeout on an egress-sensitive host (a refusal seen
            // in this session, or a known egress-refusing host
            // like TikTok) earns the alternate egress once, even
            // though no HTTP answer ever arrived to set the
            // refusal flag. A timeout is not a refusal by itself:
            // without that history the job goes to the fresh draw
            // as before.
            const timeoutRej = !egressRej && isTimeoutFailure(lastError) && this._hasEgressBlockHistory(job.url);
            const tryPsiphonOrFresh = () => {
              if (!psiphonTried && (egressRej || timeoutRej) && this._getPsiphonProxy) {
                psiphonTried = true;
                this._getPsiphonProxy().then((pp) => {
                  if (ctl.canceled) return;
                  if (!pp) { tryFreshOrFail(); return; }
                  routeProxy = pp;
                  routeIsTunnel = true;
                  // The job moved routes mid-download (v6.1.5):
                  // the queue row's connection label follows the
                  // move - the alternate egress is the app's own
                  // connection, so the row shows the tunnel label.
                  send({ type: 'route', routeIsTunnel: true });
                  clientIdx = -1;
                  run(false, null);
                }).catch(() => { if (!ctl.canceled) tryFreshOrFail(); });
                return;
              }
              tryFreshOrFail();
            };
            // The country exit (6.2.0): between the user's own
            // connection and the Psiphon chain, on the same
            // earning signal (egress refusal, or a timeout on an
            // egress-sensitive host), at most once per job.
            const tryCountryOrPsiphon = () => {
              if (!countryTried && (egressRej || timeoutRej) && this._getCountryProxy) {
                countryTried = true;
                this._getCountryProxy().then((cp) => {
                  if (ctl.canceled) return;
                  if (!cp) { tryPsiphonOrFresh(); return; }
                  routeProxy = cp;
                  routeIsTunnel = true;
                  send({ type: 'route', routeIsTunnel: true });
                  clientIdx = -1;
                  run(false, null);
                }).catch(() => { if (!ctl.canceled) tryPsiphonOrFresh(); });
                return;
              }
              tryPsiphonOrFresh();
            };
            const trySystemOrFresh = () => {
              if (!systemTried && this._getSystemProxy) {
                systemTried = true;
                this._getSystemProxy(job.url).then((sp) => {
                  if (ctl.canceled) return;
                  if (sp && sp !== routeProxy) {
                    routeProxy = sp;
                    routeIsTunnel = false;
                    // The job moved routes mid-download (v6.1.5):
                    // the queue row's connection label follows the
                    // move - the system proxy is the user's own
                    // connection, so the row shows the 'own
                    // connection' label (routeIsTunnel: false).
                    send({ type: 'route', routeIsTunnel: false });
                    clientIdx = -1;
                    run(false, null);
                    return;
                  }
                  tryCountryOrPsiphon();
                }).catch(() => { if (!ctl.canceled) tryCountryOrPsiphon(); });
                return;
              }
              tryCountryOrPsiphon();
            };
            const tryTunnelOrSystem = () => {
              if (!tunnelTried && this._getTunnelProxy) {
                tunnelTried = true;
                this._getTunnelProxy(false).then((tp) => {
                  if (ctl.canceled) return;
                  if (!tp || tp === routeProxy) { trySystemOrFresh(); return; }
                  routeProxy = tp;
                  routeIsTunnel = true;
                  send({ type: 'route', routeIsTunnel: true });
                  clientIdx = -1;
                  run(false, null);
                }).catch(() => { if (!ctl.canceled) trySystemOrFresh(); });
                return;
              }
              trySystemOrFresh();
            };
            tryTunnelOrSystem();
            return;
          }
          if (await tryHlsRecovery()) return;
          this._ctls.delete(id);
          restoreResumeSnapshot();
          send({ type: 'error', message: lastError || `exited with code ${code}` });
          return;
        }
        // v6.1.0: exit code 0 is a claim, not a proof. yt-dlp
        // also exits 0 when it finds a truncated file already
        // sitting at the destination ("has already been
        // downloaded") and when a merge silently produced a
        // short or track-less output - the owner's v6.0.0
        // report was exactly those two shapes wearing a
        // "complete" badge. The output is verified against
        // what this run reported downloading (and, for media,
        // probed) before anything may call the job done; a
        // failed check is an ordinary retryable error and the
        // queue resumes the job - except a check that fails
        // again after a fresh download already failed it once
        // (round 25, E2): that verdict carries '(repeated
        // verification failure)', the queue treats it as hard,
        // and the row fails at once.
        // Round 10, item 3: the download phase is over - the row
        // must stop saying "downloading" while the file is
        // verified, probed or repaired. The owner watched a
        // finished file sit on disk next to a frozen
        // "downloading" row: the silent tail (last fragment,
        // merge prep) emits no progress lines, and the
        // silent-audio repair below runs up to 300 s with only a
        // log event. "Merging" (building the final file) is the
        // truthful status for this whole finalising phase.
        send({ type: 'merging', message: 'verifying' });
        const verdict = await this._verifyYtOutput({
          job, outDir, lastDest, mergedPath, alreadyPath, sawAlready, parts, partDests,
          preserveAlready: this._verifyFailedFresh.has(id),
        }).catch(() => ({ ok: true })); // a broken verifier must not hang the queue slot
        if (ctl.canceled) return; // F1/F2: cancel already spoke for this run
        let recoveredSize = 0;
        if (!verdict.ok) {
          // HLS fragment recovery (v6.1.4, PIN1): a run whose HLS
          // byte-ranges are shifted leaves its fragments on disk
          // (.part-FragN.part) while the landed file is short or
          // empty - the fragments ARE the complete media, just
          // unmuxed. Try once per job to rebuild the file from
          // them; a failed recovery falls through to the error
          // below, so this can only turn a failure into a success,
          // never the reverse.
          let recovered = false;
          if (!hlsRecovered && (job.kind === 'video' || job.kind === 'audio')) {
            hlsRecovered = true;
            const rec = await this._recoverHlsFragments({ job, outDir, lastDest }).catch(() => null);
            if (rec && rec.ok) {
              recovered = true;
              recoveredSize = rec.size || 0;
              send({ type: 'log', message: `recovered the complete file from ${rec.fragments} HLS fragments (${rec.duration}s, ${rec.size} bytes)` });
            }
          }
          if (!recovered) {
            // Round 25, E2: a verification failure after this
            // run freshly produced the file (downloaded media,
            // or a fresh merge of found parts) proves the
            // mismatch is not a cut download the queue could
            // resume - the next attempt would verify the same
            // file and fail the same way. Remember the job, so
            // the next attempt's verdict is terminal instead of
            // deleting the file and downloading it again
            // forever. A run that merely found the file
            // (skippedRun) sets nothing, so a corrupt old file
            // still gets its one delete + fresh re-download.
            // A repeated verdict ends the job: clear the marker
            // so a later manual retry starts clean.
            if (/repeated verification failure/.test(String(verdict.message || ''))) {
              this._verifyFailedFresh.delete(id);
            } else if (mediaDownloaded || mergedPath) {
              this._verifyFailedFresh.add(id);
            }
            this._ctls.delete(id);
            send({ type: 'error', message: verdict.message });
            return;
          }
        }
        // Round 25, E2: the verdict passed (or the fragments
        // were recovered) after an earlier fresh download failed
        // it - the job is finishing and the repeat marker is spent.
        this._verifyFailedFresh.delete(id);
        // Round 13, item 2: a run that moved 0 bytes of media -
        // the file was already on disk at the asked quality -
        // reports skipped, so the queue row's toast can say so
        // instead of "download finished" for a file that was
        // never fetched. A thumbnail re-fetch alone does not
        // clear it (see mediaAlready / mediaDownloaded above).
        // Round 20, item 2: the done event carries the landed
        // file's verified size, so the finished row shows the
        // file that is actually on disk - the last progress
        // estimate ends below it (Golden Berry best: row
        // 201.9/210.1 MB, file 215.9 MB; the Pinterest video row
        // ended on its 21 KB thumbnail-part total).
        // 6.1.41: a run that skipped on a file yt-dlp found is
        // "already downloaded" only when this job never moved
        // media bytes itself - an earlier attempt may have
        // downloaded the file and a retry then found it (VK
        // 144p: bytes landed during this job, row still read
        // "already downloaded"). Such a run is done, not skipped.
        const skippedRun = mediaAlready && !mediaDownloaded && !jobMovedMedia;
        let doneSize = recoveredSize || verdict.size || 0;
        // Round 27: a run that skipped on a file yt-dlp found
        // reports the file matching the ASKED quality - which
        // file that is depends on the shape. The probe matches
        // globally (round 22, N10: the largest exact-tag file
        // across all folders with this id), so it can name a
        // different folder's copy - pin 498's row read 23.7 MB
        // off a 24.8 MB file in another folder while the run
        // skipped on the 18.4 MB file in its own folder, which
        // carries the asked tag. But the file yt-dlp found is
        // not always the asked one either - the N10 shape has
        // yt-dlp skip on the plain base (a 2160p file) while the
        // asked 240p file sits in the other folder, and the row
        // must show the asked file. So: yt-dlp's found file
        // wins only when it carries the asked quality tag; the
        // probe's file wins otherwise (and when no height was
        // asked, as before).
        if (skippedRun) {
          const want = (preProbe && preProbe.want)
            || parseInt(job.requestedHeight, 10) || parseInt(job.maxHeight, 10) || 0;
          const stem = alreadyPath ? path.basename(alreadyPath).replace(/\.[^.]+$/, '') : '';
          const alreadyMatches = want > 0 && !!alreadyPath
            && new RegExp(`\\[${want}p\\]$`, 'i').test(stem);
          const skippedFile = (alreadyMatches && fs.existsSync(alreadyPath) ? alreadyPath : (preProbe && preProbe.existing)) || '';
          if (skippedFile) {
            try {
              const st = fs.statSync(skippedFile);
              if (st.isFile() && st.size > 0) doneSize = st.size;
            } catch (_) { /* keep the verifier's size */ }
          }
        }
        // Round 22, N11 (round-19 item 13, kept): a run that moved
        // 0 bytes of media must leave the disk as it found it -
        // the empty .part yt-dlp opened at the destination holds
        // nothing to resume from, so it goes. (The old
        // restorePreserved did this alongside putting the
        // preserved base back; the base no longer moves, but the
        // empty .part still must not linger.)
        if (skippedRun) {
          for (const p of [alreadyPath, lastDest]) {
            if (!p) continue;
            const part = `${p}.part`;
            try {
              if (fs.existsSync(part) && fs.statSync(part).size === 0) fs.rmSync(part, { force: true });
            } catch (_) { /* ignore */ }
          }
        }
        // 6.1.47: the done dir is the VERIFIED file's real folder.
        // lastDest comes from yt-dlp's console output and can lose
        // a whole non-ASCII path segment (a TikTok job in a Persian
        // platform folder was recorded under a path that does not
        // exist), which broke "Open download folder" on the job row
        // and in history even though the file itself was fine.
        // 6.2.8: a landed image under a bogus extension (the
        // TikTok ".image" cover sidecar, or an image job whose
        // source URL ends that way) gets its real extension
        // before the done event names the folder. A skipped run
        // leaves the disk as it found it.
        if (!skippedRun) {
          const cands = new Set([...(partDests || []), verdict.file || '', lastDest || '']);
          if (verdict.file) {
            try {
              const stem0 = path.basename(verdict.file).replace(/\.[^.]+$/, '');
              for (const n of fs.readdirSync(path.dirname(verdict.file))) {
                if (n.replace(/\.[^.]+$/, '') === stem0) cands.add(path.join(path.dirname(verdict.file), n));
              }
            } catch (_) { /* folder unreadable - candidates above still run */ }
          }
          for (const c of cands) {
            if (!c || /\.(mp4|webm|mkv|mov|m4v|m4a|mp3|opus|weba|aac|ogg|part|ytdl)$/i.test(c)) continue;
            const fixed = fixBogusImageExt(c);
            if (fixed !== c && verdict.file === c) verdict.file = fixed;
          }
        }
        const doneEv = { type: 'done', title: job.title, dir: verdict.file ? path.dirname(verdict.file) : (lastDest ? path.dirname(lastDest) : outDir), skipped: skippedRun, size: doneSize, file: verdict.file ? path.basename(verdict.file) : '' };
        // Round 23, N11: the variant tag lives on the .part but
        // the merge/finalise drops it (BBB 2160p landed as an
        // untagged 1.40 GB file) - apply it to the landed file
        // now, before the done event. Never on a skip (a run
        // that moved 0 bytes must leave the disk as it found it)
        // and never on an HLS-recovered file (the recovery
        // output already carries the template tag).
        if (!skippedRun && !recoveredSize && verdict.file) {
          const tagged = this._applyVariantTag(verdict.file, qualityVariant);
          if (tagged && tagged !== verdict.file) { doneEv.dir = path.dirname(tagged); doneEv.file = path.basename(tagged); }
          // Round 24, N11 backstop: the pre-run probe can still
          // miss (ffprobe failed on the lower file, or no file
          // was there to probe) and leave qualityVariant 0, so
          // a freshly downloaded file lands untagged over a
          // different-quality file - the hunt's shape exactly.
          // When the landed file probes at the asked height AND
          // another file of this video probes at a different
          // height, tag the landed file now. Round 25, YT-SKIP-2:
          // 'different' means the full signature - a 1080p60
          // landing over a 1080p30 file tags too. A first download
          // (no other file) keeps the plain base name, and a
          // file whose height is not the asked one is untouched.
          if (tagged === verdict.file && job.kind === 'video') {
            const wantH = parseInt(job.requestedHeight, 10) || parseInt(job.maxHeight, 10) || 0;
            const stem0 = path.basename(verdict.file, path.extname(verdict.file));
            if (wantH > 0 && !stem0.includes(` [${wantH}p]`)) {
              try {
                const landedProbe = await this._probeMedia(verdict.file).catch(() => null);
                const wantSig = wantSignature(job);
                const other = landedProbe && Number(landedProbe.height) === wantH
                  && !signaturesDiffer(probeSignature(landedProbe), wantSig)
                  ? this._findExistingMedia(outDir, resumeVid(), job, wantH, verdict.file) : '';
                const otherProbe = other ? await this._probeMedia(other).catch(() => null) : null;
                if (otherProbe && Number(otherProbe.height) > 0
                  && (Number(otherProbe.height) !== wantH
                    || signaturesDiffer(probeSignature(otherProbe), wantSig))) {
                  const tagged2 = this._applyVariantTag(verdict.file, wantH);
                  if (tagged2 && tagged2 !== verdict.file) { doneEv.dir = path.dirname(tagged2); doneEv.file = path.basename(tagged2); }
                }
              } catch (_) { /* backstop only: never fail a done run */ }
            }
          }
        }
        // Round 23, N26: delete this job's .resume-bak files on
        // disk too - clearResumeSnapshot only knows the ones
        // this process snapshotted, and a relaunch's run never
        // learns of the old ones (984,847,756 B survived Mario
        // 720p's completion).
        this._clearResumeBackups(outDir, resumeVid(), qualityVariant);
        // Round 22, N8: the job landed - its resume snapshots are
        // stale, delete them instead of leaving orphaned copies.
        clearResumeSnapshot();
        // 6.2.25: direct-file jobs fetch their thumbnail
        // sidecar here (see _fetchThumbnailSidecar) - yt-dlp's
        // --write-thumbnail had nothing to write for them.
        // The landed file's final name (variant tag applied
        // above) names the sidecar's stem.
        if (dlUrl && thumbMode === 'separate' && job.kind !== 'image' && !skipThumbnail) {
          const mediaFile = doneEv.file ? path.join(doneEv.dir, doneEv.file) : '';
          if (mediaFile) {
            const landed = await this._fetchThumbnailSidecar(job, mediaFile, routeProxy).catch(() => '');
            if (landed) send({ type: 'log', message: `thumbnail sidecar saved: ${path.basename(landed)}` });
          }
        }
        if (!subArgs.length) { this._ctls.delete(id); send(doneEv); return; }
        // The media is complete; subtitles follow as their own step. A
        // rate-limited (429) pass is retried once after a pause; any other
        // failure only warns - it never fails the finished download.
        // A cancel during this phase (the pass is tracked in _subJobs,
        // so cancel() reaches it) suppresses both sends (F3).
        send({ type: 'merging', message: 'subtitles' });
        (async () => {
          let r = await fetchSubsOnce();
          if (!r.ok && r.rateLimited && !ctl.canceled) {
            await new Promise((res) => setTimeout(res, 8000));
            if (!ctl.canceled) r = await fetchSubsOnce();
          }
          this._ctls.delete(id);
          if (ctl.canceled) return;
          if (!r.ok) send({ type: 'warning', message: 'subtitles-failed' });
          send(doneEv);
        })();
      });
    };

    // 6.2.25: a resolved direct file (Aparat, Reddit manifest,
    // LinkedIn) never rides aria2c. yt-dlp buffers the external
    // downloader's console readout (aria2c separates readouts
    // with \r, and its stdout is fully buffered through the
    // pipe), so the whole readout blob arrived in one chunk at
    // the END of the transfer: the row sat at 0% for the entire
    // Aparat download and jumped straight to done (owner report
    // 2026-12-15, reproduced live: 42 MB, pct 0 -> merging 0 ->
    // 100). The native downloader prints a [download] % line
    // every fraction of a second on the same direct route at
    // the same speed (measured 3.3 vs 3.6 MiB/s on the owner's
    // Aparat file), so the timeline moves live and the stall
    // watchdog sees real value changes. Ordinary direct-route
    // jobs keep aria2c; the \r split and the disk ticker below
    // cover their readout shape.
    run(!proxy && !!this.aria2Path() && !dlUrl, null);
    return id;
  }

  /**
   * Read a media file's streams and duration with the bundled
   * ffprobe (v6.1.0). Resolves null when no probe can run (no
   * ffprobe bundled, or it produced nothing parseable AND
   * exited cleanly - an environment problem, not evidence
   * about the file); a probe that ran and found nothing
   * readable resolves { streams: 0, duration: 0 }. The video
   * height (round 12, item 2) rides along: the tallest video
   * stream's height, 0 when the file has no video stream - the
   * re-download check compares it against the quality the job
   * asked for. Round 25, YT-SKIP-2: fps, codec and HDR ride
   * along too - the tallest video stream's frame rate, codec
   * family and transfer function - so the skip decision can
   * tell a 1080p30 file from the 1080p60 row that was asked for.
 */
  _probeMedia(file) {
    return new Promise((resolve) => {
      const dir = this.ffmpegDir();
      if (!dir) { resolve(null); return; }
      const exe = path.join(dir, process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe');
      if (!fs.existsSync(exe)) { resolve(null); return; }
      execFile(exe, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file],
        { windowsHide: true, timeout: 30000, maxBuffer: 4 * 1024 * 1024 },
        (err, stdout) => {
          let parsed = null;
          try { parsed = JSON.parse(String(stdout || '')); } catch (_) { parsed = null; }
          if (!parsed) { resolve(err ? { streams: 0, duration: 0, hasVideo: false, hasAudio: false, height: 0, fps: 0, codec: '', hdr: null } : null); return; }
          const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
          const video = streams.filter((s) => s && s.codec_type === 'video')
            .reduce((b, s) => (!b || (Number(s.height) || 0) > (Number(b.height) || 0) ? s : b), null);
          // Round 25, YT-SKIP-2: the tallest video stream's frame
          // rate (avg first, r_frame_rate as fallback), codec
          // family and HDR-ness. HDR rides the transfer function
          // (PQ smpte2084, HLG arib-std-b67) or mastering-display
          // side data; a stream declaring neither leaves hdr
          // unknown (null), never a false SDR.
          const transfer = String((video && video.color_transfer) || '').toLowerCase();
          const sideData = (video && Array.isArray(video.side_data_list)) ? video.side_data_list : [];
          const hdr = (transfer === 'smpte2084' || transfer === 'arib-std-b67'
            || sideData.some((d) => /mastering display|dolby vision/i.test(String((d && d.side_data_type) || ''))))
            ? true : ((transfer || sideData.length) ? false : null);
          resolve({
            streams: streams.length,
            duration: Number(parsed.format && parsed.format.duration) || 0,
            hasVideo: streams.some((s) => s && s.codec_type === 'video'),
            hasAudio: streams.some((s) => s && s.codec_type === 'audio'),
            height: streams.reduce((m, s) => (s && s.codec_type === 'video' ? Math.max(m, Number(s.height) || 0) : m), 0),
            fps: Math.round(parseFrameRate(video && (video.avg_frame_rate || video.r_frame_rate))) || 0,
            // 6.1.47: both rates ride along separately - a file
            // whose segments were appended once per retry keeps a
            // sane duration but its average rate multiplies (the
            // Pinterest pin probed avg 180 fps against r 59.94),
            // which is how the verifier tells it from a real file.
            avgFps: parseFrameRate(video && video.avg_frame_rate) || 0,
            rFps: parseFrameRate(video && video.r_frame_rate) || 0,
            frames: Number(video && video.nb_frames) || 0,
            codec: codecFamily(video && video.codec_name),
            hdr,
          });
        });
    });
  }

  /**
   * Strip the sound track from a landed video-only file
   * (6.1.49): stream-copy the video into a sibling temp file
   * with the bundled ffmpeg, re-probe it (video present, no
   * audio, real duration), then swap it over the original.
   * False on every doubt - the original stays untouched.
   */
  _stripAudioTrack(file) {
    return new Promise((resolve) => {
      const dir = this.ffmpegDir();
      if (!dir) { resolve(false); return; }
      const exe = path.join(dir, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
      if (!fs.existsSync(exe)) { resolve(false); return; }
      const tmp = `${file}.silent${path.extname(file) || '.mp4'}`;
      try { fs.rmSync(tmp, { force: true }); } catch (_) { /* ignore */ }
      execFile(exe, ['-v', 'error', '-y', '-i', file, '-map', '0:v', '-c', 'copy', '-an', tmp],
        { windowsHide: true, timeout: 300000, maxBuffer: 4 * 1024 * 1024 },
        async (err) => {
          const drop = () => { try { fs.rmSync(tmp, { force: true }); } catch (_) { /* ignore */ } };
          if (err) { drop(); resolve(false); return; }
          const probe = await this._probeMedia(tmp).catch(() => null);
          if (!probe || !probe.hasVideo || probe.hasAudio || !(probe.duration > 0)) {
            drop(); resolve(false); return;
          }
          try { fs.renameSync(tmp, file); } catch (_) {
            try { fs.copyFileSync(tmp, file); drop(); }
            catch (_) { resolve(false); return; }
          }
          resolve(true);
        });
    });
  }

  /**
   * Find a landed file by video id (v6.1.3 fix, TikTok/SoundCloud
   * 2026-12-02): when yt-dlp's stdout path is unusable - a title
   * outside the console codepage prints as '?' or U+FFFD, so the
   * folder the run wrote into cannot be named from the Destination
   * line - the per-video folder is still findable, because its name
   * always carries the ASCII video id in brackets. For media jobs
   * a real media file wins over a thumbnail when both are present.
   */
  _findByVideoId(outDir, vid, job) {
    if (!outDir || !vid) return '';
    let entries = [];
    try { entries = fs.readdirSync(outDir, { withFileTypes: true }); } catch (_) { return ''; }
    const needle = `[${vid}]`;
    const mediaRe = /\.(mp4|m4a|mkv|webm|mov|m4v|mp3|opus|ogg|oga|wav|flac|aac|ts)$/i;
    const wantMedia = job && (job.kind === 'video' || job.kind === 'audio');
    for (const e of entries) {
      if (!e.isDirectory() || !e.name.includes(needle)) continue;
      const dir = path.join(outDir, e.name);
      let files = [];
      try { files = fs.readdirSync(dir); } catch (_) { continue; }
      let best = -1; let bestPath = '';
      let bestMedia = -1; let bestMediaPath = '';
      for (const name of files) {
        if (/\.part$/i.test(name)) continue;
        // Round 24, N11: intermediates never answer (see
        // _findExistingMedia) - a [2160p].f315.webm is not the
        // run's file.
        if (isIntermediateMedia(name)) continue;
        const p = path.join(dir, name);
        let s = -1;
        try { const st = fs.statSync(p); s = st.isFile() ? st.size : -1; } catch (_) { s = -1; }
        if (s < 0) continue;
        if (s > best) { best = s; bestPath = p; }
        if (mediaRe.test(name) && s > bestMedia) { bestMedia = s; bestMediaPath = p; }
      }
      if (wantMedia && bestMediaPath) return bestMediaPath;
      if (bestPath) return bestPath;
    }
    return '';
  }

  // Round 20, item 2 follow-up: the verifier's fallback when a
  // run's own Destination path cannot be read back (a non-ASCII
  // title can mangle it in yt-dlp's console-codepage stdout).
  // _findByVideoId takes the FIRST folder carrying the id, but
  // one video can own two (an Aparat title fix moved later
  // downloads to a single-space folder while the old
  // double-space folder keeps the earlier files) - and the first
  // folder's file is the OLD one, so the finished row showed
  // the old 144p file's 18.7 MB for a fresh 240p download of
  // 40.4 MB. The file a run just landed has the freshest mtime
  // of all the id's files, so the newest file across every
  // matching folder is the run's own. Used only by the verifier
  // fallbacks; every other caller keeps _findByVideoId.
  _findNewestByVideoId(outDir, vid, job) {
    if (!outDir || !vid) return '';
    let entries = [];
    try { entries = fs.readdirSync(outDir, { withFileTypes: true }); } catch (_) { return ''; }
    const needle = `[${vid}]`;
    const mediaRe = /\.(mp4|m4a|mkv|webm|mov|m4v|mp3|opus|ogg|oga|wav|flac|aac|ts)$/i;
    const wantMedia = job && (job.kind === 'video' || job.kind === 'audio');
    let newest = -1; let newestPath = ''; let newestSize = -1;
    let newestMedia = -1; let newestMediaPath = ''; let newestMediaSize = -1;
    for (const e of entries) {
      if (!e.isDirectory() || !e.name.includes(needle)) continue;
      const dir = path.join(outDir, e.name);
      let files = [];
      try { files = fs.readdirSync(dir); } catch (_) { continue; }
      for (const name of files) {
        if (/\.part$/i.test(name)) continue;
        // Round 24, N11: intermediates never answer (see
        // _findExistingMedia).
        if (isIntermediateMedia(name)) continue;
        const p = path.join(dir, name);
        let st = null;
        try { st = fs.statSync(p); } catch (_) { st = null; }
        if (!st || !st.isFile()) continue;
        const mtime = st.mtimeMs || 0;
        if (mtime > newest || (mtime === newest && st.size > newestSize)) { newest = mtime; newestPath = p; newestSize = st.size; }
        if (mediaRe.test(name) && (mtime > newestMedia || (mtime === newestMedia && st.size > newestMediaSize))) { newestMedia = mtime; newestMediaPath = p; newestMediaSize = st.size; }
      }
    }
    if (wantMedia && newestMediaPath) return newestMediaPath;
    return newestPath;
  }

  /**
   * The video id to look a landed file up by: the job's own
   * sourceId first (the renderer sets it from info.id), else the
   * last bracketed group of the Destination folder - the outtmpl
   * always ends the folder name with [id], and the id is ASCII
   * even when the title around it is mangled past recovery.
   */
  _videoIdForVerify(job, v) {
    if (job && job.sourceId) return String(job.sourceId);
    for (const p of [v.lastDest, v.mergedPath, v.alreadyPath]) {
      if (!p) continue;
      const groups = [...path.dirname(String(p)).matchAll(/\[([^\]\[]+)\]/g)];
      if (groups.length) return groups[groups.length - 1][1];
    }
    return '';
  }

  /**
   * The video id of a job's own URL, for the re-download check
   * below (round 12, item 2): the renderer does not stamp every
   * video job with sourceId, but a YouTube watch/shorts/live/
   * embed/youtu.be URL carries its id in plain sight. Any other
   * host returns '' and the check stays off - the old behaviour
   * (trust the file yt-dlp finds) rather than a guess.
   */
  _youTubeIdFromUrl(url) {
    const u = String(url || '');
    const m = /[?&]v=([\w-]{6,})/.exec(u)
      || /youtu\.be\/([\w-]{6,})/.exec(u)
      || /youtube\.com\/(?:shorts|embed|live|v)\/([\w-]{6,})/.exec(u);
    return m ? m[1] : '';
  }

  /**
   * Round 22, N11: a re-download at a DIFFERENT quality than the
   * file on disk lands as its own tagged file instead of
   * overwriting anything (see _qualityVariantForDownload).
   * Same-quality re-downloads still skip with 0 bytes, and a
   * missing or unprobable file keeps the old behaviour. Resolves
   * null on every doubt - a missed re-download is the old bug,
   * a wrong decision would destroy a good file.
   */
  /**
   * Round 15, item 4: the two re-download checks probed the
   * same file with two sequential ffprobe spawns. One shared
   * probe answers both - { existing, probe, want }, or null on doubt.
   */
  /**
   * Round 20, item 8 (decision #8: the same quality on disk
   * skips, it never re-downloads): which on-disk file answers
   * "what quality do we already have?" The old answer was the
   * LARGEST media file in the folder - so a mislabelled orphan
   * (the 732 MB [360p] file that is really 2160p content)
   * hijacked every decision: a 1080p request against a true
   * 1080p base file read as a downgrade and really downloaded,
   * and a 720p request spawned yt-dlp only for it to skip on
   * its own. Preference now: the plain base file first (it IS
   * the destination a normal run writes, so it is the file the
   * skip/upgrade checks must judge), then the variant tagged
   * with the asked quality, then the largest file as before. A
   * tag that lies (content height != tag) is still caught by
   * the probe - the preference only picks WHICH file gets
   * probed. Video files win over audio-only ones at every step:
   * an audio-only download shares the plain stem, and probing
   * it would answer height 0 for a video question.
   */
  _findExistingMedia(outDir, vid, job, want, exclude) {
    if (!outDir || !vid) return '';
    const mediaRe = /\.(mp4|m4a|mkv|webm|mov|m4v|mp3|opus|ogg|oga|wav|flac|aac|ts)$/i;
    const videoRe = /\.(mp4|mkv|webm|mov|m4v|ts)$/i;
    const tagRe = /\s\[\d+p\]$/;
    let entries = [];
    try { entries = fs.readdirSync(outDir, { withFileTypes: true }); } catch (_) { return ''; }
    const needle = `[${vid}]`;
    // Round 22, N10: the exact-tag match wins GLOBALLY, not just
    // inside whichever folder readdir happens to return first.
    // One video can own two folders (the N7 pin shift), and the
    // first folder's base file used to answer for a re-add at a
    // quality that already existed as a tagged file in the other
    // folder - so the skip read the wrong file. When the asked
    // quality exists anywhere as a tagged file, that file
    // answers. Video files win over audio-only ones, as below.
    if (want > 0) {
      let bestExact = null;
      for (const e of entries) {
        if (!e.isDirectory() || !e.name.includes(needle)) continue;
        const dir = path.join(outDir, e.name);
        let files = [];
        try { files = fs.readdirSync(dir); } catch (_) { continue; }
        for (const name of files) {
          if (/\.part$/i.test(name) || !mediaRe.test(name)) continue;
          // Round 24, N11: a per-format part file or a merge temp
          // is not a finished download (see isIntermediateMedia)
          // - the [2160p].f315.webm / [2160p].temp.mp4 leftovers
          // answered the probe as a 2160p file, so a fresh 2160p
          // run took variant 0 and landed untagged.
          if (isIntermediateMedia(name)) continue;
          const stem = path.basename(name).replace(/\.[^.]+$/, '');
          if (!stem.endsWith(`[${want}p]`)) continue;
          const p = path.join(dir, name);
          if (exclude && p === exclude) continue;
          let s = -1;
          try { const st = fs.statSync(p); s = st.isFile() ? st.size : -1; } catch (_) { s = -1; }
          if (s < 0) continue;
          const video = videoRe.test(name);
          if (!bestExact || (video && !bestExact.video)
            || (video === bestExact.video && s > bestExact.size)) {
            bestExact = { path: p, size: s, video };
          }
        }
      }
      if (bestExact) return bestExact.path;
    }
    for (const e of entries) {
      if (!e.isDirectory() || !e.name.includes(needle)) continue;
      const dir = path.join(outDir, e.name);
      let files = [];
      try { files = fs.readdirSync(dir); } catch (_) { continue; }
      const media = [];
      for (const name of files) {
        if (/\.part$/i.test(name) || !mediaRe.test(name)) continue;
        // Round 24, N11: intermediates never answer (see above).
        if (isIntermediateMedia(name)) continue;
        const p = path.join(dir, name);
        let s = -1;
        try { const st = fs.statSync(p); s = st.isFile() ? st.size : -1; } catch (_) { s = -1; }
        if (s < 0) continue;
        media.push({ path: p, size: s, stem: path.basename(name).replace(/\.[^.]+$/, ''), video: videoRe.test(name) });
      }
      if (!media.length) continue;
      const video = media.filter((m) => m.video);
      const pool = video.length ? video : media;
      const largest = (list) => list.reduce((b, m) => (m.size > b.size ? m : b), list[0]);
      // Round 20, item 8 (corrected in phase 3): the variant
      // tagged with the asked quality comes FIRST - a re-request
      // at a quality that already exists as a file must see that
      // file, or the skip never fires (the base-first order made
      // a Rick 360p re-add read the 2160p base as a downgrade and
      // spawn yt-dlp, which then skipped on its own). Then the
      // plain base file (its height drives upgrade/downgrade),
      // then the largest file. A file can be excluded (see
      // _existingMediaProbe's lying-tag fallback below).
      const rest = exclude ? pool.filter((m) => m.path !== exclude) : pool;
      if (!rest.length) continue;
      const largestRest = (list) => list.reduce((b, m) => (m.size > b.size ? m : b), list[0]);
      if (want > 0) {
        const exact = rest.filter((m) => m.stem.endsWith(`[${want}p]`));
        if (exact.length) return largestRest(exact).path;
      }
      // 6.1.49: [audio]/[video] tagged files are other kinds'
      // products, never the plain base a video job judges.
      const base = rest.filter((m) => !tagRe.test(m.stem) && !/\s\[(audio|video)\]$/.test(m.stem));
      if (base.length) return largestRest(base).path;
      return largestRest(rest).path;
    }
    return '';
  }

  // Round 20, item 13 follow-up: the pin's cover picture
  // re-downloaded on every re-run - the video skip shortcut is
  // video-only, so the image job always spawned yt-dlp and
  // rewrote the same bytes (the .jpg kept its size, only its
  // mtime moved). The photo lives at the plain name, Title
  // [id].jpg, in the content's own folder; a file already there
  // skips the same way. .webp is the thumbnail sidecar, never
  // the photo, and a [Np] tag would be a video variant - both
  // are excluded, so a video folder's sidecars never fake a
  // photo, and one photo of a multi-photo post never stands
  // for another (each photo's stem ends with its own id).
  _findExistingImage(outDir, job) {
    if (!outDir || !job || job.kind !== 'image') return '';
    const sid = job.sourceId && String(job.sourceId);
    if (!sid) return '';
    const needle = `[${sid}]`;
    let entries = [];
    try { entries = fs.readdirSync(outDir, { withFileTypes: true }); } catch (_) { return ''; }
    for (const e of entries) {
      if (!e.isDirectory() || !e.name.includes(needle)) continue;
      let files = [];
      try { files = fs.readdirSync(path.join(outDir, e.name)); } catch (_) { continue; }
      for (const name of files) {
        if (!/\.(jpe?g|png)$/i.test(name)) continue;
        const stem = name.replace(/\.[^.]+$/, '');
        if (!stem.endsWith(needle)) continue;
        const p = path.join(outDir, e.name, name);
        try { if (fs.statSync(p).isFile() && fs.statSync(p).size > 0) return p; } catch (_) { /* next */ }
      }
    }
    return '';
  }

  async _existingMediaProbe(job, outDir) {
    // 6.1.49: a video-only job never skips on the plain file -
    // the silent picture is its own tagged file, and the
    // height probe cannot tell it from the full download.
    if (!job || job.kind !== 'video' || job.videoOnly) return null;
    const want = parseInt(job.requestedHeight, 10)
      || parseInt(job.maxHeight, 10) || 0;
    if (want <= 0) return null;
    // Round 25, A3: an Aparat URL carries its hash in plain
    // sight, like a YouTube URL carries its id - a job without
    // sourceId (old queue restore, batch add) still finds its
    // own [hash] folder. Same rescue _pinnedTitle already has.
    const vid = (job.sourceId && String(job.sourceId))
      || aparat.aparatHash(job.url)
      || this._youTubeIdFromUrl(job.url);
    if (!vid) return null;
    let existing = this._findExistingMedia(outDir, vid, job, want);
    if (!existing) return null;
    let probe = await this._probeMedia(existing).catch(() => null);
    if (!probe) return null;
    // Round 26 (6.1.41): an audio-only file must never answer
    // for a VIDEO job - an .m4a from an audio-only download of
    // the same video made the video job skip as 'already
    // downloaded' with the audio's size and no video file on
    // disk (probe-6141 step B). Fail open: only a probe that
    // positively shows real streams with no video stream
    // counts as audio-only - an unparsed probe (streams 0)
    // or one that says nothing about streams keeps the old
    // answer. Fall through to the next candidate (the audio
    // file excluded); if no file on disk has a video stream,
    // there is no existing video.
    const noVideo = (p) => p && p.hasVideo === false && (p.streams || 0) > 0;
    if (noVideo(probe)) {
      const second = this._findExistingMedia(outDir, vid, job, want, existing);
      if (!second) return null;
      const probe2 = await this._probeMedia(second).catch(() => null);
      if (!probe2 || noVideo(probe2)) return null;
      existing = second; probe = probe2;
    }
    // Round 20, item 8 (phase-3 correction): a tag that lies
    // about its content must not answer for its tag - the 732 MB
    // [360p] orphan is really 2160p content, so a 360p request
    // that takes it reads a 2160p file as a downgrade. When the
    // tagged file's probed height is not the asked height, let
    // the base file decide instead. Round 25, YT-SKIP-2: the
    // same holds for fps, HDR and codec - a [1080p] tag that
    // holds 60 fps must not answer a 30 fps request.
    const stem = path.basename(existing).replace(/\.[^.]+$/, '');
    if (want > 0 && stem.endsWith(`[${want}p]`)
      && (Number(probe.height) !== want || signaturesDiffer(probeSignature(probe), wantSignature(job)))) {
      const second = this._findExistingMedia(outDir, vid, job, want, existing);
      if (second) {
        const probe2 = await this._probeMedia(second).catch(() => null);
        if (probe2) return { existing: second, probe: probe2, want };
      }
    }
    return { existing, probe, want };
  }

  /**
   * Round 22, N11: the ONE quality decision for a re-download,
   * replacing the round-12 force-overwrite check, the round-14
   * downgrade variant, and the round-18 preserve move. When a
   * file already on disk probes at a DIFFERENT height than the
   * job asked for - higher OR lower - the run downloads the
   * asked quality as its own tagged file (`Title [id] [Np].mp4`)
   * in the same folder, and the file on disk is never touched.
   * The old split was the bug: the upgrade path only knew how
   * to overwrite in place, and the preserve move that was
   * supposed to save the base bailed whenever a variant of that
   * quality already existed - so the round-21 human test watched
   * a 2160p download destroy the 1080p base. Same quality
   * returns 0 (the skip applies), as do no height asked, no file
   * on disk, no probe, and a file with no video stream - every
   * doubt resolves 0, which keeps the old skip.
   * The height asked for is the picker's own field
   * (requestedHeight), else the playlist height cap the job
   * already carries as maxHeight. maxHeight must NOT be set
   * from the picker for the check alone: it also steers the
   * format selector and gates the relaxed-format retry
   * (_usesDefaultFormat), so a display fact would change
   * what gets downloaded. requestedHeight feeds this check
   * and, since round 19 item 5, caps the 'best' format
   * selector too - deliberately, so a 'best' download
   * matches the label the picker showed.
   */
  async _qualityVariantForDownload(job, outDir, shared) {
    if (!job || job.kind !== 'video' || job.videoOnly) return 0;
    const want = parseInt(job.requestedHeight, 10)
      || parseInt(job.maxHeight, 10) || 0;
    if (want <= 0) return 0;
    const found = shared || await this._existingMediaProbe(job, outDir).catch(() => null);
    if (!found) return 0;
    const have = Number(found.probe.height) || 0;
    if (have <= 0) return 0;
    if (have !== want) return want;
    // Round 25, YT-SKIP-2: same height is not the same quality -
    // a 1080p30 file must not answer a 1080p60 request, nor an SDR
    // file an HDR one, nor a VP9 file an AV1 one. Unknown on either
    // side keeps the old skip ('best' and pre-fix jobs ask height only).
    return signaturesDiffer(probeSignature(found.probe), wantSignature(job)) ? want : 0;
  }

  /**
   * Round 25, E3: a lying variant tag occupies the variant run's
   * own destination. _qualityVariantForDownload correctly plans
   * a `[360p]` file when the only `[360p]` on disk really holds
   * 2160p content - but the variant output template names
   * exactly that file, so yt-dlp sees it, says "has already
   * been downloaded" and the row reports a false skip of the
   * 2160p file. Before the run spawns, move the occupant aside
   * under its TRUE height tag (`[2160p]`): the content is
   * preserved, coexistence holds (both qualities end up on disk,
   * each correctly tagged), and the variant destination is free
   * for yt-dlp to really download into. Never overwrites: when
   * a true-height file already exists the occupant takes a
   * ` (2)` suffix, the same convention as _uniqueLandingName.
   * Only the file at the run's own destination is touched - a
   * lying tag in another folder cannot collide with this run,
   * so it is left alone - and only when the shared probe's own
   * witness is that file (see the gate below). Resolves the
   * (possibly updated) shared probe on every doubt: no probe,
   * no occupant, a true tag, or
   * a failed move all keep the old behaviour. A `.part`/`.ytdl`
   * sibling of the occupant moves with it, so the fresh variant
   * run cannot resume from the lying file's fragments.
   */
  async _retitleLyingVariant(job, outDir, qualityVariant, shared, dlUrl) {
    const want = Number(qualityVariant) || 0;
    if (!job || job.kind !== 'video' || want <= 0) return shared;
    const pinned = this._pinnedTitle(job, outDir, qualityVariant, dlUrl);
    if (!pinned) return shared;
    const folder = path.join(outDir, files.sanitizeFileName(`${pinned.title} [${pinned.vid}]`));
    const stem = `${pinned.title} [${pinned.vid}] [${want}p]`;
    let names = [];
    try { names = fs.readdirSync(folder); } catch (_) { return shared; }
    const mediaRe = /\.(mp4|m4a|mkv|webm|mov|m4v|mp3|opus|ogg|oga|wav|flac|aac|ts)$/i;
    const occupantName = names.find((n) => mediaRe.test(n)
      && path.basename(n).replace(/\.[^.]+$/, '') === stem
      && !isIntermediateMedia(n));
    if (!occupantName) return shared;
    // Round 20, item 8 doctrine: when the exact-tag file's
    // probe disagrees with its tag, the BASE decides - the
    // tag is not rewritten on that file's probe alone. The
    // retitle below only fires when the shared probe's own
    // witness IS the occupant (no other file answered, the
    // hunt's E3 shape): the engine then knows, from the file
    // it itself chose, that the destination holds the wrong
    // quality. When another file answers, the tag is left
    // alone - renaming on a single disagreeing probe would
    // also move a true variant file whenever a probe cannot
    // tell files apart (the r15 coexistence harness probes
    // every file at one height).
    const occupant = path.join(folder, occupantName);
    if (!shared || shared.existing !== occupant) return shared;
    const probe = await this._probeMedia(occupant).catch(() => null);
    const have = probe ? Number(probe.height) || 0 : 0;
    if (have <= 0 || have === want) return shared;
    const ext = path.extname(occupantName);
    const trueStem = `${pinned.title} [${pinned.vid}] [${have}p]`;
    let target = path.join(folder, `${trueStem}${ext}`);
    for (let i = 2; fs.existsSync(target); i++) target = path.join(folder, `${trueStem} (${i})${ext}`);
    try {
      fs.renameSync(occupant, target);
    } catch (_) {
      try {
        if (fs.existsSync(target)) return shared;
        fs.copyFileSync(occupant, target);
        fs.rmSync(occupant, { force: true });
      } catch (_) { return shared; }
    }
    for (const suffix of ['.part', '.ytdl']) {
      try {
        const sibling = path.join(folder, `${occupantName}${suffix}`);
        if (fs.existsSync(sibling)) fs.renameSync(sibling, `${target}${suffix}`);
      } catch (_) { /* the media moved; a stuck sibling is harmless */ }
    }
    if (shared && shared.existing === occupant) return { ...shared, existing: target };
    return shared;
  }

  /**
   * Round 13, item 2: is the media already on disk AND its
   * sidecar thumbnail already next to it? yt-dlp's
   * --write-thumbnail deletes and rewrites the thumbnail on
   * every run, even a run that skips the media - so a
   * same-quality re-download refreshed the thumbnail's mtime
   * for nothing. When both files are there, the caller drops
   * the flag for this run. Resolves false on every doubt (no
   * id, no media file, no sidecar, unreadable folder): a
   * missed skip is the old behaviour, a wrong skip would
   * leave a fresh download thumb-less.
   */
  async _thumbnailAlreadyOnDisk(job, outDir, qualityVariant, shared) {
    if (!job || (job.kind !== 'video' && job.kind !== 'audio')) return false;
    // Round 22, N10: when the caller already probed the file that
    // matches the asked quality, the thumbnail check reads THAT
    // file's own folder and stem. The old lookup answered for the
    // first folder's file (_findByVideoId), so a tagged variant's
    // thumbnail never counted, the skip shortcut never fired, and
    // a yt-dlp run reported the wrong file's size. For a variant
    // run only the variant's own thumbnail counts - the base's
    // thumbnail next to it must not skip the fresh variant's.
    if (shared && shared.existing) {
      const dir = path.dirname(shared.existing);
      const stem = path.basename(shared.existing).replace(/\.[^.]+$/, '');
      const plain = stem.replace(/\s\[\d+p\]$/, '');
      const wantStem = qualityVariant
        ? `${plain} [${parseInt(qualityVariant, 10)}p]`
        : stem;
      let names = [];
      try { names = fs.readdirSync(dir); } catch (_) { return false; }
      return names.some((n) => {
        if (n === path.basename(shared.existing)) return false;
        if (!/\.(jpe?g|png|webp)$/i.test(n)) return false;
        const s = path.basename(n).replace(/\.[^.]+$/, '');
        return s === wantStem || (!qualityVariant && s === plain);
      });
    }
    // Round 25, A3: same Aparat-URL rescue as _existingMedia-
    // Probe above - a skipped run must not rewrite the thumbnail.
    const vid = (job.sourceId && String(job.sourceId))
      || aparat.aparatHash(job.url)
      || this._youTubeIdFromUrl(job.url);
    if (!vid) return false;
    const existing = this._findByVideoId(outDir, vid, job);
    if (!existing) return false;
    const dir = path.dirname(existing);
    // Round 15, item 3: a variant's thumbnail wears the variant
    // tag too (`Title [id] [144p].webp`), so its stem never matches
    // the largest file's stem. For a variant run, match the variant file itself.
    // A variant file not yet on disk is a fresh variant: its
    // thumbnail is still fetched, as before.
    let stem = path.basename(existing).replace(/\.[^.]+$/, '');
    if (qualityVariant) {
      const q = parseInt(qualityVariant, 10);
      const mediaRe = /\.(mp4|m4a|mkv|webm|mov|m4v|mp3|opus|ogg|oga|wav|flac|aac|ts)$/i;
      let names = [];
      try { names = fs.readdirSync(dir); } catch (_) { return false; }
      const variant = names.find((n) => mediaRe.test(n) && n.includes(`[${vid}]`) && n.includes(`[${q}p]`));
      if (!variant) return false;
      stem = path.basename(variant).replace(/\.[^.]+$/, '');
    } else {
      // Round 19, item 13: the base may have been preserved
      // aside as `... [Np].mp4` while its sidecar keeps the
      // plain stem - match that stem too, or a skipped run
      // re-fetches the thumbnail for nothing.
      stem = stem.replace(/\s\[\d+p\]$/, '');
    }
    let names = [];
    try { names = fs.readdirSync(dir); } catch (_) { return false; }
    return names.some((n) => {
      if (n === path.basename(existing)) return false;
      if (!/\.(jpe?g|png|webp)$/i.test(n)) return false;
      return path.basename(n).replace(/\.[^.]+$/, '') === stem;
    });
  }

  /**
   * The completion verdict for a yt-dlp run that exited 0
   * (v6.1.0, the owner's false-completion report). Exit 0 alone
   * proved nothing in v6.0.0: a truncated file already sitting
   * at the destination was trusted ("has already been
   * downloaded"), and a merge could produce a short or
   * track-less file in silence. The verdict demands:
   *   - the output file exists and is not empty;
   *   - every part this run freshly downloaded is on disk at
   *     (nearly) the size the run itself reported, and a merged
   *     output holds (nearly) the sum of its parts;
   *   - for media jobs, the final file probes as readable
   *     media when ffprobe is bundled, a merged video that had
   *     a sound part still has its sound track, and a file the
   *     run merely FOUND (or merged) plays for (nearly) the
   *     source's duration when the job knows it.
   * A file the run merely found and the verdict rejects is
   * deleted: left in place, the retry would find and trust it
   * again forever - unless it is the product of a fresh
   * download that already failed verification once (round 25,
   * E2: preserveAlready): then the file is kept, the message
   * carries '(repeated verification failure)', and the queue
   * fails the row at once instead of looping. Margins (75-80%)
   * exist because yt-dlp's
   * reported totals are estimates on some sites - a DASH manifest
   * overshot the real bytes by ~18% in the run-D PC verification
   * (2026-12-02), failing a complete 155 MB merge at the old 85%
   * margin; the owner's case (200 MB of 2 GB) sits far below
   * every margin.
   */
  async _verifyYtOutput(v) {
    const job = v.job || {};
    const parts = Array.isArray(v.parts) ? v.parts : [];
    const partDests = Array.isArray(v.partDests) ? v.partDests : [];
    const isFreshPart = (i) => !(v.sawAlready && partDests[i] && partDests[i] === v.alreadyPath);
    let file = '';
    let size = 0;
    // The total a part's size is judged against: the LATEST progress
    // estimate (finalKb), not the biggest one seen (totalKb). HLS/DASH
    // totals balloon mid-download - a Pinterest HLS total ran 12 -> 47
    // MiB before settling at 6.18 for a 5.64 MiB file - so judging
    // against the max condemns complete files. Parts recorded before
    // finalKb existed (or with no progress lines) fall back to totalKb.
    const reportedKb = (p) => (p && p.finalKb > 0 ? p.finalKb : (p && p.totalKb) || 0);
    const stat = (p) => {
      try { const st = fs.statSync(p); return st.isFile() ? st.size : -1; } catch (_) { return -1; }
    };
    const failIncomplete = (message) => {
      // Round 25, E2: a rejection under preserveAlready is a
      // repeat - a fresh download of this job already failed
      // the same check once, so deleting the file and
      // downloading it again can only repeat the failure.
      // Keep the user's file and mark the message so the
      // queue fails the row at once (HARD_FAILURE).
      if (v.preserveAlready) return { ok: false, message: `${message} (repeated verification failure)` };
      if (v.sawAlready && file) { try { fs.rmSync(file, { force: true }); } catch (_) { /* ignore */ } }
      return { ok: false, message };
    };
    if (v.mergedPath) {
      size = stat(v.mergedPath);
      let mergedFile = v.mergedPath;
      if (size < 0) {
        // The merge line came from stdout too - the same mangling
        // can hide it. Recover the file by video id instead - the
        // newest file, so a second folder for the same id cannot
        // hand back an older quality's file (round 20, item 2).
        mergedFile = this._findNewestByVideoId(v.outDir, this._videoIdForVerify(job, v), job);
        size = mergedFile ? stat(mergedFile) : -1;
        if (size < 0) return failIncomplete('the merge finished without leaving its file behind');
      }
      file = mergedFile;
      let expected = 0;
      // One entry per destination: yt-dlp re-prints a Destination
      // line when it restarts a file inside one run, and the same
      // file would then count twice toward the expected total.
      const seenDests = new Set();
      parts.forEach((p, i) => {
        if (!isFreshPart(i) || !(reportedKb(p) > 1)) return;
        const d = partDests[i];
        if (d) {
          if (seenDests.has(d)) return;
          seenDests.add(d);
        }
        // Round 21, item 2: a thumbnail sidecar is not media -
        // its bytes must not inflate the expected merged size
        // (a small merged file plus its thumbnail would read as
        // incomplete). An image job's own file is exempt, as in
        // the progress sum above.
        if (isThumbnailDest(d, job.kind)) return;
        expected += reportedKb(p) * 1024;
      });
      if (expected > 0 && size < expected * 0.75) {
        return failIncomplete('incomplete download: the merged file is much smaller than its parts');
      }
    } else {
      // Every freshly downloaded part must be on disk at the
      // size its own progress reported; a part the run found
      // already downloaded only has to exist (the probe below
      // is its judge).
      for (let i = 0; i < parts.length; i++) {
        const dest = partDests[i];
        if (!dest) continue;
        const s = stat(dest);
        if (s < 0) {
          // The destination path came from yt-dlp's stdout, which
          // on Windows is printed in the console codepage: a
          // non-ASCII title can mangle it (U+2019 -> U+FFFD) while
          // the real file sits on disk. Do not fail here - the
          // folder scan below is the fallback for exactly this
          // case, and the media probe is the final judge of what
          // it finds (v6.1.3 fix, TikTok/SoundCloud 2026-12-02).
          continue;
        }
        if (isFreshPart(i) && reportedKb(parts[i]) > 1 && s < reportedKb(parts[i]) * 1024 * 0.8) {
          return failIncomplete('incomplete download: the file on disk is much smaller than the download reported');
        }
      }
      const main = v.alreadyPath || v.lastDest || '';
      size = main ? stat(main) : -1;
      if (size < 0) {
        // The named destinations are gone (a post-processor
        // renamed the output): take the largest file in the
        // folder the run wrote into.
        let best = -1;
        let bestPath = '';
        if (v.lastDest) {
          try {
            for (const name of fs.readdirSync(path.dirname(v.lastDest))) {
              if (/\.part$/i.test(name)) continue;
              const p = path.join(path.dirname(v.lastDest), name);
              const s = stat(p);
              if (s > best) { best = s; bestPath = p; }
            }
          } catch (_) { /* no folder to scan */ }
        }
        if (best < 0) {
          // The folder itself is unnameable from stdout (its title
          // mangled past recovery) - find it by video id instead,
          // newest first, so a second folder for the same id
          // cannot hand back an older quality's file (round 20,
          // item 2 follow-up: the Aparat 240p row showed the old
          // 144p file's 18.7 MB instead of the fresh 40.4 MB).
          bestPath = this._findNewestByVideoId(v.outDir, this._videoIdForVerify(job, v), job);
          best = bestPath ? stat(bestPath) : -1;
        }
        if (best < 0) return failIncomplete('the download ended without leaving a file behind');
        file = bestPath; size = best;
      } else {
        file = main;
      }
    }
    if (size <= 0) return failIncomplete('the downloaded file is empty');
    if (job.kind === 'video' || job.kind === 'audio') {
      const probe = await this._probeMedia(file);
      if (probe) {
        if (!probe.streams || !(probe.duration > 0)) {
          return failIncomplete('the downloaded file could not be read back as media');
        }
        const wantDur = Number(job.duration) || 0;
        // v6.1.4: the duration check applies to EVERY probed media
        // file, not only to already-downloaded or merged ones. The
        // old precondition let the PIN1 ffmpeg-HLS retry through:
        // that retry lands a direct single file (no [Merger] line,
        // no already-downloaded), so the check was skipped exactly
        // for the 2-second file of a 15-second video - and the job
        // reported "done". Threshold 0.85, from measurements
        // (2026-12-04): every known-good file probes within 0.4%
        // of its expected duration (zoo 19.064/19, Bunny
        // 634.624/634.62, TikTok 25.917/25.92, Aparat
        // 265.613/265.61, PIN2 120.316/120.32, SoundCloud
        // 176.608/176.61, muxed PIN1 15.019/15) - a 37x margin.
        if (wantDur > 0 && probe.duration < wantDur * 0.85) {
          return failIncomplete('incomplete download: the file plays much shorter than the source');
        }
        // 6.1.47: duplicated HLS segments keep the source duration
        // (the timestamps repeat) while the average frame rate
        // multiplies - the Pinterest pin landed at avg 180 fps
        // against an r_frame_rate of 59.94 with 4,440 frames for a
        // 740-frame video, and passed every check above. A real
        // file's average rate never doubles its nominal rate.
        if (job.kind === 'video' && probe.avgFps > 0 && probe.rFps > 0
          && probe.avgFps > probe.rFps * 2) {
          return failIncomplete('incomplete download: duplicated HLS segments in the file');
        }
        if (job.kind === 'video' && v.mergedPath) {
          const audioPart = partDests.some((d) => /\.(m4a|opus|weba|mp3|aac|ogg|wma)$/i.test(String(d || '')));
          if (audioPart && probe.hasVideo && !probe.hasAudio) {
            return failIncomplete('the merged file is missing its sound track');
          }
        }
        if (job.kind === 'video' && job.videoOnly && probe.hasVideo && probe.hasAudio) {
          // 6.1.49: a muxed source (Instagram's single file, a
          // TikTok/Facebook combined format) lands with its
          // sound still on - the remuxer skips a file already
          // in mp4, so its -an never ran. Strip here with the
          // bundled ffmpeg (stream copy, no re-encode): the
          // job asked for the picture only, so a file that
          // still carries sound is not done.
          const stripped = await this._stripAudioTrack(file);
          if (!stripped) {
            return failIncomplete('the video-only file still carries its sound track');
          }
          size = stat(file);
          if (size <= 0) return failIncomplete('the downloaded file is empty');
        }
      }
    }
    // Leftover HLS fragments (v6.1.7, round 7; narrowed round 25,
    // P1): a clean merge deletes its fragment parts, so leftovers
    // CAN mean the stream was not consumed whole - the ffmpeg-HLS
    // retry stalls after ~2 s on a slow proxy and exits clean, and
    // a job with no known duration would otherwise accept that
    // stub as complete. But the native attempt's fragments also
    // survive: the ffmpeg retry rewrites the whole stream and
    // never touches them, so the old blanket check condemned
    // complete files for dead fragments. Fragments condemn the
    // file only when they hold materially more bytes than it does,
    // i.e. content it lacks: a complete re-download duplicates the
    // fragments' bytes (pin 498: ratio 1.05), a 2 s stub is
    // outweighed several-fold; 1.5x leaves room for container
    // overhead on both sides.
    if ((job.kind === 'video' || job.kind === 'audio') && file) {
      try {
        const dir = path.dirname(file);
        let fragBytes = 0;
        for (const n of fs.readdirSync(dir)) {
          if (!/\.part-Frag\d+\.part$/i.test(n)) continue;
          try { fragBytes += fs.statSync(path.join(dir, n)).size; } catch (_) { /* ignore */ }
        }
        if (fragBytes > size * 1.5) {
          return failIncomplete('incomplete download: HLS fragments remain unmerged');
        }
      } catch (_) { /* unreadable folder - the probe above already spoke */ }
    }
    return { ok: true, file, size };
  }

  // Round 23, N11: the variant tag lives on the .part file but
  // the merge/finalise drops it - BBB 2160p completed as an
  // untagged 1,500,118,345 B file. Apply the tag to the landed
  // file (same directory, rename; copy+delete fallback when a
  // rename cannot cross the boundary). Never overwrites: when
  // the tagged target already exists the file is left alone.
  // Returns the final path (renamed or original).
  _applyVariantTag(file, qualityVariant) {
    const v = Number(qualityVariant) || 0;
    if (v <= 0 || !file) return file;
    const tag = ` [${v}p]`;
    const dir = path.dirname(file);
    const ext = path.extname(file);
    const stem = path.basename(file, ext);
    if (stem.includes(tag)) return file;
    const target = path.join(dir, `${stem}${tag}${ext}`);
    try {
      if (fs.existsSync(target)) return file;
      fs.renameSync(file, target);
      return target;
    } catch (_) {
      try {
        if (fs.existsSync(target)) return file;
        fs.copyFileSync(file, target);
        fs.rmSync(file, { force: true });
        return target;
      } catch (_) { return file; }
    }
  }

  // Round 23, N26: delete this job's .resume-bak files after a
  // verified success. clearResumeSnapshot() only knows the
  // backups this process snapshotted; after a relaunch a new
  // run never learns of the old .resume-bak file, and the hunt
  // watched 984,847,756 B survive Mario 720p's completion.
  // Only the backups matching this job's variant go (a tagged
  // one for variant > 0, an untagged one for variant 0), so a
  // concurrent different-quality row's snapshot is preserved.
  // Callers run this on success paths only - after the final
  // file is verified complete. Returns how many were removed.
  _clearResumeBackups(outDir, vid, qualityVariant) {
    if (!outDir || !vid) return 0;
    const needle = `[${vid}]`;
    const v = Number(qualityVariant) || 0;
    const tag = v > 0 ? `[${v}p]` : '';
    let removed = 0;
    let entries = [];
    try { entries = fs.readdirSync(outDir, { withFileTypes: true }); } catch (_) { return 0; }
    for (const e of entries) {
      if (!e.isDirectory() || !e.name.includes(needle)) continue;
      const dir = path.join(outDir, e.name);
      let names = [];
      try { names = fs.readdirSync(dir); } catch (_) { continue; }
      for (const name of names) {
        if (!/\.resume-bak\.(part|ytdl)$/i.test(name)) continue;
        // The folder already matched the video id, but the file
        // inside it must too - a folder holds other videos'
        // files as well (a [720p] backup of another video in
        // this video's folder is not this job's snapshot).
        if (!name.includes(needle)) continue;
        const hasTag = tag ? name.includes(tag) : !/\[\d+p\]/.test(name);
        if (!hasTag) continue;
        try { fs.rmSync(path.join(dir, name), { force: true }); removed += 1; } catch (_) { /* ignore */ }
      }
    }
    return removed;
  }

  /**
   * Group yt-dlp HLS fragment parts by their fragment set:
   * "<title>.<formatId>.mp4.part-Frag<N>.part" -> key
   * "<title>.<formatId>.mp4". Returns a Map key -> [{ n, name }]
   * with each list sorted by fragment number. Pure (no disk
   * access beyond the names handed in).
   */
  _groupHlsFragments(names) {
    const groups = new Map();
    for (const name of names || []) {
      const m = /^(.*)\.part-Frag(\d+)\.part$/i.exec(String(name));
      if (!m) continue;
      const key = m[1];
      const n = parseInt(m[2], 10);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ n, name });
    }
    for (const list of groups.values()) list.sort((a, b) => a.n - b.n);
    return groups;
  }

  /**
   * Binary concatenation of fragment files in order (the
   * fragments are fMP4 media segments without a standalone init:
   * Frag1 carries ftyp+moov, so plain concatenation yields a
   * valid file - proven on the PIN1 leftovers, 2026-12-04).
   * Returns the byte count written. Synchronous: the caller
   * probes the output right after.
   */
  /**
   * One fragment file's real segment (6.1.47): when a byte-range
   * fragment request conflicts, yt-dlp retries it by APPENDING the
   * same segment to the .part-Frag file again - the Pinterest pin's
   * fragments each held their segment exactly six times (initial
   * attempt + five retries), and concatenating them rebuilt a
   * file with every segment repeated. A fragment that is an exact
   * whole-number repetition of one byte block is that shape; keep
   * one copy. Anything else passes through untouched.
   */
  _dedupeRepeatedFragment(buf) {
    const len = buf.length;
    // Largest repetition count first: six copies of one segment
    // also read as two copies of a triple-length block, and the
    // single segment is the one to keep. The 1 KB floor keeps a
    // small real segment from being trimmed to a sub-block.
    for (let k = 12; k >= 2; k--) {
      if (len % k !== 0) continue;
      const unit = len / k;
      if (unit < 1024) continue;
      const first = buf.subarray(0, unit);
      let repeated = true;
      for (let i = 1; i < k; i++) {
        if (!buf.subarray(i * unit, (i + 1) * unit).equals(first)) { repeated = false; break; }
      }
      if (repeated) return first;
    }
    return buf;
  }

  _concatFragments(files, out) {
    const fd = fs.openSync(out, 'w');
    let bytes = 0;
    try {
      for (const f of files) {
        const buf = this._dedupeRepeatedFragment(fs.readFileSync(f));
        fs.writeSync(fd, buf);
        bytes += buf.length;
      }
    } finally {
      fs.closeSync(fd);
    }
    return bytes;
  }

  /**
   * Rebuild a complete media file from on-disk HLS fragments
   * (v6.1.4, Pinterest PIN1): the pin's HLS byte-ranges are
   * shifted, so the native downloader rejects every fragment and
   * the ffmpeg-HLS retry lands only the first ~2 s - but the
   * full fragments sit on disk unmuxed. Group them per track,
   * concat each group in fragment order, merge video+audio with
   * ffmpeg stream-copy, and verify the result against the
   * expected duration before it takes the failed file's name.
   * Returns { ok: true, file, size, fragments, duration } or
   * { ok: false }. Never throws; a failure leaves the fragments
   * on disk for diagnosis or a manual mux.
   */
  async _recoverHlsFragments({ job, outDir, lastDest }) {
    const rmQuiet = (p) => { try { fs.rmSync(p, { force: true }); } catch (_) { /* ignore */ } };
    try {
      const dir = lastDest ? path.dirname(lastDest) : outDir;
      if (!dir || !lastDest) return { ok: false };
      let names;
      try { names = fs.readdirSync(dir); } catch (_) { return { ok: false }; }
      const groups = this._groupHlsFragments(names);
      if (groups.size === 0) return { ok: false };
      const ffmpegDir = this.ffmpegDir();
      if (!ffmpegDir) return { ok: false };
      const ffmpeg = path.join(ffmpegDir, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
      if (!fs.existsSync(ffmpeg)) return { ok: false };
      const isVideoJob = job.kind === 'video';
      // Concat + probe each group; classify by what it carries.
      // The format id is not trusted to tell video from audio
      // (it varies per site) - the probe decides.
      const temps = [];
      let videoCombined = '';
      let audioCombined = '';
      let videoKey = '';
      let audioKey = '';
      let fragments = 0;
      let fragBytes = 0;
      for (const [key, list] of groups) {
        const combined = path.join(dir, `.r4-combined-${process.pid}-${temps.length}.tmp`);
        fragBytes += this._concatFragments(list.map((f) => path.join(dir, f.name)), combined);
        temps.push(combined);
        fragments += list.length;
        const probe = await this._probeMedia(combined);
        if (!probe || !probe.streams || !(probe.duration > 0)) continue;
        if (probe.hasVideo && !videoCombined) { videoCombined = combined; videoKey = key; }
        else if (probe.hasAudio && !audioCombined) { audioCombined = combined; audioKey = key; }
      }
      const deliverable = isVideoJob ? videoCombined : (audioCombined || videoCombined);
      if (!deliverable) { temps.forEach(rmQuiet); return { ok: false }; }
      // Merge video+audio (stream copy + faststart - the exact
      // command proven on the PIN1 leftovers), or take the single
      // track as-is.
      let merged = deliverable;
      if (videoCombined && audioCombined) {
        // The temp output needs a real media extension: ffmpeg
        // chooses the muxer from it, and '.tmp' makes it refuse
        // ("Unable to choose an output format"). Take the
        // destination's extension (usually .mp4).
        const ext = path.extname(lastDest) || '.mp4';
        merged = path.join(dir, `.r4-merged-${process.pid}${ext}`);
        temps.push(merged);
        const code = await new Promise((resolve) => {
          execFile(ffmpeg, ['-y', '-v', 'error', '-i', videoCombined, '-i', audioCombined, '-c', 'copy', '-movflags', '+faststart', merged],
            { windowsHide: true, timeout: 120000 }, (err) => resolve(err ? 1 : 0));
        });
        if (code !== 0 || !fs.existsSync(merged)) { temps.forEach(rmQuiet); return { ok: false }; }
      }
      const probe = await this._probeMedia(merged);
      const wantDur = Number(job.duration) || 0;
      let mergedSize = 0;
      try { mergedSize = fs.statSync(merged).size; } catch (_) { mergedSize = 0; }
      // The rebuild must carry the fragments' bytes (v6.1.7,
      // round 7): the duration guard alone is skipped when the
      // job's duration is unknown, and a stream-copy merge of a
      // 2 s stub from 11 MB of fragments must not pass as the
      // complete file. A real merge carries ~all of the bytes.
      const good = probe && probe.streams > 0 && probe.duration > 0
        && (!isVideoJob || probe.hasVideo)
        && (!audioCombined || probe.hasAudio)
        && (wantDur <= 0 || probe.duration >= wantDur * 0.85)
        && (fragBytes <= 0 || mergedSize >= fragBytes * 0.5);
      if (!good) { temps.forEach(rmQuiet); return { ok: false }; }
      // Land it over the failed file (copy, not rename: the
      // destination exists and a Windows rename refuses to
      // overwrite it).
      const size = fs.statSync(merged).size;
      fs.copyFileSync(merged, lastDest);
      temps.forEach(rmQuiet);
      // Consumed fragments go: yt-dlp deletes its fragment parts
      // on a successful merge, and so do we - the merged file is
      // verified, the parts are redundant. Unclassified groups
      // stay (they were not part of the rebuild).
      for (const key of [videoKey, audioKey]) {
        if (!key) continue;
        for (const f of groups.get(key) || []) rmQuiet(path.join(dir, f.name));
      }
      return { ok: true, file: lastDest, size, fragments, duration: probe.duration };
    } catch (_) {
      return { ok: false };
    }
  }

  /**
   * Verify a landed file against the digest its job carries
   * (job.sha256 first, else job.sha1 - both base64url without
   * padding, the form Google Play declares them in). Jobs without
   * a digest pass trivially. A mismatch means the bytes are not
   * what the source promised: the caller deletes the file and
   * fails the job rather than hand over a corrupt download.
   */
  async _verifyDigest(filePath, job) {
    const algo = job && job.sha256 ? 'sha256' : (job && job.sha1 ? 'sha1' : null);
    if (!algo) return true;
    const expected = String(job[algo]).replace(/=+$/, '');
    const actual = await new Promise((resolve) => {
      const h = crypto.createHash(algo);
      const rs = fs.createReadStream(filePath);
      rs.on('data', (c) => h.update(c));
      rs.on('error', () => resolve(''));
      rs.on('end', () => resolve(h.digest('base64url').replace(/=+$/, '')));
    });
    return !!actual && actual === expected;
  }

  /**
   * True when a landed file is really an HTML page wearing the
   * target file's name (v4.9). Sites behind a JavaScript anti-bot
   * shield - and login walls - answer a plain download with their
   * challenge / sign-in page at HTTP 200; until this check existed
   * the app saved that page as the "file" and reported success
   * (the owner's repeat page-scan report: every download from the
   * academy site landed as the same few-KB HTML document). A file
   * whose name says it IS a page (.html/.htm/.xhtml) is exempt.
   */
  _sniffHtmlPage(filePath, name) {
    if (/\.(html?|xhtml)$/i.test(String(name || ''))) return false;
    try {
      const fd = fs.openSync(filePath, 'r');
      const buf = Buffer.alloc(512);
      const n = fs.readSync(fd, buf, 0, 512, 0);
      fs.closeSync(fd);
      let head = buf.subarray(0, n).toString('utf8');
      if (head.charCodeAt(0) === 0xFEFF) head = head.slice(1); // BOM
      head = head.trimStart().toLowerCase();
      return head.startsWith('<!doctype') || head.startsWith('<html')
        || head.startsWith('<head') || head.startsWith('<body');
    } catch (_) { return false; }
  }

  /**
   * Full landing check for direct file downloads: the HTML-page
   * sniff above, then the expected size, then the digest check.
   * Returns { ok } or { ok: false, message }.
   *
   * The size check is v6.1.0: when the job KNOWS its file's size
   * (job.expectedSize, bytes - Google Play declares each file's
   * size next to its digest), a landed file of any other size
   * is not the file, whatever the transfer engine believed. The
   * owner's v6.0.0 report was a download marked complete at a
   * fraction of its real size; a job may now only complete at
   * exactly the size its source promised.
   */
  async _verifyFile(filePath, job, name) {
    if (this._sniffHtmlPage(filePath, name)) {
      return { ok: false, message: 'the site sent a web page instead of the file (it may need a sign-in or a browser check first)' };
    }
    const expected = Number(job && job.expectedSize) || 0;
    if (expected > 0) {
      let size = -1;
      try { size = fs.statSync(filePath).size; } catch (_) { size = -1; }
      if (size !== expected) {
        return { ok: false, message: `incomplete download: the file on disk is ${size < 0 ? 'missing' : `${size} bytes`} but should be ${expected} bytes` };
      }
    }
    if (!(await this._verifyDigest(filePath, job))) {
      return { ok: false, message: 'integrity check failed (digest mismatch)' };
    }
    return { ok: true };
  }

  /**
   * Post-verify step for a landed direct file (v6.1.7, round 7,
   * item 3): a video file with no audio stream is a silent
   * download - the Instagram file path's failure mode (the CDN URL
   * is downloaded as-is, no merge, no audio check). When the job
   * carries its page URL (job.sourceUrl - the renderer attaches
   * the post URL to IG file jobs), re-download the page through
   * yt-dlp (bestvideo + bestaudio) and swap the repaired file in.
   * Without a page URL the silent file still lands, but a warning
   * event says so instead of silent success. Only video files are
   * probed; images, audio and documents skip the probe entirely,
   * and a missing/unreadable ffprobe leaves the file as-is.
   */
  async _finishFileDownload(dest, job, proxy, send, outDir) {
    // 6.2.8: an image file under a bogus extension (".image")
    // gets its real one before the done event names it.
    if (!/\.(mp4|webm|mkv|mov|m4v|m4a|mp3|opus|weba|aac|ogg)$/i.test(dest)) {
      dest = fixBogusImageExt(dest);
    }
    // 6.2.31: a page-scan pick named by its link text landed
    // extensionless and would not open. The bytes are the last
    // witness when neither the name nor the answer named a type.
    dest = fixExtensionlessFile(dest);
    const done = () => {
      let size = 0;
      try { size = fs.statSync(dest).size; } catch (_) { /* size stays 0 */ }
      send({
        type: 'done', title: job.title, dir: outDir,
        file: path.basename(dest), size,
      });
    };
    if (!/\.(mp4|webm|mkv|mov|m4v)$/i.test(dest)) { done(); return; }
    let probe = null;
    try { probe = await this._probeMedia(dest); } catch (_) { probe = null; }
    if (!probe || !probe.hasVideo || probe.hasAudio) { done(); return; }
    const page = (job && typeof job.sourceUrl === 'string') ? job.sourceUrl : '';
    if (page) {
      send({ type: 'log', message: 'downloaded video has no sound; re-downloading with audio' });
      // Round 10, item 3: the repair re-downloads for up to 300 s
      // with no progress events - without this the row sits frozen
      // at "downloading" next to a finished file on disk.
      send({ type: 'merging', message: 'repairing silent video' });
      let repaired = false;
      try { repaired = await this._repairSilentFile(dest, page, proxy, job); } catch (_) { repaired = false; }
      if (repaired) { done(); return; }
    }
    send({ type: 'warning', message: 'ig-audio-missing' });
    done();
  }

  /**
   * Re-download a silent video from its page URL with yt-dlp
   * (bestvideo + bestaudio) and swap the audible file in place
   * of the silent one. Returns true when the replacement landed
   * and probes with an audio stream; false otherwise (the
   * original file is untouched).
   */
  async _repairSilentFile(dest, pageUrl, proxy, job) {
    const repairOut = dest + '.repair';
    // Clear a stale repair file first: yt-dlp skips a download
    // whose destination already exists, so a leftover from an
    // earlier attempt would silently 'succeed' with old bytes.
    // The template pins %(ext)s - without it yt-dlp wrote the
    // file to the template path literally (no .mp4), and the
    // probe below looked in the wrong place (v6.1.7, round 7).
    try { fs.rmSync(repairOut, { force: true }); } catch (_) { /* ignore */ }
    try { fs.rmSync(repairOut + '.mp4', { force: true }); } catch (_) { /* ignore */ }
    const args = [
      '--no-warnings', '--no-playlist',
      '--socket-timeout', '20', '--retries', '2',
      '-f', 'bestvideo[ext=mp4]+bestaudio[ext=m4a]/bestvideo+bestaudio/best',
      '-o', repairOut + '.%(ext)s',
      ...(proxy ? ['--proxy', String(proxy)] : []),
      ...(job && job.cookiesFile ? ['--cookies', String(job.cookiesFile)] : []),
      ...(job && job.cookiesBrowser ? ['--cookies-from-browser', String(job.cookiesBrowser)] : []),
      String(pageUrl),
    ];
    try { await this._exec(args, 300000); } catch (_) { return false; }
    // The template pins %(ext)s, so the landed file is
    // repairOut + '.mp4'; fall back to the bare template path
    // for a yt-dlp that wrote it literally.
    let landed = repairOut + '.mp4';
    if (!fs.existsSync(landed) && fs.existsSync(repairOut)) landed = repairOut;
    let probe = null;
    try { probe = await this._probeMedia(landed); } catch (_) { probe = null; }
    if (!probe || !probe.hasAudio) {
      try { fs.rmSync(landed, { force: true }); } catch (_) { /* ignore */ }
      return false;
    }
    try { fs.renameSync(landed, dest); } catch (_) { return false; }
    return true;
  }

  /**
   * The landing name for a direct download (v5.0.3, fuzz
   * finding): a name whose complete file already sits in the
   * folder - or is claimed by a live job - gains a " (2)",
   * " (3)"... suffix instead of silently overwriting the
   * earlier download. A lone .part does NOT force a suffix:
   * that is this job's own resume, and renaming would orphan
   * the partial. The claim is held in _activeDests until the
   * job's terminal event.
   */
  _uniqueLandingName(outDir, name) {
    if (!this._activeDests) this._activeDests = new Set();
    const taken = (n) => {
      const dest = path.join(outDir, n);
      if (this._activeDests.has(dest)) return true;
      return fs.existsSync(dest) && !fs.existsSync(dest + '.part');
    };
    let land = name;
    if (taken(land)) {
      const ext = path.extname(name);
      const stem = ext ? name.slice(0, -ext.length) : name;
      for (let i = 2; i < 1000 && taken(land); i++) land = `${stem} (${i})${ext}`;
    }
    this._activeDests.add(path.join(outDir, land));
    return land;
  }

  /**
   * Direct non-media file download (.zip/.pdf/.apk/.torrent/...):
   * the file lands flat in the downloads dir under its real name.
   * Uses the bundled aria2c when present (it also parses with the
   * same readout parser; an http(s) proxy is forwarded, a SOCKS
   * tunnel cannot be - aria2c has no SOCKS support, so the transfer
   * then goes direct), else a plain node https stream.
   */
  /**
   * 6.2.31: the finished file's path once the answer's own
   * naming is known. Content-Disposition beats the final
   * address, which beats Content-Type; a name that already
   * carries a known extension keeps it unless the disposition
   * proves another. Never overwrites a landed file.
   */
  _landedDest(outDir, name, meta) {
    const m = meta || {};
    const dispName = files.dispositionFileName(m.contentDisposition);
    const proven = files.knownExtOfName(dispName);
    const ext = proven
      || files.knownExtOfName('x.' + files.urlExtension(m.finalUrl || ''))
      || files.extFromContentType(m.contentType);
    const finalName = files.fileNameWithExt(name, ext, proven);
    let dest = path.join(outDir, finalName);
    if (finalName !== name && fs.existsSync(dest)) {
      const dot = finalName.lastIndexOf('.');
      const stem = dot > 0 ? finalName.slice(0, dot) : finalName;
      const suffix = dot > 0 ? finalName.slice(dot) : '';
      for (let i = 2; fs.existsSync(dest); i++) {
        dest = path.join(outDir, `${stem} (${i})${suffix}`);
      }
    }
    return dest;
  }

  _downloadFile(job, proxy) {
    const outDir = job.outDir || process.env.USERPROFILE;
    if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });
    // An explicit landing name wins over the URL's last segment:
    // mirror routes (APKPure) and CDN URLs (Instagram, GitHub
    // assets) name nothing useful - the card that created the job
    // knows the real file name.
    const wantedRaw = job.fileName ? files.sanitizeFileName(job.fileName) || files.fileNameFromUrl(job.url)
      : files.fileNameFromUrl(job.url);
    // 6.2.31: the scan pick's own extension (or the address's)
    // rides the landing name from the start, so the .part, the
    // queue row and the finished file all carry it.
    const wanted = files.fileNameWithExt(wantedRaw,
      job.fileExt || files.urlExtension(job.url));
    const id = job.id || `j${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
    if (this._jobs.has(id)) return id;
    const name = this._uniqueLandingName(outDir, wanted);
    const ctl = this._newCtl(id);
    // Registered so cancel() can release the landing claim even for
    // engines whose cancel path is deliberately silent (F9: a leaked
    // claim suffixed every later download of the same file " (2)").
    this._destClaims.set(id, path.join(outDir, name));
    const send = (e) => {
      if (e.type === 'done' || e.type === 'error') {
        if (this._activeDests) this._activeDests.delete(path.join(outDir, name));
        this._destClaims.delete(id);
        this._ctls.delete(id);
      }
      this.emit('event', { id, ...e, url: job.url, title: job.title });
    };
    send({ type: 'start' });

    // Site files ride the app's web session first (v4.10; scan
    // picks since v4.9). The session is a real browser context: it
    // carries the site's sign-in AND the clearance cookie of any
    // JavaScript anti-bot shield. The plain downloaders below have
    // neither - on the academy site every scanned file
    // "downloaded" as the shield's HTML challenge page while the
    // queue reported success, and plain links to protected files
    // failed outright. Through the session the same URL answers
    // with the real file. Jobs carrying API headers (token flows
    // that are not browser requests at all) skip the session and
    // keep their engines below. A NETWORK failure in the session
    // (a stalled tunnel route, a dropped connection) falls back
    // to those engines instead of failing the job: the other road
    // may still reach the file. An HTML answer stays terminal -
    // the site answered in the signed-in context with a page, and
    // the cold engines would only get the same page.
    const useSession = !!this._fetchViaSession && !job.headers
      && (job.fromScan || job.viaSession);
    if (useSession) {
      const dest = path.join(outDir, name);
      const part = dest + '.part';
      const controller = new AbortController();
      const handle = { kill: () => { try { controller.abort(); } catch (_) { /* ignore */ } } };
      this._jobs.set(id, handle);
      // 6.2.31: progress is measured over a window, not per
      // chunk - one small chunk in 2 ms read as 33 MB/s next to
      // a 500 KB/s average, and no remaining time was ever sent.
      let winSize = 0;
      let winAt = Date.now();
      let fetchMeta = null;
      (async () => {
        try {
          fetchMeta = await this._fetchViaSession(job.url, part, {
            signal: controller.signal,
            onProgress: (received, total) => {
              const now = Date.now();
              const doneAll = total > 0 && received >= total;
              if (!doneAll && now - winAt < 500) return;
              const secs = Math.max(0.001, (now - winAt) / 1000);
              const speedBps = Math.max(0, (received - winSize) / secs);
              winSize = received; winAt = now;
              send({
                type: 'progress',
                pct: total > 0 ? Math.min(99, Math.round((received / total) * 100)) : 0,
                downloaded: Math.round(received / 1024),
                total: Math.round(total / 1024),
                speed: Math.round(speedBps / 1024),
                eta: total > received && speedBps > 0
                  ? etaText((total - received) / speedBps) : '',
              });
            },
          });
        } catch (e) {
          this._jobs.delete(id);
          // The partial stays on disk (v5.0.4): the legacy fallback
          // below resumes it (curl -C -, aria2 --continue, Range) -
          // deleting it here forced every flaky-route retry to start
          // from byte 0. A wrong-content partial cannot occur on this
          // path (verification happens after a complete fetch).
          // A cancel already emitted its own event - stay silent.
          if (controller.signal.aborted) return;
          // A network-level failure gets one more chance on the
          // plain engines below: the other route may reach it.
          send({ type: 'log', message: `web session download failed (${String((e && e.message) || e || 'download failed').slice(0, 160)}); trying the plain downloaders` });
          legacyDownload();
          return;
        }
        this._jobs.delete(id);
        const verdict = await this._verifyFile(part, job, name);
        if (verdict.ok) {
          // A failed rename must not report success (v5.0): the
          // file stays on disk as .part - recoverable by hand -
          // but the queue row has to say so, not claim "done"
          // for a file the Downloads page cannot even list.
          const landed = this._landedDest(outDir, name, fetchMeta);
          let renameErr = null;
          try { fs.renameSync(part, landed); } catch (e) { renameErr = e; }
          if (renameErr) {
            send({ type: 'error', message: `rename-failed: ${(renameErr && renameErr.message) || renameErr}` });
          } else {
            await this._finishFileDownload(landed, job, proxy, send, outDir);
          }
        } else {
          try { fs.rmSync(part, { force: true }); } catch (_) { /* ignore */ }
          send({ type: 'error', message: verdict.message });
        }
      })();
    }

    const legacyDownload = () => {
    // SOCKS route (the app tunnel): neither aria2c (HTTP proxies
    // only) nor the Node https fallback (no proxy support) can
    // carry a SOCKS route - until v4.3 both silently went DIRECT,
    // which is why Play files failed on the owner's network while
    // the protocol itself answered through the tunnel: Google's
    // CDN direct is reset-prone there, the tunnel is not. curl
    // speaks SOCKS natively, so file jobs on a SOCKS route ride
    // curl, with the same contract as the other engines: job
    // headers in, .part on disk, digest verified before the
    // rename, progress + done/error events out.
    if (proxy && /^socks/i.test(proxy)) {
      const dest = path.join(outDir, name);
      const part = dest + '.part';
      const headerArgs = [];
      if (job.headers && typeof job.headers === 'object') {
        for (const [k, v] of Object.entries(job.headers)) {
          if (v) headerArgs.push('-H', `${k}: ${v}`);
        }
      }
      // Resume (v5.0.4, F12): a surviving .part from an earlier
      // attempt (a killed app, a failed session-engine try) is
      // continued, not restarted - but only when it exists, since
      // -C - against a range-less server fails a fresh download.
      let resumePart = false;
      let resumeSize = 0;
      try { resumeSize = fs.statSync(part).size; resumePart = resumeSize > 0; } catch (_) { /* fresh */ }
      const args = [
        '-sS', '-L', '--fail', '--retry', '5', '--retry-delay', '3',
        ...(resumePart ? ['-C', '-'] : []),
        // Stall floor (v5.0.4, F6): under 1 KB/s for a full minute
        // is a trickle, not a slow download - abort so the queue
        // slot frees instead of pinning for the 6 h cap.
        '--speed-limit', '1024', '--speed-time', '60',
        // Time caps (v5.0): a wedged route (SOCKS accepts, never
        // answers) otherwise holds the job at 0 speed forever.
        // The connect cap fails a dead route fast; the overall
        // cap is generous - a large file on a slow tunnel still
        // finishes - but finite.
        '--connect-timeout', '20', '--max-time', '21600',
        // Schannel revocation checks hard-fail when the revocation
        // server is unreachable (this network, through a tunnel):
        // soft-fail them - chain validation stays on, a positively
        // revoked certificate still fails.
        '--ssl-revoke-best-effort',
        '--proxy', String(proxy).replace(/^socks5:\/\//i, 'socks5h://'),
        ...headerArgs,
        // 6.2.31: keep the answer's headers - the disposition
        // name and content type name the finished file's type.
        '-D', part + '.headers',
        '-o', part, '--', job.url,
      ];
      const child = spawn(process.platform === 'win32' ? 'curl.exe' : 'curl',
        args, { windowsHide: true });
      this._jobs.set(id, child);
      let lastError = '';
      child.stderr.on('data', (chunk) => {
        const t = chunk.toString();
        if (/error|failed|curl:/i.test(t)) lastError = t.trim().slice(0, 240);
        if (t.trim()) send({ type: 'log', message: t.trim().slice(0, 300) });
      });
      // Round 25, P6: the row sat at 0% with no sizes for the
      // whole download - send the size the job already knows
      // (job.expectedSize, bytes; _verifyFile already holds the
      // landing to it) as the total, with the pct. With no known
      // size there is nothing honest to divide by: total/pct stay 0.
      const totalKb = Math.round((Number(job && job.expectedSize) || 0) / 1024);
      // Round 25, P6 (P11 sibling): seed the speed baseline from
      // the resumed .part, so the first tick reports fresh bytes
      // only instead of the whole resumed prefix as speed.
      let lastSize = resumeSize;
      let lastAt = Date.now();
      const timer = setInterval(() => {
        try {
          const st = fs.statSync(part);
          // Round 25, P6 sub-note: emit only when the size moved -
          // a tick with no new bytes used to refresh lastProgressAt,
          // so a stalled download never looked stalled.
          if (st.size === lastSize) return;
          const now = Date.now();
          const speedKb = Math.max(0, Math.round(((st.size - lastSize) / 1024) / Math.max(0.001, (now - lastAt) / 1000)));
          lastSize = st.size; lastAt = now;
          const downloadedKb = Math.round(st.size / 1024);
          send({ type: 'progress', pct: totalKb > 0 ? Math.min(99, Math.round((downloadedKb / totalKb) * 100)) : 0, downloaded: downloadedKb, total: totalKb, speed: speedKb, eta: totalKb > downloadedKb && speedKb > 0 ? etaText((totalKb - downloadedKb) / speedKb) : '' });
        } catch (_) { /* the .part file appears once data flows */ }
      }, 700);
      child.on('error', (err) => {
        clearInterval(timer);
        this._jobs.delete(id);
        if (ctl.canceled) return; // F2: cancel already spoke for this run
        send({ type: 'error', message: `failed to start curl: ${(err && err.message) || err}` });
      });
      child.on('close', async (code) => {
        clearInterval(timer);
        this._jobs.delete(id);
        if (ctl.canceled) return; // F2
        if (code !== 0) {
          // The .part stays: a retry resumes it via -C - (F12).
          send({ type: 'error', message: lastError || `curl download failed (exit ${code})` });
          return;
        }
        const verdict = await this._verifyFile(part, job, name);
        if (verdict.ok) {
          // Same rule as the session branch (v5.0): a failed
          // rename is an error, never a "done" - the file stays
          // as .part on disk for the user to recover by hand.
          let meta = null;
          try {
            const dump = fs.readFileSync(part + '.headers', 'utf8');
            const blocks = dump.split(/\r?\n\r?\n/).filter((b) => /^HTTP\//i.test(b.trim()));
            const last = blocks[blocks.length - 1] || '';
            const grab = (h) => {
              const m = new RegExp('^' + h + ':\\s*(.+)$', 'im').exec(last);
              return m ? m[1].trim() : '';
            };
            meta = { contentDisposition: grab('content-disposition'), contentType: grab('content-type') };
          } catch (_) { /* headers are a naming hint, not a gate */ }
          try { fs.rmSync(part + '.headers', { force: true }); } catch (_) { /* ignore */ }
          const landed = this._landedDest(outDir, name, meta);
          let renameErr = null;
          try { fs.renameSync(part, landed); } catch (e) { renameErr = e; }
          if (renameErr) {
            send({ type: 'error', message: `rename-failed: ${(renameErr && renameErr.message) || renameErr}` });
          } else {
            await this._finishFileDownload(landed, job, proxy, send, outDir);
          }
        } else {
          try { fs.rmSync(part, { force: true }); } catch (_) { /* ignore */ }
          send({ type: 'error', message: verdict.message });
        }
      });
      return;
    }

    const aria = this.aria2Path();
    if (aria) {
      const headerArgs = [];
      if (job.headers && typeof job.headers === 'object') {
        for (const [k, v] of Object.entries(job.headers)) {
          if (v) headerArgs.push('--header', `${k}: ${v}`);
        }
      }
      const args = [
        '--no-conf', '--console-log-level=warn', '--summary-interval=0',
        '--download-result=hide', '--file-allocation=none',
        // Time caps (v5.0), mirroring the curl branch: a route
        // that accepts and never answers must fail, not hang.
        '--connect-timeout=20', '--timeout=60',
        // Stall floor (v5.0.4, F6): a sub-1 KB/s trickle closes
        // and retries instead of pinning its queue slot for hours.
        '--lowest-speed-limit=1K',
        '-x', '16', '-s', '16', '-k', '1M',
        '--allow-overwrite=true', '--auto-file-renaming=false',
        // Stage into .part and verify before the rename, like every
        // other engine (v5.0.4, F5): aria2 used to download straight
        // to the final name, so a cancelled/killed run left a
        // truncated file wearing the real name - and the landing
        // uniquifier then treated it as a completed download.
        // --continue resumes the staged partial on a retry.
        '--continue=true',
        // Its own retry plan (v6.0.0): aria2 gives up after 5
        // tries by default; a flaky route deserves more, each
        // one resuming the staged partial via --continue.
        '--max-tries=8', '--retry-wait=3',
        ...headerArgs,
        ...(job.rateLimitKb && job.rateLimitKb > 0 ? ['--max-overall-download-limit', `${job.rateLimitKb}K`] : []),
        ...(proxy && /^https?:\/\//i.test(proxy) ? ['--all-proxy', proxy] : []),
        '--dir', outDir, '--out', `${name}.part`, '--', job.url,
      ];
      const child = spawn(aria, args, { windowsHide: true });
      this._jobs.set(id, child);
      let lastError = '';
      child.stdout.on('data', (chunk) => {
        for (const line of chunk.toString().split('\n')) {
          const a = this._parseAriaLine(line);
          if (a && a.totalKb) {
            send({ type: 'progress', pct: Math.min(99, a.pct), downloaded: a.downKb, total: a.totalKb, speed: a.speedKb, eta: a.eta });
          }
        }
      });
      child.stderr.on('data', (chunk) => {
        const t = chunk.toString();
        if (/error|failed/i.test(t)) lastError = t.trim().slice(0, 240);
        if (t.trim()) send({ type: 'log', message: t.trim().slice(0, 300) });
      });
      child.on('error', (err) => {
        this._jobs.delete(id);
        if (ctl.canceled) return; // F2
        send({ type: 'error', message: `failed to start aria2c: ${(err && err.message) || err}` });
      });
      child.on('close', async (code) => {
        this._jobs.delete(id);
        if (ctl.canceled) return; // F2 - the .part stays for a resume
        if (code !== 0) {
          send({ type: 'error', message: lastError || `aria2c exited with code ${code}` });
          return;
        }
        const part = path.join(outDir, `${name}.part`);
        const landed = path.join(outDir, name);
        const verdict = await this._verifyFile(part, job, name);
        if (verdict.ok) {
          let renameErr = null;
          try { fs.renameSync(part, landed); } catch (e) { renameErr = e; }
          try { fs.rmSync(`${part}.aria2`, { force: true }); } catch (_) { /* ignore */ }
          if (renameErr) {
            send({ type: 'error', message: `rename-failed: ${(renameErr && renameErr.message) || renameErr}` });
          } else {
            await this._finishFileDownload(landed, job, proxy, send, outDir);
          }
        } else {
          try { fs.rmSync(part, { force: true }); } catch (_) { /* ignore */ }
          try { fs.rmSync(`${part}.aria2`, { force: true }); } catch (_) { /* ignore */ }
          send({ type: 'error', message: verdict.message });
        }
      });
      return;
    }

    // Node http(s) fallback: follow redirects, stream to a .part
    // file, verify, then rename. Direct route only (no proxy).
    // v5.0.4 (team review F8/F11/F12 + providers R3-2): plain-http
    // URLs work (the module follows the URL's protocol - https.get
    // used to throw synchronously and strand the job with no
    // terminal event); a surviving .part is resumed with a Range
    // request; redirect hops are re-checked against the blocklist;
    // and the .part is verified BEFORE it takes the final name,
    // like every other engine.
    const dest = path.join(outDir, name);
    const part = dest + '.part';
    let req = null;
    let settled = false;
    const fail = (msg, keepPart) => {
      if (settled) return;
      settled = true;
      this._jobs.delete(id);
      if (ctl.canceled) return; // F2: cancel already spoke for this run
      if (!keepPart) { try { fs.rmSync(part, { force: true }); } catch (_) { /* ignore */ } }
      send({ type: 'error', message: msg });
    };
    const handle = {
      pid: 0,
      kill: () => { try { if (req) req.destroy(); } catch (_) { /* ignore */ } },
    };
    this._jobs.set(id, handle);
    const startedAt = Date.now();
    let received = 0;
    let total = 0;
    let nodeMeta = null;
    // P5 (round 25): speed counts this attempt's bytes only.
    // received still carries the resumed prefix, which inflates it.
    let freshKb = 0;
    const get = (u, hops) => {
      if (settled) return;
      if (hops > 5) { fail('too many redirects'); return; }
      let parsed;
      try { parsed = new URL(u); } catch (_) { fail('invalid url'); return; }
      if (hops > 0 && isBlocked(u)) { fail('blocked by the built-in filter'); return; }
      const mod = parsed.protocol === 'http:' ? http : https;
      let resumeAt = 0;
      try { resumeAt = fs.statSync(part).size; } catch (_) { /* fresh */ }
      const reqHeaders = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
        ...((job.headers && typeof job.headers === 'object') ? job.headers : {}),
      };
      if (resumeAt > 0) reqHeaders.Range = `bytes=${resumeAt}-`;
      try {
        req = mod.get(u, { headers: reqHeaders }, (res) => {
          if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
            res.resume();
            get(new URL(res.headers.location, u).toString(), hops + 1);
            return;
          }
          const append = res.statusCode === 206 && resumeAt > 0;
          if (res.statusCode !== 200 && !append) { res.resume(); fail(`HTTP ${res.statusCode}`, true); return; }
          nodeMeta = {
            finalUrl: u,
            contentType: res.headers['content-type'] || '',
            contentDisposition: res.headers['content-disposition'] || '',
          };
          const len = parseInt(res.headers['content-length'] || '0', 10);
          received = append ? resumeAt / 1024 : 0;
          freshKb = 0;
          total = (append ? resumeAt + len : len) / 1024;
          // Exact byte accounting for the completion check
          // (v6.1.0): the KB floats above drive the progress
          // bar; these integers decide whether the job may
          // complete. expectedBytes is 0 when the server named
          // no length (a chunked answer) - nothing to check.
          let receivedBytes = append ? resumeAt : 0;
          const expectedBytes = len > 0 ? (append ? resumeAt + len : len) : 0;
          const ws = fs.createWriteStream(part, append ? { flags: 'a' } : undefined);
          let lastSentAt = 0;
          res.on('data', (c) => {
            receivedBytes += c.length;
            received += c.length / 1024;
            freshKb += c.length / 1024;
            const now = Date.now();
            if (now - lastSentAt >= 250) {
              lastSentAt = now;
              const secs = Math.max(1, (now - startedAt) / 1000);
              const speedKb = freshKb / secs;
              send({
                type: 'progress',
                pct: total > 0 ? Math.min(99, (received / total) * 100) : 0,
                downloaded: received, total,
                speed: speedKb,
                eta: total > received && speedKb > 0
                  ? etaText((total - received) / speedKb) : '',
              });
            }
          });
          res.pipe(ws);
          // A response cut short mid-body surfaces as 'aborted'
          // on some Node versions and as a silent stream end on
          // others; the byte check on finish below catches the
          // silent form, this handler names the loud one. The
          // part stays either way - a retry resumes it.
          res.on('aborted', () => fail('the connection closed before the file finished', true));
          ws.on('finish', () => {
            ws.close(async () => {
              if (settled) return;
              if (expectedBytes > 0 && receivedBytes !== expectedBytes) {
                fail(`incomplete download: ${receivedBytes} of ${expectedBytes} bytes arrived`, true);
                return;
              }
              const verdict = await this._verifyFile(part, job, name);
              if (!verdict.ok) { fail(verdict.message); return; }
              const landed = this._landedDest(outDir, name, nodeMeta);
              try { fs.renameSync(part, landed); } catch (e) { fail(`rename-failed: ${String(e && e.message || e)}`, true); return; }
              settled = true;
              this._jobs.delete(id);
              if (ctl.canceled) return;
              await this._finishFileDownload(landed, job, proxy, send, outDir);
            });
          });
          ws.on('error', (e) => fail(String(e && e.message || e), true));
          res.on('error', (e) => fail(String(e && e.message || e), true));
        });
      } catch (e) { fail(String(e && e.message || e), true); return; }
      req.on('error', (e) => fail(String(e && e.message || e), true));
      req.setTimeout(30000, () => { req.destroy(new Error('request timed out')); });
    };
    get(job.url, 0);
    };
    if (!useSession) legacyDownload();
    return id;
  }

  /**
   * Convert a downloaded video to an animated GIF with the bundled
   * ffmpeg (first 15 s, 480 px wide, 12 fps, two-pass palette in one
   * invocation). Resolves { ok, path } or { ok: false, error }.
   */
  /**
   * One frame of a local video as a small JPEG (v4.4): Library and
   * History rows show THIS when no downloaded thumbnail file sits
   * next to the video, so a local video always has a real image -
   * independent of any download-time thumbnail choice. Tries a
   * 3-second seek first, then the first frame (short clips).
   */
  frameThumb(filePath, outPath) {
    return new Promise((resolve) => {
      const dir = this.ffmpegDir();
      if (!dir) { resolve({ ok: false, error: 'ffmpeg missing' }); return; }
      const exe = path.join(dir, 'ffmpeg.exe');
      const attempt = (ss) => new Promise((res) => {
        const args = ['-y', '-ss', String(ss), '-i', String(filePath),
          '-frames:v', '1', '-vf', 'scale=320:-2', '-q:v', '4', String(outPath)];
        execFile(exe, args, { windowsHide: true, timeout: 30000 },
          (err) => res(!err));
      });
      (async () => {
        let ok = await attempt(3);
        if (!ok) ok = await attempt(0);
        resolve(ok ? { ok: true, path: outPath } : { ok: false, error: 'frame grab failed' });
      })();
    });
  }

  // Round 22, N12: the conversion used to fail silently and
  // leave a 0-byte .gif behind - ffmpeg creates its output file
  // before it reads the input, so an input it cannot open (or a
  // filter it rejects) dies instantly with the corpse already on
  // disk, and the only feedback was a 4.2 s toast the user found
  // long gone. A failed run now deletes its output, and the
  // reason (ffmpeg's own last line) rides back so the toast can
  // say why; a "successful" run whose output is still empty is
  // a failure too. One conversion per path at a time: a second
  // click while ffmpeg writes the same .gif would corrupt it.
  toGif(filePath) {
    if (!this._gifRuns) this._gifRuns = new Map();
    const key = String(filePath);
    const pending = this._gifRuns.get(key);
    if (pending) return pending;
    const p = new Promise((resolve) => {
      const dir = this.ffmpegDir();
      if (!dir) { resolve({ ok: false, error: 'ffmpeg missing' }); return; }
      const out = String(filePath).replace(/\.[^.\\]+$/, '') + '.gif';
      const exe = path.join(dir, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
      const args = [
        '-y', '-i', String(filePath), '-t', '15',
        '-vf', 'fps=12,scale=480:-1:flags=lanczos,split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse',
        out,
      ];
      let errTail = '';
      const child = execFile(exe, args, { windowsHide: true, timeout: 300000 }, (err) => {
        const dropOutput = () => { try { fs.rmSync(out, { force: true }); } catch (_) { /* gone */ } };
        if (err) {
          dropOutput();
          const reason = (errTail.split('\n').map((s) => s.trim()).filter(Boolean).pop() || '')
            .replace(/^ffmpeg version.*$/i, '').trim();
          resolve({ ok: false, error: (reason || String((err && err.message) || err)).slice(0, 200) });
          return;
        }
        let size = 0;
        try { size = fs.statSync(out).size; } catch (_) { size = 0; }
        if (!size) { dropOutput(); resolve({ ok: false, error: 'empty output' }); return; }
        resolve({ ok: true, path: out });
      });
      if (child && child.stderr) child.stderr.on('data', (c) => { errTail = (errTail + String(c)).slice(-2000); });
    });
    p.finally(() => { if (this._gifRuns.get(key) === p) this._gifRuns.delete(key); });
    this._gifRuns.set(key, p);
    return p;
  }


  /** yt-dlp version string for Diagnostics / Settings, or null. */
  version() {
    return new Promise((resolve) => {
      execFile(this.binPath(), ['--version'], { windowsHide: true, timeout: 15000 },
        (err, stdout) => resolve(err ? null : String(stdout || '').trim() || null));
    });
  }

  /** Whether the bundled ffmpeg is available (merge / embed steps). */
  hasFfmpeg() { return !!this.ffmpegDir(); }

  /** Kill one tracked child (process tree on Windows). */
  _killChild(c) {
    if (!c) return;
    // Round 20, item 6 follow-up: taskkill exists only on Windows,
    // and a spawn of a missing binary does NOT throw - it emits an
    // async 'error' event with no listener, which crashes the whole
    // process. The VM suite caught it: cancelling a download on
    // Linux killed the test process outright. Tree-kill only on
    // Windows; everywhere else a plain SIGTERM reaches the child.
    if (c.pid && process.platform === 'win32') {
      const { spawn: sp } = require('child_process');
      try {
        const tk = sp('taskkill', ['/PID', String(c.pid), '/T', '/F'], { windowsHide: true });
        tk.on('error', () => { try { c.kill('SIGTERM'); } catch (_) {} });
      } catch (_) { c.kill('SIGTERM'); }
    } else if (typeof c.kill === 'function') {
      c.kill();
    }
  }

  /**
   * Round 15, item 1: stop an in-flight info/playlist check.
   * Aborts every rotation _exec still running, so the detail
   * page's cancel ends the engine call, not just the wait.
   */
  cancelInfo() {
    for (const c of this._infoCtls) { try { c.abort(); } catch (_) { /* ignore */ } }
    this._infoCtls.clear();
  }

  cancel(id) {
    // Flip this run's cancellation flag FIRST (v5.0.4, F1/F2):
    // whatever the killed engine's close/error handlers do next,
    // they see the flag and stay silent - no retry-ladder
    // resurrection, no spurious error after the canceled event.
    const ctl = this._ctls.get(id);
    const had = !!ctl || this._jobs.has(id) || this._subJobs.has(id);
    if (ctl) ctl.canceled = true;
    const c = this._jobs.get(id);
    if (c) { this._killChild(c); this._jobs.delete(id); }
    // The subtitle pass outlives its media run in _jobs terms -
    // it is tracked separately and must die with the cancel too.
    const sub = this._subJobs.get(id);
    if (sub) { this._killChild(sub); this._subJobs.delete(id); }
    // Release the landing-name claim even though the engines stay
    // silent (F9): their terminal send - the old release point -
    // never fires for a cancelled run.
    const claim = this._destClaims.get(id);
    if (claim && this._activeDests) this._activeDests.delete(claim);
    this._destClaims.delete(id);
    if (had) this.emit('event', { id, type: 'canceled' });
  }

  /**
   * App shutdown (v4.7): kill every in-flight child (yt-dlp,
   * aria2, curl, and the direct-download request handles) so no
   * orphan process survives the app. Until this existed, quitting
   * mid-download left the engine's processes running: they held
   * the output files and the app data folder, and the next launch
   * collided with them. No events are emitted - the renderer is
   * going away.
   */
  killAll() {
    for (const c of this._jobs.values()) this._killChild(c);
    this._jobs.clear();
    // Subtitle-pass children are tracked separately (F3) - they
    // must not survive the app either.
    for (const c of this._subJobs.values()) this._killChild(c);
    this._subJobs.clear();
  }
}

/**
 * A streamscharts.com clip-aggregator link names a real Twitch clip
 * in its ?clip= parameter (v6.1.7, round 7, item 24): the aggregator
 * itself answers the generic extractor with a Cloudflare 403, while
 * clips.twitch.tv/<slug> extracts fine. Returns the real clip URL,
 * or null when the link carries no usable clip slug.
 */
/**
 * 6.2.29: Bilibili serves localized paths (/zh-Hans/video/BV...,
 * the owner's own link, probed live 2026-12-16) that yt-dlp's
 * BiliBili extractor does not match - extraction falls to the
 * Generic extractor, which reads the page's player.html embed
 * as the "video" (id 'player', format html), so the download
 * can never land and the queue retries it forever. The same
 * video on the canonical /video/BV... path extracts through
 * BiliBili (and answers the 412 egress refusal the ladder now
 * walks). Strip a leading locale segment before a known
 * Bilibili section; anything else is left exactly as pasted.
 * Returns the canonical URL, or null when nothing changes.
 */
const BILIBILI_QN_HEIGHT = { 120: 2160, 116: 1080, 112: 1080, 80: 1080, 74: 720, 64: 720, 32: 480, 16: 360, 6: 240 };

/** The Bilibili video id (BV.../av...) of a watch URL, or null. */
function bilibiliVideoId(url) {
  let u = null;
  try { u = new URL(String(url || '')); } catch (_) { return null; }
  if (!/(^|\.)bilibili\.com$/i.test(u.hostname)) return null;
  const m = /\/video\/(BV[0-9A-Za-z]+|av\d+)/i.exec(u.pathname);
  return m ? m[1] : null;
}

function bilibiliCanonicalUrl(url) {
  let u = null;
  try { u = new URL(String(url || '')); } catch (_) { return null; }
  if (!/(^|\.)bilibili\.com$/i.test(u.hostname)) return null;
  const m = /^\/(?:zh-Hans|zh-Hant|zh|en|ja|ko|es|pt|fr|de|ru|ar|fa|id|th|vi|ms|tr|it|nl|pl|uk)\/((?:video|bangumi|cheese|audio|read|live|festival|medialist|list|space|account|watchlater|favorites|dynamic|search|v|opas)\/.*)$/i.exec(u.pathname);
  if (!m) return null;
  return 'https://www.bilibili.com/' + m[1] + u.search;
}

function streamschartsClipUrl(url) {
  let u = null;
  try { u = new URL(String(url || '')); } catch (_) { return null; }
  if (!/(^|\.)streamscharts\.com$/i.test(u.hostname)) return null;
  if (!/\/clips/i.test(u.pathname)) return null;
  const slug = u.searchParams.get('clip');
  if (!slug || !/^[\w-]+$/.test(slug)) return null;
  return 'https://clips.twitch.tv/' + slug;
}

module.exports = { YtdlpService, sniffImageExt, fixBogusImageExt, sniffFileExt, fixExtensionlessFile, etaText, isThumbnailDest, PLAYER_CLIENTS, INFO_TIMEOUT_MS, decodeConsoleText, isBotWall, isMedia403, isSoftWall, isEgressRejection, impersonationForUrl, isDirectImageUrl, isAudiusUrl, isPinterestUrl, shouldOmitHttpChunkSize, hlsDownloaderArgs, parseFfmpegStats, socketTimeoutForUrl, isKnownEgressRefusedHost, isTimeoutFailure, isTransportError, isRetryable, isNoFormats, isInfoRetryable, isYouTubeHost, rotationClients, estimateFormatSize, streamschartsClipUrl, bilibiliCanonicalUrl, bilibiliVideoId, guessedHeightFor, createTotalStabilizer, sumPartTotals };

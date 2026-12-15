'use strict';
/**
 * KamanTube - in-app login for the yt-dlp platforms (shared, pure).
 *
 * v4.2 shipped the in-app login for Instagram only (src/ig.js -
 * its session feeds the api/v1 plumbing directly). The owner's
 * generalization directive: the login-without-technical-burden
 * capability is NOT Instagram-only - it applies to EVERY platform
 * that restricts downloads in free/anonymous mode. This module is
 * the pure half for the yt-dlp platforms (YouTube, TikTok, X,
 * Pinterest, Reddit, Vimeo):
 *
 *   - one spec per platform: its real login page, the cookie
 *     domains that belong to it, the cookie name(s) whose presence
 *     means "logged in", and the URL shape of a verification /
 *     challenge detour;
 *   - the conversion of a login window's cookie store (Electron
 *     cookie objects, as session.cookies.get() returns them) into
 *     the Netscape cookies file yt-dlp reads with --cookies.
 *
 * The windows, partitions and file writes live in the main
 * process; each platform's login window runs in its own persistent
 * partition ('persist:kaman-<id>') and the derived file is written
 * into the app's user-data dir, then fed through the EXACT cookies
 * -file plumbing the advanced file mode has always used - the
 * engine cannot tell the two apart, which is deliberate.
 *
 * Security model, identical to Instagram's: the password is typed
 * into the platform's OWN page inside that platform's own session;
 * the app never sees, receives or stores it. Afterwards the app
 * reads only the session cookies from its own login window - the
 * same material a browser holds.
 *
 * Instagram is deliberately NOT in this module: its partition is
 * 'persist:kaman-ig' and its session feeds src/ig.js, not a file.
 */

/**
 * A current desktop Chrome UA. Login pages sniff the user agent;
 * an UA carrying an "Electron" token gets some of them (Google
 * above all) to refuse the sign-in as an insecure browser. The
 * login windows present as plain Chrome instead.
 */
const CHROME_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

/**
 * 6.2.26: a STATIC UA is itself the tell. The login window said
 * Chrome/130 in navigator.userAgent while its client hints
 * (navigator.userAgentData / Sec-CH-UA) said Chromium 144 with
 * no Google Chrome brand - measured live on the owner's Vimeo
 * "Continue with Google" window, which Google rejected with
 * "this browser or app may not be secure". The UA must name the
 * Chromium the app actually ships (process.versions.chrome in
 * the main process) and the client-hints metadata must agree
 * with it, Google Chrome brand included.
 */
function chromeMajor(chromeVersion) {
  const m = String(chromeVersion || '').match(/^(\d+)/);
  return m ? m[1] : '130';
}
function chromeUaFor(chromeVersion) {
  return 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
    + ` (KHTML, like Gecko) Chrome/${chromeMajor(chromeVersion)}.0.0.0 Safari/537.36`;
}
function userAgentMetadataFor(chromeVersion) {
  const major = chromeMajor(chromeVersion);
  const full = /^\d+\.\d+\.\d+\.\d+$/.test(String(chromeVersion || ''))
    ? String(chromeVersion) : `${major}.0.0.0`;
  return {
    brands: [
      { brand: 'Not(A:Brand', version: '8' },
      { brand: 'Chromium', version: major },
      { brand: 'Google Chrome', version: major },
    ],
    fullVersionList: [
      { brand: 'Not(A:Brand', version: '8.0.0.0' },
      { brand: 'Chromium', version: full },
      { brand: 'Google Chrome', version: full },
    ],
    platform: 'Windows',
    platformVersion: '15.0.0',
    architecture: 'x86',
    model: '',
    mobile: false,
    bitness: '64',
    wow64: false,
  };
}

const PLATFORMS = {
  youtube: {
    title: 'YouTube',
    loginUrl: 'https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fwww.youtube.com%2F',
    domains: ['youtube.com', 'google.com'],
    sessionCookies: ['SID', '__Secure-1PSID', 'SAPISID'],
    challengePattern: /(challenge|two_factor|two-step|verification)/i,
    userAgent: CHROME_UA,
  },
  tiktok: {
    title: 'TikTok',
    loginUrl: 'https://www.tiktok.com/login',
    domains: ['tiktok.com'],
    sessionCookies: ['sessionid', 'sessionid_ss'],
    challengePattern: /(verify|captcha|challenge)/i,
    userAgent: CHROME_UA,
  },
  x: {
    title: 'X',
    loginUrl: 'https://x.com/i/flow/login',
    domains: ['x.com', 'twitter.com'],
    sessionCookies: ['auth_token'],
    challengePattern: /(challenge|two_factor|account\/access|verification)/i,
    userAgent: CHROME_UA,
  },
  pinterest: {
    title: 'Pinterest',
    loginUrl: 'https://www.pinterest.com/login/',
    domains: ['pinterest.com'],
    // Pinterest serves regional domains (pinterest.de, .fr,
    // .co.uk, ...); a login there sets cookies on that TLD, not
    // on .com. The pattern takes a single-label TLD or a co./com.
    // two-part suffix - and nothing else, so a lookalike host
    // (pinterest.evil.com) does NOT match.
    hostPattern: /(^|\.)pinterest\.(?:[a-z]{2,}|co\.[a-z]{2,}|com\.[a-z]{2,})$/,
    sessionCookies: ['_pinterest_sess'],
    challengePattern: /(challenge|verification|blocked)/i,
    userAgent: CHROME_UA,
  },
  reddit: {
    // Round 8: Reddit's post pages answer anonymous requests
    // with a 403 Blocked page (verified 2026-12-04, VM and the
    // owner's PC) and yt-dlp reports "Account authentication is
    // required" for every post URL - there is no anonymous path
    // for a reddit.com link. The session cookie yt-dlp needs is
    // reddit_session; with it the extractor reads the post JSON
    // again. A bare v.redd.it media link is the exception - its
    // files serve anonymously (src/reddit.js) - so the login is
    // only needed for reddit.com post links.
    title: 'Reddit',
    loginUrl: 'https://www.reddit.com/login/',
    domains: ['reddit.com'],
    sessionCookies: ['reddit_session'],
    challengePattern: /(challenge|two_factor|2fa|verification)/i,
    userAgent: CHROME_UA,
  },
  vimeo: {
    // Round 8: Vimeo's web client only works when logged in -
    // yt-dlp 2026.11.23 refuses EVERY public video anonymously
    // with "The web client only works when logged-in" (verified
    // 2026-12-04 on the owner's PC, bundled binary, five video
    // ids). The session cookie is 'vimeo'; with it the extractor
    // reads public, unlisted and on-demand videos again. The
    // player-config endpoint is NOT a fallback: it 403s about
    // half the public videos and is unreachable from the PC
    // direct, so it cannot carry the anonymous case either.
    title: 'Vimeo',
    loginUrl: 'https://vimeo.com/log_in',
    domains: ['vimeo.com'],
    sessionCookies: ['vimeo'],
    challengePattern: /(challenge|two_factor|verification|verify)/i,
    userAgent: CHROME_UA,
  },
};

/** Platform ids this module serves, in registry order. */
const PLATFORM_IDS = Object.keys(PLATFORMS);

function specFor(id) {
  return PLATFORMS[id] || null;
}

/** The login window's persistent partition for one platform. */
function partitionFor(id) {
  return `persist:kaman-${id}`;
}

function bareDomain(cookie) {
  return String((cookie && cookie.domain) || '').replace(/^\./, '').toLowerCase();
}

/** Does this cookie belong to the platform (its domains / pattern)? */
function cookieMatches(cookie, spec) {
  if (!cookie || !spec) return false;
  const host = bareDomain(cookie);
  if (!host) return false;
  if (spec.hostPattern && spec.hostPattern.test(host)) return true;
  return (spec.domains || []).some((d) => host === d || host.endsWith('.' + d));
}

function isExpired(cookie, nowSec) {
  const exp = Number(cookie && cookie.expirationDate) || 0;
  return exp > 0 && exp <= nowSec;
}

/**
 * The platform's live cookies: domain-filtered, expired dropped.
 * Session cookies (no expirationDate) are kept - they are the
 * login's whole point.
 */
function filterCookies(list, spec, nowSec) {
  if (!Array.isArray(list) || !spec) return [];
  const now = Number(nowSec) || Math.floor(Date.now() / 1000);
  return list.filter((c) => c && c.name && cookieMatches(c, spec) && !isExpired(c, now));
}

/** True when the filtered set carries a real session cookie. */
function hasSession(list, spec, nowSec) {
  const names = (spec && spec.sessionCookies) || [];
  return filterCookies(list, spec, nowSec)
    .some((c) => names.includes(c.name) && !!c.value);
}

/**
 * One cookie -> one Netscape line. The domain column carries the
 * leading dot (and the row the TRUE flag) for domain cookies, the
 * bare host + FALSE for host-only ones; HttpOnly cookies get the
 * conventional '#HttpOnly_' prefix yt-dlp understands. Session
 * cookies write expiry 0, exactly as browsers export them.
 */
function netscapeLine(cookie) {
  const bare = bareDomain(cookie);
  const hostOnly = !!cookie.hostOnly;
  const domainField = (cookie.httpOnly ? '#HttpOnly_' : '') + (hostOnly ? bare : `.${bare}`);
  const tailFlag = hostOnly ? 'FALSE' : 'TRUE';
  const path = String(cookie.path || '/').replace(/[\t\r\n]/g, '') || '/';
  const secure = cookie.secure ? 'TRUE' : 'FALSE';
  const expires = Math.floor(Number(cookie.expirationDate) || 0);
  const name = String(cookie.name || '').replace(/[\t\r\n]/g, '');
  const value = String(cookie.value == null ? '' : cookie.value).replace(/[\t\r\n]/g, '');
  return [domainField, tailFlag, path, secure, String(expires), name, value].join('\t');
}

/** Filtered cookies -> a complete Netscape cookies file text. */
function cookiesToNetscape(list, spec, nowSec) {
  const rows = filterCookies(list, spec, nowSec).map(netscapeLine);
  return ['# Netscape HTTP Cookie File', ...rows].join('\n') + '\n';
}

/**
 * The derived-file content for one platform, or null when the
 * cookie store holds no live session (the caller then treats the
 * platform as logged out and removes any stale file).
 */
function sessionFileText(list, spec, nowSec) {
  if (!hasSession(list, spec, nowSec)) return null;
  return cookiesToNetscape(list, spec, nowSec);
}

const api = {
  CHROME_UA, chromeUaFor, userAgentMetadataFor, PLATFORMS, PLATFORM_IDS, specFor, partitionFor,
  cookieMatches, filterCookies, hasSession, cookiesToNetscape, sessionFileText,
};
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof window !== 'undefined') window.KamanWebLogin = api;

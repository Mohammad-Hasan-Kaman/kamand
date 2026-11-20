'use strict';
/**
 * KamanTube - Google Play app links + FDFE response shaping (pure).
 *
 * A Play Store app link (play.google.com/store/apps/details?id=...)
 * names an Android app, not a media page. Since v4.3 the app speaks
 * the Play protocol itself (the FDFE calls Aurora's GPlayApi and
 * gplaydl speak): an anonymous session is minted by Aurora's token
 * dispenser (src/gplayapi.js performs the calls), then details ->
 * purchase -> delivery return the very files Google serves - the
 * base APK, its split APKs and any OBB / asset-pack files, each
 * with the size and SHA-256 Play declares for it.
 *
 * This module holds the pure parts: URL classification, the
 * dispenser endpoints, the FDFE header set, the protobuf response
 * parsers (field numbers per the reference clients, validated
 * against live responses) and the delivery -> file-list shaping.
 * The earlier APKPure mirror route is gone; isApkMirrorUrl remains
 * only so queue rows created by older versions still render their
 * error text correctly.
 */

let proto = null;
try { proto = require('./playproto'); } catch (_) { /* renderer: parsers unused */ }
if (!proto && typeof window !== 'undefined' && window.KamanProto) proto = window.KamanProto;

/* Private name (v5.0.4): a plain hostOf here would collide in
 * the renderer's shared global scope - see providers.js. */
function gplayHostOf(url) {
  try { return new URL(String(url || '')).hostname.replace(/^www\./, '').toLowerCase(); }
  catch (_) { return ''; }
}

/**
 * The package name of a Play app link, or null. Handles the web
 * details URL (also under /store/apps/dev-style prefixes only the
 * details page names one app) and market://details links.
 */
function playPackageId(url) {
  const raw = String(url || '').trim();
  if (/^market:\/\/details\?/i.test(raw)) {
    try { return new URL(raw).searchParams.get('id') || null; } catch (_) { return null; }
  }
  if (gplayHostOf(raw) !== 'play.google.com') return null;
  try {
    const u = new URL(raw);
    if (!/^\/store\/apps\/details\/?$/.test(u.pathname)) return null;
    const id = u.searchParams.get('id');
    return id && /^[\w.]+$/.test(id) ? id : null;
  } catch (_) { return null; }
}

function isPlayUrl(url) {
  return !!playPackageId(url);
}

/** True for the retired APKPure mirror route (legacy queue rows). */
function isApkMirrorUrl(url) {
  return gplayHostOf(url) === 'd.apkpure.com';
}

/**
 * App name + icon from a store page's Open Graph meta (Play pages
 * carry og:title / og:image server-side). Used for the card's icon;
 * the name itself comes from the protocol's details response. The
 * Play title suffix (" - Apps on Google Play" and its dash
 * variants) is stripped. Returns { title, icon } with empty strings
 * for whatever the page did not carry.
 */
function parseStoreMeta(html) {
  const s = String(html || '');
  const meta = (prop) => {
    const m = new RegExp(`<meta[^>]+property=["']og:${prop}["'][^>]*>`, 'i').exec(s)
      || new RegExp(`<meta[^>]+content=["'][^"']*["'][^>]+property=["']og:${prop}["']`, 'i').exec(s);
    if (!m) return '';
    const c = /content=["']([^"']*)["']/i.exec(m[0]);
    return c ? c[1].replace(/&amp;/g, '&').trim() : '';
  };
  let title = meta('title');
  title = title.replace(/\s*[-–—|]\s*Apps on Google Play\s*$/i, '')
    .replace(/\s*[-–—|]\s*Google Play\s*$/i, '')
    .trim();
  return { title, icon: meta('image') };
}

/* ------------------------------------------------ dispenser + FDFE --- */

/**
 * Anonymous token dispensers, in the order they are tried. The
 * session a dispenser returns is complete - checked-in device id,
 * FDFE bearer token, DFE cookie - because the dispenser performs
 * the device check-in and the token exchange on its side (that is
 * the service Aurora runs for its anonymous pool). URL_DISPENSER in
 * Aurora Store's own Constants.kt is the first entry.
 */
const DISPENSER_URLS = ['https://auroraoss.com/api/auth'];

/** The User-Agent dispensers expect (Aurora Store's own). */
const DISPENSER_UA = 'com.aurora.store-4.6.1-70';

const FDFE_BASE = 'https://android.clients.google.com/fdfe';

/**
 * A dispenser response is a usable session when it carries the
 * FDFE bearer token and the checked-in device id. Anything else
 * (an error body, an older response shape) is not a session.
 */
function sessionFromDispenser(data) {
  if (!data || typeof data !== 'object') return null;
  if (!data.authToken || !data.gsfId) return null;
  const dip = data.deviceInfoProvider && typeof data.deviceInfoProvider === 'object'
    ? data.deviceInfoProvider : {};
  return {
    authToken: String(data.authToken),
    gsfId: String(data.gsfId),
    dfeCookie: String(data.dfeCookie || ''),
    deviceCheckInConsistencyToken: String(data.deviceCheckInConsistencyToken || ''),
    deviceConfigToken: String(data.deviceConfigToken || ''),
    userAgentString: String(dip.userAgentString || ''),
    mccMnc: String(dip.mccMnc || ''),
    email: String(data.email || ''),
  };
}

/**
 * The header set every FDFE call carries (mirrors the reference
 * clients). opts.proto marks the protobuf calls; opts.languages
 * (array of BCP-47 codes) replaces X-DFE-UserLanguages - the
 * delivery call uses it to ask for the user's language splits.
 */
function fdfeHeaders(session, opts) {
  const o = opts || {};
  const headers = {
    Authorization: `Bearer ${session.authToken}`,
    'User-Agent': session.userAgentString
      || 'Android-Finsky/41.2.29-23 [0] [PR] 639844241 (api=3,versionCode=84122900,sdk=34,device=lynx,hardware=lynx,product=lynx,platformVersionRelease=14,model=Pixel%207a,buildId=UQ1A.231205.015,isWideScreen=0,supportedAbis=arm64-v8a;armeabi-v7a;armeabi)',
    'X-DFE-Device-Id': session.gsfId,
    'Accept-Language': 'en-US',
    'X-DFE-Encoded-Targets': 'CAESN/qigQYC2AMBFfUbyA7SM5Ij/CvfBoIDgxXrBPsDlQUdMfOLAfoFrwEH'
      + 'gAcBrQYhoA0cGt4MKK0Y2gI',
    'X-DFE-Client-Id': 'am-android-google',
    'X-DFE-Network-Type': '4',
    'X-DFE-Content-Filters': '',
    'X-Limit-Ad-Tracking-Enabled': 'false',
    'X-Ad-Id': '',
    'X-DFE-UserLanguages': Array.isArray(o.languages) && o.languages.length
      ? o.languages.join(',') : 'en_US',
    'X-DFE-Request-Params': 'timeoutMs=4000',
    'X-DFE-Cookie': session.dfeCookie || '',
    'X-DFE-No-Prefetch': 'true',
  };
  if (session.deviceCheckInConsistencyToken) {
    headers['X-DFE-Device-Checkin-Consistency-Token'] = session.deviceCheckInConsistencyToken;
  }
  if (session.deviceConfigToken) headers['X-DFE-Device-Config-Token'] = session.deviceConfigToken;
  if (session.mccMnc) headers['X-DFE-MCCMNC'] = session.mccMnc;
  if (o.proto) {
    headers['Content-Type'] = 'application/x-protobuf';
    headers.Accept = 'application/x-protobuf';
  }
  return headers;
}

/**
 * The delivery locales for a UI language: English always (the
 * config.en split is the common denominator), plus the user's own
 * language so its split is served when the app has one.
 */
const LOCALE_BY_LANG = { fa: 'fa', ar: 'ar', de: 'de', es: 'es', ru: 'ru', zh: 'zh-CN', en: 'en-US' };
function deliveryLocales(uiLang) {
  const out = ['en-US'];
  const extra = LOCALE_BY_LANG[String(uiLang || '').toLowerCase()];
  if (extra && !out.includes(extra)) out.push(extra);
  return out;
}

/* ------------------------------------------------------- details ----- */
// ResponseWrapper(1) -> Payload(2) -> DetailsResponse(4) -> DocV2
// DocV2: 1=docid, 5=title, 6=creator, 14=AggregateRating,
//        13=DocDetails -> 1=AppDetails: 3=versionCode,
//        4=versionString, 61=downloads display

function parseDetails(raw) {
  if (!proto) throw new Error('playproto unavailable');
  const out = {
    docid: '', title: '', creator: '', versionCode: 0, versionString: '',
    rating: '', downloads: '',
  };
  const doc = proto.navigate(raw, 1, 2, 4);
  if (!doc.length) return out;
  out.docid = proto.firstString(doc, 1);
  out.title = proto.firstString(doc, 5);
  out.creator = proto.firstString(doc, 6);
  const ratingB = proto.firstBytes(doc, 14);
  if (ratingB) {
    const rf = proto.decode(ratingB);
    out.rating = proto.firstString(rf, 17);
    if (!out.rating) {
      const star = proto.firstFloat(rf, 2);
      if (star && star > 0) out.rating = star.toFixed(1);
    }
  }
  const detailsB = proto.firstBytes(doc, 13);
  if (detailsB) {
    const dd = proto.decode(detailsB);
    const appB = proto.firstBytes(dd, 1);
    if (appB) {
      const ad = proto.decode(appB);
      out.versionCode = proto.firstInt(ad, 3) || 0;
      out.versionString = proto.firstString(ad, 4);
      out.downloads = proto.firstString(ad, 61);
    }
  }
  return out;
}

/* ------------------------------------------------------ delivery ----- */
// ResponseWrapper(1) -> Payload(21) -> DeliveryResponse:
//   1 = status (1 OK, 2 not served to this device, 3 not acquired)
//   2 = AppDeliveryData:
//     1 downloadSize, 2 sha1, 3 downloadUrl, 19 sha256,
//     4 repeated: cookie {1 name, 2 value} when field 1 is a string,
//        OBB/asset entry {1 fileType varint, 2 versionCode, 3 size,
//        4 url} when it is a varint,
//     5 repeated cookies {1 name, 2 value},
//     15 splits {1 name, 2 size, 5 url, 9 sha256},
//     29 latest versionCode.
// (Field 18 is the base APK once more, gzip-compressed - the same
// file, never a separate part. Field 21 is the .dm dex metadata
// Play installs for first-launch speed; sideloading does not need
// it, so it is not downloaded.)

function parseDelivery(raw) {
  if (!proto) throw new Error('playproto unavailable');
  const out = {
    status: 0,
    base: { url: '', size: 0, sha1: '', sha256: '' },
    splits: [],
    additional: [],
    cookies: [],
    latestVersionCode: 0,
  };
  const respFields = proto.navigate(raw, 1, 21);
  out.status = proto.firstInt(respFields, 1) || 0;

  let fields = null;
  for (const fn of [21, 5, 4, 6]) {
    const f = proto.navigate(raw, 1, fn, 2);
    if (f.length && proto.firstString(f, 3)) { fields = f; break; }
  }
  if (!fields) {
    // Last resort (response shape shifted): any Play download URL
    // in the tree becomes the base file, without size or hashes.
    const urls = proto.extractStrings(raw)
      .filter((s) => s.startsWith('https://') && s.includes('android.clients.google.com'));
    if (urls.length) out.base.url = urls[0];
    return out;
  }

  out.base = {
    url: proto.firstString(fields, 3),
    size: proto.firstInt(fields, 1) || 0,
    sha1: proto.firstString(fields, 2),
    sha256: proto.firstString(fields, 19),
  };
  out.latestVersionCode = proto.firstInt(fields, 29) || 0;

  const addCookie = (name, value) => {
    if (name) out.cookies.push({ name, value: value || '' });
  };
  for (const cB of proto.allBytes(fields, 5)) {
    const cf = proto.decode(cB);
    const f1 = proto.first(cf, 1);
    if (f1 && f1.w === 2) addCookie(proto.firstString(cf, 1), proto.firstString(cf, 2));
  }
  for (const f4B of proto.allBytes(fields, 4)) {
    const cf = proto.decode(f4B);
    const f1 = proto.first(cf, 1);
    if (!f1) continue;
    if (f1.w === 2) {
      addCookie(proto.firstString(cf, 1), proto.firstString(cf, 2));
    } else if (f1.w === 0) {
      const url = proto.firstString(cf, 4);
      if (url && url.startsWith('https://')) {
        out.additional.push({
          fileType: proto.firstInt(cf, 1) || 0,
          versionCode: proto.firstInt(cf, 2) || out.latestVersionCode,
          size: proto.firstInt(cf, 3) || 0,
          url,
        });
      }
    }
  }
  for (const sB of proto.allBytes(fields, 15)) {
    const sf = proto.decode(sB);
    const url = proto.firstString(sf, 5);
    if (!url) continue;
    out.splits.push({
      name: proto.firstString(sf, 1) || `split${out.splits.length}`,
      size: proto.firstInt(sf, 2) || 0,
      url,
      sha256: proto.firstString(sf, 9),
    });
  }
  return out;
}

/** The Cookie header value a delivery's files are fetched with. */
function cookieHeader(cookies) {
  return (cookies || []).map((c) => `${c.name}=${c.value}`).join('; ');
}

/**
 * The downloadable file list of a delivery, in install order
 * (base, splits, asset packs, OBB), named the way the reference
 * clients name them. kind: 'base' | 'split' | 'asset' | 'obb'.
 */
function shapeFiles(pkg, versionCode, delivery) {
  const vc = versionCode || (delivery && delivery.latestVersionCode) || 0;
  const files = [];
  if (delivery && delivery.base && delivery.base.url) {
    files.push({
      kind: 'base', name: `${pkg}-${vc}.apk`, url: delivery.base.url,
      size: delivery.base.size || 0,
      sha256: delivery.base.sha256 || '', sha1: delivery.base.sha1 || '',
    });
  }
  for (const s of (delivery && delivery.splits) || []) {
    files.push({
      kind: 'split', name: `${pkg}-${vc}-${s.name}.apk`, url: s.url,
      size: s.size || 0, sha256: s.sha256 || '', sha1: '',
    });
  }
  const additional = (delivery && delivery.additional) || [];
  for (const af of additional.filter((a) => a.fileType === 2)) {
    files.push({
      kind: 'asset', name: `${pkg}-${vc}-asset.apk`, url: af.url,
      size: af.size || 0, sha256: '', sha1: '',
    });
  }
  for (const af of additional.filter((a) => a.fileType !== 2)) {
    const label = af.fileType === 1 ? 'patch' : 'main';
    files.push({
      kind: 'obb', name: `${label}.${af.versionCode || vc}.${pkg}.obb`, url: af.url,
      size: af.size || 0, sha256: '', sha1: '',
    });
  }
  return files;
}

const gplayApi = {
  playPackageId, isPlayUrl, isApkMirrorUrl, parseStoreMeta,
  DISPENSER_URLS, DISPENSER_UA, FDFE_BASE,
  sessionFromDispenser, fdfeHeaders, deliveryLocales,
  parseDetails, parseDelivery, cookieHeader, shapeFiles,
};
if (typeof module !== 'undefined' && module.exports) module.exports = gplayApi;
if (typeof window !== 'undefined') window.KamanGplay = gplayApi;

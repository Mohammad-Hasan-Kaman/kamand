'use strict';
/**
 * Site-icon logic shared by the packaging-time icon harvest
 * (scripts/harvest-icons.js) and the unit tests.
 *
 * Why a harvest at all (v4.3, owner's order): the Home directory
 * shows 1,200+ site tiles, and until now each tile's icon was
 * fetched live at runtime (the site's own favicon.ico, then
 * DuckDuckGo's ip3 service, then a letter mark). On a filtered or
 * slow connection most of that chain fails and the directory is a
 * wall of letters. So the icons are collected ONCE, at packaging
 * time on the owner's PC where the network works, validated, and
 * bundled with the app; the renderer's chain becomes
 * bundled -> live -> letter, and the letter is the true last
 * resort.
 *
 * This module is pure (no I/O): the domain derivation must match
 * the renderer's own copy in renderer/app.js (a unit test evals
 * the renderer's copy and compares, so the two cannot drift).
 */

const crypto = require('crypto');

let SITEDATA = null;
try { SITEDATA = require('./sitedata'); } catch (_) { SITEDATA = null; }

/**
 * Domain for a directory site name. Since v4.5 the canonical table
 * (src/sitedata.js, extracted from the extractors' own URLs) answers
 * first - the old guess (dotted names pass through, bare names get
 * .com) remains only for names the audit does not know, and for the
 * harvest, whose inputs are already domains. Mirrors renderer/app.js.
 */
function siteDomain(name) {
  if (SITEDATA) {
    const d = SITEDATA.domainFor(name);
    if (d) return d;
  }
  const n = String(name || '').trim().toLowerCase();
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(n)) return n;
  return n.replace(/[^a-z0-9]/g, '') + '.com';
}

/**
 * Candidate icon URLs for a domain, best first (owner's order):
 * the site's own files, then Google's favicon service at a useful
 * size, then DuckDuckGo's ip3 service. `source` tags which stage
 * produced a candidate - the placeholder sweep groups by it.
 */
function candidateUrls(domain) {
  const d = String(domain || '').trim().toLowerCase();
  if (!d) return [];
  return [
    { source: 'own', url: `https://${d}/favicon.ico` },
    { source: 'own', url: `https://${d}/apple-touch-icon.png` },
    { source: 'own', url: `https://${d}/apple-touch-icon-precomposed.png` },
    { source: 'own', url: `https://${d}/favicon.png` },
    { source: 'google', url: `https://www.google.com/s2/favicons?domain=${encodeURIComponent(d)}&sz=128` },
    { source: 'ddg', url: `https://icons.duckduckgo.com/ip3/${d}.ico` },
  ];
}

const MIN_BYTES = 90;          // a 1x1 GIF is 43 B; real icons are bigger
const MAX_RAW_BYTES = 512 * 1024; // fetch cap per candidate

/**
 * Sniff an image buffer by magic bytes. Returns
 * { type, ext } or null. An HTML block page (the failure mode of
 * every filtered route) is not an image and returns null.
 */
function sniffImage(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return null;
  if (buf.length >= 8
    && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47
    && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a) {
    return { type: 'png', ext: 'png' };
  }
  if (buf[0] === 0x00 && buf[1] === 0x00 && buf[2] === 0x01 && buf[3] === 0x00) {
    return { type: 'ico', ext: 'ico' };
  }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { type: 'jpeg', ext: 'jpg' };
  }
  if (buf.subarray(0, 4).toString('latin1') === 'GIF8') {
    return { type: 'gif', ext: 'gif' };
  }
  if (buf.length >= 12
    && buf.subarray(0, 4).toString('latin1') === 'RIFF'
    && buf.subarray(8, 12).toString('latin1') === 'WEBP') {
    return { type: 'webp', ext: 'webp' };
  }
  // SVG is text: an XML or bare <svg> head that actually contains
  // an <svg element early on.
  const head = buf.subarray(0, 512).toString('utf8').trimStart();
  if (head.startsWith('<') && /<svg[\s>]/i.test(head)) {
    return { type: 'svg', ext: 'svg' };
  }
  return null;
}

/**
 * Pixel dimensions without a decoder, for the formats that carry
 * them in fixed spots. PNG: IHDR width/height at bytes 16/20.
 * ICO: the first directory entry's width/height bytes (0 = 256).
 * GIF: logical screen dims at bytes 6/8. Anything else: null
 * (the Electron pass measures those with nativeImage).
 */
function imageSize(buf, type) {
  if (!Buffer.isBuffer(buf)) return null;
  try {
    if (type === 'png' && buf.length >= 24) {
      return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    }
    if (type === 'ico' && buf.length >= 8) {
      return { width: buf[6] || 256, height: buf[7] || 256 };
    }
    if (type === 'gif' && buf.length >= 10) {
      return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
    }
  } catch (_) { /* fall through */ }
  return null;
}

/**
 * Static plausibility of a candidate body: a real image (magic
 * bytes), at least MIN_BYTES, and - when its dimensions are
 * readable without a decoder - at least 8x8 (the standard
 * placeholder tricks are 1x1 images and empty files).
 */
function plausibleIcon(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < MIN_BYTES) return null;
  const sniff = sniffImage(buf);
  if (!sniff) return null;
  const size = imageSize(buf, sniff.type);
  if (size && (size.width < 8 || size.height < 8)) return null;
  return { ...sniff, size };
}

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/**
 * The placeholder sweep. Favicon services answer for domains they
 * do not know with a fixed generic image (DuckDuckGo's globe,
 * Google's default): byte-identical across every unknown host.
 * A hash that "won" for >= threshold distinct hosts from the same
 * source is such a placeholder, not 1,000 sites coincidentally
 * sharing one icon - the caller drops those wins (the hosts fall
 * back to their remaining candidates, or to the letter mark).
 *
 * wins: [{ host, source, hash }] -> Set of placeholder hashes.
 */
function placeholderHashes(wins, threshold = 3) {
  const byKey = new Map();
  for (const w of wins || []) {
    if (!w || !w.hash || !w.source) continue;
    const key = `${w.source}:${w.hash}`;
    if (!byKey.has(key)) byKey.set(key, new Set());
    byKey.get(key).add(w.host);
  }
  const bad = new Set();
  for (const [key, hosts] of byKey) {
    if (hosts.size >= threshold) bad.add(key.slice(key.indexOf(':') + 1));
  }
  return bad;
}

/** File name a host's bundled icon is stored under. */
function iconFileName(domain, ext) {
  const safe = String(domain || '').toLowerCase().replace(/[^a-z0-9.-]/g, '_');
  return `${safe}.${ext}`;
}

const api = {
  siteDomain, candidateUrls, sniffImage, imageSize, plausibleIcon,
  placeholderHashes, sha256Hex, iconFileName, MIN_BYTES, MAX_RAW_BYTES,
};
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof window !== 'undefined') window.KamanSiteIcons = api;

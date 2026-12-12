'use strict';
/**
 * Kamand psiphon_servers (6.1.45): Psiphon's signed server list,
 * bundled with the app so the first Psiphon connection does not
 * depend on downloading that list (bootstrap: first run, a cleared
 * datastore, or a network that blocks the list fetch before any
 * tunnel exists). The mechanism follows the one PattN uses; no
 * PattN code is copied - this is an independent implementation of
 * Psiphon's published list format.
 *
 * The list is the same signed, zlib-compressed package Psiphon's
 * own client downloads for itself: JSON { data, signature,
 * signingPublicKeyDigest }, where `data` is the newline-separated
 * hex server entries, the digest is SHA-256 of the signing key's
 * base64 text, and the signature is RSA PKCS#1 v1.5 / SHA-256 over
 * the entry text. A list that does not verify, or carries fewer
 * than MINIMUM_ENTRIES entries, is never handed to the core: the
 * core trusts what it is given, and the file can be replaced by
 * hand. Without a usable list the caller omits
 * --psiphon-server-entries and the Psiphon client fetches a list
 * itself, exactly as before this round.
 *
 * Layout:
 *   vendor/psiphon_servers.dat    bundled list (ships in installer)
 *   vendor/psiphon_servers.stamp  its publication time, epoch seconds
 *   <userData>/aether/psiphon_servers.dat  active list (bundled copy
 *                                 or an updater download, whichever
 *                                 was published later); its mtime is
 *                                 the publication time
 *   <userData>/aether/psiphon-servers.txt  unpacked entries handed
 *                                 to Aether --psiphon-server-entries
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const LIST_URL = 'https://s3.amazonaws.com/psiphon/web/mjr4-p23r-puwl/server_list_compressed';
const LIST_FILE = 'psiphon_servers.dat';
const STAMP_FILE = 'psiphon_servers.stamp';
const ENTRIES_FILE = 'psiphon-servers.txt';
const ENTRIES_MARK_FILE = 'psiphon-servers.txt.source';
const MINIMUM_ENTRIES = 50;

// Psiphon's public key for its server list, the one its client
// checks downloads with; the tunnel core carries the same key.
// Base64 SubjectPublicKeyInfo, as published in Psiphon's client
// configuration.
const SIGNING_KEY =
  'MIICIDANBgkqhkiG9w0BAQEFAAOCAg0AMIICCAKCAgEAt7Ls+/39r+T6zNW7GiVpJfzq/xvL9SBH' +
  '5rIFnk0RXYEYavax3WS6HOD35eTAqn8AniOwiH+DOkvgSKF2caqk/y1dfq47Pdymtwzp9ikpB1C5' +
  'OfAysXzBiwVJlCdajBKvBZDerV1cMvRzCKvKwRmvDmHgphQQ7WfXIGbRbmmk6opMBh3roE42Kcot' +
  'LFtqp0RRwLtcBRNtCdsrVsjiI1Lqz/lH+T61sGjSjQ3CHMuZYSQJZo/KrvzgQXpkaCTdbObxHqb6' +
  '/+i1qaVOfEsvjoiyzTxJADvSytVtcTjijhPEV6XskJVHE1Zgl+7rATr/pDQkw6DPCNBS1+Y6fy7G' +
  'stZALQXwEDN/qhQI9kWkHijT8ns+i1vGg00Mk/6J75arLhqcodWsdeG/M/moWgqQAnlZAGVtJI1O' +
  'geF5fsPpXu4kctOfuZlGjVZXQNW34aOzm8r8S0eVZitPlbhcPiR4gT/aSMz/wd8lZlzZYsje/Jr8' +
  'u/YtlwjjreZrGRmG8KMOzukV3lLmMppXFMvl4bxv6YFEmIuTsOhbLTwFgh7KYNjodLj/LsqRVfwz' +
  '31PgWQFTEPICV7GCvgVlPRxnofqKSjgTWI4mxDhBpVcATvaoBl1L/6WLbFvBsoAUBItWwctO2xal' +
  'KxF5szhGm8lccoc5MZr8kfE0uxMgsxz4er68iCID+rsCAQM=';

function entryCount(entriesText) {
  return String(entriesText || '').split('\n').filter((l) => l.trim()).length;
}

/**
 * Unpack + verify a packed list. Returns the entry text; throws
 * with a plain reason when it is not Psiphon's signed list.
 * `signingKey` is injectable for tests.
 */
function unpack(packed, signingKey = SIGNING_KEY) {
  let text;
  try {
    text = zlib.inflateSync(packed).toString('utf8');
  } catch (e) {
    throw new Error('psiphon-list-not-compressed');
  }
  let doc;
  try { doc = JSON.parse(text); } catch (_) { throw new Error('psiphon-list-not-json'); }
  if (!doc || typeof doc !== 'object') throw new Error('psiphon-list-not-json');
  const data = typeof doc.data === 'string' ? doc.data : null;
  const keyDigest = typeof doc.signingPublicKeyDigest === 'string' ? doc.signingPublicKeyDigest : null;
  const signature = typeof doc.signature === 'string' ? doc.signature : null;
  if (!data) throw new Error('psiphon-list-no-entries');
  if (!keyDigest) throw new Error('psiphon-list-no-key');
  if (!signature) throw new Error('psiphon-list-not-signed');
  const expected = crypto.createHash('sha256').update(signingKey, 'ascii').digest();
  let named = null;
  try { named = Buffer.from(keyDigest, 'base64'); } catch (_) { /* handled below */ }
  if (!named || !named.equals(expected)) throw new Error('psiphon-list-other-key');
  let ok = false;
  try {
    const pub = crypto.createPublicKey({
      key: Buffer.from(signingKey, 'base64'), format: 'der', type: 'spki',
    });
    ok = crypto.verify('sha256', Buffer.from(data, 'utf8'),
      { key: pub, padding: crypto.constants.RSA_PKCS1_PADDING },
      Buffer.from(signature, 'base64'));
  } catch (_) { throw new Error('psiphon-list-signature-uncheckable'); }
  if (!ok) throw new Error('psiphon-list-signature-mismatch');
  if (!data.trim()) throw new Error('psiphon-list-empty');
  return data;
}

/** Verify a packed list fully (signature + minimum entries). */
function verify(packed, signingKey = SIGNING_KEY) {
  const entries = unpack(packed, signingKey);
  const count = entryCount(entries);
  if (count < MINIMUM_ENTRIES) {
    throw new Error(`psiphon-list-only-${count}-entries`);
  }
  return { entries, count };
}

/** Publication time (ms epoch) from a stamp file's text; 0 if unusable. */
function publishedAtFromStamp(stampText) {
  const seconds = Number(String(stampText || '').trim());
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  // A stamp written in milliseconds by mistake is no publication time.
  if (seconds > 253402300799) return 0; // end of year 9999, in seconds
  return Math.floor(seconds) * 1000;
}

function readTextOrNull(file) {
  try { return fs.readFileSync(file, 'utf8'); } catch (_) { return null; }
}

function mtimeMs(file) {
  try { return fs.statSync(file).mtimeMs; } catch (_) { return 0; }
}

/**
 * Put `source` (a verified packed list) in place of `active` with
 * `publishedAtMs` as its mtime, via a staged copy beside it so a
 * reader meanwhile sees one whole list. Throws on failure; the
 * list in use stays then.
 */
function installList(source, active, publishedAtMs) {
  const dir = path.dirname(active);
  fs.mkdirSync(dir, { recursive: true });
  const staged = path.join(dir, `${path.basename(active)}.${process.pid}-${Date.now()}.new`);
  try {
    fs.copyFileSync(source, staged);
    fs.renameSync(staged, active);
  } catch (e) {
    try { fs.rmSync(staged, { force: true }); } catch (_) { /* ignore */ }
    // Windows: rename over an existing file can fail while another
    // handle holds it; fall back to a direct copy.
    fs.copyFileSync(source, active);
  }
  const when = new Date(publishedAtMs > 0 ? publishedAtMs : Date.now());
  try { fs.utimesSync(active, when, when); } catch (_) { /* mtime is advisory */ }
}

/**
 * The copy at start: the bundled list goes over the active list
 * when there is none, or when it was published (per its stamp)
 * after the active list was. The bundled list is verified first -
 * a damaged bundle never replaces a good active list. Returns
 * true when the bundled list was put in place. Never throws.
 */
function installBundled(bundledDir, activeDir, signingKey = SIGNING_KEY) {
  try {
    const bundled = path.join(bundledDir, LIST_FILE);
    if (!fs.existsSync(bundled)) return false;
    const active = path.join(activeDir, LIST_FILE);
    const publishedAt = publishedAtFromStamp(readTextOrNull(path.join(bundledDir, STAMP_FILE)));
    const activeAt = mtimeMs(active);
    if (activeAt && !(publishedAt > activeAt)) return false;
    verify(fs.readFileSync(bundled), signingKey);
    installList(bundled, active, publishedAt);
    return true;
  } catch (_) {
    return false;
  }
}

/**
 * The entries file for the active list, unpacked (and verified)
 * when the list changed since the last unpack. When the active
 * list cannot be used, the entries kept from before are returned
 * if there are any; null when there is no usable list at all.
 * Never throws.
 */
function entriesFile(activeDir, signingKey = SIGNING_KEY) {
  const active = path.join(activeDir, LIST_FILE);
  const entries = path.join(activeDir, ENTRIES_FILE);
  const mark = path.join(activeDir, ENTRIES_MARK_FILE);
  try {
    if (!fs.existsSync(active)) return fs.existsSync(entries) ? entries : null;
    const st = fs.statSync(active);
    const stamp = `${st.size}:${Math.round(st.mtimeMs)}`;
    if (fs.existsSync(entries) && readTextOrNull(mark) === stamp) return entries;
    const { entries: text } = verify(fs.readFileSync(active), signingKey);
    fs.mkdirSync(activeDir, { recursive: true });
    const staged = path.join(activeDir, `${ENTRIES_FILE}.${process.pid}-${Date.now()}.new`);
    try {
      fs.writeFileSync(staged, text);
      fs.renameSync(staged, entries);
    } catch (e) {
      try { fs.rmSync(staged, { force: true }); } catch (_) { /* ignore */ }
      fs.writeFileSync(entries, text);
    }
    try { fs.writeFileSync(mark, stamp); } catch (_) { /* re-unpack next time */ }
    return entries;
  } catch (_) {
    return fs.existsSync(entries) ? entries : null;
  }
}

/**
 * One call for the tunnel spawn: install the bundled list if it is
 * newer, then hand back the verified entries file path (or null -
 * the caller then omits the flag and Psiphon fetches its own).
 */
function ensureEntries(bundledDir, activeDir, signingKey = SIGNING_KEY) {
  installBundled(bundledDir, activeDir, signingKey);
  return entriesFile(activeDir, signingKey);
}

/**
 * State of the list in use, for the updater card: the active list
 * when it verifies, else the bundled one. `publishedAt` is an ISO
 * string (the file's mtime, set to the publication time on
 * install); null when neither verifies.
 */
function listState(bundledDir, activeDir, signingKey = SIGNING_KEY) {
  for (const [where, dir] of [['active', activeDir], ['bundled', bundledDir]]) {
    const file = path.join(dir, LIST_FILE);
    try {
      const { count } = verify(fs.readFileSync(file), signingKey);
      const at = where === 'bundled'
        ? publishedAtFromStamp(readTextOrNull(path.join(dir, STAMP_FILE))) || mtimeMs(file)
        : mtimeMs(file);
      return {
        present: true, where, entries: count,
        publishedAtMs: at || null,
        publishedAt: at ? new Date(at).toISOString() : null,
      };
    } catch (_) { /* try the next location */ }
  }
  return { present: false, where: null, entries: 0, publishedAtMs: null, publishedAt: null };
}

module.exports = {
  LIST_URL, LIST_FILE, STAMP_FILE, ENTRIES_FILE, ENTRIES_MARK_FILE,
  MINIMUM_ENTRIES, SIGNING_KEY,
  entryCount, unpack, verify, publishedAtFromStamp,
  installList, installBundled, entriesFile, ensureEntries, listState,
};

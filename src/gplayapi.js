'use strict';
/**
 * KamanTube - Google Play protocol client (main process only).
 *
 * Speaks the Play FDFE protocol end to end:
 *   1. an anonymous session is minted by Aurora's token dispenser
 *      (POST a device profile, receive a complete session - the
 *      dispenser performs the device check-in and token exchange
 *      for the shared anonymous pool; no user account, no password,
 *      nothing of the user's is involved or stored);
 *   2. details -> purchase -> delivery over
 *      android.clients.google.com/fdfe returns the files Google
 *      itself serves for the app.
 *
 * Transport is injected: deps.http performs one request and
 * resolves { status, body: Buffer }; a transport-level failure
 * (DNS, connect, timeout, proxy down) must throw an error with
 * .transport = true so the caller can fall back to another route,
 * exactly like the info-family handlers in main.js. HTTP answers -
 * even errors - are NOT transport failures: the server answered,
 * and the protocol logic below decides what they mean.
 *
 * The session is cached through deps.cacheGet/cacheSet with a
 * 50-minute TTL (Google's tokens live ~1h). Tokens are never
 * logged anywhere.
 *
 * Errors are PlayError with a stable .code:
 *   play-transport     no route reached the servers (internal -
 *                      the caller retries on another route and
 *                      finally reports play-service-down)
 *   play-service-down  the dispenser refused, or Play answered
 *                      in a way that means "try again later"
 *   play-not-found     the app is invisible to the device profile
 *                      (unknown package, or not offered to phones)
 *   play-paid          delivery status 3: not acquired - a paid
 *                      app (anonymous sessions hold no purchases)
 *   play-not-supported delivery status 2: this version is not
 *                      served to the session's device profile
 */

const gplay = require('./gplay');
const proto = require('./playproto');
const { PROFILES } = require('./playprofiles');

class PlayError extends Error {
  constructor(code, message) {
    super(message || code);
    this.name = 'PlayError';
    this.code = code;
  }
}

const SESSION_TTL_MS = 50 * 60 * 1000;

function createPlayClient(deps) {
  const http = deps.http;
  const now = deps.now || Date.now;
  const cacheGet = deps.cacheGet || (() => null);
  const cacheSet = deps.cacheSet || (() => {});
  const dispensers = deps.dispensers || gplay.DISPENSER_URLS;
  const profiles = deps.profiles || PROFILES;

  async function fetchSession() {
    let lastRefusal = 0;
    for (const dispenser of dispensers) {
      for (const profile of profiles) {
        let res;
        try {
          res = await http({
            method: 'POST',
            url: dispenser,
            headers: { 'User-Agent': gplay.DISPENSER_UA, 'Content-Type': 'application/json' },
            body: Buffer.from(JSON.stringify(profile), 'utf8'),
          });
        } catch (e) {
          if (e && e.transport) throw new PlayError('play-transport', 'dispenser unreachable');
          throw e;
        }
        if (res.status === 200) {
          let data = null;
          try { data = JSON.parse(Buffer.from(res.body).toString('utf8')); } catch (_) { data = null; }
          const session = gplay.sessionFromDispenser(data);
          if (session) return session;
          continue; // an unusable body: another profile may be accepted
        }
        if ([401, 403, 404, 503].includes(res.status)) {
          // The dispenser answered and refused this device profile.
          // Round 8 proved the refusal is per-egress, not
          // per-profile (all four profiles got the same 403 on the
          // VPN egress while the first profile minted a session
          // direct and through the tunnel), so no other profile
          // changes the answer - but another DISPENSER may still
          // serve it, so fall through to the next one instead of
          // throwing here. The last refusal status is kept for
          // the error when no dispenser serves the session.
          lastRefusal = res.status;
          break; // next dispenser, not next profile
        }
        // Any other status: fall through to the next profile.
      }
    }
    if (lastRefusal) throw new PlayError('play-service-down', `dispenser refused (HTTP ${lastRefusal})`);
    throw new PlayError('play-service-down', 'no dispenser issued a session');
  }

  async function ensureSession(force) {
    if (!force) {
      let cached = null;
      try { cached = cacheGet(); } catch (_) { cached = null; }
      if (cached && cached.session && cached.session.authToken
        && now() - (cached.at || 0) < SESSION_TTL_MS) {
        return cached.session;
      }
    }
    const session = await fetchSession();
    try { cacheSet({ at: now(), session }); } catch (_) { /* cache is best-effort */ }
    return session;
  }

  /**
   * One FDFE call with the session applied. On a 401 the session
   * is refreshed once and the call retried once. build(session)
   * returns the http request for the current session.
   */
  async function fdfe(build) {
    let session = await ensureSession(false);
    let res;
    try {
      res = await http(build(session));
    } catch (e) {
      if (e && e.transport) throw new PlayError('play-transport', 'Play unreachable');
      throw e;
    }
    if (res.status === 401) {
      session = await ensureSession(true);
      try {
        res = await http(build(session));
      } catch (e) {
        if (e && e.transport) throw new PlayError('play-transport', 'Play unreachable');
        throw e;
      }
      if (res.status === 401) throw new PlayError('play-service-down', 'Play refused the session');
    }
    return res;
  }

  async function details(pkg) {
    const res = await fdfe((session) => ({
      method: 'GET',
      url: `${gplay.FDFE_BASE}/details?doc=${encodeURIComponent(pkg)}`,
      headers: gplay.fdfeHeaders(session, { proto: true }),
    }));
    if (res.status === 404) throw new PlayError('play-not-found', `no such app: ${pkg}`);
    if (res.status !== 200) throw new PlayError('play-service-down', `details HTTP ${res.status}`);
    const parsed = gplay.parseDetails(res.body);
    if (!parsed.docid) {
      throw new PlayError('play-not-found', 'the app is not offered to this device');
    }
    return parsed;
  }

  /** Acquire a free app; returns the delivery token ('' when none). */
  async function purchase(pkg, versionCode) {
    const res = await fdfe((session) => {
      const headers = gplay.fdfeHeaders(session, {});
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
      return {
        method: 'POST',
        url: `${gplay.FDFE_BASE}/purchase`,
        headers,
        body: Buffer.from(`doc=${encodeURIComponent(pkg)}&ot=1&vc=${versionCode}`, 'utf8'),
      };
    });
    if (res.status !== 200 || !res.body || !res.body.length) return '';
    const buyFields = proto.navigate(res.body, 1, 4);
    return proto.firstString(buyFields, 55);
  }

  /**
   * Details + purchase + delivery for one package: everything the
   * Play card shows and every file the download needs.
   */
  async function resolve(pkg, locales) {
    const det = await details(pkg);
    const dtok = await purchase(pkg, det.versionCode);
    const res = await fdfe((session) => ({
      method: 'GET',
      url: `${gplay.FDFE_BASE}/delivery?doc=${encodeURIComponent(pkg)}&ot=1&vc=${det.versionCode}`
        + (dtok ? `&dtok=${encodeURIComponent(dtok)}` : ''),
      headers: gplay.fdfeHeaders(session, { proto: true, languages: locales }),
    }));
    if (res.status !== 200) throw new PlayError('play-service-down', `delivery HTTP ${res.status}`);
    const delivery = gplay.parseDelivery(res.body);
    if (!delivery.base.url) {
      if (delivery.status === 2) {
        throw new PlayError('play-not-supported',
          `Play does not serve version ${det.versionCode} of ${pkg} to this device`);
      }
      if (delivery.status === 3) {
        throw new PlayError('play-paid', `${pkg} is not a free app for this account`);
      }
      throw new PlayError('play-service-down', 'Play returned no download');
    }
    return { details: det, delivery };
  }

  return { ensureSession, details, purchase, resolve, PlayError };
}

/* ------------------------------------------------ curl transport ----- */
// The main process performs protocol calls with curl (the same
// transport src/ig.js uses for Instagram's api): curl speaks the
// SOCKS tunnel natively, reports its own status line, and streams
// binary protobuf without encoding surprises. These two helpers
// are the pure half - argument building and output parsing - so
// the unit tests cover them without spawning anything.

/**
 * curl arguments for one protocol request. The response comes back
 * with headers included (-i) on stdout as raw bytes. A request
 * body rides in a FILE (--data-binary @<bodyFile>): feeding it
 * through stdin deadlocks on Windows - Node's execFile pipe and
 * curl's stdin read never complete against each other (proven
 * live on the owner's PC: identical call, stdin body hung past
 * 90s with zero bytes; file body answered 200 in 3.5s).
 */
function curlArgsFor(req, proxy, bodyFile) {
  // 150s, not a web-like timeout: on the owner's network the only
  // working route to the dispenser is the app's tunnel, whose exit
  // can take tens of seconds over a cold mint (measured live: a
  // plain GET through it at 25s in a slow window, and 45s caps
  // turned working-but-slow answers into transport failures).
  // The session is cached for 50 minutes, so the patience is paid
  // at most once an hour.
  // --ssl-revoke-best-effort: see src/yt.js - Schannel revocation
  // checks hard-fail (CRYPT_E_REVOCATION_OFFLINE) when the
  // revocation server cannot be reached from this network.
  const args = ['-sS', '-i', '--max-time', '150', '--ssl-revoke-best-effort'];
  if (proxy) args.push('--proxy', String(proxy));
  if (req.method && req.method !== 'GET') args.push('-X', String(req.method));
  const headers = req.headers || {};
  for (const name of Object.keys(headers)) args.push('-H', `${name}: ${headers[name]}`);
  if (req.body) args.push('--data-binary', `@${bodyFile || '-'}`);
  args.push(String(req.url));
  return args;
}

/**
 * Parse `curl -i` raw output (Buffer) into { status, body,
 * contentLength }. Interim 1xx blocks and a proxy's CONNECT block
 * are skipped; what remains is the real status and the untouched
 * binary body. contentLength is the final response's declared
 * length (-1 when it declared none) - the caller compares it with
 * the body length to spot a connection that dropped mid-body,
 * which curl's exit code alone does not always distinguish from
 * a short-but-whole answer. Unparseable output (a curl-level
 * failure) yields status 0.
 */
function parseCurlBuffer(raw) {
  const out = { status: 0, body: Buffer.alloc(0), contentLength: -1 };
  let buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw || '');
  while (buf.length >= 5 && buf.subarray(0, 5).toString('latin1') === 'HTTP/') {
    let end = buf.indexOf('\r\n\r\n');
    let sep = 4;
    if (end < 0) { end = buf.indexOf('\n\n'); sep = 2; }
    if (end < 0) break;
    const head = buf.subarray(0, end).toString('latin1');
    const m = /^HTTP\/[\d.]+ (\d{3})\b([^\r\n]*)/.exec(head);
    if (!m) break;
    const status = Number(m[1]);
    const interim = (status >= 100 && status < 200)
      || /connection established/i.test(m[2] || '');
    buf = buf.subarray(end + sep);
    if (interim) continue;
    out.status = status;
    out.body = buf;
    const cl = /(?:^|\r\n)content-length:\s*(\d+)/i.exec(head);
    if (cl) out.contentLength = Number(cl[1]);
    break;
  }
  return out;
}

module.exports = { createPlayClient, PlayError, SESSION_TTL_MS, curlArgsFor, parseCurlBuffer };

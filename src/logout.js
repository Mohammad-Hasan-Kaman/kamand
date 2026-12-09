'use strict';
/**
 * KamanTube - logging out of every in-app login session.
 *
 * Round 25, settings hunt, defect 2: "reset all settings" used
 * to delete settings.json (and with it the platformAccounts
 * record and the remembered scan passwords) while the login
 * sessions themselves survived in their persistent Chromium
 * partitions - 'persist:kaman-ig', one 'persist:kaman-<id>' per
 * yt-dlp platform, and 'persist:pagescan' for the page scan.
 * On the next boot initWebLogins() rebuilt the derived cookie
 * files from those partitions and ig:sessionGet re-read the
 * Instagram session out of its partition, so the reset never
 * logged anybody out - and picking weblogin again silently
 * revived the old session, now running anonymously-labelled.
 *
 * A reset is a clean slate (the handler says so itself), so it
 * clears the partitions too: every cookie out, then the same
 * storage buckets the per-platform logout handlers clear
 * (localstorage, indexdb, serviceworkers), then the derived
 * cookie files - including pagescan.txt, whose remembered
 * passwords the reset already deletes. The probe partition
 * ('kaman-probe') holds no login state and is left alone, and
 * the default session holds none either.
 *
 * The cookie-removal shape (url built from domain + path, one
 * remove per cookie) is the one ig:logout / wl:logout already
 * use; this module only gathers it in one place so the reset
 * and the logouts cannot drift apart again.
 */
const fs = require('fs');
const path = require('path');
const weblogin = require('./weblogin');

/** Instagram's own persistent partition. */
const IG_PARTITION = 'persist:kaman-ig';
/** The page-scan session: sign-ins typed into a scanned site
 * live here, and scanCookiesFile() exports them for downloads. */
const PAGE_SCAN_PARTITION = 'persist:pagescan';

/**
 * Every persistent partition that can hold a login session, in
 * a fixed order: Instagram first, then the weblogin platforms
 * in registry order, then the page scan.
 */
function loginPartitions() {
  return [IG_PARTITION, ...weblogin.PLATFORM_IDS.map((id) => weblogin.partitionFor(id)), PAGE_SCAN_PARTITION];
}

/**
 * Log one partition out: remove every cookie it holds, then
 * clear the storage buckets a login can hide in. Best-effort
 * throughout - a partition that cannot be read is already
 * empty as far as the app is concerned.
 * `sessionApi` is Electron's session module (or a fake with
 * the same fromPartition shape, for tests).
 */
async function clearPartition(sessionApi, partition) {
  if (!sessionApi || typeof sessionApi.fromPartition !== 'function') return;
  let ses;
  try {
    ses = sessionApi.fromPartition(partition);
  } catch (_) { return; }
  if (!ses || !ses.cookies) return;
  let cookies = [];
  try {
    cookies = await ses.cookies.get({});
  } catch (_) { cookies = []; }
  for (const c of cookies) {
    const url = `https://${String(c.domain || '').replace(/^\./, '')}${c.path || '/'}`;
    try {
      await ses.cookies.remove(url, c.name);
    } catch (_) { /* one stuck cookie must not stop the rest */ }
  }
  try {
    await ses.clearStorageData({ storages: ['localstorage', 'indexdb', 'serviceworkers'] });
  } catch (_) { /* nothing to clear */ }
}

/**
 * Log every login partition out. One failing partition never
 * stops the others, and the call never throws.
 */
async function clearAllLoginPartitions(sessionApi) {
  for (const partition of loginPartitions()) {
    try {
      await clearPartition(sessionApi, partition);
    } catch (_) { /* keep going - the next partition still logs out */ }
  }
}

/**
 * Remove the derived cookie files the partitions feed: one
 * per weblogin platform plus pagescan.txt. Anything else in
 * that directory is left alone.
 */
function removeDerivedCookieFiles(userDataDir) {
  try {
    const dir = path.join(userDataDir, 'weblogin-cookies');
    for (const f of fs.readdirSync(dir)) {
      if (f.endsWith('.txt')) {
        try { fs.unlinkSync(path.join(dir, f)); } catch (_) { /* ignore */ }
      }
    }
  } catch (_) { /* no cookie dir yet */ }
}

module.exports = {
  IG_PARTITION,
  PAGE_SCAN_PARTITION,
  loginPartitions,
  clearPartition,
  clearAllLoginPartitions,
  removeDerivedCookieFiles,
};

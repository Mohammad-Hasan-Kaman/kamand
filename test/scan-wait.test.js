'use strict';
/**
 * v5.0.1 scan-wait tests (source pins).
 *
 * Two structural fixes ride on main.js / renderer source shape:
 * the render must WAIT through protection interstitials instead
 * of scanning the transfer shell, and the whole scan shares one
 * overall budget across its route attempts. The detector itself
 * is unit-tested in pagescan.test.js; the live wait behaviour
 * needs a real Chromium window, so here the wiring is pinned.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const mainJs = read('main.js');
const appJs = read('renderer/app.js');
const preloadJs = read('preload.js');
const indexHtml = read('renderer/index.html');

test('v501 scan budget: one overall deadline, shared by every attempt', () => {
  assert.match(mainJs, /const overallDeadline = Date\.now\(\) \+ 120000;/,
    'the page:scan handler opens a 120 s overall budget');
  // v6.1.0: the per-attempt deadline is computed by the handler -
  // ~60 s while another mode still gets a turn, the whole
  // remaining budget for the last attempt (the flat cap starved
  // the follow phase of single-mode scans).
  assert.match(mainJs, /const attemptDeadline = \(i === modes\.length - 1\)\s*\?\s*overallDeadline\s*:\s*Math\.min\(Date\.now\(\) \+ 60000, overallDeadline\);/,
    'the last attempt inherits the shared budget; earlier attempts keep the ~60 s cap');
  assert.match(mainJs, /attemptScan\(url, mode, ctl, attemptDeadline\)/,
    'attempts receive their deadline');
  assert.match(mainJs, /if \(lastResult && Date\.now\(\) >= overallDeadline\) break;/,
    'once the shared budget is spent, no further mode is started');
});

test('v501 scan wait: the render waits through transfer pages', () => {
  assert.match(mainJs, /pagescan\.isTransferPage\.toString\(\)/,
    'the transfer detector is injected into the page as the probe');
  assert.match(mainJs, /did-finish-load/,
    'a transfer navigation is awaited before the new page is judged');
  assert.match(mainJs, /Math\.min\(5000, left\(\)\)/,
    'the probe and the load wait are raced at ~5 s of remaining budget');
  assert.match(mainJs, /left\(\) <= 12000/,
    'budget is held back for the final HTML and password grabs');
  assert.match(mainJs, /Math\.min\(1200, Math\.max\(0, left\(\) - 12000\)\)/,
    'the poll interval is ~1.2 s and never eats the reserve');
});

test('v501 scan clock: the ticker re-queries its readout on every tick', () => {
  assert.match(appJs, /const paintElapsed = \(\) => \{\s*const el = qs\('#scan-elapsed'\);/,
    'each paint re-queries #scan-elapsed instead of holding a possibly detached node');
  assert.match(appJs, /scanTicker = setInterval\(paintElapsed, 500\);/,
    'the interval paints through that re-querying helper');
});

test('v501 scan outcome: attemptScan routes its verdict through pagescan.scanOutcome', () => {
  assert.match(mainJs, /const outcome = pagescan\.scanOutcome\(\{/,
    'the attempt result is decided by the pure outcome helper, not an inline items.length gate');
  assert.match(mainJs, /hasLoginLink: pagescan\.hasLoginLink\(html, finalUrl\)/,
    'the login-link signal is fed into the helper');
  // 6.2.17: a signed-in LinkedIn session overrides the helper's
  // needsLogin, so the attempt returns the helper's items with
  // the (possibly cleared) flag instead of the raw verdict.
  assert.match(mainJs, /let needsLogin = outcome\.needsLogin;/,
    'the flag starts as exactly what the helper decided');
  assert.match(mainJs, /if \(needsLogin && pagescan\.isLinkedInHost\(/,
    'only a LinkedIn sign-in shape can clear it');
  assert.match(mainJs, /return \{ title: parsed\.title, items: outcome\.items, needsLogin \};/,
    'the attempt returns the helper items and the final flag');
});

test('v501 follow naming: followed items are named by the activity anchor', () => {
  assert.match(mainJs, /pagescan\.parseFollowLinks\(html, finalUrl\)/,
    'the follow loop still reads its links from the pure parser');
  assert.match(mainJs, /ses\.fetch\(link\.url,/,
    'the loop fetches the URL the parser carried');
  // v6.0.0: the merge (and its anchor naming) moved into the
  // pure pagescan.mergeFollowItems so the composition is
  // unit-tested; main only fetches and hands the results over.
  assert.match(mainJs, /pagescan\.mergeFollowItems\(parsed\.items, followResults\)/,
    'the attempt composes its result through the tested merge');
  const pagescanJs = read('src/pagescan.js');
  assert.match(pagescanJs, /anchorNameFor\(it\.url, it\.name, r\.linkText \|\| ''\)/,
    'an item parsed off the activity page is renamed by the anchor when its address names nothing');
  assert.match(pagescanJs, /anchorNameFor\(r\.finalUrl, scanNameOf\(r\.finalUrl\), r\.linkText \|\| ''\)/,
    'a file served AT the activity address (the six "view.php" rows) is named by the anchor');
});

test('v501 follow gate: a leaf activity landing skips the follow expansion', () => {
  // v6.0.0: the .slice(0, 8) that capped this list is GONE -
  // it was half of the 22-files-8-shown bug. The gate itself
  // (a leaf landing follows nothing) is unchanged.
  assert.match(mainJs, /const followLinks = pagescan\.isLeafActivityPage\(finalUrl\)\s*\?\s*\[\]\s*:\s*pagescan\.parseFollowLinks\(html, finalUrl\);/,
    'the follow list is empty when the landed page is itself an activity page');
  // v6.1.0: the follows run in parallel batches of four over
  // the gated list (sequential fetches starved the budget on
  // long course pages); the gate above is what feeds them.
  assert.match(mainJs, /for \(let b = 0; b < followLinks\.length; b \+= 4\) \{/,
    'the follow loop walks the gated list in batches');
});

test('v501 login watch: the login window closes itself once the sign-in lands', () => {
  assert.match(mainJs, /const LOGIN_WATCH_GRACE_MS = 3000;/,
    'the watch waits out a SHORT grace before its first probe - a fast sign-in must not finish unseen');
  assert.match(mainJs, /const LOGIN_WATCH_POLL_MS = 2000;/,
    'the watch polls every ~2 s');
  assert.match(mainJs, /const LOGIN_WATCH_PROBE_MS = 3000;/,
    'each password probe is raced at ~3 s');
  assert.match(mainJs, /watchScanLogin\(win, targetUrl\);/,
    'every fresh login window is watched, with the scanned address as its arrival target');
  const watch = mainJs.slice(mainJs.indexOf('function watchScanLogin'), mainJs.indexOf("ipcMain.handle('page:scan-login'"));
  assert.match(watch, /input\[type=\\\\"password\\\\"\]/,
    'the probe looks for a password field on the current page');
  assert.match(watch, /\\\/login\|\\\/signin\|\\\/auth\\b/,
    'a login-shaped path never counts as logged in');
  assert.match(watch, /if \(!probe \|\| typeof probe !== 'object'\) return;/,
    'a failed probe is ignored, never counted');
  assert.match(watch, /let sawPassword = false;/,
    'the watch starts out never having seen the login form');
  assert.match(watch, /if \(probe\.hasPassword\) \{ sawPassword = true; state\.verdict = false; streak = 0; return; \}/,
    'a page carrying the form marks it seen, clears any earlier verdict and resets the streak');
  assert.match(watch, /if \(!sawPassword\) return;/,
    'before the form was seen, no page can count as logged in - a transfer shell cannot close the window');
  assert.match(watch, /pagescan\.isTransferPage\.toString\(\)/,
    'the probe runs the transfer-page detector inside the login window');
  assert.match(watch, /isTransfer: !!probe\.transfer/,
    'the transfer verdict reaches the pure rule, so a transfer page never counts toward the logged-in streak');
  assert.match(watch, /if \(streak >= 2\) \{\s*stop\(\);\s*try \{ win\.close\(\); \}/,
    'two consecutive logged-in probes close the window');
  assert.match(watch, /win\.on\('closed', stop\);/,
    'the watch stops when the window closes by any path');
});

test('v501 cross-host login: the IPC carries an open address and a target address', () => {
  assert.match(preloadJs, /scanLogin: \(openUrl, targetUrl\) => ipcRenderer\.invoke\('page:scan-login', \{ openUrl, targetUrl \}\)/,
    'the bridge sends both addresses as one payload object');
  assert.match(mainJs, /payload && payload\.openUrl/,
    'the handler reads the address to open out of the payload');
  assert.match(mainJs, /payload && payload\.targetUrl/,
    'the handler reads the scanned (target) address out of the payload');
  assert.match(mainJs, /win\.loadURL\(openUrl\)/,
    'the window opens the open address, not the scanned one');
});

test('v501 cross-host login: the watch tracks the form host and gates arrival on the target host', () => {
  const watch = mainJs.slice(mainJs.indexOf('function watchScanLogin'), mainJs.indexOf("ipcMain.handle('page:scan-login'"));
  assert.match(watch, /const state = \{ formHost: null, verdict: false \};/,
    'the watch keeps the form host and its verdict in one state object');
  assert.match(watch, /if \(probe\.hasPassword && !state\.formHost\) state\.formHost = currentHost;/,
    'the first host a password form appears on is recorded as the form host');
  assert.match(watch, /pagescan\.loginVerdict\(\{\s*currentHost, targetHost, formHost: state\.formHost,/,
    'the streak verdict itself is the pure rule, fed the current, target and form hosts');
  assert.match(watch, /' host=' \+ currentHost/,
    'the poll trace names the host the window is currently on');
  assert.match(watch, /' formHost=' \+ state\.formHost/,
    'the poll trace names the host the form was seen on');
  assert.match(watch, /return state;/,
    'the handler receives the live watch state');
});

test('v501 cross-host login: the handler resolves the learned shape', () => {
  assert.match(mainJs, /resolve\(\{ loggedIn, formHost: watch\.formHost \}\);/,
    'a close resolves { loggedIn, formHost } from the watch state');
  assert.match(mainJs, /const loggedIn = watch\.verdict \|\| !watch\.formHost;/,
    'a counted sign-in - or no form ever seen - keeps the historical rescan answer');
  assert.match(mainJs, /return \{ loggedIn: false, formHost: null \};/,
    'focusing an already-open window resolves at once, with nothing learned and no rescan owed');
});

test('v501 cross-host login: the renderer files and reuses the learned sign-in host', () => {
  assert.match(appJs, /K\.settingGet\('scanLoginHosts'\)/,
    'the learned map is loaded from the settings store at boot');
  assert.match(appJs, /K\.settingSet\('scanLoginHosts', scanLoginHosts\)/,
    'a newly learned pairing is saved under the scanLoginHosts key');
  assert.match(appJs, /res\.formHost !== scannedHost/,
    'a pairing is only filed when the form host differs from the scanned host');
  // Round 19, item 15 (updated): the learned-host choice no
  // longer lives inline in the button - the pure helper
  // PSC.scanLoginOpenUrl makes it (still https://<formHost>/
  // for a learned host, except Vimeo's /log_in), and the button
  // opens whatever the helper returns.
  assert.match(appJs, /await runScanLogin\(PSC\.scanLoginOpenUrl\(targetUrl, scanLoginHosts\), targetUrl\);/,
    'with a learned host, the login button opens https://<formHost>/ directly');
  assert.match(appJs, /if \(!res \|\| res\.loggedIn\) \{[\s\S]{0,700}?runScan\(\);/,
    'the rescan runs on the reported sign-in, as it did on the old bare true (v5.0.4: via the pendingLoginCheck bookkeeping)');
});

test('v501 cross-host login: the other-site form rides the same window flow', () => {
  assert.match(indexHtml, /id="scan-login-other-toggle" data-i18n="scanLoginOtherSite"/,
    'the login offer carries the other-site toggle');
  assert.match(indexHtml, /id="scan-login-other-input"/,
    'the inline form has its address field');
  assert.match(indexHtml, /id="scan-login-other-go" data-i18n="scanLoginOtherSiteGo"/,
    'the inline form has its open button');
  assert.match(appJs, /PSC\.normalizeSignInUrl\(qs\('#scan-login-other-input'\)\.value\)/,
    'the typed address is normalized by the pure helper before anything opens');
  assert.match(appJs, /await runScanLogin\(openUrl, targetUrl\);/,
    'the other-site submit opens the typed address against the scanned target');
});

test('v501 scan-login diagnostics: the login window lifecycle is traced under the dev flag', () => {
  assert.match(mainJs, /const SCANLOGIN_DEBUG = !!process\.env\.KAMANTUBE_DEV;/,
    'the scan-login trace is gated on the dev env flag alone');
  assert.match(mainJs, /scanlogin\.log/,
    'the trace lands in scanlogin.log in the app data folder');
  assert.match(mainJs, /render-process-gone/,
    'a dead renderer in the login window leaves a trace line');
  assert.match(mainJs, /watcher closing window/,
    'a watcher-initiated close is traced as such, apart from any other close');
});

test('v501 remembered sign-ins: the pair is stored encrypted, keyed by the form host', () => {
  // 6.2.31 added clipboard/screen to the same destructure; the
  // pin is that safeStorage comes from electron, not its place.
  assert.match(mainJs, /const \{[^}]*\bsafeStorage\b[^}]*\} = require\('electron'\);/,
    'the main process takes safeStorage from electron');
  assert.match(mainJs, /state\.get\('scanLoginCreds', null\)/,
    'the saved pairs live in the settings store under scanLoginCreds');
  assert.match(mainJs, /safeStorage\.encryptString\(String\(pass\)\)\.toString\('base64'\)/,
    'the password is stored as safeStorage ciphertext, base64-wrapped');
  assert.match(mainJs, /state\.set\('scanLoginCreds', all\)/,
    'the updated map is written back to the store');
  assert.match(mainJs, /safeStorage\.decryptString\(Buffer\.from\(String\(entry\.p\), 'base64'\)\)/,
    'a saved pair is decrypted only in memory, at fill time');
  assert.match(mainJs, /if \(!safeStorage \|\| !safeStorage\.isEncryptionAvailable\(\)\) return;/,
    'without OS-backed encryption the save refuses - no plaintext fallback');
  assert.match(mainJs, /if \(loggedIn\) saveScanCreds\(watch\.formHost, watch\.creds && watch\.creds\.user, watch\.creds && watch\.creds\.pass\);/,
    'a completed sign-in files the captured pair under the form host');
});

test('v501 remembered sign-ins: the watch captures the form and fills it on later visits', () => {
  const watch = mainJs.slice(mainJs.indexOf('function watchScanLogin'), mainJs.indexOf("ipcMain.handle('page:scan-login'"));
  assert.match(watch, /pagescan\.probeSignInForm\.toString\(\)/,
    'the form read travels into the page as source, like the transfer probe');
  assert.match(watch, /const credBox = \{ user: '', pass: '' \};/,
    'the watch keeps the captured pair in a buffer');
  assert.match(watch, /pagescan\.updateCredBuffer\(credBox, probe\)/,
    'each form poll folds its reading into the buffer by the pure rule');
  assert.match(watch, /if \(probe\.hasPassword\) noteSignInForm\(probe, currentHost\);/,
    'a poll that found the form runs the capture / auto sign-in step');
  assert.match(watch, /let fillAttempted = false;/,
    'the fill is attempted at most once per window');
  assert.match(watch, /let submitAttempted = false;/,
    'the submit is attempted at most once per window');
  assert.match(watch, /loadScanCreds\(state\.formHost \|\| currentHost\)/,
    'the saved pair is looked up under the form host');
  assert.match(watch, /pagescan\.buildAutoFillScript\(saved\.user, saved\.pass, submitNow\)/,
    'the fill script is built from the saved pair, submitting only when the rule allows');
  assert.match(watch, /watch: autofill attempted host=/,
    'an auto-fill leaves a trace line naming the host - never a value');
  assert.doesNotMatch(watch, /' (user|pass)=' \+/,
    'no trace line ever carries a credential value');
});

test('v501 challenges: auto-submit waits for the user, then finishes alone', () => {
  const watch = mainJs.slice(mainJs.indexOf('function watchScanLogin'), mainJs.indexOf("ipcMain.handle('page:scan-login'"));
  assert.match(watch, /watch: challenge present host=/,
    'a displayed challenge is traced as it appears');
  assert.match(watch, /watch: challenge cleared/,
    'its clearing is traced too');
  assert.match(watch, /isChallenge: !!probe\.hasChallenge/,
    'the challenge reaches the verdict rule, so a mid-verification page never counts');
  assert.match(watch, /pagescan\.buildAutoSubmitScript\(\)/,
    'once the challenge clears with the form still up, the deferred submit script runs');
  assert.match(watch, /watch: autosubmit after challenge host=/,
    'the deferred submit leaves its own trace line');
});

test('v501 remembered sign-ins: the renderer offers the note and the forget action', () => {
  assert.match(appJs, /K\.scanCredsHosts\(\)/,
    'the renderer loads the saved-pair HOST LIST only (v5.0.4: the pairs never cross IPC)');
  assert.match(appJs, /delete scanLoginCreds\[host\];/,
    'forgetting removes the host from the local presence map');
  assert.match(appJs, /K\.scanCredsForget\(host\)/,
    'the forget itself is a main-side delete through the dedicated channel');
  assert.match(appJs, /updateScanLoginAutoNote\(\);/,
    'the login offer refreshes the saved-account note when it appears');
  assert.match(indexHtml, /id="scan-login-auto"/,
    'the login offer carries the saved-account note box');
  assert.match(indexHtml, /data-i18n="scanLoginAutoNote"/,
    'the note text is the scanLoginAutoNote string');
  assert.match(indexHtml, /id="scan-login-forget" data-i18n="scanLoginForget"/,
    'the forget button rides the note, labelled by scanLoginForget');
});

test('v504 live finding: a Chromium error page is not a scan result', () => {
  assert.match(mainJs, /chrome-error:[\s\S]{0,80}return null;/,
    'a failed render load (chrome-error://) returns null instead of the error page markup');
  assert.match(mainJs, /const html = \(rendered && rendered\.html\) \|\| probeHtml;/,
    'a null render falls back to the probe HTML, and an empty one to page-scan-failed');
  assert.match(mainJs, /did-fail-load[\s\S]{0,220}mainLoadFailed = true;/,
    'a failed main-frame load is tracked as the failure signal');
  assert.match(mainJs, /code !== -3\) mainLoadFailed = true;/,
    'ERR_ABORTED (a superseded navigation) is not a load failure');
  assert.match(mainJs, /\|\| mainLoadFailed\) return null;/,
    'a render whose main load failed returns null like the error page does');
});

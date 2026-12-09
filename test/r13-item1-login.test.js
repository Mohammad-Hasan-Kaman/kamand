'use strict';
/**
 * Round 13, item 1 tests (v6.1.13): the Vimeo login entry point.
 *
 * Pasting a Vimeo link ended in a bare "fetch failed" with nowhere
 * to go: the info call met yt-dlp's "The web client only works
 * when logged-in", both probes swallowed it, and the only login
 * door in the app (the scan page's .scan-login-row) sat hidden on
 * another page. The fix offers the login on the detail page itself
 * (same in-app window, re-fetch on the scan session's cookies)
 * and on the scan page when a scan fails on a login wall - and
 * recognises Vimeo's sign-in path (/log_in) as a login link, so a
 * Vimeo scan offers the login too. The actual sign-in stays the
 * user's own step, in the site's real page; these tests cover the
 * offer, not a live login.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const P = require('../src/pagescan');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const app = read('renderer/app.js');
const main = read('main.js');

test('r13 item 1: isLoginRequiredError recognises the login-wall wordings', () => {
  // The exact Vimeo wording from the round-12 report.
  assert.equal(P.isLoginRequiredError('ERROR: [vimeo] The web client only works when logged-in'), true);
  assert.equal(P.isLoginRequiredError('Account authentication is required'), true);
  assert.equal(P.isLoginRequiredError('login required'), true);
  assert.equal(P.isLoginRequiredError('Please sign in to watch this video'), true);
  assert.equal(P.isLoginRequiredError('This video requires cookies'), true);
  assert.equal(P.isLoginRequiredError(''), false, 'an empty error is not a wall');
  assert.equal(P.isLoginRequiredError(null), false);
  assert.equal(P.isLoginRequiredError('HTTP Error 404: Not Found'), false, 'a missing video is not a wall');
  assert.equal(P.isLoginRequiredError('Unable to download webpage: timeout'), false);
});

test('r13 item 1: the bot wall never earns the login button', () => {
  // "Sign in to confirm you're not a bot" is a challenge, not an
  // account the user can sign into - offering the login window
  // for it would send the user into a wall that no sign-in opens.
  assert.equal(P.isLoginRequiredError("Sign in to confirm you're not a bot"), false);
  assert.equal(P.isLoginRequiredError('Sign in to confirm you are not a bot'), false);
});

test('r13 item 1: hasLoginLink recognises Vimeo /log_in (round 12 gap)', () => {
  const page = 'https://vimeo.com/1084537';
  assert.equal(
    P.hasLoginLink('<a href="https://vimeo.com/log_in">Log in</a>', page), true,
    'Vimeo header login link counts');
  assert.equal(
    P.hasLoginLink('<a href="/log_in">Log in</a>', page), true, 'relative /log_in counts');
  assert.equal(
    P.hasLoginLink('<a href="/login">Log in</a>', page), true, 'plain /login still counts');
  assert.equal(
    P.hasLoginLink('<a href="https://other.example.com/log_in">Log in</a>', page), false,
    'another host never counts');
  assert.equal(
    P.hasLoginLink('<a href="/log_in">x</a>', 'not a url'), false, 'a bad page URL stays false');
});

test('r13 item 1: a Vimeo scan with only the login link offers the login', () => {
  const r = P.scanOutcome({ items: [], loginPath: false, hasPassword: false, htmlHasPassword: false, hasLoginLink: true });
  assert.deepEqual(r, { items: [], needsLogin: true });
});

test('r13 item 1: the main process recognises /log_in as a login landing too', () => {
  assert.ok(main.includes('/(login|log_in|signin|auth)\\b'),
    'attemptScan loginPath covers /log_in');
});

test('r13 item 1: info and playlist re-fetch on the scan session after a login', () => {
  for (const handler of ["ipcMain.handle('yt:info'", "ipcMain.handle('yt:playlist'"]) {
    assert.ok(main.includes(handler), `${handler} exists`);
  }
  // Both handlers attach the scan session's cookies file when the
  // renderer flags the call as post-login, and consume the flag
  // instead of passing it on to the engine.
  assert.equal((main.match(/opts\.fromScan/g) || []).length >= 4, true,
    'fromScan is read in both handlers');
  assert.ok(main.includes('scanCookiesFile(url)'), 'scan cookies file is attached');
  assert.ok(main.includes('delete opts.fromScan'), 'the flag is consumed at the boundary');
});

test('r13 item 1: the detail page offers the login on a login wall', () => {
  assert.ok(app.includes('function mountLoginOffer(mount, url, errText)'),
    'the login offer card exists');
  assert.ok(app.includes('PSC.isLoginRequiredError(lastInfoErr && lastInfoErr.message, url)'),
    'the swallowed info error is checked for a wall');
  assert.ok(app.includes('PSC.isLoginRequiredError(e && e.message, url)'),
    'a thrown wall is checked too');
  assert.ok(app.includes('mountLoginOffer(mount, url, friendlyError('),
    'the offer carries the mapped hint text');
  // The offer opens the same window as the scan page (learned
  // sign-in host included) and re-runs the fetch on the scan
  // session's cookies when the window reports a sign-in.
  assert.ok(app.includes("await runScanLogin(openUrl, url, (res) => {"),
    'the offer opens the scan-login window with a fetch callback');
  assert.ok(app.includes('detailScanHosts.add(scanHostOf(url))'),
    'a completed login marks the host for the re-fetch');
  assert.ok(app.includes('if (detailScanHosts.has(scanHostOf(url))) opts.fromScan = true;'),
    'the re-fetch rides the scan session');
  assert.ok(app.includes('startFetch(url, \'detail\', detailFrom);'),
    'the fetch re-runs after the login');
  assert.ok(app.includes('const opts = { ...(accountOpts(url) || {}) };'),
    'opts are copied before the flag is set (no stored entry is mutated)');
});

test('r13 item 1: the scan page offers its login row on a login-wall failure', () => {
  assert.ok(app.includes('if (PSC.isLoginRequiredError(e && e.message, url)) {\n      status.hidden = false; status.className = \'status-line\'; status.textContent = T.scanLoginNeeded;'),
    'the scan catch paints the login offer');
  assert.ok(app.includes("qs('#scan-login-row').hidden = false;\n      updateScanLoginAutoNote();"),
    'the row shows with the saved-account note');
});

test('r13 item 1: runScanLogin takes an after-login callback (detail re-fetch)', () => {
  assert.ok(app.includes('async function runScanLogin(openUrl, targetUrl, afterLogin)'),
    'afterLogin parameter exists');
  assert.ok(app.includes("if (typeof afterLogin === 'function') { afterLogin(res); }"),
    'the callback replaces the scan rescan when given');
  // The scan page's own callers pass nothing, so their behaviour
  // (pendingLoginCheck + runScan) is untouched.
  // Round 19, item 15 (updated): the scan button no longer
  // inlines the learned-host choice - it asks the pure helper,
  // which still opens the learned host's root, except Vimeo,
  // whose sign-in lives at /log_in.
  assert.ok(app.includes('await runScanLogin(PSC.scanLoginOpenUrl(targetUrl, scanLoginHosts), targetUrl);'),
    'the scan button call opens the helper-chosen login page');
});

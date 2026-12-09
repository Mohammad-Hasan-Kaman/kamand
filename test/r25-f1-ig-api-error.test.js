'use strict';
/**
 * Round 25, F1: a non-account Instagram api/v1 failure was
 * swallowed - igApiGet's "instagram api HTTP 0 / 500" and "invalid
 * json" fell through to the stock extractor in yt:info, and tryInfo
 * swallowed them again before tryPlaylist ran on the same URL:
 * minutes of spinner, then a generic timeout, the cause nowhere.
 * The main process rethrows those answers as ig-api-error
 * (terminal), tryInfo treats it as terminal, and friendlyError maps
 * it to a human sentence. ig-account-needed is untouched, a null
 * igInfo still falls through, and a throw that is not an api/v1
 * answer still falls through too. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const i18n = require('../src/i18n');
const PSC = require('../src/pagescan');

const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
// The renderer source is CRLF; normalise before slicing, or the
// column-0 closing-brace search below never matches (the same
// pattern fails in r19-item9 on this tree for exactly that reason).
const appSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8').replace(/\r\n/g, '\n');

// Same extraction as test/r19-item9-friendly-errors.test.js:
// friendlyError ends with a closing brace at column 0.
function extract(name) {
  const start = appSrc.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${name} not found in renderer/app.js`);
  const end = appSrc.indexOf('\n}\n', start);
  assert.ok(end > start, `${name} has no column-0 closing brace`);
  return appSrc.slice(start, end + 3);
}

const T = i18n.getI18n('fa');
const factory = new Function('T', 'accountOpts',
  `${extract('friendlyError')}\nreturn { friendlyError };`);
const { friendlyError } = factory(T, () => null);

const API_ERRORS = [
  'ig-api-error: instagram api HTTP 0',
  'ig-api-error: instagram api HTTP 500',
  'ig-api-error: instagram api invalid json',
];

test('F1: the main process rethrows non-account api/v1 answers as ig-api-error', () => {
  assert.ok(
    mainSrc.includes("if (e && /^instagram api /.test(e.message)) throw new Error('ig-api-error: ' + e.message);"),
    'the yt:info IG branch must rethrow "instagram api ..." as ig-api-error');
  // The account refusal keeps its own path, ahead of the new one.
  const igBranch = mainSrc.slice(mainSrc.indexOf('if (ig.isIgUrl(url)) {'));
  assert.ok(igBranch.indexOf("e.message === 'ig-account-needed'") < igBranch.indexOf('ig-api-error'),
    'ig-account-needed is still rethrown first');
  // A null igInfo still falls through to the stock extractor:
  // the branch returns only when info exists, and throws only
  // for the two named error classes.
  assert.ok(igBranch.includes('if (info) return info;'), 'null igInfo must still fall through');
});

test('F1: tryInfo treats ig-api-error as terminal, so no playlist probe runs on it', () => {
  const tryInfo = appSrc.slice(appSrc.indexOf('const tryInfo = async ()'));
  assert.ok(tryInfo.includes('ig-api-error'),
    'the tryInfo terminal list must include ig-api-error');
  // The playlist probe is only reached after tryInfo returns
  // null; a thrown terminal error skips it entirely.
  assert.ok(appSrc.includes('(await tryInfo()) || (await tryPlaylist())'),
    'the info-then-playlist order is unchanged');
});

test('F1: the detail page shows the human sentence, never the raw API text', () => {
  for (const lang of i18n.langs) {
    const dict = i18n.getI18n(lang);
    assert.equal(typeof dict.igApiError, 'string', `${lang}.igApiError missing`);
    assert.ok(dict.igApiError.trim().length > 0, `${lang}.igApiError empty`);
    assert.ok(!/instagram api|HTTP|ig-api-error/.test(dict.igApiError),
      `${lang}.igApiError must not contain raw API wording`);
  }
  assert.equal(T.igApiError,
    'اینستاگرام به این درخواست جواب نداد. اتصال را بررسی کنید و چند دقیقه بعد دوباره تلاش کنید.');
  for (const raw of API_ERRORS) {
    // With and without the IPC invoke prefix, as the rejection
    // actually arrives.
    assert.equal(friendlyError(raw), T.igApiError, raw);
    assert.equal(
      friendlyError(`Error invoking remote method 'yt:info': Error: ${raw}`),
      T.igApiError, `${raw} (with invoke prefix)`);
  }
  // The generic timeout wording must not win over it.
  assert.notEqual(friendlyError(API_ERRORS[1]), T.errFetchTimeout);
  // The account refusal keeps its own sentence.
  assert.equal(friendlyError('ig-account-needed'), T.igAccountNeeded);
});

test('F1: ig-api-error is not a login-wall error, so no login offer is mounted for it', () => {
  for (const raw of API_ERRORS) {
    assert.equal(PSC.isLoginRequiredError(raw), false,
      `${raw} must not be mistaken for a login wall`);
  }
  // Sanity: a genuine login-wall string still is one.
  assert.equal(PSC.isLoginRequiredError('ig-account-needed'), false,
    'ig-account-needed itself is handled by the terminal branch, not the regex');
  assert.equal(PSC.isLoginRequiredError('login required'), true);
});

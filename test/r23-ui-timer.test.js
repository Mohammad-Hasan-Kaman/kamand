'use strict';
// Round 23-ui-timer (owner orders 2026-12-09 ~07:11, corrected
// ~07:12): the fetch bar's timer is NOT removed - only its place
// was wrong. The first order said "remove the counter"; the
// correction, a minute later, says the counter stays, inside the
// same bar, BEFORE the cancel button - never behind/after it.
// The round-19 status-line ticker appended the time to the
// status text ("در حال دریافت اطلاعات… 0:01"), i.e. after the
// cancel button; that ticker is removed. The timer now lives
// only in the cancel row's #detail-elapsed span, in the DOM
// before #detail-cancel, ticking mm:ss as before, and the bar
// text is exactly "در حال بررسی اطلاعات" (fa, user-dictated).
// The scan page's clock and the download "starting" elapsed
// text are a different bar and are untouched, as are the N27
// timeout hint, fetch dedup, the 60 s timeout and the routes.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const i18n = require('../src/i18n');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const appSrc = read('renderer/app.js');
const html = read('renderer/index.html');

const LANGS = ['fa', 'en', 'de', 'ar', 'es', 'ru', 'zh'];

test('(a) the in-flight fetch bar shows "در حال بررسی اطلاعات" AND a ticking mm:ss counter', () => {
  assert.equal(i18n.getI18n('fa').fetchingInfo, 'در حال بررسی اطلاعات',
    'the fa bar text is exactly the user-dictated phrase');
  assert.ok(appSrc.includes('status.textContent = T.fetchingInfo;'),
    'the in-flight status line shows the fetchingInfo text');
  assert.ok(appSrc.includes('fetchTicker = setInterval(paint, 500);'),
    'the fetch timer still ticks while the fetch runs');
  assert.ok(appSrc.includes("el.textContent = scanElapsedText(Date.now() - startedAt);"),
    'the timer element is repainted from the fetch start');
  assert.ok(appSrc.includes("return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;"),
    'the counter format is the same mm:ss as before (e.g. 0:01)');
});

test('(b) the timer element comes BEFORE the cancel button in the DOM, and no timer text sits after it', () => {
  const row = html.slice(html.indexOf('id="detail-cancel-row"'));
  const elapsedAt = row.indexOf('id="detail-elapsed"');
  const cancelAt = row.indexOf('id="detail-cancel"');
  assert.ok(elapsedAt > -1 && cancelAt > -1, 'both the timer element and the cancel button exist in the bar');
  assert.ok(elapsedAt < cancelAt, 'the timer element precedes the cancel button in the DOM');
  const afterCancel = html.slice(html.indexOf('id="detail-cancel"'));
  assert.ok(!afterCancel.includes('elapsed'),
    'no elapsed/timer element exists after the cancel button in the markup');
  assert.ok(!appSrc.includes('const fetchTick = setInterval(() => {'),
    'the round-19 status-line ticker (time after the cancel button) is gone');
  assert.ok(!appSrc.includes('status.textContent = `${T.fetchingInfo} ${scanElapsedText(Date.now() - fetchT0)}`'),
    'no elapsed time is appended to the status line after the cancel button');
});

test('(c) the cancel button is still in the fetch bar and still cancels the fetch', () => {
  assert.ok(html.includes('id="detail-cancel-row"'), 'the cancel row is still in the fetch bar');
  assert.ok(html.includes('id="detail-cancel"'), 'the cancel button is still in the fetch bar');
  assert.ok(appSrc.includes("qs('#detail-cancel').addEventListener('click'"),
    'the cancel button is still wired');
  assert.ok(appSrc.includes('K.infoCancel()'), 'cancelling still stops the engine info call');
  assert.ok(appSrc.includes("status.textContent = T.fetchCancelled || '';"),
    'cancelling still paints the cancelled state');
});

test('(d) the fetchingInfo key exists in all 7 locales with the "checking info" meaning', () => {
  const expected = {
    fa: 'در حال بررسی اطلاعات',
    en: 'Checking info…',
    de: 'Info wird geprüft…',
    ar: 'جارٍ التحقق من المعلومات…',
    es: 'Comprobando datos…',
    ru: 'Проверка данных…',
    zh: '正在检查信息…',
  };
  for (const lang of LANGS) {
    const v = i18n.getI18n(lang).fetchingInfo;
    assert.equal(typeof v, 'string', `${lang}.fetchingInfo exists`);
    assert.ok(v.trim().length > 0, `${lang}.fetchingInfo is not empty`);
    assert.equal(v, expected[lang], `${lang}.fetchingInfo is the "checking info" wording`);
  }
  assert.ok(!/دریافت|Fetching info|abgerufen|جلب|Obteniendo|Получение|获取/.test(
    LANGS.map((l) => i18n.getI18n(l).fetchingInfo).join(' ')),
    'no locale still says "fetching/receiving" - all say "checking"');
});

test('untouched: scan clock, download-starting clock and the N27 timeout hint are unchanged', () => {
  assert.ok(html.includes('id="scan-elapsed"'), 'the scan page keeps its own clock element');
  assert.ok(appSrc.includes('scanTicker = setInterval(paintElapsed, 500);'),
    'the scan clock still ticks');
  assert.ok(appSrc.includes("? `${T.downloadStarting || ''} ${scanElapsedText(Date.now() - j.startedAt)}`"),
    'the download "starting" elapsed text is untouched');
  for (const lang of LANGS) {
    assert.equal(typeof i18n.getI18n(lang).infoTimeoutDirect, 'string',
      `${lang}.infoTimeoutDirect (N27) still exists`);
  }
  assert.ok(appSrc.includes('fetchInFlightUrl'), 'the N27 same-URL fetch dedup is untouched');
});

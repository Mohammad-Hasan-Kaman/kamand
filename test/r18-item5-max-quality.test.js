'use strict';
/**
 * Round 18, item 5 tests (v6.1.18): the info page says
 * outright when a video has no 1080p, instead of leaving
 * the user polling for a button that can never appear.
 *
 * What the round-17 human test saw: a 90 s poll for a 1080p
 * button on 'Me at the zoo', and a 62.3 s info fetch that
 * succeeded without ever failing - "no 1080p" and "still
 * loading" looked identical. The loading side already has a
 * signal (the detail page's elapsed clock ticks while the
 * fetch runs); the loaded side did not. Now, when the
 * extractor's top height is below 1080p, a plain line under
 * the quality list states the ceiling in words.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const i18n = require('../src/i18n');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const app = read('renderer/app.js');
const html = read('renderer/index.html');

const LANGS = ['fa', 'en', 'de', 'ar', 'es', 'ru', 'zh'];

test('r18 item 5: the max-quality note exists in every language, with the same {h} placeholder', () => {
  for (const lang of LANGS) {
    const dict = i18n.getI18n(lang);
    assert.equal(typeof dict.maxQualityNote, 'string', `${lang}.maxQualityNote exists`);
    assert.ok(dict.maxQualityNote.trim().length > 0, `${lang}.maxQualityNote is not empty`);
    assert.ok(dict.maxQualityNote.includes('{h}'), `${lang}.maxQualityNote names the height`);
  }
  assert.equal(i18n.getI18n('fa').maxQualityNote, 'بالاترین کیفیت این ویدیو {h}p است');
  assert.equal(i18n.getI18n('en').maxQualityNote, 'The highest quality for this video is {h}p');
});

test('r18 item 5: the note renders under the quality list only when the top height is below 1080p', () => {
  assert.ok(app.includes('if (topHeight > 0 && topHeight < 1080) {'),
    'the note is gated on a real top height below 1080p');
  assert.ok(app.includes("note.textContent = (T.maxQualityNote || '').replace('{h}', String(topHeight));"),
    'the note states the ceiling with the real height');
  assert.ok(app.includes('qList.after(note);'),
    'the note sits right under the quality list');
  assert.ok(!/topHeight >= 1080/.test(app.slice(app.indexOf('maxQualityNote'))),
    'a 1080p-or-better video gets no note - there is nothing missing to explain');
});

test('r18 item 5: a slow fetch shows it is still loading, with a ticking clock before the cancel button (r23-ui-timer)', () => {
  // Round 23-ui-timer, CORRECTED order (owner, 2026-12-09 ~07:12):
  // the clock STAYS - the first 07:11 order to remove it was
  // superseded within a minute. Only its place changed: the
  // round-19 status-line ticker (time after the cancel button)
  // is gone, and the clock lives in the cancel row's
  // #detail-elapsed span, in the DOM before the cancel button.
  assert.ok(html.includes('id="detail-elapsed"'),
    'the detail page carries the elapsed element');
  const row = html.slice(html.indexOf('id="detail-cancel-row"'));
  assert.ok(row.indexOf('id="detail-elapsed"') < row.indexOf('id="detail-cancel"'),
    'the timer element comes before the cancel button in the DOM');
  assert.ok(app.includes('setFetchRunningUi(true);'),
    'the fetch shows the running UI before the info call');
  assert.ok(app.includes("fetchTicker = setInterval(paint, 500);"),
    'the elapsed clock ticks every half second while the fetch runs');
  assert.ok(app.includes("el.textContent = scanElapsedText(Date.now() - startedAt);"),
    'the clock counts up from the fetch start');
});

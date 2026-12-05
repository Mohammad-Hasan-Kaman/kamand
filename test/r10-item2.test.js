'use strict';
/**
 * r10 item 2 tests (round 10, owner live test 2026-12-05): the
 * thumbnail option is called «تامبنیل», not «تصویر شاخص» - the
 * owner is right, and the old wording is gone from the global
 * setting AND the per-content toggle in all 7 languages.
 *
 * Reproduced on the PC (dev app, settings DOM + T strings):
 * fa label 'دانلود تصویر بندانگشتی', hint + opt-in 'تصویر شاخص …';
 * every other language said 'cover picture' / 'Titelbild' /
 * 'صورة غلاف' / 'imagen de portada' / 'обложку' / '封面图片' in
 * the hint and opt-in. The label key (downloadThumb), the hint
 * (downloadThumbHint) and the per-content toggle (thumbOptIn)
 * must all name the thumbnail in each language.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const i18n = require('../src/i18n');

const LANGS = ['fa', 'en', 'de', 'ar', 'es', 'ru', 'zh'];
const KEYS = ['downloadThumb', 'downloadThumbHint', 'thumbOptIn'];

// The thumbnail word in each language (the label key already had
// the right word in every language except fa; the hint/opt-in had
// the cover-picture wording everywhere).
const THUMB_WORD = {
  fa: 'تامبنیل',
  en: 'thumbnail',
  de: 'Miniaturbild',
  ar: 'الصورة المصغّرة',
  es: 'miniatura',
  ru: 'миниатюр',
  zh: '缩略图',
};

const OLD_WORDS = [
  'تصویر شاخص', 'بندانگشتی', 'cover picture', 'Titelbild',
  'صورة غلاف', 'imagen de portada', 'обложку', '封面图片',
];

test('thumbnail strings name the thumbnail in all 7 languages, all three keys', () => {
  for (const lang of LANGS) {
    const s = i18n.getI18n(lang);
    for (const key of KEYS) {
      assert.equal(typeof s[key], 'string', `${lang}.${key}`);
      assert.ok(
        s[key].includes(THUMB_WORD[lang]),
        `${lang}.${key} says the thumbnail word: ${s[key]}`);
      for (const old of OLD_WORDS) {
        assert.ok(!s[key].includes(old), `${lang}.${key} has no old wording ${old}: ${s[key]}`);
      }
    }
  }
});

test('fa thumbnail label is exactly «دانلود تامبنیل»', () => {
  const fa = i18n.getI18n('fa');
  assert.equal(fa.downloadThumb, 'دانلود تامبنیل');
  assert.equal(fa.downloadThumbHint, 'تامبنیل هر محتوا هم کنار فایل آن دانلود شود');
  assert.equal(fa.thumbOptIn, 'تامبنیل این محتوا هم دانلود شود');
});

test('en thumbnail strings say thumbnail, not cover picture', () => {
  const en = i18n.getI18n('en');
  assert.equal(en.downloadThumb, 'Download thumbnail');
  assert.equal(en.downloadThumbHint, 'Also download each content’s thumbnail next to its file');
  assert.equal(en.thumbOptIn, 'Download this content’s thumbnail too');
});

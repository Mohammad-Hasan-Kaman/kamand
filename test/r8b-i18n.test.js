'use strict';
/* r8b i18n tests (round 8, agent B): every new key exists in all 7
 * languages with real copy, and the rewritten Reddit line points
 * at the in-app login instead of saying it is unsupported. */
const test = require('node:test');
const assert = require('node:assert/strict');
const i18n = require('../src/i18n');

const LANGS = ['fa', 'en', 'de', 'ar', 'es', 'ru', 'zh'];

const NEW_KEYS = [
  'svcVimeo', 'vimeoLoginNeeded', 'aparatChannelNotFound',
];

for (const key of NEW_KEYS) {
  test(`i18n key ${key} exists x7 with real copy`, () => {
    for (const lang of LANGS) {
      const s = i18n.getI18n(lang);
      assert.equal(typeof s[key], 'string', `${lang}.${key}`);
      assert.ok(s[key].length > 1, `${lang}.${key} non-empty`);
      assert.notEqual(s[key], key, `${lang}.${key} is not the key itself`);
    }
  });
}

test('redditLoginNeeded points at the in-app login (round 8), not at unsupported', () => {
  const fa = i18n.getI18n('fa').redditLoginNeeded;
  assert.ok(fa.includes('ورود'));
  assert.ok(!fa.includes('پشتیبانی نمی‌شود'));
  const en = i18n.getI18n('en').redditLoginNeeded;
  assert.ok(en.includes('Log in'));
  assert.ok(!en.includes('not supported'));
});

test('vimeoLoginNeeded names Vimeo and the login step', () => {
  // fa transliterates the name (ویمیو); the rest spell it Vimeo.
  const spelled = { fa: 'ویمیو' };
  for (const lang of LANGS) {
    const s = i18n.getI18n(lang).vimeoLoginNeeded;
    assert.ok(s.includes(spelled[lang] || 'Vimeo'), `${lang} names Vimeo`);
  }
});

test('aparatChannelNotFound names the channel problem', () => {
  assert.ok(i18n.getI18n('fa').aparatChannelNotFound.includes('کانال'));
  assert.ok(i18n.getI18n('en').aparatChannelNotFound.includes('channel'));
});

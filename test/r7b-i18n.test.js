'use strict';
/* r7b i18n tests (round 7 wave 2): every new key exists in all 7
 * languages with real copy, the rewritten notes say the new thing,
 * and the playlist-progress template formats. */
const test = require('node:test');
const assert = require('node:assert/strict');
const i18n = require('../src/i18n');

const LANGS = ['fa', 'en', 'de', 'ar', 'es', 'ru', 'zh'];

const NEW_KEYS = [
  'noMediaFound', 'githubRateLimited', 'igAudioMissing',
  'redditLoginNeeded', 'playBundle', 'downloadThumb',
  'downloadThumbHint', 'thumbOptIn', 'scTrack', 'scPlaylist',
  'playlistProgress', 'streamMatchNone', 'siteLoginBtn', 'siteLoggedIn',
];

test('i18n exposes exactly the 7 languages', () => {
  assert.deepEqual([...i18n.langs].sort(), [...LANGS].sort());
});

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

test('playlistProgress template formats with real numbers', () => {
  const fa = i18n.getI18n('fa').playlistProgress;
  assert.ok(fa.includes('{done}') && fa.includes('{total}'));
  const out = fa.replace('{done}', 2).replace('{total}', 5);
  assert.equal(out, '2 از 5 دانلود شد');
  const en = i18n.getI18n('en').playlistProgress;
  assert.equal(en.replace('{done}', 2).replace('{total}', 5), '2 of 5 downloaded');
});

test('playPartsNote says one item now', () => {
  assert.ok(i18n.getI18n('fa').playPartsNote.includes('یک مورد'));
  assert.ok(i18n.getI18n('en').playPartsNote.includes('one item'));
});

test('streamMatchNote is the plain matched copy (no audio instruction)', () => {
  const fa = i18n.getI18n('fa').streamMatchNote;
  assert.ok(fa.includes('پیدا شد'));
  assert.ok(!fa.includes('برای صدا'));
  const en = i18n.getI18n('en').streamMatchNote;
  assert.ok(!en.includes('Use Audio only'));
});

test('streamMatchNone gives a next step', () => {
  assert.ok(i18n.getI18n('fa').streamMatchNone.includes('یوتیوب'));
  assert.ok(i18n.getI18n('en').streamMatchNone.includes('YouTube'));
});

test('old subtitle keys stay defined (kept, unused in the merged UI)', () => {
  for (const lang of LANGS) {
    const s = i18n.getI18n(lang);
    assert.ok(s.subtitles && s.subtitleNone && s.subAuto);
  }
});

'use strict';
// Round 19, item 21: the Aparat folder name kept the source
// title's double space ("توسط  میمون"), and the 144p label
// names a stream that is really 264x148. The folder half is
// fixed here: contentFolderName collapses runs of whitespace
// to one space (the title itself is not rewritten). The label
// half is NOT fixed by this file - the live Aparat API
// (checked 2026-12-08 for j96oqjv) carries no real dimensions
// for a rendition: each file_link_all item has only
// text/size/profile/urls, so "144p" is the only height the app
// can know without probing the stream. The test pins that the
// parser takes the profile height, so a future probe-based fix
// has a failing test to aim at.
const test = require('node:test');
const assert = require('node:assert/strict');
const { contentFolderName } = require('../src/files');
const { parseAparatInfo } = require('../src/aparat');

test('item 21: the real Aparat title folds to single spaces', () => {
  // Live title from /etc/api/video/videohash/j96oqjv: two
  // spaces after "توسط" and an ASCII pipe (sanitised to _).
  const folder = contentFolderName(
    'شکار هیجان انگیز فلامینگو توسط  میمون | گلچین کلیپ های پربازدید',
    '10796898');
  assert.equal(folder,
    'شکار هیجان انگیز فلامینگو توسط میمون _ گلچین کلیپ های پربازدید [10796898]');
  assert.equal(folder.includes('  '), false);
});

test('item 21: tabs and newlines in a title fold the same way', () => {
  assert.equal(contentFolderName('a\t b\n  c', 'x1'), 'a b c [x1]');
});

test('item 21: the Aparat ladder carries no real height to use', () => {
  // The exact ladder shape the live API returns: profile is
  // the only height-like field, so the quality label is the
  // profile's number - 144, not the stream's real 148.
  const info = parseAparatInfo({
    video: {
      id: '10796898', title: 't',
      file_link_all: [
        { text: 'با کیفیت 144p', size: '4.54 مگابایت', profile: '144p', urls: ['https://cdn.example/v-144p.mp4'] },
        { text: 'با کیفیت 720p', size: '45.26 مگابایت', profile: '720p', urls: ['https://cdn.example/v-720p.mp4'] },
      ],
    },
  }, 'https://www.aparat.com/v/j96oqjv');
  assert.deepEqual(info.qualities.map((q) => q.height), [720, 144]);
});

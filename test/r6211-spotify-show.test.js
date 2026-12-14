'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const sm = require('../src/streammatch');

test('6.2.11 show/episode searches try audiobook and podcast first', () => {
  assert.deepEqual(sm.searchQueries('Carrie Stephen King', 'show'),
    ['Carrie Stephen King audiobook', 'Carrie Stephen King podcast',
     'Carrie Stephen King audio', 'Carrie Stephen King']);
  assert.equal(sm.searchQueries('Song Artist', 'track')[0], 'Song Artist audio');
  assert.deepEqual(sm.searchQueries('', 'show'), []);
});

test('6.2.11 ranking prefers the long book over trailer and song', () => {
  const hits = [
    { title: 'Carrie Official Trailer', url: 'a', duration: 120 },
    { title: 'Europe - Carrie (Official Video)', url: 'b', duration: 240 },
    { title: 'Stephen King Carrie Audiobook', url: 'c', duration: 23497 },
  ];
  assert.equal(sm.rankHits('Carrie Stephen King', hits)[0].url, 'c');
});

test('6.2.11 long marketing title is shortened for show search', () => {
  assert.equal(sm.cleanShowQuery('Carrie: An iconic chiller from the No. 1 bestseller, now a major TV series'), 'Carrie');
  assert.equal(sm.cleanShowQuery('Carrie Stephen King'), 'Carrie Stephen King');
});

test('6.2.11 embed query falls back to raw name/subtitle fields', () => {
  const html = '<div>{"name":"Carrie: An iconic chiller","subtitle":"Stephen King"}</div>';
  assert.equal(sm.spotifyEmbedQuery(html), 'Carrie Stephen King');
});

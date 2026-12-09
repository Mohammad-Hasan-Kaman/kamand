'use strict';
/**
 * Round 25, Q25-1: the planner grouped by the FIRST bracket
 * token, so a title phrase ("[Official Video]") became a fake
 * id and two different videos were planned into one group.
 * The group key is now the real id: the last bracket token
 * after the quality tag, else the folder name's.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const files = require('../src/files');

// --- the hunt's exact repro ---

test('Q25-1: two different videos sharing a bracketed title phrase never group', () => {
  const listing = [
    { dir: '/dl/My [Official Video] [abc123]', path: '/dl/My [Official Video] [abc123]/My [Official Video] [abc123] [720p].mp4', name: 'My [Official Video] [abc123] [720p].mp4', size: 1000 },
    { dir: '/dl/Other [Official Video] [xyz999]', path: '/dl/Other [Official Video] [xyz999]/Other [Official Video] [xyz999] [720p].mp4', name: 'Other [Official Video] [xyz999] [720p].mp4', size: 2000 },
  ];
  const plan = files.planFolderConsolidation(listing);
  assert.equal(plan.groups, 0, 'two different videos are two groups of one folder each, i.e. nothing to consolidate');
  assert.deepEqual(plan.moves, [], 'no file moves into the other video\'s folder');
  assert.deepEqual(plan.duplicates, [], 'and no false duplicates either');
});

// --- the id extractor itself ---

test('Q25-1: realVideoId takes the last bracket token, never a title phrase', () => {
  assert.equal(files.realVideoId('My [Official Video] [abc123] [720p].mp4'), 'abc123');
  assert.equal(files.realVideoId('Title [abc123].mp4'), 'abc123');
  assert.equal(files.realVideoId('Title [abc123] [1080p 60].mp4'), 'abc123', 'a quality tag with fps is still a tag');
  assert.equal(files.realVideoId('Title [abc123] [1080p60].mp4'), 'abc123', 'a glued fps tag is still a tag');
  assert.equal(files.realVideoId('Title [Official Video] [720p].mp4'), '', 'a title phrase alone is no id');
  assert.equal(files.realVideoId('Title [2024] [720p].mp4'), '', 'a bare year is no id');
  assert.equal(files.realVideoId('Title [2024] [Remastered] [720p].mp4'), 'Remastered',
    'a spaceless word cannot be told apart from an id, so it is accepted (documented residual)');
  assert.equal(files.realVideoId('...Mario Kart 64 P [144p].mp4'), '', 'a name truncated before its [id] has no id');
  assert.equal(files.realVideoId('Title [720pXyzAb12] [1080p].mp4'), '720pXyzAb12',
    'only one trailing tag is dropped, so an id starting with digits + p survives');
  assert.equal(files.realVideoId('Title [abc123] [720p].f298.mp4.part'), 'abc123', 'a fragment suffix does not hide the id');
  assert.equal(files.realVideoId('plain.mp4'), '');
  assert.equal(files.realVideoId(''), '');
  assert.equal(files.realVideoId('My [Official Video] [abc123]'), 'abc123', 'a folder name yields its tail id');
  assert.equal(files.realVideoId('My [Official Video]'), '', 'a folder name with only a title phrase yields nothing');
});

// --- no regression: the same video still consolidates ---

test('Q25-1: one video split over folders still plans its move (same id, same title phrase)', () => {
  const listing = [
    { dir: '/dl/My [Official Video] [abc123]', path: '/dl/My [Official Video] [abc123]/My [Official Video] [abc123] [720p].mp4', name: 'My [Official Video] [abc123] [720p].mp4', size: 1000 },
    { dir: '/dl/My [Official Video] [abc123]', path: '/dl/My [Official Video] [abc123]/My [Official Video] [abc123].srt', name: 'My [Official Video] [abc123].srt', size: 50 },
    { dir: '/dl/My', path: '/dl/My/My [Official Video] [abc123] [144p].mp4', name: 'My [Official Video] [abc123] [144p].mp4', size: 500 },
  ];
  const plan = files.planFolderConsolidation(listing);
  assert.equal(plan.groups, 1, 'the one split video is still one group');
  assert.equal(plan.moves.length, 1, 'its free-named file still moves');
  assert.equal(plan.moves[0].name, 'My [Official Video] [abc123] [144p].mp4');
  assert.ok(plan.moves[0].to.startsWith('/dl/My [Official Video] [abc123]/'), 'into its own folder');
});

test('Q25-1: a file truncated before its [id] still groups by its folder id', () => {
  const listing = [
    { dir: '/dl/Mario Kart 64 [marioid]', path: '/dl/Mario Kart 64 [marioid]/...Mario Kart 64 P [144p].mp4', name: '...Mario Kart 64 P [144p].mp4', size: 100 },
    { dir: '/dl/Mario Kart 64 [marioid]', path: '/dl/Mario Kart 64 [marioid]/Mario Kart 64 [marioid] [720p].mp4', name: 'Mario Kart 64 [marioid] [720p].mp4', size: 200 },
    { dir: '/dl/Mario', path: '/dl/Mario/Mario Kart 64 [marioid] [360p].mp4', name: 'Mario Kart 64 [marioid] [360p].mp4', size: 300 },
  ];
  const plan = files.planFolderConsolidation(listing);
  assert.equal(plan.groups, 1, 'the truncated file belongs to the same video via its folder');
  assert.equal(plan.moves.length, 1, 'and the split file still moves');
  assert.equal(plan.moves[0].name, 'Mario Kart 64 [marioid] [360p].mp4');
});

test('Q25-1: a file of video B sitting in video A\'s folder groups by its own id', () => {
  const listing = [
    { dir: '/dl/My [Official Video] [abc123]', path: '/dl/My [Official Video] [abc123]/My [Official Video] [abc123] [720p].mp4', name: 'My [Official Video] [abc123] [720p].mp4', size: 1000 },
    { dir: '/dl/My [Official Video] [abc123]', path: '/dl/My [Official Video] [abc123]/Other [Official Video] [xyz999] [720p].mp4', name: 'Other [Official Video] [xyz999] [720p].mp4', size: 2000 },
    { dir: '/dl/Other [Official Video] [xyz999]', path: '/dl/Other [Official Video] [xyz999]/Other [Official Video] [xyz999] [144p].mp4', name: 'Other [Official Video] [xyz999] [144p].mp4', size: 500 },
  ];
  const plan = files.planFolderConsolidation(listing);
  assert.equal(plan.groups, 1, 'only the split video B groups');
  assert.equal(plan.moves.length, 1, 'one move, for video B only');
  assert.ok(plan.moves[0].to.startsWith('/dl/Other [Official Video] [xyz999]/'),
    'the misplaced file moves to its own video\'s folder, never into video A\'s');
  assert.ok(!plan.moves.some((m) => m.to.includes('[abc123]')), 'nothing moves into video A\'s folder');
});

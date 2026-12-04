'use strict';
/**
 * r7c (agent C) unit tests for src/queue.js playlistProgress (#26)
 * plus a regression pin for the picker's FIFO behaviour.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const Q = require('../src/queue');

const job = (id, over) => ({ id, status: 'queued', priority: 0, seq: 0, pct: 0, ...over });

test('playlistProgress: sums one playlist\'s jobs, ignores the rest', () => {
  const jobs = [
    job('a', { playlistId: 'pl1', status: 'done', pct: 100 }),
    job('b', { playlistId: 'pl1', status: 'downloading', pct: 50 }),
    job('c', { playlistId: 'pl1', status: 'queued', pct: 0 }),
    job('d', { playlistId: 'pl1', status: 'failed', pct: 0 }),
    job('e', { playlistId: 'pl2', status: 'done', pct: 100 }),
    job('f', { status: 'done', pct: 100 }),
  ];
  assert.deepEqual(Q.playlistProgress(jobs, 'pl1'), { total: 4, done: 1, failed: 1, active: 2, pct: 38 });
  assert.deepEqual(Q.playlistProgress(jobs, 'pl2'), { total: 1, done: 1, failed: 0, active: 0, pct: 100 });
});

test('playlistProgress: empty playlist is all zeros', () => {
  assert.deepEqual(Q.playlistProgress([], 'pl1'), { total: 0, done: 0, failed: 0, active: 0, pct: 0 });
  assert.deepEqual(Q.playlistProgress([job('a', { playlistId: 'pl1', status: 'done' })], 'nope'), { total: 0, done: 0, failed: 0, active: 0, pct: 0 });
});

test('playlistProgress: canceled counts as failed, merging counts as active', () => {
  const jobs = [
    job('a', { playlistId: 'pl1', status: 'canceled' }),
    job('b', { playlistId: 'pl1', status: 'merging', pct: 90 }),
  ];
  assert.deepEqual(Q.playlistProgress(jobs, 'pl1'), { total: 2, done: 0, failed: 1, active: 1, pct: 45 });
});

test('regression: pickNext still starts FIFO at equal priorities', () => {
  const jobs = [job('a', { seq: 1 }), job('b', { seq: 2 })];
  assert.equal(Q.pickNext(jobs).id, 'a');
});

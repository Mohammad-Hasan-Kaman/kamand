'use strict';
/**
 * Unit tests for src/queue.js - the shared next-job selection:
 * highest priority first, insertion order breaks ties, and jobs that
 * are already running are never selected or reordered.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const Q = require('../src/queue');

const job = (id, over) => ({ id, status: 'queued', priority: 0, seq: 0, ...over });

test('defaults: equal priorities start in insertion order (the old FIFO)', () => {
  const jobs = [job('a', { seq: 1 }), job('b', { seq: 2 }), job('c', { seq: 3 })];
  assert.equal(Q.pickNext(jobs).id, 'a');
  assert.deepEqual(Q.takeNext(jobs, 2).map((j) => j.id), ['a', 'b']);
});

test('missing priority/seq fall back to 0 and array order', () => {
  const jobs = [{ id: 'a', status: 'queued' }, { id: 'b', status: 'queued' }];
  assert.equal(Q.pickNext(jobs).id, 'a');
  assert.equal(Q.priorityOf(jobs[0]), 0);
});

test('highest priority starts first; insertion order breaks priority ties', () => {
  const jobs = [
    job('a', { seq: 1, priority: 0 }),
    job('b', { seq: 2, priority: 5 }),
    job('c', { seq: 3, priority: 5 }),
    job('d', { seq: 4, priority: -1 }),
  ];
  assert.deepEqual(Q.takeNext(jobs, 4).map((j) => j.id), ['b', 'c', 'a', 'd']);
});

test('seq decides, not array position', () => {
  const jobs = [job('late', { seq: 9 }), job('early', { seq: 2 })];
  assert.equal(Q.pickNext(jobs).id, 'early');
});

test('active and finished jobs are never selected', () => {
  const jobs = [
    job('run', { status: 'downloading', priority: 99, seq: 1 }),
    job('done', { status: 'done', priority: 99, seq: 2 }),
    job('wait', { priority: 0, seq: 3 }),
  ];
  assert.equal(Q.pickNext(jobs).id, 'wait');
  assert.deepEqual(Q.takeNext(jobs, 5).map((j) => j.id), ['wait']);
  assert.equal(Q.pickNext([]), null);
  assert.equal(Q.pickNext([job('x', { status: 'paused' })]), null);
});

test('takeNext honours the free-slot count and does not mutate the input', () => {
  const jobs = [job('a', { seq: 1 }), job('b', { seq: 2 }), job('c', { seq: 3 })];
  assert.deepEqual(Q.takeNext(jobs, 0), []);
  assert.deepEqual(Q.takeNext(jobs, 2).map((j) => j.id), ['a', 'b']);
  assert.equal(jobs.length, 3);
});

test('movePriority swaps one visible step per press and steps past the edge', () => {
  const jobs = [job('a', { seq: 1 }), job('b', { seq: 2 }), job('c', { seq: 3 })];
  // one press on c swaps it with the neighbour displayed above (b):
  // same level, exchanged seq - the row visibly moves one step.
  assert.equal(Q.movePriority(jobs, 'c', 1), 0);
  assert.deepEqual(Q.takeNext(jobs, 3).map((j) => j.id), ['a', 'c', 'b']);
  // a second press swaps c with a; c now leads the queue.
  Q.movePriority(jobs, 'c', 1);
  assert.equal(Q.pickNext(jobs).id, 'c');
  assert.deepEqual(Q.takeNext(jobs, 3).map((j) => j.id), ['c', 'a', 'b']);
  // one press down swaps back.
  Q.movePriority(jobs, 'c', -1);
  assert.deepEqual(Q.takeNext(jobs, 3).map((j) => j.id), ['a', 'c', 'b']);
  // lowering the bottom job steps it one past the end.
  assert.equal(Q.movePriority(jobs, 'b', -1), -1);
  assert.deepEqual(Q.takeNext(jobs, 3).map((j) => j.id), ['a', 'c', 'b']);
});

test('movePriority: one press passes a higher-priority neighbour (review F7)', () => {
  // The reported scenario: A (priority 1) sits directly above B
  // (priority 0). The old level-only code tied B with A and the seq
  // tie-break kept A first - the press visibly did nothing.
  const jobs = [job('top', { seq: 1, priority: 1 }), job('low', { seq: 2, priority: 0 })];
  Q.movePriority(jobs, 'low', 1);
  assert.equal(Q.pickNext(jobs).id, 'low', 'a single press moves the row up');
});

test('movePriority never touches a job that is already downloading', () => {
  const jobs = [job('run', { status: 'downloading', priority: 3 }), job('q', { seq: 2 })];
  assert.equal(Q.movePriority(jobs, 'run', 1), 3);
  assert.equal(jobs[0].priority, 3);
  assert.equal(Q.movePriority(jobs, 'missing', 1), 0);
});

test('retryPlan: counts attempts up to the user cap, with growing backoff', () => {
  assert.deepEqual(Q.retryPlan(job('x'), 3), { retry: true, attempt: 1, delayMs: 10000 });
  assert.deepEqual(Q.retryPlan(job('x', { retryCount: 1 }), 3), { retry: true, attempt: 2, delayMs: 20000 });
  assert.deepEqual(Q.retryPlan(job('x', { retryCount: 2 }), 3), { retry: true, attempt: 3, delayMs: 30000 });
  assert.deepEqual(Q.retryPlan(job('x', { retryCount: 3 }), 3), { retry: false, attempt: 3, delayMs: 0 });
});

test('retryPlan: zero cap and user-cancelled jobs never retry', () => {
  assert.equal(Q.retryPlan(job('x'), 0).retry, false);
  assert.equal(Q.retryPlan(job('x', { userCanceled: true }), 3).retry, false);
  assert.equal(Q.retryPlan(null, 3).retry, false);
  assert.equal(Q.retryPlan(job('x'), undefined).retry, false);
});

test('isRetryableFailure: network cuts resume, hard failures stop (v6.0.0)', () => {
  for (const m of ['socket hang up', 'read ECONNRESET', 'network timeout',
    'HTTP 500', 'HTTP 503', 'HTTP 429', 'Unable to download API page',
    'fragment 12 failed', 'download stalled']) {
    assert.equal(Q.isRetryableFailure(m), true, m);
  }
  for (const m of ['HTTP 404', 'HTTP 410', 'HTTP 401',
    'ERROR: Video unavailable', 'ERROR: Private video',
    'This video has been removed', "Sign in to confirm you're not a bot",
    'blocked by the built-in filter', 'Unsupported URL']) {
    assert.equal(Q.isRetryableFailure(m), false, m);
  }
});

test('retryPlanFor: a retryable failure re-queues without any cap (v6.0.0)', () => {
  assert.deepEqual(Q.retryPlanFor(job('x'), true), { retry: true, attempt: 1, delayMs: 15000 });
  assert.deepEqual(Q.retryPlanFor(job('x', { retryCount: 7 }), true), { retry: true, attempt: 8, delayMs: 120000 });
  assert.equal(Q.retryPlanFor(job('x', { retryCount: 500 }), true).retry, true,
    'attempt 501 still retries - only the user or success stops it');
  assert.equal(Q.retryPlanFor(job('x', { retryCount: 500 }), true).delayMs, 120000,
    'the pause caps at two minutes');
  assert.equal(Q.retryPlanFor(job('x'), false).retry, false, 'a hard failure never retries');
  assert.equal(Q.retryPlanFor(job('x', { userCanceled: true }), true).retry, false,
    'a user-cancelled job never retries');
  assert.equal(Q.retryPlanFor(null, true).retry, false);
});

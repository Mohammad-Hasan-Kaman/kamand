'use strict';
// Round 25, Q25-2: one corrupt entry in `queueV3` used to throw
// inside the boot restore loop (renderer/app.js) - a null, a string,
// a row with no id - so history never loaded and the boot pump never
// ran, and even the healthy rows after the bad one were lost. The
// restore now validates every row through Q.sanitizeRestoredQueue
// (src/queue.js) and renders each survivor inside its own try/catch,
// so a bad row is skipped and the rest of the boot goes on.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const Q = require('../src/queue');

const appSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8');

const good = (id, over) => ({ id, url: 'https://example.com/' + id, status: 'queued', priority: 0, seq: 1, ...over });

// The hunt's exact repro inputs, run against the OLD loop shape to
// show the bug was real: every one of these threw before the fix.
test('Q25-2 (repro): the old unguarded loop throws on the hunt inputs', () => {
  const oldLoop = (savedQ) => {
    let insertSeq = 0;
    const jobs = new Map();
    for (const j of savedQ) {
      if (!Number.isFinite(j.priority)) j.priority = 0;
      if (!Number.isFinite(j.seq)) j.seq = ++insertSeq;
      if (j.seq > insertSeq) insertSeq = j.seq;
      jobs.set(j.id, j);
    }
    return jobs;
  };
  assert.throws(() => oldLoop([null]), TypeError);
  assert.throws(() => oldLoop(['x']), TypeError);
  assert.throws(() => oldLoop([null, good('b')]), TypeError);
});

test('Q25-2: null / string / number / boolean entries are skipped, healthy rows survive', () => {
  const r = Q.sanitizeRestoredQueue([null, 'x', 42, true, undefined, good('a'), good('b')], 0);
  assert.deepEqual(r.jobs.map((j) => j.id), ['a', 'b']);
  assert.equal(r.skipped, 5);
});

test('Q25-2: a corrupt entry before a healthy one no longer strands it', () => {
  const r = Q.sanitizeRestoredQueue([null, good('b', { status: 'queued' })], 0);
  assert.deepEqual(r.jobs.map((j) => j.id), ['b']);
  assert.equal(r.skipped, 1);
});

test('Q25-2: rows without an id, without a url, or with an unknown status are skipped', () => {
  const r = Q.sanitizeRestoredQueue([
    good('a'),
    { url: 'https://example.com/x', status: 'queued' },
    { id: '', url: 'https://example.com/x', status: 'queued' },
    { id: 'c', status: 'queued' },
    { id: 'd', url: '   ', status: 'queued' },
    good('e', { status: 'flying' }),
    good('f', { status: 'done' }),
  ], 0);
  assert.deepEqual(r.jobs.map((j) => j.id), ['a', 'f']);
  assert.equal(r.skipped, 5);
});

test('Q25-2: a duplicated id keeps the first row and skips the second', () => {
  const first = good('a', { title: 'first' });
  const second = good('a', { title: 'second' });
  const r = Q.sanitizeRestoredQueue([first, second, good('b')], 0);
  assert.deepEqual(r.jobs.map((j) => j.id), ['a', 'b']);
  assert.equal(r.jobs[0].title, 'first');
  assert.equal(r.skipped, 1);
});

test('Q25-2: interrupted rows come back as queued; terminal rows keep their status', () => {
  const r = Q.sanitizeRestoredQueue([
    good('a', { status: 'downloading' }),
    good('b', { status: 'merging' }),
    good('c', { status: 'paused' }),
    good('d', { status: 'failed' }),
    good('e', { status: 'canceled' }),
    good('f', { status: 'skipped' }),
  ], 0);
  assert.deepEqual(r.jobs.map((j) => j.status),
    ['queued', 'queued', 'paused', 'failed', 'canceled', 'skipped']);
  assert.equal(r.skipped, 0);
});

test('Q25-2: priority/seq get the old defaults and insertSeq tracks the max', () => {
  const r = Q.sanitizeRestoredQueue([
    { id: 'a', url: 'https://example.com/a', status: 'queued', seq: 7 },
    { id: 'b', url: 'https://example.com/b', status: 'queued' },
    { id: 'c', url: 'https://example.com/c', status: 'queued', priority: 3, seq: 2 },
  ], 5);
  assert.equal(r.jobs[0].priority, 0);
  assert.equal(r.jobs[0].seq, 7);
  assert.equal(r.jobs[1].priority, 0);
  assert.equal(r.jobs[1].seq, 8);
  assert.equal(r.jobs[2].priority, 3);
  assert.equal(r.insertSeq, 8);
  assert.equal(r.skipped, 0);
});

test('Q25-2: a non-array stored value restores nothing', () => {
  for (const bad of [null, undefined, 'x', 42, { id: 'a' }]) {
    assert.deepEqual(Q.sanitizeRestoredQueue(bad, 0), { jobs: [], insertSeq: 0, skipped: 0 });
  }
});

test('Q25-2: the boot loop sanitizes, renders per-row in try/catch, and still reaches history + pump', () => {
  // The old unguarded loop is gone.
  assert.ok(!appSrc.includes('for (const j of savedQ)'), 'the old unguarded restore loop must be gone');
  // The restore goes through the sanitizer.
  assert.ok(appSrc.includes('Q.sanitizeRestoredQueue(savedQ, insertSeq)'),
    'the boot restore must sanitize queueV3 through Q.sanitizeRestoredQueue');
  // A row that still fails to render is dropped on its own.
  // (6.2.28 added a platform re-stamp inside the same try, before
  // the set - the set + render still live inside the per-row try.)
  assert.ok(/for \(const j of restored\.jobs\) \{\s*try \{[\s\S]*?jobs\.set\(j\.id, j\);\s*renderQueueItem\(j\);/.test(appSrc),
    'each restored row must be set + rendered inside its own try');
  assert.ok(appSrc.includes('jobs.delete(j.id); skippedQ++;'),
    'a row that fails to render must be dropped from jobs and counted');
  // History load and the boot pump still come after the restore,
  // so a corrupt queue row can no longer strand them.
  const restoreAt = appSrc.indexOf('Q.sanitizeRestoredQueue(savedQ, insertSeq)');
  const historyAt = appSrc.indexOf("K.historyGet()", restoreAt);
  const pumpAt = appSrc.indexOf('shouldHoldBootPump(cfg.connMode, proxy, net.state,', restoreAt);
  assert.ok(restoreAt > 0 && historyAt > restoreAt, 'history must load after the queue restore');
  assert.ok(pumpAt > historyAt, 'the boot pump decision must come after the history load');
});

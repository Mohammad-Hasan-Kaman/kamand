'use strict';
/**
 * Round 8 (agent A2): a failed queue row must survive an app restart.
 *
 * The live defect: pasting links whose info fetch failed produced
 * failed rows («ناموفق») that lived only in memory - enqueueFailedRow()
 * never called persistQueue(), so after relaunch the rows were gone
 * while normal jobs came back. persistQueue() already keeps 'failed'
 * rows (its filter lists 'failed' and its comment promises the failed
 * record and its retry button survive the restart); the enqueue path
 * just never wrote it out.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const app = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8');

function fnBody(src, startMarker, endMarker) {
  const start = src.indexOf(startMarker);
  assert.ok(start >= 0, `${startMarker} must exist`);
  const end = src.indexOf(endMarker, start);
  assert.ok(end > start, `${endMarker} must follow ${startMarker}`);
  return src.slice(start, end);
}

test('failed row: enqueueFailedRow persists the queue', () => {
  // The body of enqueueFailedRow runs from its definition to the
  // batch-paste comment that opens enqueueBatch.
  const body = fnBody(app,
    'function enqueueFailedRow(url, message) {',
    'async function enqueueBatch(urls, onProgress) {');
  assert.ok(body.includes('persistQueue()'),
    'enqueueFailedRow must call persistQueue() so the failed row is written to disk');
});

test('failed row: persistQueue keeps failed jobs in the snapshot', () => {
  const body = fnBody(app,
    'async function persistQueue() {',
    'async function persistHistory() {');
  assert.ok(body.includes("'failed'"),
    "persistQueue's status filter must include 'failed'");
});

test('failed row: every enqueueFailedRow call site goes through the fix', () => {
  // All five call sites live inside enqueueBatch; none of them calls
  // persistQueue() itself - the single call at the end of
  // enqueueFailedRow covers all of them.
  const batch = fnBody(app,
    'async function enqueueBatch(urls, onProgress) {',
    'Several links at once');
  const sites = batch.match(/enqueueFailedRow\(/g) || [];
  assert.equal(sites.length, 5, 'expected 5 enqueueFailedRow call sites in enqueueBatch');
  assert.ok(!batch.includes('persistQueue()'),
    'no call site persists on its own - the fix must live inside enqueueFailedRow');
});

'use strict';
/**
 * Round 14, item 1 tests (v6.1.14): a skipped re-download keeps its
 * own row status instead of borrowing "done".
 *
 * Round 13 fixed the toast ("already downloaded") but the queue row
 * still read "Done · Aether": the done handler set every finished
 * job to status 'done' and the row's status text came from that
 * status alone. The row now carries the terminal status 'skipped'
 * with its own string in all seven languages, the overall bar and
 * playlist progress count it as finished work, and the history row
 * shows the same text in the finished colour.
 *
 * Round 19, item 20 (updated): the overall bar no longer counts a
 * skipped row at all - one skipped row alone used to read "overall
 * 100%" with zero bytes moved. The bar is byte-based over jobs
 * with a known total now; playlist progress still counts a skipped
 * job as finished, and the row/history parts below are unchanged.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const i18n = require('../src/i18n');
const queue = require('../src/queue');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const app = read('renderer/app.js');
const styles = read('renderer/styles.css');

test('r14 item 1: statusSkipped exists in every language and differs from statusDone', () => {
  for (const lang of i18n.langs) {
    const dict = i18n.getI18n(lang);
    assert.equal(typeof dict.statusSkipped, 'string', `${lang}.statusSkipped missing`);
    assert.ok(dict.statusSkipped.trim().length > 0, `${lang}.statusSkipped empty`);
    assert.notEqual(dict.statusSkipped, dict.statusDone, `${lang}: skip text must differ from done text`);
  }
  assert.equal(i18n.getI18n('fa').statusSkipped, 'از قبل دانلود شده');
  assert.equal(i18n.getI18n('en').statusSkipped, 'Already downloaded');
});

test('r14 item 1: the done handler keeps a skipped run out of "done"', () => {
  assert.ok(app.includes("j.status = e.skipped ? 'skipped' : 'done';"),
    'the done handler picks the status from the event');
  assert.ok(app.includes('skipped: T.statusSkipped'), 'statusText maps skipped');
  assert.ok(!app.includes("if (e.type === 'done') {\n    j.status = 'done';"),
    'no unconditional done status remains on the done path');
});

test('r14 item 1: a skipped job is finished everywhere the row is counted or cleared', () => {
  assert.ok(app.includes("['done', 'skipped', 'failed', 'canceled'].includes(j.status)) mk('trash'"),
    'the row offers remove for a skipped job');
  // Round 19, item 20 (updated): the overall bar no longer counts
  // a skipped job at all - a skipped row alone used to read
  // "overall 100%" with zero bytes moved, and a skipped row plus a
  // 61% download read 80%. It is byte-based over jobs with a known
  // total now, and hides when none is running.
  assert.ok(!app.includes("['downloading', 'merging', 'queued', 'done', 'skipped'].includes(j.status)"),
    'the overall bar must not count a skipped job');
  assert.ok(app.includes("['downloading', 'merging', 'queued', 'paused', 'done'].includes(j.status) && (j.totalKb > 0)"),
    'the overall bar counts only jobs with a known total, skipped excluded');
  assert.ok(app.includes("doneBytes += j.status === 'done' ? j.totalKb : Math.min(j.downloadedKb || 0, j.totalKb);"),
    'the overall bar is byte-based, not a per-row pct average');
  assert.ok(!app.includes("(j.status === 'done' || j.status === 'skipped') ? 100 : j.pct || 0"),
    'no skipped-as-100% term remains in the overall bar');
  assert.ok(app.includes("h.status === 'skipped' ? (T.statusSkipped || '')"),
    'the history row shows the skip text instead of the failure text');
});

test('r14 item 1: playlistProgress counts a skipped job as done, not failed or active', () => {
  const jobs = [
    { playlistId: 'p', status: 'done', pct: 100 },
    { playlistId: 'p', status: 'skipped', pct: 100 },
    { playlistId: 'p', status: 'downloading', pct: 50 },
    { playlistId: 'p', status: 'failed', pct: 0 },
  ];
  const r = queue.playlistProgress(jobs, 'p');
  assert.equal(r.total, 4);
  assert.equal(r.done, 2, 'done + skipped');
  assert.equal(r.failed, 1);
  assert.equal(r.active, 1);
  assert.equal(r.pct, 63, '2 finished at 100, one at 50, one at 0');
});

test('r14 item 1: the skipped row reads as finished, in the finished colour', () => {
  assert.ok(styles.includes('.status.skipped'), 'a skipped status has its own rule');
  assert.ok(/\.status\.skipped\s*\{\s*color:\s*var\(--ok\)/.test(styles),
    'skipped shares the finished colour, not the failure one');
});

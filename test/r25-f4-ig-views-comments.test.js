'use strict';
/* Round 25, F4: the IG detail card shows views and comments.
 * parseMediaInfo reads view_count/play_count/comment_count from
 * the api/v1 answer, mountIg renders them (only when present -
 * a 0/absent count hides the column, never a fake zero), and
 * the comments label exists in all seven languages (the i18n
 * symmetry test enforces the key set; this pins the values). */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const app = read('renderer/app.js');
const i18n = require('../src/i18n');

function mountIgBlock() {
  const start = app.indexOf('function mountIg(');
  assert.ok(start >= 0, 'mountIg missing');
  return app.slice(start, app.indexOf('\n/**', start));
}

// 6.1.48: one detail head for every platform - mountIg renders
// through detailHeadHtml, which owns the views/comments columns.
function detailHeadBlock() {
  const start = app.indexOf('function detailHeadHtml(');
  assert.ok(start >= 0, 'detailHeadHtml missing');
  return app.slice(start, app.indexOf('\n/**', start));
}

test('F4: mountIg renders a views column from info.views', () => {
  assert.ok(mountIgBlock().includes("detailHeadHtml(info, 'instagram'"),
    'mountIg renders through the shared detail head');
  assert.ok(detailHeadBlock().includes("${info.views ? `<span>${esc(T.views)}: ${fmtViews(info.views)}</span>` : ''}"),
    'the detail head has no views column');
});

test('F4: mountIg renders a comments column from info.comments', () => {
  assert.ok(detailHeadBlock().includes("${info.comments ? `<span>${esc(T.comments)}: ${fmtViews(info.comments)}</span>` : ''}"),
    'the detail head has no comments column');
});

test('F4: comments label in fa/en (symmetry test covers the other five)', () => {
  assert.equal(i18n.getI18n('fa').comments, 'نظرها');
  assert.equal(i18n.getI18n('en').comments, 'Comments');
});

'use strict';
// Round 19, item 17: a download's first ~10 s read as a bare "0%".
// Rick 480p showed only "0%" from t=3.3s to t=9.4s, the first numbers
// arriving at t=11.4s; BBB 360p sat at 0% at t=2s with the first
// numbers at t=8s. Nothing said the download had started at all.
// A downloading job with no bytes and no total yet now reads as
// "starting download" with the time since the pump started this
// attempt (m:ss, the same clock as the fetch cancel row), instead
// of an empty 0%.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const i18n = require('../src/i18n');

const appSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8').replace(/\r\n/g, '\n');

test('item 17: a download with no bytes and no total shows the starting state, not a bare 0%', () => {
  assert.ok(appSrc.includes(`  if (j.status === 'downloading' && !(j.downloadedKb > 0) && !(j.totalKb > 0)) {
    qs('[data-f="pct"]', el).textContent = j.startedAt
      ? \`\${T.downloadStarting || ''} \${scanElapsedText(Date.now() - j.startedAt)}\`
      : (T.downloadStarting || '');`),
  'paintJobProgress must show the starting text with elapsed time before the first byte/total');
  const startBranch = appSrc.indexOf("if (j.status === 'downloading' && !(j.downloadedKb > 0)");
  const pctLine = appSrc.indexOf("Math.floor(j.pct || 0) + '%'");
  assert.ok(startBranch > 0 && pctLine > startBranch,
    'the starting branch must run before the plain pct line');
});

test('item 17: the pump stamps the attempt start the row counts from', () => {
  assert.ok(appSrc.includes('j.startedAt = Date.now();'),
    'the pump must stamp startedAt when a job starts downloading');
  assert.ok(appSrc.includes('startedAt: 0, lastProgressAt: 0,'),
    'the job literal must carry both per-attempt clocks');
});

test('item 17: the starting string exists in every language', () => {
  for (const lang of i18n.langs) {
    const dict = i18n.getI18n(lang);
    assert.equal(typeof dict.downloadStarting, 'string', `${lang}.downloadStarting missing`);
    assert.ok(dict.downloadStarting.trim().length > 0, `${lang}.downloadStarting empty`);
  }
  assert.equal(i18n.getI18n('fa').downloadStarting, 'در حال شروع دانلود…');
  assert.equal(i18n.getI18n('en').downloadStarting, 'Starting download…');
});

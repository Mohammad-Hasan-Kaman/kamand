'use strict';
// Round 25, P4: the tunnel-unavailable re-queue left the previous
// attempt's counters on the row, and persistQueue zeroed only pct
// in the snapshot - a re-queued row sat at "54% | 715.1 MB / 1.29 GB"
// through the backoff, and after a restart read "0%" next to stale
// sizes. Both sites now reset the counters like resumeJob does.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const appPath = process.env.KEMEND_APP_JS
  || path.join(__dirname, '..', 'renderer', 'app.js');
const appSrc = fs.readFileSync(appPath, 'utf8');

// Extract one top-level function by balanced braces, skipping over
// string literals and line comments so braces inside them do not
// throw the count off.
function extractFunction(src, sig) {
  const start = src.indexOf(sig);
  assert.ok(start >= 0, `${sig} must exist`);
  const brace = src.indexOf('{', start);
  let depth = 0;
  let i = brace;
  while (i < src.length) {
    const ch = src[i];
    if (ch === "'" || ch === '"' || ch === '`') {
      const q = ch;
      i++;
      while (i < src.length && src[i] !== q) { if (src[i] === '\\') i++; i++; }
    } else if (ch === '/' && src[i + 1] === '/') {
      while (i < src.length && src[i] !== '\n') i++;
      continue;
    } else if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
    i++;
  }
  throw new Error(`unbalanced braces in ${sig}`);
}

function runPersistQueue(jobs) {
  const code = extractFunction(appSrc, 'async function persistQueue() {');
  let captured;
  const sandbox = {
    console,
    jobs,
    K: { settingSet: async (key, value) => { captured = { key, value }; } },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: 'persistQueue' });
  return sandbox.persistQueue().then(() => captured);
}

function staleJob(over) {
  return {
    id: 'j1', url: 'https://example.com/v', title: 'V', status: 'queued',
    pct: 54, downloadedKb: 732160, totalKb: 1320960,
    speedKb: 450, speedEma: 420, eta: '02:00', error: '',
    ...over,
  };
}

test('P4: persistQueue zeroes the counters of jobs that restart at boot', async () => {
  const jobs = new Map([
    ['q', staleJob({ id: 'q', status: 'queued' })],
    ['d', staleJob({ id: 'd', status: 'downloading' })],
    ['m', staleJob({ id: 'm', status: 'merging' })],
  ]);
  const { key, value } = await runPersistQueue(jobs);
  assert.equal(key, 'queueV3');
  assert.equal(value.length, 3);
  for (const snap of value) {
    assert.equal(snap.status, 'queued', 'a restarting job is persisted as queued');
    assert.equal(snap.pct, 0, 'pct is zeroed');
    assert.equal(snap.downloadedKb, 0, 'downloadedKb is zeroed, not carried over');
    assert.equal(snap.totalKb, 0, 'totalKb is zeroed, not carried over');
    assert.equal(snap.speedKb, 0, 'speedKb is zeroed');
    assert.equal(snap.speedEma, 0, 'speedEma is zeroed so it cannot seed the next attempt');
    assert.equal(snap.eta, '', 'eta is cleared');
  }
});

test('P4: persistQueue keeps the bytes of idle rows (paused/failed/canceled)', async () => {
  const jobs = new Map([
    ['p', staleJob({ id: 'p', status: 'paused' })],
    ['f', staleJob({ id: 'f', status: 'failed', error: 'gone' })],
    ['c', staleJob({ id: 'c', status: 'canceled' })],
  ]);
  const { value } = await runPersistQueue(jobs);
  assert.equal(value.length, 3);
  for (const snap of value) {
    // Idle history, not a restart: the row keeps showing what it
    // had on disk, and resumeJob resets it when the user retries.
    assert.equal(snap.downloadedKb, 732160, `${snap.status} keeps its downloaded bytes`);
    assert.equal(snap.totalKb, 1320960, `${snap.status} keeps its total`);
    assert.equal(snap.pct, 0, 'pct is still zeroed for every persisted row');
    assert.equal(snap.speedKb, 0, 'speedKb is still zeroed for every persisted row');
  }
  assert.equal(value[0].status, 'paused');
  assert.equal(value[1].status, 'failed');
  assert.equal(value[2].status, 'canceled');
});

test('P4: the tunnel-unavailable branch resets the counters before painting/persisting', () => {
  const i = appSrc.indexOf("if (/tunnel-unavailable/.test(String(e && e.message || e))) {");
  assert.ok(i >= 0, 'the pump catches tunnel-unavailable separately');
  const elseAt = appSrc.indexOf('} else {', i);
  assert.ok(elseAt > i, 'the re-queue branch ends at the else');
  const block = appSrc.slice(i, elseAt);
  assert.ok(block.includes("j.status = 'queued'"), 'the row re-queues');
  assert.ok(block.includes('j.retryAt = Date.now() + 15000'), 'with a 15 s backoff');
  assert.ok(block.includes('setTimeout('), 'and the pump retries it');
  assert.ok(!block.includes('pushHistory'), 'with no history entry for a row that never failed');
  assert.ok(block.includes('j.pct = 0; j.downloadedKb = 0; j.totalKb = 0;'),
    'the branch resets pct/downloadedKb/totalKb like the other re-queue paths');
  assert.ok(block.includes("j.frozen = false; j.phase = '';"),
    'the branch also clears the frozen flag and the audio phase');
  const resetAt = block.indexOf('j.pct = 0; j.downloadedKb = 0; j.totalKb = 0;');
  const paintAt = block.indexOf('paintJob(j); persistQueue(); updateOverall();');
  assert.ok(resetAt > 0 && paintAt > resetAt,
    'the reset runs before paint/persist, so neither sees the stale counters');
});

test('P4: the reset matches the other re-queue paths field for field', () => {
  // resumeJob and restartJobForRoute are the reference resets the
  // hunt cites; the tunnel branch must clear the same counters.
  for (const sig of ['async function resumeJob(j) {', 'async function restartJobForRoute(j) {']) {
    const at = appSrc.indexOf(sig);
    assert.ok(at > 0, `${sig} must exist`);
    const body = appSrc.slice(at, appSrc.indexOf('\n}\n', at));
    for (const field of ['j.pct = 0', 'j.downloadedKb = 0', 'j.speedKb = 0', 'j.speedEma = 0']) {
      assert.ok(body.includes(field), `${sig} resets ${field}`);
    }
  }
  // And the auto-retry branch (the other in-pump re-queue) resets
  // pct/downloadedKb the same way, so the tunnel branch is no
  // longer the odd one out.
  const retryAt = appSrc.indexOf("j.retryCount = plan.attempt;");
  assert.ok(retryAt > 0, 'the auto-retry branch must exist');
  const retryBlock = appSrc.slice(retryAt, retryAt + 300);
  assert.ok(retryBlock.includes('j.pct = 0; j.downloadedKb = 0;'),
    'the auto-retry branch resets pct/downloadedKb');
});

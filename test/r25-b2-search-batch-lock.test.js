'use strict';
/**
 * Round 25, B2: openBatch locked the detail page for the first
 * link behind the whole sequential batch - every K.info up to
 * 60 s, with no progress shown. The fix opens the first link
 * immediately (startFetch paints the detail page synchronously)
 * and enqueues the rest in the background, with an n/m adding
 * toast per settled link. renderer/app.js needs a full DOM and
 * is not loaded by the vm-based renderer tests, so - like the
 * fix-round guards - these tests extract the two functions from
 * the source and run them in a vm sandbox with stubbed globals
 * and deferred K.info promises, which is what makes the ordering
 * observable: with the old code startFetch only fires after every
 * info resolves; with the fix it fires before the first one does.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const appJs = fs.readFileSync(path.join(root, 'renderer', 'app.js'), 'utf8').replace(/\r\n/g, '\n');

/* Top-level functions close with a `}` at column 0; inner blocks
 * are indented, so the first such line after the signature ends
 * the function. */
function extractFn(signature) {
  const start = appJs.indexOf(signature);
  assert.notEqual(start, -1, `${signature} not found in renderer/app.js`);
  const end = appJs.indexOf('\n}\n', start);
  assert.notEqual(end, -1, `${signature} has no column-0 closing brace`);
  return appJs.slice(start, end + 3);
}

const enqueueBatchSrc = extractFn('async function enqueueBatch(');
const openBatchSrc = extractFn('async function openBatch(');
assert.match(enqueueBatchSrc, /onProgress/, 'enqueueBatch must take the progress callback');
assert.match(openBatchSrc, /startFetch\(urls\[0\]/, 'openBatch must fetch the first link');

/* A deferred per URL, so the test controls exactly when each
 * K.info settles - a dead/slow link stays pending until told. */
function deferred() {
  let resolve; let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function makeSandbox() {
  const order = [];
  const toasts = [];
  const jobs = [];
  const failed = [];
  const pending = new Map();
  const blocked = new Set();
  const files = new Set();
  const sandbox = {
    console,
    order, toasts, jobs, failed, pending,
    urlBlocked: (url) => blocked.has(url),
    SV: { isSupportedUrl: () => true },
    FL: {
      classifyFileUrl: (url) => files.has(url),
      fileNameFromUrl: (url) => String(url).split('/').pop(),
      playlistFolderName: () => 'pl',
    },
    P: { detect: () => 'web' },
    T: {
      multiAdded: '{n} links added',
      multiAdding: 'Adding links… {done}/{total}',
      qualityBest: 'Best', typeImage: 'Image', fetchFailed: 'fetch failed',
      blockedMsg: 'blocked', serviceNotAvailable: 'not available', multiLinkHint: 'open it',
    },
    routeArgFor: () => 'direct',
    accountOpts: () => ({}),
    enqueue: (job) => { jobs.push(job); return job; },
    enqueueFailedRow: (url, message) => { failed.push({ url, message }); },
    enqueuePinImageItem: (info, item) => { jobs.push({ kind: 'pin-image', url: info.url }); },
    friendlyError: (m) => String(m || ''),
    toast: (msg) => { toasts.push(msg); },
    startFetch: (url) => { order.push(`startFetch:${url}`); },
    K: {
      info: (url) => {
        order.push(`info:${url}`);
        if (!pending.has(url)) pending.set(url, deferred());
        return pending.get(url).promise;
      },
    },
    _blocked: blocked,
    _files: files,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(`${enqueueBatchSrc}\n${openBatchSrc}\n`
    + 'globalThis.__openBatch = openBatch; globalThis.__enqueueBatch = enqueueBatch;',
    sandbox, { filename: 'r25-b2-batch.js' });
  return sandbox;
}

const tick = () => new Promise((r) => setImmediate(r));
const settle = async () => { await tick(); await tick(); await tick(); };

const U1 = 'https://www.youtube.com/watch?v=aaa';
const U2 = 'https://www.youtube.com/watch?v=bbb';
const U3 = 'https://www.youtube.com/watch?v=ccc';

test('B2: the first link opens before any batch info resolves', async () => {
  const s = makeSandbox();
  const p = s.__openBatch([U1, U2, U3]);
  // Synchronously after the call: the detail page for U1 is
  // already opening and only U2's info has even started - U1
  // never waited for the batch, and U3 has not started either.
  assert.deepEqual(s.order, [`startFetch:${U1}`, `info:${U2}`]);
  assert.deepEqual(s.toasts, ['Adding links… 0/2']);
  s.pending.get(U2).resolve({ type: 'video', title: 'B', thumb: '' });
  await settle();
  assert.ok(s.order.includes(`info:${U3}`), 'U3 info starts after U2 settles');
  assert.deepEqual(s.toasts, ['Adding links… 0/2', 'Adding links… 1/2']);
  s.pending.get(U3).resolve({ type: 'video', title: 'C', thumb: '' });
  await p;
  assert.equal(s.jobs.length, 2, 'both background links enqueue');
  assert.equal(s.failed.length, 0);
  assert.deepEqual(s.toasts, [
    'Adding links… 0/2', 'Adding links… 1/2', 'Adding links… 2/2', '2 links added',
  ]);
});

test('B2: progress counts every settled link, including failures and files', async () => {
  const s = makeSandbox();
  s._files.add(U3);
  const p = s.__openBatch([U1, U2, U3]);
  assert.deepEqual(s.toasts, ['Adding links… 0/2']);
  s.pending.get(U2).reject(new Error('info-timeout'));
  // The file link settles synchronously right after the rejection,
  // so by the time the batch promise resolves both links have
  // been counted - the failed one included.
  await p;
  assert.equal(s.failed.length, 1, 'the rejected link becomes a failed row, never a silent drop');
  assert.equal(s.jobs.length, 1, 'the file link still enqueues');
  assert.equal(s.jobs[0].kind, 'file');
  assert.deepEqual(s.toasts, [
    'Adding links… 0/2', 'Adding links… 1/2', 'Adding links… 2/2', '1 links added',
  ]);
});

test('B2: a single link just fetches - no batch, no toast, no info', async () => {
  const s = makeSandbox();
  await s.__openBatch([U1]);
  assert.deepEqual(s.order, [`startFetch:${U1}`]);
  assert.deepEqual(s.toasts, []);
  assert.equal(s.pending.size, 0);
});

test('B2: an empty batch is a no-op, not a throw', async () => {
  const s = makeSandbox();
  await s.__openBatch([]);
  assert.deepEqual(s.order, []);
  assert.deepEqual(s.toasts, []);
});

test('B2: openBatch fetches the first link before awaiting the batch (source order)', () => {
  const fetchAt = openBatchSrc.indexOf('startFetch(urls[0]');
  const batchAt = openBatchSrc.indexOf('await enqueueBatch(rest');
  assert.ok(fetchAt !== -1 && batchAt !== -1, 'both calls must be present');
  assert.ok(fetchAt < batchAt, 'startFetch must come before the awaited batch');
  assert.match(openBatchSrc, /showAdding\(0\);/,
    'the 0/N adding toast must show up front, before the batch runs');
  const finallyAt = enqueueBatchSrc.indexOf('} finally {');
  assert.ok(finallyAt !== -1, 'enqueueBatch must report progress from a finally');
  assert.ok(enqueueBatchSrc.indexOf('onProgress(done, urls.length)', finallyAt) > finallyAt,
    'the finally must report (done, total) after every settled link');
});

test('B2: multiAdding exists in all seven languages with {done}/{total}', () => {
  const i18n = require('../src/i18n');
  for (const lang of ['fa', 'en', 'de', 'ar', 'es', 'ru', 'zh']) {
    const v = i18n.getI18n(lang).multiAdding;
    assert.equal(typeof v, 'string', `${lang}.multiAdding missing`);
    assert.ok(v.includes('{done}') && v.includes('{total}'),
      `${lang}.multiAdding must carry {done}/{total}: ${v}`);
  }
  assert.equal(i18n.getI18n('fa').multiAdding, 'در حال افزودن لینک‌ها… {done}/{total}');
  assert.equal(i18n.getI18n('en').multiAdding, 'Adding links… {done}/{total}');
});

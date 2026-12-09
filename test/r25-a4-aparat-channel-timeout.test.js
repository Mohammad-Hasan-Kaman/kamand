'use strict';
/**
 * Round 25, A4 tests (v6.1.27): the Aparat channel fetch is inside
 * the 60 s info budget and inside cancel.
 *
 * The Aparat branches in info() ran BEFORE the IIFE that builds
 * the deadline and the resolver controller, and _fetchJson took no
 * signal at all - so a channel fetch ran profile (20 s) + up to
 * 5 pages x 20 s = ~120 s, and a cancel mid-fetch did nothing
 * until the fetch came back. The branches now receive the
 * resolver signal and the deadline, every _fetchJson call takes
 * the time left as its cap, the budget is re-checked before each
 * channel page (a spent budget ends the fetch with the entries
 * gathered so far, or info-timeout when nothing was fetched),
 * and an abort rejects info-cancelled at once.
 *
 * No external network is involved: the channel/video tests stub
 * _fetchJson, and the _fetchJson tests stub https.get.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const { EventEmitter } = require('node:events');

const { YtdlpService } = require('../src/yt');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const ytSrc = read('src/yt.js');

const CHANNEL = 'https://www.aparat.com/someuser';
const VIDEO = 'https://www.aparat.com/v/V813o';

function svc() {
  return new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: '' });
}

function abortableDelay(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) { reject(new Error('info-cancelled')); return; }
    const t = setTimeout(resolve, ms);
    if (signal) {
      signal.addEventListener('abort', () => {
        clearTimeout(t);
        reject(new Error('info-cancelled'));
      }, { once: true });
    }
  });
}

function profileFixture() {
  return { data: { username: 'someuser', name: 'Some User', video_cnt: 25, follower_cnt_num: 10, description: '', pic_m: '' } };
}

function pageFixture(page) {
  const included = [];
  const refs = [];
  for (let i = 0; i < 10; i++) {
    const id = `p${page}v${i}`;
    included.push({
      id, type: 'Video',
      attributes: { uid: `u${page}${i}`, title: `Video ${page}-${i}`, duration: 60, visit_cnt_int: 7, big_poster: '', username: 'someuser' },
    });
    refs.push({ id });
  }
  return { data: [{ relationships: { video: { data: refs } } }], included };
}

function videoFixture() {
  return {
    video: {
      id: 12345, title: 'Test video', username: 'someuser',
      visit_cnt: 3, like_cnt: 1, duration: 59, sdate: '11 خرداد 1400',
      file_link_all: [{ profile: '240p', urls: ['https://cdn.example/240.mp4'] }],
    },
  };
}

// Stub _fetchJson with controllable delays; the stub honours the
// signal exactly like the real one (abort rejects info-cancelled),
// so the tests measure the callers' wiring, not the stub.
function installFetchStub(s, { profileDelay = 0, pageDelay = 0, hang = false } = {}) {
  const seen = [];
  s._fetchJson = (url, timeoutMs, signal, deadline) => {
    seen.push({ url, timeoutMs, hasSignal: !!signal, hasDeadline: !!deadline });
    if (hang) {
      return new Promise((_, reject) => {
        if (signal) signal.addEventListener('abort', () => reject(new Error('info-cancelled')), { once: true });
      });
    }
    const isProfile = url.includes('/api/v0/users/username/');
    const delay = isProfile ? profileDelay : pageDelay;
    return abortableDelay(delay, signal).then(() => {
      if (isProfile) return profileFixture();
      const m = /\/page\/(\d+)\//.exec(url);
      return pageFixture(Number(m ? m[1] : 1));
    });
  };
  return seen;
}

// A fake https.get: the request never answers. With fireTimeout
// the setTimeout callback fires after a fixed 50 ms (the timer
// value itself is not what is under test - the error the timeout
// maps to is); without it the timer never fires, so the request
// only ends on an abort.
function installFakeHttpsGet(fireTimeout = false) {
  const origGet = https.get;
  https.get = (_u, _opts, _cb) => {
    const req = new EventEmitter();
    req.setTimeout = (_ms, cb) => { if (fireTimeout) setTimeout(cb, 50); };
    req.destroy = (err) => { req.emit('error', err || new Error('destroyed')); };
    return req;
  };
  return () => { https.get = origGet; };
}

test('r25 A4: _fetchJson aborts a hanging fetch at once', async () => {
  const restore = installFakeHttpsGet(false);
  try {
    const s = svc();
    const ctl = new AbortController();
    const t0 = Date.now();
    const p = s._fetchJson('https://www.aparat.com/etc/api/video/videohash/V813o', 20000, ctl.signal);
    setTimeout(() => ctl.abort(), 200);
    await assert.rejects(p, (e) => e.message === 'info-cancelled');
    assert.ok(Date.now() - t0 < 5000,
      `the hanging JSON fetch ended in ${Date.now() - t0} ms, not after its 20 s cap`);
  } finally { restore(); }
});

test('r25 A4: _fetchJson maps a timeout on the budget to info-timeout, off it to request timed out', async () => {
  const restore = installFakeHttpsGet(true);
  try {
    const s = svc();
    // The budget dies ~200 ms out: the firing timer maps to info-timeout.
    await assert.rejects(
      s._fetchJson('https://example.invalid/x', 300, null, Date.now() + 200),
      (e) => e.message === 'info-timeout',
      'a timeout that fires on the deadline answers info-timeout',
    );
    // The budget is 60 s out: the same firing timer stays generic.
    await assert.rejects(
      s._fetchJson('https://example.invalid/x', 20000, null, Date.now() + 60000),
      (e) => e.message === 'request timed out',
      'a timeout far from the deadline keeps the generic error',
    );
    // An already-aborted signal rejects at once, never hangs.
    const ctl = new AbortController();
    ctl.abort();
    await assert.rejects(
      s._fetchJson('https://example.invalid/x', 20000, ctl.signal),
      (e) => e.message === 'info-cancelled',
    );
  } finally { restore(); }
});

test('r25 A4: _timeoutInBudget caps each call at the time left, and dies on a spent budget', () => {
  const s = svc();
  assert.strictEqual(s._timeoutInBudget(null, 20000), 20000,
    'no deadline keeps the old fixed 20 s (download-time callers are untouched)');
  const capped = s._timeoutInBudget(Date.now() + 5000, 20000);
  assert.ok(capped > 0 && capped <= 5000, `a 5 s budget caps the call at ${capped} ms`);
  assert.throws(() => s._timeoutInBudget(Date.now() - 1, 20000),
    (e) => e.message === 'info-timeout', 'a spent budget answers info-timeout');
});

test('r25 A4: _aparatChannelInfo stays inside a short deadline and returns the pages it got', async () => {
  const s = svc();
  const seen = installFetchStub(s, { profileDelay: 0, pageDelay: 250 });
  const t0 = Date.now();
  const out = await s._aparatChannelInfo(CHANNEL, null, Date.now() + 1000);
  const elapsed = Date.now() - t0;
  assert.ok(out && out.type === 'playlist', 'a partial playlist is returned, not an error');
  // The exact page count depends on wall-clock slop under load, so
  // only the invariants are asserted: whole pages, cut short by
  // the budget (never all 5), and far inside the old ~120 s worst case.
  assert.ok(out.entries.length >= 10 && out.entries.length <= 40,
    `the budget cut the fetch at ${out.entries.length} entries, not 0 or 50`);
  assert.strictEqual(out.entries.length % 10, 0, 'only whole pages are returned');
  assert.ok(elapsed < 5000, `the channel fetch ended in ${elapsed} ms, inside the budget`);
  // Every page call was capped by the time left, shrinking as it ran out.
  const pageCalls = seen.filter((c) => c.url.includes('/page/'));
  assert.ok(pageCalls.length >= 2, `expected at least 2 page calls, saw ${pageCalls.length}`);
  assert.ok(pageCalls[pageCalls.length - 1].timeoutMs < pageCalls[0].timeoutMs,
    `the last page was capped at ${pageCalls[pageCalls.length - 1].timeoutMs} ms, below the first page's ${pageCalls[0].timeoutMs} ms`);
  assert.ok(seen.every((c) => c.hasDeadline), 'every fetch carried the deadline');
});

test('r25 A4: _aparatChannelInfo with nothing fetched before the budget dies answers info-timeout', async () => {
  const s = svc();
  installFetchStub(s, { profileDelay: 1500, pageDelay: 0 });
  const t0 = Date.now();
  await assert.rejects(
    s._aparatChannelInfo(CHANNEL, null, Date.now() + 500),
    (e) => e.message === 'info-timeout',
    'no entries yet means the spent budget is the answer',
  );
  assert.ok(Date.now() - t0 < 5000, `the check ended in ${Date.now() - t0} ms`);
});

test('r25 A4: _aparatChannelInfo aborts mid-page at once', async () => {
  const s = svc();
  installFetchStub(s, { profileDelay: 0, pageDelay: 5000 });
  const ctl = new AbortController();
  const t0 = Date.now();
  const p = s._aparatChannelInfo(CHANNEL, ctl.signal, Date.now() + 60000);
  setTimeout(() => ctl.abort(), 200);
  await assert.rejects(p, (e) => e.message === 'info-cancelled');
  assert.ok(Date.now() - t0 < 5000,
    `the cancel ended the channel fetch in ${Date.now() - t0} ms, not after the page timeout`);
});

test('r25 A4: _aparatInfo receives the signal and the deadline', async () => {
  const s = svc();
  const seen = [];
  s._fetchJson = async (url, timeoutMs, signal, deadline) => {
    seen.push({ timeoutMs, hasSignal: !!signal, hasDeadline: !!deadline });
    return videoFixture();
  };
  const out = await s._aparatInfo(VIDEO, new AbortController().signal, Date.now() + 60000);
  assert.ok(out && out.id === '12345', 'the video still resolves');
  assert.strictEqual(seen.length, 1);
  assert.ok(seen[0].hasSignal && seen[0].hasDeadline, 'the video fetch carries signal + deadline');
  assert.ok(seen[0].timeoutMs <= 20000, `the video fetch is capped at ${seen[0].timeoutMs} ms`);
});

test('r25 A4: cancelInfo ends an info() stuck in the Aparat channel branch at once', async () => {
  const s = svc();
  installFetchStub(s, { hang: true });
  const t0 = Date.now();
  const p = s.info(CHANNEL, '');
  setTimeout(() => s.cancelInfo(), 200);
  await assert.rejects(p, (e) => e.message === 'info-cancelled');
  assert.ok(Date.now() - t0 < 5000,
    `the channel-branch cancel ended the check in ${Date.now() - t0} ms, not after ~120 s`);
  assert.strictEqual(s._infoCtls.size, 0, 'the resolver controller left the registry on the early throw');
});

test('r25 A4: cancelInfo ends a playlist() stuck in the Aparat channel branch at once', async () => {
  const s = svc();
  installFetchStub(s, { hang: true });
  const t0 = Date.now();
  const p = s.playlist(CHANNEL, '');
  setTimeout(() => s.cancelInfo(), 200);
  await assert.rejects(p, (e) => e.message === 'info-cancelled');
  assert.ok(Date.now() - t0 < 5000,
    `the playlist cancel ended the check in ${Date.now() - t0} ms`);
  assert.strictEqual(s._infoCtls.size, 0, 'the playlist controller left the registry on the early throw');
});

test('r25 A4: the Aparat branches run inside the resolver controller and the budget', () => {
  const ctlIdx = ytSrc.indexOf('const resolverCtl = new AbortController();');
  assert.ok(ctlIdx > 0, 'info() builds a resolver controller');
  assert.ok(ctlIdx < ytSrc.indexOf('if (aparat.isAparatUrl(url))'),
    'the controller is created BEFORE the Aparat branches, not after them');
  assert.ok(ytSrc.indexOf('const deadline = Date.now() + INFO_TIMEOUT_MS;') < ytSrc.indexOf('if (aparat.isAparatUrl(url))'),
    'the deadline is created BEFORE the Aparat branches');
  assert.ok(ytSrc.includes('const resolved = await this._aparatInfo(url, resolverSignal, deadline);'),
    'the video branch receives the signal and the deadline');
  assert.ok(ytSrc.includes('const resolved = await this._aparatChannelInfo(url, resolverSignal, deadline);'),
    'the channel branch receives the signal and the deadline');
  assert.ok(ytSrc.includes('const resolved = await this._aparatChannelInfo(url, ctl.signal, deadline);'),
    'playlist() passes its own controller and deadline to the channel branch');
  assert.ok(ytSrc.includes('_fetchJson(url, timeoutMs, signal, deadline) {'),
    '_fetchJson takes the signal and the deadline');
  assert.ok(ytSrc.includes('_timeoutInBudget(deadline, fallbackMs) {'),
    'a helper caps each call at the time left in the budget');
  assert.ok(ytSrc.includes("if (resolved) { this._infoCtls.delete(resolverCtl); return resolved; }"),
    'an early return from a branch deletes the controller (the IIFE finally never runs there)');
  assert.ok(ytSrc.includes("? new Error('info-timeout')"),
    'a timeout firing on the budget answers info-timeout');
});

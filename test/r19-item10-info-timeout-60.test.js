'use strict';
// Round 19, item 10 (hunt #10): an info fetch sometimes sat past
// 90 s with no result - Big Buck Bunny, 90 s of polling, ms null,
// no quality buttons, no error. The budget was 180 s, so a fetch
// that was already lost kept the page frozen on one line for a
// minute and a half past the point anything could still arrive:
// the slowest successful cold fetch in the hunt was 38.3 s
// (Rick, cold). The budget is now 60 s: a fetch ends with the
// plain 'info-timeout' error inside a minute, and the main
// process still spends no second budget after it.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { YtdlpService, INFO_TIMEOUT_MS } = require('../src/yt');

const TIKTOK = 'https://www.tiktok.com/@someone/video/1234567890123456789';

function makeSvc() {
  return new YtdlpService('/nonexistent-vendor-dir');
}

test('item 10: the info budget is 60 s', () => {
  assert.equal(INFO_TIMEOUT_MS, 60000);
});

test('item 10: the ladder fallback timer does not outlive the race', () => {
  // The raceHook fallback used to keep the test process alive
  // for the whole budget after the race had already settled
  // (every info-timeout file sat out its 60 s doing nothing).
  const fs = require('node:fs');
  const path = require('node:path');
  const ytSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'yt.js'), 'utf8');
  assert.ok(ytSrc.includes("if (typeof t.unref === 'function') t.unref();"),
    'the fallback timer is unref’d');
});

test('item 10: a fetch that burns the budget rejects with info-timeout', async () => {
  const svc = makeSvc();
  svc._exec = async () => { throw new Error('Connection timed out'); };
  // A clock the hook jumps past the 60 s budget: the first route
  // fails retryable at once, and the tunnel step then finds the
  // budget already spent instead of burning a second route.
  const realNow = Date.now;
  let fakeNow = realNow();
  Date.now = () => fakeNow;
  svc._getTunnelProxy = async () => { fakeNow += 70000; return 'socks5h://127.0.0.1:1080'; };
  try {
    await assert.rejects(svc.info(TIKTOK, ''), (e) => e.message === 'info-timeout');
  } finally {
    Date.now = realNow;
  }
});

test('item 10: the playlist probe shares the 60 s budget', async () => {
  const svc = makeSvc();
  svc._exec = async () => { throw new Error('Connection timed out'); };
  const realNow = Date.now;
  let fakeNow = realNow();
  Date.now = () => fakeNow;
  svc._getTunnelProxy = async () => { fakeNow += 70000; return 'socks5h://127.0.0.1:1080'; };
  try {
    await assert.rejects(svc.playlist(TIKTOK, ''), (e) => e.message === 'info-timeout');
  } finally {
    Date.now = realNow;
  }
});

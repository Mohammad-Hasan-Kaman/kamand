'use strict';
/**
 * Round 25, A2 tests (v6.1.28): Aparat's direct links are signed
 * (wmsAuthSign JWT, exp ~5 h from fetch) and the old code only
 * resolved directMap when it was ABSENT - a deferred, restored
 * or retried job died with a CDN 403 on a link that was valid
 * when queued, and every retry re-hit the same dead URL.
 *
 * Fix (src/aparat.js, src/yt.js, main.js): the expiry is read
 * off the signed URLs; a missing OR expired map resolves again
 * at the IPC boundary and at the engine choke point before the
 * run is built, and a direct-URL run that dies with a media 403
 * refreshes the ladder once mid-download and re-runs on the
 * fresh link. A refresh failure, or a second 403 on the fresh
 * link, falls through to the old behaviour.
 *
 * No network: _aparatInfo is stubbed and yt-dlp is a fake shell
 * script, following the r16 / r25-n25b harness.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const aparat = require('../src/aparat');
const { YtdlpService } = require('../src/yt');

const APARAT_URL = 'https://www.aparat.com/v/V813o';

function signedUrl(expSec, name) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const token = `${b64({ alg: 'none' })}.${b64({ exp: expSec })}.sig`;
  return `https://cdn.example/${name}.mp4?wmsAuthSign=${encodeURIComponent(token)}`;
}
const nowSec = () => Math.floor(Date.now() / 1000);
const STALE = () => signedUrl(nowSec() - 3600, 'stale-240p');
const FRESH = () => signedUrl(nowSec() + 5 * 3600, 'fresh-240p');
const NEWER = () => signedUrl(nowSec() + 5 * 3600, 'newer-240p');

// --- pure expiry helpers ---

test('A2: aparatSignedUrlExpiry reads the wmsAuthSign exp; anything else is null', () => {
  const exp = nowSec() + 5 * 3600;
  assert.equal(aparat.aparatSignedUrlExpiry(signedUrl(exp, 'v')), exp * 1000);
  assert.equal(aparat.aparatSignedUrlExpiry('https://cdn.example/v.mp4'), null);
  assert.equal(aparat.aparatSignedUrlExpiry('https://cdn.example/v.mp4?wmsAuthSign=not-a-jwt'), null);
  assert.equal(aparat.aparatSignedUrlExpiry('https://cdn.example/v.mp4?wmsAuthSign=a.b.c'), null);
  assert.equal(aparat.aparatSignedUrlExpiry('not a url'), null);
  assert.equal(aparat.aparatSignedUrlExpiry(null), null);
});

test('A2: aparatDirectMapExpired - expired true, fresh false, dying-inside-the-margin true, unsigned never expired', () => {
  assert.equal(aparat.aparatDirectMapExpired({ 240: STALE() }), true);
  assert.equal(aparat.aparatDirectMapExpired({ 240: FRESH() }), false);
  // One expired height poisons the map: the run picks per height.
  assert.equal(aparat.aparatDirectMapExpired({ 144: FRESH(), 240: STALE() }), true);
  // Dies in 5 min: inside the 10 min margin, so expired; with a
  // zero margin it is still alive.
  const soon = signedUrl(nowSec() + 5 * 60, 'soon-240p');
  assert.equal(aparat.aparatDirectMapExpired({ 240: soon }), true);
  assert.equal(aparat.aparatDirectMapExpired({ 240: soon }, 0), false);
  assert.equal(aparat.aparatDirectMapExpired({ 240: 'https://cdn.example/plain.mp4' }), false);
  assert.equal(aparat.aparatDirectMapExpired({}), false);
  assert.equal(aparat.aparatDirectMapExpired(null), false);
  // The hunt's live sample: exp 1796837815 (2026-12-09 17:36 UTC).
  assert.equal(aparat.aparatSignedUrlExpiry(signedUrl(1796837815, 'v')), 1796837815000);
});

// --- engine helper ---

function makeSvc(vendor) {
  return new YtdlpService(vendor, { jsRuntime: '' });
}

test('A2: _refreshAparatDirectMap replaces an expired map, leaves a fresh one, never throws', async () => {
  const svc = makeSvc(fs.mkdtempSync(path.join(os.tmpdir(), 'r25-a2-svc-')));
  let calls = 0;
  svc._aparatInfo = async () => {
    calls += 1;
    return { directMap: { 240: FRESH() }, title: 'T', duration: 59 };
  };
  const job = { url: APARAT_URL, directMap: { 240: STALE() } };
  assert.equal(await svc._refreshAparatDirectMap(job), true);
  assert.ok(job.directMap[240].includes('fresh-240p'), 'map replaced with the fresh link');
  assert.equal(job.title, 'T');
  assert.equal(calls, 1);

  // Not an Aparat URL: no resolve, map untouched.
  const other = { url: 'https://www.youtube.com/watch?v=x', directMap: { 1: 'u' } };
  assert.equal(await svc._refreshAparatDirectMap(other), false);
  assert.deepEqual(other.directMap, { 1: 'u' });

  // Resolver failure (null / throw): false, old map kept.
  svc._aparatInfo = async () => null;
  const job2 = { url: APARAT_URL, directMap: { 240: STALE() } };
  assert.equal(await svc._refreshAparatDirectMap(job2), false);
  assert.ok(job2.directMap[240].includes('stale-240p'));
  svc._aparatInfo = async () => { throw new Error('net down'); };
  assert.equal(await svc._refreshAparatDirectMap(job2), false);
  assert.ok(job2.directMap[240].includes('stale-240p'));
});

// --- end-to-end with a fake yt-dlp ---

function installFake(vendorDir, argsFile, countFile, firstStderr, secondStderr) {
  const dir = path.join(vendorDir, 'yt-dlp');
  fs.mkdirSync(dir, { recursive: true });
  const fake = path.join(dir, 'yt-dlp.exe');
  const script = '#!/bin/sh\n'
    + `echo "$@" >> ${JSON.stringify(argsFile)}\n`
    + `c=$(cat ${JSON.stringify(countFile)} 2>/dev/null || echo 0); c=$((c+1)); echo $c > ${JSON.stringify(countFile)}\n`
    + `if [ "$c" = "1" ]; then printf '%s\\n' ${JSON.stringify(firstStderr)} >&2; exit 1; fi\n`
    + `printf '%s\\n' ${JSON.stringify(secondStderr)} >&2; exit 1\n`;
  fs.writeFileSync(fake, script, { mode: 0o755 });
  return fake;
}

function readLines(file) {
  try { return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean); }
  catch (_) { return []; }
}

function collectEvents(svc) {
  const events = [];
  svc.on('event', (e) => { if (e) events.push(e); });
  return events;
}

function waitForTerminal(events, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    const iv = setInterval(() => {
      const done = events.find((e) => e.type === 'done' || e.type === 'error');
      if (done) { clearInterval(iv); resolve(done); return; }
      if (Date.now() - t0 > timeoutMs) {
        clearInterval(iv);
        reject(new Error(`no terminal event within ${timeoutMs} ms (got: ${events.map((e) => e.type).join(',')})`));
      }
    }, 50);
  });
}

function makeJob(outDir, extra = {}) {
  return {
    id: `r25-a2-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    url: APARAT_URL, title: 'Test video', kind: 'video',
    formatId: 'aparat-240', outDir,
    subsMode: 'disabled', thumbMode: 'disabled',
    sourceId: '10796898', ...extra,
  };
}

test('A2: a job whose map expired before the run starts downloads the FRESH link, not the stale one', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r25-a2-pre-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r25-a2-pre-vendor-'));
  const argsFile = path.join(outDir, 'args.txt');
  const countFile = path.join(outDir, 'count.txt');
  installFake(vendor, argsFile, countFile, 'ERROR: boom', 'ERROR: boom');
  const svc = makeSvc(vendor);
  let calls = 0;
  const fresh = FRESH();
  svc._aparatInfo = async () => {
    calls += 1;
    return { directMap: { 240: fresh }, title: 'Test video', duration: 59 };
  };
  const events = collectEvents(svc);
  svc.download(makeJob(outDir, { directMap: { 240: STALE() } }));
  const terminal = await waitForTerminal(events);
  assert.equal(terminal.type, 'error', 'fake always fails; the run must still end terminally');
  assert.equal(calls, 1, 'the expired map was resolved once before the run');
  const spawns = readLines(argsFile);
  assert.equal(spawns.length, 1, 'one spawn, no retry on a generic failure');
  assert.ok(spawns[0].includes(fresh), 'spawn used the fresh link');
  assert.ok(!spawns[0].includes('stale-240p'), 'spawn did not use the stale link');
});

test('A2: a media 403 mid-download refreshes the link once and the retry spawns the NEWER link', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r25-a2-mid-'));
  const vendor = fs.mkdtempSync(path.join(os.tmpdir(), 'r25-a2-mid-vendor-'));
  const argsFile = path.join(outDir, 'args.txt');
  const countFile = path.join(outDir, 'count.txt');
  installFake(vendor, argsFile, countFile,
    'ERROR: Unable to download video data: HTTP Error 403: Forbidden',
    'ERROR: some other failure');
  const svc = makeSvc(vendor);
  let calls = 0;
  const fresh = FRESH();
  const newer = NEWER();
  svc._aparatInfo = async () => {
    calls += 1;
    return { directMap: { 240: newer }, title: 'Test video', duration: 59 };
  };
  const events = collectEvents(svc);
  // Map is fresh at start, so no pre-run refresh: the 403 below is
  // the link dying mid-download, exactly the hunt's case.
  svc.download(makeJob(outDir, { directMap: { 240: fresh } }));
  const terminal = await waitForTerminal(events);
  assert.equal(terminal.type, 'error', 'second spawn fails generically; the run must still end terminally');
  assert.equal(calls, 1, 'exactly one mid-download refresh');
  const spawns = readLines(argsFile);
  assert.equal(spawns.length, 2, 'first spawn 403d, second spawn is the refresh retry');
  assert.ok(spawns[0].includes('fresh-240p'), 'first spawn used the original fresh link');
  assert.ok(spawns[1].includes('newer-240p'), 'retry spawn used the refreshed link');
  assert.ok(!spawns[1].includes('fresh-240p'), 'retry did not re-hit the dead link');
});

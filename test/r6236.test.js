'use strict';
/* 6.2.36: final-test anomalies - absurd YouTube sizes, scan
 * file stuck at 99%, arXiv login offer, Archive direct timeout,
 * invalid YouTube id walking the whole ladder. */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const yt = require('../src/yt');
const pagescan = require('../src/pagescan');
const routes = require('../src/routes');
const providers = require('../src/providers');
const sitedata = require('../src/sitedata');

test('bit/s tbr no longer renders a 601 GB row', () => {
  // aqz-KE-bpKQ, 596 s: tbr reported in bit/s.
  const r = yt.estimateFormatSize({ tbr: 8070000 }, 596);
  assert.ok(r.size > 500e6 && r.size < 700e6, String(r.size));
  assert.equal(r.estimated, true);
  // Normal kbit/s tbr is untouched.
  const n = yt.estimateFormatSize({ tbr: 8000 }, 596);
  assert.equal(n.size, Math.round((8000 * 1000 / 8) * 596));
  // A stated size wildly past bitrate x duration is the same slip.
  const s = yt.estimateFormatSize({ tbr: 8000, filesize_approx: 601e9 }, 596);
  assert.ok(s.size < 1e9, String(s.size));
  // A sane stated size stands.
  const k = yt.estimateFormatSize({ tbr: 8000, filesize: 590e6 }, 596);
  assert.equal(k.size, 590e6);
  assert.equal(k.estimated, false);
});

test('arXiv PDF link is a file, not a login offer', () => {
  assert.equal(pagescan.scanExtOf('https://arxiv.org/pdf/1706.03762'), 'pdf');
  assert.equal(pagescan.scanKindOf('https://arxiv.org/pdf/1706.03762'), 'file');
  const html = '<html><head><title>[1706.03762] Attention</title></head><body>'
    + '<a href="/login">login</a><a href="https://arxiv.org/pdf/1706.03762">View PDF</a>'
    + '<img src="https://arxiv.org/logo.png"></body></html>';
  const scan = pagescan.parsePageFiles(html, 'https://arxiv.org/abs/1706.03762');
  const outcome = pagescan.scanOutcome({
    items: scan.items, loginPath: false, hasPassword: false,
    htmlHasPassword: false, hasLoginLink: true,
  });
  assert.equal(outcome.needsLogin, false);
  assert.ok(outcome.items.some((i) => i.kind === 'file' && i.ext === 'pdf'));
});

test('Archive.org rides the automatic route', () => {
  assert.equal(
    routes.policyForUrl('https://archive.org/details/x', providers.detect, sitedata.routeForUrl),
    'auto');
  // Neighbours unchanged.
  assert.equal(
    routes.policyForUrl('https://www.linkedin.com/x', providers.detect, sitedata.routeForUrl),
    'measured-direct');
  assert.equal(
    routes.policyForUrl('https://www.aparat.com/v/x', providers.detect, sitedata.routeForUrl),
    'direct-first');
});

test('compressed scan answer names no total (main.js pin)', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(main, /content-encoding/);
  assert.match(main, /encoded \? 0 : bodyLen/);
  assert.match(main, /received < expected/);
});

test('video unavailable stops after two routes', async () => {
  const svc = new yt.YtdlpService('/nonexistent');
  let calls = 0;
  svc._getTunnelProxy = async () => 'socks5://127.0.0.1:9';
  svc._getSystemProxy = async () => 'socks5://127.0.0.1:10';
  svc._allowDirectFallback = async () => true;
  await assert.rejects(
    svc._withTunnelFallback(async () => {
      calls += 1;
      throw new Error('ERROR: [youtube] xxxxxxxxxxx: Video unavailable');
    }, '', true, 'https://www.youtube.com/watch?v=xxxxxxxxxxx', Date.now() + 60000),
    /Video unavailable/);
  assert.equal(calls, 2);
});

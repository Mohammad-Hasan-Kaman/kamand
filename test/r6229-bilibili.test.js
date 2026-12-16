'use strict';
/* 6.2.29 (owner's report 2026-12-16): a Bilibili download failed
 * in the installed app. Live probe: direct timed out, the tunnel
 * egress got HTTP 412 on www and api alike; the country exit
 * (GB) also 412s the watch page, and his own link carried a
 * /zh-Hans/ locale prefix that fell to the Generic extractor
 * (player.html as the "video", retried forever). The API with a
 * buvid cookie pair answers 200 on those egresses. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const { YtdlpService, isEgressRejection, isInfoRetryable, isKnownEgressRefusedHost, bilibiliCanonicalUrl, bilibiliVideoId } = require('../src/yt');
const P = require('../src/providers');
const R = require('../src/routes');
const SD = require('../src/sitedata');
const Q = require('../src/queue');

const BILI = 'https://www.bilibili.com/video/BV1xx411c7mD';
const ERR412 = 'ERROR: [BiliBili] BV1xx411c7mD: Unable to download webpage: HTTP Error 412: Precondition Failed';
const TUNNEL = 'socks5h://127.0.0.1:1819';
const COUNTRY = 'socks5h://127.0.0.1:1825';
const PSIPHON = 'socks5h://127.0.0.1:1899';

test('bilibili 412 is an egress rejection on every bilibili host shape', () => {
  assert.equal(isEgressRejection(ERR412, BILI), true);
  assert.equal(isEgressRejection(ERR412, 'https://api.bilibili.com/x/web-interface/view?bvid=BV1xx411c7mD'), true);
  assert.equal(isEgressRejection(ERR412, 'https://b23.tv/abc123'), true);
  assert.equal(isEgressRejection(ERR412, 'https://www.bilibili.tv/en/video/123'), true);
  assert.equal(isInfoRetryable(ERR412, false, BILI), true);
});

test('412 elsewhere and other bilibili errors stay terminal', () => {
  assert.equal(isEgressRejection('HTTP Error 412: Precondition Failed', 'https://example.com/video/1'), false);
  assert.equal(isEgressRejection('HTTP Error 404: Not Found', BILI), false);
  assert.equal(isEgressRejection('ERROR: [BiliBili] BVx: Video unavailable', BILI), false);
});

test('bilibili is a known egress-refused host for the timeout arm', () => {
  assert.equal(isKnownEgressRefusedHost(BILI), true);
  assert.equal(isKnownEgressRefusedHost('https://b23.tv/abc'), true);
  assert.equal(isKnownEgressRefusedHost('https://example.com/'), false);
});

test('bilibili route is auto, not measured-direct (direct times out live)', () => {
  assert.equal(R.policyForUrl(BILI, P.detect, SD.routeForUrl), 'auto');
  assert.equal(R.policyForUrl('https://b23.tv/abc', P.detect, SD.routeForUrl), 'auto');
});

function makeSvc(order) {
  const svc = new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: '' });
  svc._getTunnelProxy = async (fresh) => (fresh ? '' : TUNNEL);
  svc._getCountryProxy = async () => { order.push('country'); return COUNTRY; };
  svc._getPsiphonProxy = async () => { order.push('psiphon'); return PSIPHON; };
  return svc;
}

test('info ladder: bilibili 412 earns the country exit before Psiphon', async () => {
  const order = [];
  const svc = makeSvc(order);
  const out = await svc._withTunnelFallback(async (p) => {
    if (p === COUNTRY) return 'ok-via-country';
    throw new Error(ERR412);
  }, TUNNEL, false, BILI, Date.now() + 60000);
  assert.equal(out, 'ok-via-country');
  assert.deepEqual(order, ['country']);
});

test('info ladder: bilibili 412 on the country exit hands over to Psiphon', async () => {
  const order = [];
  const svc = makeSvc(order);
  const out = await svc._withTunnelFallback(async (p) => {
    if (p === PSIPHON) return 'ok-via-psiphon';
    throw new Error(ERR412);
  }, TUNNEL, false, BILI, Date.now() + 60000);
  assert.equal(out, 'ok-via-psiphon');
  assert.deepEqual(order, ['country', 'psiphon']);
});

test('info ladder: every route refused surfaces the 412, not a timeout', async () => {
  const order = [];
  const svc = makeSvc(order);
  await assert.rejects(
    svc._withTunnelFallback(async () => { throw new Error(ERR412); },
      TUNNEL, false, BILI, Date.now() + 60000),
    (e) => /412/.test(e.message));
  assert.deepEqual(order, ['country', 'psiphon']);
});

test('a refused bilibili download ends plainly, never re-queues forever', () => {
  assert.equal(Q.isRetryableFailure('bilibili-egress-blocked (HTTP 412)', 'bilibili'), false);
  assert.equal(Q.isRetryableFailure(ERR412, 'bilibili'), false);
  assert.equal(Q.isRetryableFailure('reddit-egress-blocked (HTTP 403)', 'reddit'), false);
  assert.equal(Q.isRetryableFailure('socket hang up', 'bilibili'), true);
  const app = read('renderer/app.js');
  assert.ok(app.includes("if (/bilibili-egress-blocked/.test(em)) return T.siteRefusedPlain || em.slice(0, 240);"));
  assert.ok(app.includes("if (/bilibili-egress-blocked/.test(m)) return T.siteRefusedPlain || m;"));
  const i18n = read('src/i18n.js');
  assert.equal((i18n.match(/siteRefusedPlain:/g) || []).length, 7, 'plain message in all 7 languages');
  const yt = read('src/yt.js');
  assert.ok(yt.includes("? 'bilibili-egress-blocked (HTTP 412)'"), 'download reports its own final code');
});

test('localized bilibili paths canonicalize to the extractor path', () => {
  assert.equal(
    bilibiliCanonicalUrl('https://www.bilibili.com/zh-Hans/video/BV1sV411K7bq/?spm_id_from=333.788&p=2'),
    'https://www.bilibili.com/video/BV1sV411K7bq/?spm_id_from=333.788&p=2');
  assert.equal(
    bilibiliCanonicalUrl('https://www.bilibili.com/en/bangumi/play/ep123'),
    'https://www.bilibili.com/bangumi/play/ep123');
  assert.equal(bilibiliCanonicalUrl('https://www.bilibili.com/video/BV1sV411K7bq'), null);
  assert.equal(bilibiliCanonicalUrl('https://www.bilibili.com/zh-Hans/'), null);
  assert.equal(bilibiliCanonicalUrl('https://example.com/zh-Hans/video/BV1'), null);
  assert.equal(bilibiliCanonicalUrl('not a url'), null);
});

test('bilibili API resolver shapes qualities and a direct map', async () => {
  assert.equal(bilibiliVideoId(BILI), 'BV1xx411c7mD');
  assert.equal(bilibiliVideoId('https://www.bilibili.com/video/av12345'), 'av12345');
  assert.equal(bilibiliVideoId('https://www.bilibili.com/bangumi/play/ep1'), null);
  const svc = new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: '' });
  const calls = [];
  svc._fetchJsonCurl = async (u, proxy, signal, headers) => {
    calls.push({ u, headers });
    if (u.includes('/x/web-interface/view')) {
      return { status: 200, body: JSON.stringify({ code: 0, data: {
        cid: 42, title: 'T', duration: 161, pic: 'https://i0.hdslb.com/x.jpg',
        pubdate: 1700000000, desc: 'd', owner: { name: 'up' }, stat: { view: 7 },
        pages: [{ cid: 42, part: '', duration: 161 }],
      } }) };
    }
    const qn = Number(/[?&]qn=(\d+)/.exec(u)[1]);
    const served = Math.min(qn, 64);
    return { status: 200, body: JSON.stringify({ code: 0, data: {
      quality: served, accept_quality: [112, 80, 64, 32, 16],
      durl: [{ url: 'https://cdn.example/' + served + '.mp4', size: served * 1000 }],
    } }) };
  };
  const info = await svc._bilibiliApiOnce(BILI, 'BV1xx411c7mD', null, null);
  assert.equal(info.title, 'T');
  assert.equal(info.duration, 161);
  assert.equal(info.resolvedFrom, 'bilibili-api');
  assert.deepEqual(info.qualities.map((q) => q.height), [720, 480, 360]);
  assert.deepEqual(info.qualities.map((q) => q.formatId), ['bilibili-720', 'bilibili-480', 'bilibili-360']);
  assert.equal(info.bestHeight, 720);
  assert.equal(info.directMap[720], 'https://cdn.example/64.mp4');
  assert.equal(info.directMap[480], 'https://cdn.example/32.mp4');
  assert.equal(info.directMap[360], 'https://cdn.example/16.mp4');
  assert.ok(calls.every((c) => c.headers.some((h) => h.startsWith('Cookie: buvid3='))));
});

test('bilibili CDN download carries the site referer and no chunk size', () => {
  const yt = read('src/yt.js');
  assert.ok(yt.includes("'--add-header', 'Referer:https://www.bilibili.com/'"));
  assert.ok(yt.includes('if (bilibiliVideoId(job.url)) return true; // CDN range reads'));
});

'use strict';
/**
 * Unit tests for src/gplayapi.js - the Play protocol client over a
 * mocked transport: dispenser session minting and rotation, the
 * session cache, the 401 refresh-and-retry, the details/purchase/
 * delivery call shapes, and the error-code mapping. Plus the pure
 * curl transport helpers (argument building, output parsing).
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { createPlayClient, PlayError, curlArgsFor, parseCurlBuffer } = require('../src/gplayapi');
const G = require('../src/gplay');

/* Tiny protobuf encoder + wire builders (same shapes as gplay.test). */
function varint(n) {
  let v = BigInt(n);
  const out = [];
  do {
    let b = Number(v & 0x7fn);
    v >>= 7n;
    if (v > 0n) b |= 0x80;
    out.push(b);
  } while (v > 0n);
  return Buffer.from(out);
}
function tag(n, w) { return varint((BigInt(n) << 3n) | BigInt(w)); }
function intField(n, v) { return Buffer.concat([tag(n, 0), varint(v)]); }
function bytesField(n, b) { return Buffer.concat([tag(n, 2), varint(b.length), b]); }
function strField(n, s) { return bytesField(n, Buffer.from(s, 'utf8')); }

function detailsWire() {
  const appDetails = Buffer.concat([intField(3, 42001), strField(4, '4.2.1')]);
  const doc = Buffer.concat([
    strField(1, 'com.example.app'), strField(5, 'Example App'), strField(6, 'Example Dev'),
    bytesField(13, bytesField(1, appDetails)),
  ]);
  return bytesField(1, bytesField(2, bytesField(4, doc)));
}
function purchaseWire() {
  return bytesField(1, bytesField(4, strField(55, 'dtok-123')));
}
function deliveryWire(status) {
  if (status !== 1) return bytesField(1, bytesField(21, intField(1, status)));
  const data = Buffer.concat([
    intField(1, 5000000), strField(2, 'baseSha1'),
    strField(3, 'https://android.clients.google.com/market/download/base.apk'),
    strField(19, 'baseSha256'), intField(29, 42001),
  ]);
  return bytesField(1, bytesField(21, Buffer.concat([intField(1, 1), bytesField(2, data)])));
}

const SESSION_JSON = JSON.stringify({
  authToken: 'tok-1', gsfId: 'gsf-1', dfeCookie: 'ck',
  email: 'pool@example.com',
  deviceInfoProvider: { userAgentString: 'UA-1', mccMnc: '310260' },
});

/** A scripted transport: handler(req, calls) -> {status, body} or throws. */
function scripted(handler) {
  const calls = [];
  const http = async (req) => {
    calls.push(req);
    return handler(req, calls);
  };
  return { http, calls };
}
const isDispenser = (req) => req.url.includes('/api/auth');

test('ensureSession: posts a device profile to the dispenser and normalises the answer', async () => {
  const { http, calls } = scripted(() => ({ status: 200, body: Buffer.from(SESSION_JSON) }));
  const client = createPlayClient({ http, profiles: [{ UserReadableName: 'P1' }] });
  const s = await client.ensureSession(false);
  assert.equal(s.authToken, 'tok-1');
  assert.equal(s.gsfId, 'gsf-1');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].url, G.DISPENSER_URLS[0]);
  assert.equal(calls[0].headers['User-Agent'], G.DISPENSER_UA);
  assert.deepEqual(JSON.parse(calls[0].body.toString()), { UserReadableName: 'P1' });
});

test('ensureSession: rotates profiles on a soft refusal, stops dead on a hard one', async () => {
  let n = 0;
  const soft = scripted(() => (++n === 1
    ? { status: 500, body: Buffer.from('oops') }
    : { status: 200, body: Buffer.from(SESSION_JSON) }));
  const client = createPlayClient({ http: soft.http, profiles: [{ a: 1 }, { b: 2 }] });
  const s = await client.ensureSession(false);
  assert.equal(s.authToken, 'tok-1');
  assert.equal(soft.calls.length, 2);

  const hard = scripted(() => ({ status: 503, body: Buffer.from('{"error":"no accounts"}') }));
  const client2 = createPlayClient({ http: hard.http, profiles: [{ a: 1 }, { b: 2 }] });
  await assert.rejects(() => client2.ensureSession(false),
    (e) => e instanceof PlayError && e.code === 'play-service-down');
  assert.equal(hard.calls.length, 1); // no rotation after a hard refusal
});

test('ensureSession: a refusing dispenser falls through to the next one', async () => {
  const { http, calls } = scripted((req) => (req.url.includes('first.example')
    ? { status: 403, body: Buffer.from('no') }
    : { status: 200, body: Buffer.from(SESSION_JSON) }));
  const client = createPlayClient({
    http, profiles: [{ a: 1 }, { b: 2 }],
    dispensers: ['https://first.example/api/auth', 'https://second.example/api/auth'],
  });
  const s = await client.ensureSession(false);
  assert.equal(s.authToken, 'tok-1');
  assert.equal(calls.length, 2); // profile 0 on the first, profile 0 on the second
  assert.equal(calls[0].url, 'https://first.example/api/auth');
  assert.equal(calls[1].url, 'https://second.example/api/auth');

  const hard = scripted(() => ({ status: 403, body: Buffer.from('no') }));
  const client2 = createPlayClient({
    http: hard.http, profiles: [{ a: 1 }, { b: 2 }],
    dispensers: ['https://first.example/api/auth', 'https://second.example/api/auth'],
  });
  await assert.rejects(() => client2.ensureSession(false),
    (e) => e instanceof PlayError && e.code === 'play-service-down'
      && /dispenser refused \(HTTP 403\)/.test(e.message));
  assert.equal(hard.calls.length, 2); // one attempt per dispenser, no profile rotation
});

test('ensureSession: transport failure is a transport error, not a refusal', async () => {
  const http = async () => { const e = new Error('connect failed'); e.transport = true; throw e; };
  const client = createPlayClient({ http, profiles: [{ a: 1 }] });
  await assert.rejects(() => client.ensureSession(false),
    (e) => e.code === 'play-transport');
});

test('ensureSession: the cache serves within the TTL and refreshes after it', async () => {
  let t = 1_000_000;
  let stored = null;
  const { http, calls } = scripted(() => ({ status: 200, body: Buffer.from(SESSION_JSON) }));
  const client = createPlayClient({
    http, now: () => t, profiles: [{ a: 1 }],
    cacheGet: () => stored, cacheSet: (v) => { stored = v; },
  });
  await client.ensureSession(false);
  await client.ensureSession(false);
  assert.equal(calls.filter(isDispenser).length, 1);
  t += 51 * 60 * 1000;
  await client.ensureSession(false);
  assert.equal(calls.filter(isDispenser).length, 2);
  await client.ensureSession(true);
  assert.equal(calls.filter(isDispenser).length, 3);
});

test('details: FDFE call carries the session and parses the answer', async () => {
  const { http, calls } = scripted((req) => (isDispenser(req)
    ? { status: 200, body: Buffer.from(SESSION_JSON) }
    : { status: 200, body: detailsWire() }));
  const client = createPlayClient({ http, profiles: [{ a: 1 }] });
  const d = await client.details('com.example.app');
  assert.equal(d.title, 'Example App');
  assert.equal(d.versionCode, 42001);
  const call = calls.find((c) => !isDispenser(c));
  assert.equal(call.url, 'https://android.clients.google.com/fdfe/details?doc=com.example.app');
  assert.equal(call.headers.Authorization, 'Bearer tok-1');
  assert.equal(call.headers['X-DFE-Device-Id'], 'gsf-1');
});

test('details: a 401 refreshes the session once and retries', async () => {
  let fdfe = 0;
  const { http, calls } = scripted((req) => {
    if (isDispenser(req)) return { status: 200, body: Buffer.from(SESSION_JSON) };
    fdfe += 1;
    return fdfe === 1 ? { status: 401, body: Buffer.alloc(0) } : { status: 200, body: detailsWire() };
  });
  const client = createPlayClient({ http, profiles: [{ a: 1 }] });
  const d = await client.details('com.example.app');
  assert.equal(d.docid, 'com.example.app');
  assert.equal(calls.filter(isDispenser).length, 2); // initial mint + forced refresh
});

test('details: 404 and an invisible app both map to play-not-found', async () => {
  const mk = (resp) => createPlayClient({
    http: scripted((req) => (isDispenser(req)
      ? { status: 200, body: Buffer.from(SESSION_JSON) } : resp)).http,
    profiles: [{ a: 1 }],
  });
  await assert.rejects(() => mk({ status: 404, body: Buffer.alloc(0) }).details('x.y'),
    (e) => e.code === 'play-not-found');
  await assert.rejects(() => mk({ status: 200, body: Buffer.alloc(0) }).details('x.y'),
    (e) => e.code === 'play-not-found');
});

test('resolve: purchase posts doc/ot/vc, delivery carries dtok and locales', async () => {
  const { http, calls } = scripted((req) => {
    if (isDispenser(req)) return { status: 200, body: Buffer.from(SESSION_JSON) };
    if (req.url.endsWith('/details?doc=com.example.app')) return { status: 200, body: detailsWire() };
    if (req.url.endsWith('/purchase')) return { status: 200, body: purchaseWire() };
    if (req.url.includes('/delivery')) return { status: 200, body: deliveryWire(1) };
    throw new Error('unexpected ' + req.url);
  });
  const client = createPlayClient({ http, profiles: [{ a: 1 }] });
  const { details, delivery } = await client.resolve('com.example.app', ['en-US', 'fa']);
  assert.equal(details.versionCode, 42001);
  assert.equal(delivery.base.url, 'https://android.clients.google.com/market/download/base.apk');
  const purchase = calls.find((c) => c.url.endsWith('/purchase'));
  assert.equal(purchase.body.toString(), 'doc=com.example.app&ot=1&vc=42001');
  const deliveryCall = calls.find((c) => c.url.includes('/delivery'));
  assert.ok(deliveryCall.url.includes('dtok=dtok-123'));
  assert.equal(deliveryCall.headers['X-DFE-UserLanguages'], 'en-US,fa');
});

test('resolve: delivery status 3 is play-paid, status 2 is play-not-supported', async () => {
  const mk = (status) => createPlayClient({
    http: scripted((req) => {
      if (isDispenser(req)) return { status: 200, body: Buffer.from(SESSION_JSON) };
      if (req.url.includes('/details')) return { status: 200, body: detailsWire() };
      if (req.url.endsWith('/purchase')) return { status: 200, body: Buffer.alloc(0) };
      return { status: 200, body: deliveryWire(status) };
    }).http,
    profiles: [{ a: 1 }],
  });
  await assert.rejects(() => mk(3).resolve('com.example.app', []), (e) => e.code === 'play-paid');
  await assert.rejects(() => mk(2).resolve('com.example.app', []), (e) => e.code === 'play-not-supported');
});

/* ------------------------------------------------- curl transport ---- */

test('curlArgsFor: proxy, headers, method and file body', () => {
  const args = curlArgsFor({
    method: 'POST', url: 'https://auroraoss.com/api/auth',
    headers: { 'User-Agent': 'UA', 'Content-Type': 'application/json' },
    body: Buffer.from('{}'),
  }, 'socks5://127.0.0.1:1080');
  assert.ok(args.includes('--proxy'));
  assert.ok(args.includes('socks5://127.0.0.1:1080'));
  assert.ok(args.includes('-X') && args.includes('POST'));
  assert.ok(args.includes('User-Agent: UA'));
  assert.ok(args.includes('--data-binary') && args.includes('@-'),
    'without a body file the args keep the stdin form (pure-shape pin)');
  const withFile = curlArgsFor({
    method: 'POST', url: 'https://auroraoss.com/api/auth',
    headers: {}, body: Buffer.from('{}'),
  }, '', 'C:\\Temp\\play-body.bin');
  assert.ok(withFile.includes('@C:\\Temp\\play-body.bin'),
    'a body file must be passed to --data-binary (stdin deadlocks on Windows)');
  assert.equal(args[args.length - 1], 'https://auroraoss.com/api/auth');
  const get = curlArgsFor({ method: 'GET', url: 'https://x', headers: {} }, '');
  assert.ok(!get.includes('--proxy'));
  assert.ok(!get.includes('--data-binary'));
});

test('parseCurlBuffer: status and binary body survive; CONNECT blocks are skipped', () => {
  const body = Buffer.from([0x0a, 0x03, 0x01, 0x02, 0x03, 0xff, 0x00]);
  const raw = Buffer.concat([
    Buffer.from('HTTP/1.1 200 Connection established\r\n\r\n'),
    Buffer.from('HTTP/2 200\r\ncontent-type: application/x-protobuf\r\n\r\n'),
    body,
  ]);
  const out = parseCurlBuffer(raw);
  assert.equal(out.status, 200);
  assert.deepEqual(out.body, body);
  assert.deepEqual(parseCurlBuffer(Buffer.alloc(0)), { status: 0, body: Buffer.alloc(0), contentLength: -1 });
  assert.equal(parseCurlBuffer(Buffer.from('curl: (7) failed')).status, 0);
});

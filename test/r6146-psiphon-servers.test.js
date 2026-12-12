'use strict';
// Kamand 6.1.45: psiphon_servers unit tests (VM suite, node --test).
// A throwaway RSA key stands in for Psiphon's signing key; the
// packed-list shape is Psiphon's (zlib JSON {data, signature,
// signingPublicKeyDigest}).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');

const ps = require('../src/psiphon-servers');
const { CoreUpdater, parseHttpHeaders } = require('../src/updater');

const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const TEST_KEY = publicKey.export({ format: 'der', type: 'spki' }).toString('base64');

function packList(count, opts = {}) {
  const lines = [];
  for (let i = 0; i < count; i++) {
    lines.push(Buffer.from(`10.0.0.${i % 250} 443 secret cert {"region":"DE"}`).toString('hex'));
  }
  const data = opts.data !== undefined ? opts.data : lines.join('\n');
  const signature = crypto.sign('sha256', Buffer.from(data, 'utf8'),
    { key: privateKey, padding: crypto.constants.RSA_PKCS1_PADDING }).toString('base64');
  const digest = crypto.createHash('sha256').update(opts.keyText || TEST_KEY, 'ascii').digest('base64');
  const doc = { data, signature: opts.signature || signature, signingPublicKeyDigest: digest };
  return zlib.deflateSync(Buffer.from(JSON.stringify(doc), 'utf8'));
}

function tmpdir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('verify: signed list unpacks, count is exact', () => {
  const r = ps.verify(packList(420), TEST_KEY);
  assert.equal(r.count, 420);
  assert.equal(ps.entryCount(r.entries), 420);
});

test('verify: tampered signature, other key, garbage, too few entries all refuse', () => {
  const good = packList(60);
  const doc = JSON.parse(zlib.inflateSync(good).toString('utf8'));
  doc.data += '\n' + Buffer.from('1.2.3.4 443 s c {}').toString('hex');
  const tampered = zlib.deflateSync(Buffer.from(JSON.stringify(doc), 'utf8'));
  assert.throws(() => ps.verify(tampered, TEST_KEY), /signature-mismatch/);
  assert.throws(() => ps.verify(packList(60, { keyText: 'AAAA' }), TEST_KEY), /other-key/);
  assert.throws(() => ps.verify(Buffer.from('not a list'), TEST_KEY), /not-compressed/);
  assert.throws(() => ps.verify(packList(49), TEST_KEY), /only-49-entries/);
  assert.equal(ps.verify(packList(50), TEST_KEY).count, 50);
});

test('publishedAtFromStamp: seconds, garbage, milliseconds mistake', () => {
  assert.equal(ps.publishedAtFromStamp('1797002155\n'), 1797002155000);
  assert.equal(ps.publishedAtFromStamp(''), 0);
  assert.equal(ps.publishedAtFromStamp('hello'), 0);
  assert.equal(ps.publishedAtFromStamp('1797002155000'), 0);
});

test('installBundled + entriesFile: newer bundle wins, older does not, corrupt keeps old entries', () => {
  const bundled = tmpdir('ps-bundled-');
  const active = tmpdir('ps-active-');
  const t1 = Date.UTC(2026, 11, 10, 12, 0, 0);
  const t2 = Date.UTC(2026, 11, 11, 15, 15, 55);
  fs.writeFileSync(path.join(bundled, ps.LIST_FILE), packList(60));
  fs.writeFileSync(path.join(bundled, ps.STAMP_FILE), String(Math.floor(t2 / 1000)) + '\n');

  // No active list: bundle installs, entries unpack.
  assert.equal(ps.installBundled(bundled, active, TEST_KEY), true);
  const entries = ps.entriesFile(active, TEST_KEY);
  assert.ok(entries && entries.endsWith(ps.ENTRIES_FILE));
  assert.equal(ps.entryCount(fs.readFileSync(entries, 'utf8')), 60);
  assert.equal(Math.round(fs.statSync(path.join(active, ps.LIST_FILE)).mtimeMs), t2);

  // Same bundle again: not newer, no reinstall.
  assert.equal(ps.installBundled(bundled, active, TEST_KEY), false);

  // An older bundle never replaces a newer active list.
  fs.writeFileSync(path.join(bundled, ps.LIST_FILE), packList(70));
  fs.writeFileSync(path.join(bundled, ps.STAMP_FILE), String(Math.floor(t1 / 1000)) + '\n');
  assert.equal(ps.installBundled(bundled, active, TEST_KEY), false);
  assert.equal(ps.listState(bundled, active, TEST_KEY).entries, 60);

  // A corrupt active list keeps the previously unpacked entries.
  fs.writeFileSync(path.join(active, ps.LIST_FILE), Buffer.from('corrupt'));
  const kept = ps.entriesFile(active, TEST_KEY);
  assert.equal(kept, entries);
  assert.equal(ps.entryCount(fs.readFileSync(kept, 'utf8')), 60);

  // ensureEntries with nothing usable returns null (flag omitted).
  const empty = tmpdir('ps-empty-');
  assert.equal(ps.ensureEntries(empty, empty, TEST_KEY), null);
  fs.rmSync(bundled, { recursive: true, force: true });
  fs.rmSync(active, { recursive: true, force: true });
  fs.rmSync(empty, { recursive: true, force: true });
});

test('parseHttpHeaders: last block wins, Last-Modified parsed, 304', () => {
  const dump = 'HTTP/1.1 200 Connection Established\r\n\r\n' +
    'HTTP/1.1 200 OK\r\nLast-Modified: Fri, 11 Dec 2026 15:15:55 GMT\r\nContent-Length: 325075\r\n\r\n';
  const got = parseHttpHeaders(dump);
  assert.equal(got.status, 200);
  assert.equal(got.lastModifiedMs, Date.UTC(2026, 11, 11, 15, 15, 55));
  assert.equal(parseHttpHeaders('HTTP/1.1 304 Not Modified\r\n\r\n').status, 304);
  assert.equal(parseHttpHeaders('').status, null);
});

// --- updater flow ---------------------------------------------------------
function memStore() {
  const m = new Map();
  return { get: (k) => (m.has(k) ? m.get(k) : null), set: (k, v) => { m.set(k, v); } };
}

function makeUpdater(hooks) {
  const vendor = tmpdir('ps-upd-vendor-');
  const userData = tmpdir('ps-upd-userdata-');
  const tOld = Date.UTC(2026, 11, 10, 12, 0, 0);
  fs.writeFileSync(path.join(vendor, ps.LIST_FILE), packList(60));
  fs.writeFileSync(path.join(vendor, ps.STAMP_FILE), String(Math.floor(tOld / 1000)) + '\n');
  fs.writeFileSync(path.join(vendor, 'vendor-manifest.json'),
    JSON.stringify({ engines: [{ name: 'psiphon_servers', tag: '2026-12-10', files: [] }] }));
  const calls = [];
  const run = async (cmd, args) => {
    calls.push({ cmd, args });
    const argv = args.join(' ');
    if (String(cmd).includes('curl') && argv.includes('server_list_compressed')) {
      if (args.includes('-sI')) {
        return { code: 0, stdout: `HTTP/1.1 200 OK\r\nLast-Modified: ${new Date(hooks.latestMs).toUTCString()}\r\n\r\n`, stderr: '' };
      }
      const dest = args[args.indexOf('-o') + 1];
      const headers = args[args.indexOf('-D') + 1];
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      if (hooks.notModified) {
        fs.writeFileSync(headers, 'HTTP/1.1 304 Not Modified\r\n\r\n');
        fs.writeFileSync(dest, '');
      } else {
        fs.writeFileSync(headers,
          `HTTP/1.1 200 OK\r\nLast-Modified: ${new Date(hooks.latestMs).toUTCString()}\r\n\r\n`);
        fs.writeFileSync(dest, hooks.download);
      }
      return { code: 0, stdout: '', stderr: '' };
    }
    if (String(cmd).includes('curl') && argv.includes('api.github.com')) {
      return { code: 0, stdout: 'HTTP/1.1 404 Not Found\r\n\r\n{}', stderr: '' };
    }
    return { code: 0, stdout: '', stderr: '' };
  };
  const dialogs = [];
  const up = new CoreUpdater({
    vendorDir: vendor, userDataDir: userData, run, store: memStore(),
    showDisruptionDialog: async (name, restored) => { dialogs.push({ name, restored }); },
  });
  up._psiphonSigningKey = TEST_KEY;
  return { up, vendor, userData, calls, dialogs, tOld };
}

test('updater: psiphon_servers row in currentVersions + checkLatest', async () => {
  const latestMs = Date.UTC(2026, 11, 11, 15, 15, 55);
  const { up, vendor, userData } = makeUpdater({ latestMs, download: packList(61) });
  const cur = await up.currentVersions();
  const row = cur.find((c) => c.id === 'psiphon_servers');
  assert.ok(row, 'row present');
  assert.equal(row.present, true);
  assert.equal(row.version, '2026-12-10');
  assert.equal(row.entries, 60);
  const checked = await up.checkLatest();
  const crow = checked.find((c) => c.id === 'psiphon_servers');
  assert.equal(crow.latestTag, '2026-12-11');
  assert.equal(crow.updateAvailable, true);
  assert.equal(crow.error, null);
  fs.rmSync(vendor, { recursive: true, force: true });
  fs.rmSync(userData, { recursive: true, force: true });
});

test('updater: newer signed list swaps in with backup + entries health', async () => {
  const latestMs = Date.UTC(2026, 11, 11, 15, 15, 55);
  const { up, vendor, userData, calls, dialogs } = makeUpdater({ latestMs, download: packList(61) });
  // Active list exists (as after a first run) so the backup is real.
  const activeDir = path.join(userData, 'aether');
  assert.equal(ps.installBundled(vendor, activeDir, TEST_KEY), true);
  const res = await up.update('psiphon_servers');
  assert.equal(res.ok, true);
  assert.equal(res.changed, true);
  assert.equal(res.from, '2026-12-10');
  assert.equal(res.to, '2026-12-11');
  assert.equal(res.verification, 'psiphon-signature');
  assert.equal(res.entries, 61);
  const state = ps.listState(vendor, activeDir, TEST_KEY);
  assert.equal(state.where, 'active');
  assert.equal(state.entries, 61);
  assert.equal(state.publishedAtMs, latestMs);
  const entries = ps.entriesFile(activeDir, TEST_KEY);
  assert.equal(ps.entryCount(fs.readFileSync(entries, 'utf8')), 61);
  const backups = fs.readdirSync(path.join(userData, 'vendor-backup'));
  assert.equal(backups.length, 1);
  assert.match(backups[0], /^psiphon_servers-2026-12-10-/);
  assert.equal(dialogs.length, 0);
  // If-Modified-Since was sent for the list in use.
  const dl = calls.find((c) => c.args.includes('-o'));
  assert.ok(dl.args.join(' ').includes('If-Modified-Since:'), 'conditional request');
  fs.rmSync(vendor, { recursive: true, force: true });
  fs.rmSync(userData, { recursive: true, force: true });
});

test('updater: 304 and invalid download both keep the list in use', async () => {
  const latestMs = Date.UTC(2026, 11, 11, 15, 15, 55);
  {
    const { up, vendor, userData } = makeUpdater({ latestMs, notModified: true });
    const res = await up.update('psiphon_servers');
    assert.equal(res.changed, false);
    assert.equal(res.reason, 'up-to-date');
    fs.rmSync(vendor, { recursive: true, force: true });
    fs.rmSync(userData, { recursive: true, force: true });
  }
  {
    const { up, vendor, userData, dialogs } = makeUpdater({
      latestMs, download: Buffer.from('foreign bytes, not a signed list'),
    });
    const activeDir = path.join(userData, 'aether');
    assert.equal(ps.installBundled(vendor, activeDir, TEST_KEY), true);
    const before = fs.readFileSync(path.join(activeDir, ps.LIST_FILE));
    await assert.rejects(() => up.update('psiphon_servers'), /psiphon-list-invalid/);
    assert.deepEqual(fs.readFileSync(path.join(activeDir, ps.LIST_FILE)), before);
    assert.equal(dialogs.length, 0, 'no swap, no disruption dialog');
    fs.rmSync(vendor, { recursive: true, force: true });
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

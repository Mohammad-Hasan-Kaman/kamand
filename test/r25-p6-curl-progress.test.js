'use strict';
/**
 * Round 25, P6: the curl (SOCKS) file-download branch never sent a
 * total or a pct - the row sat at 0% with no sizes for the whole
 * download, even when the job knows its size (job.expectedSize).
 * It also emitted a progress event on every 700 ms tick whether or
 * not any byte arrived (defeating the renderer's staleness display),
 * and seeded its speed baseline at 0 while a resumed .part already
 * held bytes (first-tick speed spike, P11 sibling).
 *
 * No network and no real curl: a fake curl writes the .part
 * itself, so the real timer / event code in _downloadFile runs
 * end to end. The fake honours -o <part>; TOTAL/MODE come from
 * the environment. On Windows a script named curl.exe on PATH
 * cannot run (CreateProcess needs a PE, and the fake-exe shim
 * only rewrites spawns that name a file path, not the bare
 * 'curl.exe' the engine spawns), so the harness intercepts the
 * curl spawn before yt.js loads and runs the fake under node.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const cp = require('node:child_process');
const origSpawn = cp.spawn;
cp.spawn = function (cmd, args, ...rest) {
  if ((cmd === 'curl' || cmd === 'curl.exe') && process.env.KT_FAKE_CURL_SCRIPT
    && Array.isArray(args)) {
    return origSpawn.call(this, process.execPath,
      [process.env.KT_FAKE_CURL_SCRIPT, ...args], ...rest);
  }
  return origSpawn.call(this, cmd, args, ...rest);
};

const { YtdlpService } = require('../src/yt');

const FAKE_CURL = `'use strict';
const fs = require('node:fs');
const total = Number(process.env.FAKE_CURL_TOTAL || '102400');
const mode = process.env.FAKE_CURL_MODE || 'staged';
const append = process.env.FAKE_CURL_APPEND === '1';
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const args = process.argv.slice(2);
const out = args[args.indexOf('-o') + 1];
if (!out) process.exit(2);
const chunk = (n) => fs.appendFileSync(out, Buffer.alloc(n, 7));
if (mode === 'instant-sleep') {
  if (!append) fs.writeFileSync(out, Buffer.alloc(total, 7));
  else chunk(total);
  sleep(2200);
} else {
  const q = Math.floor(total / 4);
  if (!append) fs.writeFileSync(out, Buffer.alloc(q, 7));
  else chunk(q);
  sleep(800);
  chunk(q);
  sleep(800);
  chunk(total - 2 * q);
}
process.exit(0);
`;

function installFakeCurl(dir) {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-fakecurl-'));
  const exe = path.join(bin, 'curl-fake.js');
  fs.writeFileSync(exe, FAKE_CURL, { mode: 0o755 });
  process.env.KT_FAKE_CURL_SCRIPT = exe;
  return bin;
}

function runDownload(job, proxy, env) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-p6-'));
  const bin = installFakeCurl(dir);
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  const oldPath = process.env.PATH;
  process.env.PATH = `${bin}${path.delimiter}${oldPath}`;
  for (const [k, v] of Object.entries(env || {})) process.env[k] = v;
  const events = [];
  return new Promise((resolve) => {
    svc.on('event', (e) => {
      events.push(e);
      if (e.type === 'done' || e.type === 'error') {
        process.env.PATH = oldPath;
        delete process.env.KT_FAKE_CURL_SCRIPT;
        for (const k of Object.keys(env || {})) delete process.env[k];
        resolve({ events, dir });
      }
    });
    svc.download({ kind: 'file', url: 'https://cdn.example/f.bin', ...job, outDir: dir }, proxy);
  });
}

test('P6: curl progress carries the known total and a pct (expectedSize)', async () => {
  const { events } = await runDownload(
    { fileName: 'f.bin', expectedSize: 102400 },
    'socks5h://127.0.0.1:18190',
    { FAKE_CURL_TOTAL: '102400', FAKE_CURL_MODE: 'staged' });
  assert.equal(events[events.length - 1].type, 'done', JSON.stringify(events));
  const progress = events.filter((e) => e.type === 'progress');
  assert.ok(progress.length >= 1, 'at least one progress event must arrive');
  for (const e of progress) {
    assert.equal(e.total, 100, `total must be expectedSize in KB, got ${JSON.stringify(e)}`);
    assert.ok(e.pct > 0 && e.pct <= 99, `pct must be a live 1..99, got ${JSON.stringify(e)}`);
    assert.ok(e.downloaded > 0, 'downloaded bytes must ride the event');
    assert.ok(e.speed >= 0, 'speed must ride the event');
  }
  assert.ok(progress.some((e) => e.pct >= 25), 'pct must climb as bytes land');
});

test('P6 sub-note: no progress event when the size did not move', async () => {
  const { events } = await runDownload(
    { fileName: 'f.bin', expectedSize: 102400 },
    'socks5h://127.0.0.1:18190',
    { FAKE_CURL_TOTAL: '102400', FAKE_CURL_MODE: 'instant-sleep' });
  assert.equal(events[events.length - 1].type, 'done');
  const progress = events.filter((e) => e.type === 'progress');
  assert.equal(progress.length, 1,
    `one changed tick sends one event, stalled ticks must stay silent: ${JSON.stringify(progress)}`);
  assert.equal(progress[0].pct, 99, 'a complete .part reports 99 (capped), not 0');
  assert.equal(progress[0].total, 100);
});

test('P6/P11: a resumed .part seeds the speed baseline - no first-tick spike', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-p6-resume-'));
  fs.writeFileSync(path.join(dir, 'r.bin.part'), Buffer.alloc(5120000, 7));
  const bin = installFakeCurl(dir);
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  const oldPath = process.env.PATH;
  process.env.PATH = `${bin}${path.delimiter}${oldPath}`;
  process.env.FAKE_CURL_TOTAL = '1024000';
  process.env.FAKE_CURL_MODE = 'instant-sleep';
  process.env.FAKE_CURL_APPEND = '1';
  const events = await new Promise((resolve) => {
    const evs = [];
    svc.on('event', (e) => {
      evs.push(e);
      if (e.type === 'done' || e.type === 'error') {
        process.env.PATH = oldPath;
        delete process.env.KT_FAKE_CURL_SCRIPT;
        delete process.env.FAKE_CURL_TOTAL;
        delete process.env.FAKE_CURL_MODE;
        delete process.env.FAKE_CURL_APPEND;
        resolve(evs);
      }
    });
    svc.download({ kind: 'file', url: 'https://cdn.example/r.bin', fileName: 'r.bin',
      expectedSize: 6144000, outDir: dir }, 'socks5h://127.0.0.1:18190');
  });
  assert.equal(events[events.length - 1].type, 'done', JSON.stringify(events));
  const progress = events.filter((e) => e.type === 'progress');
  assert.ok(progress.length >= 1);
  // Fresh bytes are 1 MiB over ~0.7 s (~1.5 MB/s). The old baseline
  // (lastSize = 0) would report the whole 6 MiB prefix as speed
  // (~9 MB/s) on the first tick.
  assert.ok(progress[0].speed < 4000,
    `first-tick speed must count fresh bytes only, got ${progress[0].speed} KB/s`);
  assert.equal(progress[0].total, 6000);
});

test('P6: with no known size the event stays honest (total 0, pct 0) but still reports bytes', async () => {
  const { events } = await runDownload(
    { fileName: 'u.bin' },
    'socks5h://127.0.0.1:18190',
    { FAKE_CURL_TOTAL: '102400', FAKE_CURL_MODE: 'instant-sleep' });
  assert.equal(events[events.length - 1].type, 'done');
  const progress = events.filter((e) => e.type === 'progress');
  assert.ok(progress.length >= 1, 'bytes still flow with an unknown total');
  for (const e of progress) {
    assert.equal(e.total, 0, 'no total may be invented when the job knows none');
    assert.equal(e.pct, 0);
    assert.ok(e.downloaded > 0, 'downloaded bytes must still be reported');
  }
});

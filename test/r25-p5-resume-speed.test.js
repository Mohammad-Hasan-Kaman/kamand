'use strict';
/**
 * P5 (round 25): the Node http(s) fallback must not count resumed
 * bytes in the displayed speed. A download resumed at 1 MiB that
 * fetches 1 MiB more reads ~2x the real speed when the speed
 * divides the cumulative total by this attempt's elapsed time.
 *
 * A local Range-aware server drips the remaining half slowly; the
 * clock is frozen so the first progress tick divides by exactly
 * one second. Fresh code reports at most the 256 KiB first chunk
 * (<= 256 KB/s); the old code reported the 1 MiB resume prefix on
 * top of it (>= 1024 KB/s). The progress totals themselves must
 * still include the resumed bytes.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const { YtdlpService } = require('../src/yt');

const TOTAL = 2 * 1024 * 1024; // 2 MiB file
const RESUMED = 1 * 1024 * 1024; // .part already holds the first half
const FIRST_CHUNK = 256 * 1024; // server's first write after the Range reply

test('node fallback: resumed bytes do not inflate the reported speed (P5)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-p5-resume-speed-'));
  const content = Buffer.alloc(TOTAL);
  for (let i = 0; i < TOTAL; i++) content[i] = i % 251;

  const server = http.createServer((req, res) => {
    const m = /^bytes=(\d+)-$/.exec(req.headers.range || '');
    if (m) {
      const start = Number(m[1]);
      res.writeHead(206, {
        'Content-Length': String(TOTAL - start),
        'Content-Range': `bytes ${start}-${TOTAL - 1}/${TOTAL}`,
        'Accept-Ranges': 'bytes',
      });
      res.write(content.subarray(start, start + FIRST_CHUNK));
      // The rest only follows after a real delay, so the first
      // 'data' event on the client can hold at most FIRST_CHUNK.
      setTimeout(() => res.end(content.subarray(start + FIRST_CHUNK)), 500);
      return;
    }
    res.writeHead(200, { 'Content-Length': String(TOTAL) });
    res.end(content);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  // The surviving .part from the interrupted first attempt.
  fs.writeFileSync(path.join(dir, 'file.bin.part'), content.subarray(0, RESUMED));

  // Frozen clock: startedAt and the first progress tick read the
  // same instant, so secs is exactly 1 (the Math.max floor) and
  // the reported speed is exactly the bytes of the first tick.
  const realNow = Date.now;
  Date.now = () => 1000000;
  try {
    const svc = new YtdlpService('/nonexistent-vendor-dir');
    const events = [];
    const terminal = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('download did not finish in 15 s')), 15000);
      svc.on('event', (e) => {
        events.push(e);
        if (e.type === 'done' || e.type === 'error') { clearTimeout(timer); resolve(e); }
      });
      svc.download({
        kind: 'file', url: `http://127.0.0.1:${port}/file.bin`,
        fileName: 'file.bin', outDir: dir,
      }, '');
    });
    const last = await terminal;
    assert.equal(last.type, 'done', `expected done, got ${last.type}: ${last.message || ''}`);

    const progress = events.filter((e) => e.type === 'progress');
    assert.ok(progress.length >= 1, 'at least one progress event must arrive');
    const first = progress[0];
    // Progress totals still count the resumed prefix.
    assert.equal(first.total, TOTAL / 1024, 'total covers the whole file');
    assert.ok(first.downloaded > RESUMED / 1024, 'downloaded includes the resumed bytes');
    assert.ok(first.downloaded <= (RESUMED + FIRST_CHUNK) / 1024,
      'downloaded cannot exceed resume prefix + first chunk');
    assert.ok(first.pct > 50 && first.pct <= 99, 'pct reflects the resumed prefix');
    // Speed counts this attempt's bytes only: at most the first
    // 256 KiB chunk over 1 s. The old formula reported
    // (1024 + fresh) KiB over 1 s, i.e. >= 1024 KB/s.
    assert.ok(first.speed > 0, 'speed is reported');
    assert.ok(first.speed <= FIRST_CHUNK / 1024,
      `speed must exclude the resumed prefix (got ${first.speed} KB/s, first chunk is ${FIRST_CHUNK / 1024} KiB)`);
    // The landed file is the whole file, prefix + fresh bytes.
    assert.deepEqual(fs.readFileSync(path.join(dir, 'file.bin')), content);
  } finally {
    Date.now = realNow;
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

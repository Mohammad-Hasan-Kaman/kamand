'use strict';
/**
 * Unit tests for the v4 download-path additions in src/yt.js:
 * aria2c acceleration arg building (direct route only), the native
 * concurrent-fragments fallback, aria2c readout line parsing, and
 * Aparat direct-URL selection. No binary is ever spawned: the fake
 * vendor dir only needs the aria2c file to EXIST for path lookup.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { YtdlpService } = require('../src/yt');

function vendorWithAria() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-vendor-'));
  fs.mkdirSync(path.join(dir, 'aria2'));
  fs.writeFileSync(path.join(dir, 'aria2', 'aria2c.exe'), '');
  return dir;
}
const plain = new YtdlpService('/nonexistent-vendor-dir');
const withAria = new YtdlpService(vendorWithAria());

const JOB = {
  kind: 'video', url: 'https://www.youtube.com/watch?v=x', formatId: 'best',
  subsMode: 'separate', thumbMode: 'separate', outDir: '/tmp/dl',
};

test('file downloads on a SOCKS route ride curl, before the aria2 branch (v4.3)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'yt.js'), 'utf8');
  const fnAt = src.indexOf('_downloadFile(job, proxy) {');
  assert.notEqual(fnAt, -1);
  const body = src.slice(fnAt, fnAt + 7000);
  const socksAt = body.indexOf("if (proxy && /^socks/i.test(proxy))");
  assert.notEqual(socksAt, -1, 'a SOCKS-route branch must exist');
  assert.ok(body.indexOf('const aria = this.aria2Path();') > socksAt,
    'the SOCKS branch must precede the aria2 branch (aria2 cannot carry SOCKS)');
  assert.match(body, /socks5h:\/\//, 'curl must resolve DNS through the tunnel (socks5h)');
  assert.match(body, /_verifyDigest\(part, job\)/, 'the curl path must verify the digest before renaming');
});

test('aria2Path: found under vendor/aria2, absent -> null', () => {
  assert.ok(withAria.aria2Path().endsWith(path.join('aria2', 'aria2c.exe')));
  assert.equal(plain.aria2Path(), null);
  assert.equal(withAria.hasAria2(), true);
  assert.equal(plain.hasAria2(), false);
});

test('download args: direct route + aria2c -> external downloader, no fragments flag', () => {
  const args = withAria._downloadArgs(JOB, '', true, null);
  const i = args.indexOf('--external-downloader');
  assert.ok(i > 0);
  assert.equal(args[i + 1], withAria.aria2Path());
  assert.equal(args[i + 2], '--external-downloader-args');
  assert.match(args[i + 3], /^aria2c:-x 16 -s 16 -k 1M /);
  assert.ok(!args.includes('--concurrent-fragments'));
  assert.ok(!args.includes('--proxy'));
});

test('download args: proxy route -> native + concurrent fragments, never aria2c', () => {
  const args = withAria._downloadArgs(JOB, 'socks5h://127.0.0.1:1819', false, null);
  assert.ok(!args.includes('--external-downloader'));
  const i = args.indexOf('--concurrent-fragments');
  assert.ok(i > 0 && args[i + 1] === '12');
  assert.ok(args.includes('--proxy'));
});

test('download args: direct native fallback (aria2c missing) -> concurrent fragments', () => {
  const args = plain._downloadArgs(JOB, '', false, null);
  assert.ok(!args.includes('--external-downloader'));
  assert.equal(args[args.indexOf('--concurrent-fragments') + 1], '12');
  // unchanged format selection and thumbnail behaviour
  assert.ok(args.includes('bestvideo[ext=mp4]+bestaudio[ext=m4a]/best'));
  assert.ok(args.includes('--write-thumbnail'));
});

test('download args: aparat direct URL replaces page URL and format selection', () => {
  const job = {
    ...JOB, formatId: 'aparat-360',
    directMap: { 720: 'https://cdn.example/v-720.mp4', 360: 'https://cdn.example/v-360.mp4' },
  };
  const dl = plain._directUrlFor(job);
  assert.equal(dl, 'https://cdn.example/v-360.mp4');
  const args = plain._downloadArgs(job, '', false, dl);
  assert.equal(args[args.length - 1], 'https://cdn.example/v-360.mp4');
  assert.ok(args.includes('best'));
  // 'best' formatId on a job WITH a map takes the highest height
  assert.equal(plain._directUrlFor({ ...job, formatId: 'best' }), 'https://cdn.example/v-720.mp4');
  // no map -> no direct URL
  assert.equal(plain._directUrlFor(JOB), null);
});

test('download args: aparat jobs pin title/id metadata to the resolved page values', () => {
  const job = {
    ...JOB, url: 'https://www.aparat.com/v/j96oqjv', title: 'عنوان ویدیو', formatId: 'aparat-720',
    directMap: { 720: 'https://cdn.example/v-720.mp4' },
  };
  const args = plain._downloadArgs(job, '', false, plain._directUrlFor(job));
  const i = args.indexOf('--replace-in-metadata');
  assert.ok(i > 0);
  assert.deepEqual(args.slice(i, i + 8), [
    '--replace-in-metadata', 'title', '^.*$', 'عنوان ویدیو',
    '--replace-in-metadata', 'id', '^.*$', 'j96oqjv',
  ]);
  // ordinary jobs get no metadata pinning
  assert.ok(!plain._downloadArgs(JOB, '', false, null).includes('--replace-in-metadata'));
});

test('download args: aparat audio job extracts audio from the direct file', () => {
  const job = {
    ...JOB, kind: 'audio', formatId: 'aparat-720',
    directMap: { 720: 'https://cdn.example/v-720.mp4' },
  };
  const args = plain._downloadArgs(job, '', false, plain._directUrlFor(job));
  assert.ok(args.includes('--extract-audio'));
  assert.equal(args[args.length - 1], 'https://cdn.example/v-720.mp4');
});

test('aria line parsing: standard readout', () => {
  const a = plain._parseAriaLine('[#2089b6 5.2MiB/20MiB(26%) CN:16 DL:1.4MiB ETA:10s]');
  assert.ok(a);
  assert.equal(Math.round(a.totalKb), 20 * 1024);
  assert.equal(Math.round(a.downKb), Math.round(5.2 * 1024));
  assert.equal(a.pct, 26);
  assert.equal(Math.round(a.speedKb), Math.round(1.4 * 1024));
  assert.equal(a.eta, '10s');
});

test('aria line parsing: byte units and missing ETA; non-aria lines -> null', () => {
  const a = plain._parseAriaLine('[#abc123 512KiB/2.0GiB(0%) CN:4 DL:0B]');
  assert.equal(Math.round(a.totalKb), 2 * 1024 * 1024);
  assert.equal(a.downKb, 512);
  assert.equal(a.speedKb, 0);
  assert.equal(a.eta, '');
  assert.equal(plain._parseAriaLine('[download]  26.0% of 20.00MiB at 1.40MiB/s ETA 00:10'), null);
  assert.equal(plain._parseAriaLine('random output'), null);
});

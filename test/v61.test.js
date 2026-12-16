'use strict';
/**
 * v6.1.0 regression tests, one section per owner item from the
 * v6.0.0 field test (2026-11-25):
 *   P0 - downloads marked complete at a fraction of their size,
 *        and a merged package missing pieces. Completion is now
 *        size-verified on every path.
 *   P1 - the Ravin Laboratory scan still showed 20 of 22 on the
 *        real page: cross-host activity links were dropped,
 *        resource pages that hide their file behind script
 *        contributed nothing, and pluginfile variants were
 *        missed.
 *   P2 - Iranian hosts: direct by default in every connection
 *        mode, tunnel as fallback (the owner's corrected order).
 *   P3 - per-platform download folders.
 *   P4 - simultaneous-downloads control with an Automatic pick.
 *   P5 - the platform page simplification (dead second fetch
 *        path and its duplicated buttons removed).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PS = require('../src/pagescan');
const R = require('../src/routes');
const Q = require('../src/queue');
const FL = require('../src/files');
const Prov = require('../src/providers');
const SD = require('../src/sitedata');
const { YtdlpService } = require('../src/yt');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

/* ================= P0: the session download's range contract ====== */

test('P0 scan: parseContentRange reads start, end and total', () => {
  assert.deepEqual(PS.parseContentRange('bytes 400-999/1000'), { start: 400, end: 999, total: 1000 });
  assert.deepEqual(PS.parseContentRange('bytes 0-99/*'), { start: 0, end: 99, total: 0 });
  assert.equal(PS.parseContentRange('items 0-99/100'), null);
  assert.equal(PS.parseContentRange(''), null);
  assert.equal(PS.parseContentRange(undefined), null);
});

test('P0 scan: a resume answer is judged by where its body starts', () => {
  // the tail continues the part exactly: append
  assert.equal(PS.webFileResumeAction(400, 206, 1000, 400), 'append');
  // a caller that cannot read the start keeps the v6 behaviour
  assert.equal(PS.webFileResumeAction(400, 206, 1000, undefined), 'append');
  // the whole file in range clothing: restart with this body
  assert.equal(PS.webFileResumeAction(400, 206, 1000, 0), 'restart');
  // a shifted tail must never be appended (the v6 corruption)
  assert.equal(PS.webFileResumeAction(400, 206, 1000, 200), 'mismatch');
  assert.equal(PS.webFileResumeAction(400, 206, 1000, 401), 'mismatch');
  // the part already IS the whole file
  assert.equal(PS.webFileResumeAction(1000, 416, 1000, undefined), 'done');
  // a plain 200 restarts; a fresh 206 is just a download
  assert.equal(PS.webFileResumeAction(400, 200, 0, undefined), 'restart');
  assert.equal(PS.webFileResumeAction(0, 206, 1000, 0), 'restart');
});

/**
 * A miniature of main.js fetchWebFileOnce's decision flow,
 * driven by pagescan's own helpers exactly as the real one is:
 * Range from the part size, the resume action from the answer,
 * and the finished-size check before success. The scripted
 * servers below are the three ways a real server answers.
 */
function makeAttempt(server, partPath, calls) {
  return async () => {
    let partSize = 0;
    try { partSize = fs.statSync(partPath).size; } catch (_) { /* fresh */ }
    const res = server(partSize, calls);
    calls.push({ partSize, status: res.status });
    const cr = PS.parseContentRange(res.contentRange);
    const rangeTotal = cr ? cr.total : 0;
    const action = PS.webFileResumeAction(partSize, res.status, rangeTotal, cr ? cr.start : undefined);
    if (res.status === 416) {
      if (action === 'done') return { size: partSize };
      fs.rmSync(partPath, { force: true });
      throw new Error('range refused');
    }
    if (action === 'mismatch') {
      fs.rmSync(partPath, { force: true });
      throw new Error('range mismatch');
    }
    const append = action === 'append';
    const bodyLen = res.contentLength || 0;
    const expected = append ? (rangeTotal || (bodyLen ? partSize + bodyLen : 0)) : bodyLen;
    fs.writeFileSync(partPath, res.body, { flag: append ? 'a' : 'w' });
    const received = (append ? partSize : 0) + res.body.length;
    if (expected > 0 && received !== expected) {
      throw new Error(`incomplete download: ${received} of ${expected} bytes arrived`);
    }
    return { size: received };
  };
}
const noSleep = () => Promise.resolve();
const FULL = Buffer.alloc(1000, (i) => i % 251);

test('P0 scan: a clean early close against a known total resumes, never completes', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-v61-'));
  const part = path.join(dir, 'f.bin.part');
  const calls = [];
  const server = (partSize) => {
    if (partSize === 0) {
      // promises 1000 bytes, closes cleanly after 400
      return { status: 200, contentLength: 1000, body: FULL.subarray(0, 400) };
    }
    return {
      status: 206, contentLength: 600,
      contentRange: `bytes ${partSize}-999/1000`, body: FULL.subarray(partSize),
    };
  };
  const r = await PS.runResumable(makeAttempt(server, part, calls), { sleep: noSleep });
  assert.equal(r.size, 1000);
  assert.equal(calls.length, 2, 'the truncated attempt must be resumed, not accepted');
  assert.deepEqual(fs.readFileSync(part), FULL);
});

test('P0 scan: a 200 answer to a Range request restarts the file cleanly', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-v61-'));
  const part = path.join(dir, 'f.bin.part');
  fs.writeFileSync(part, FULL.subarray(0, 400)); // a surviving partial
  const calls = [];
  const server = () => ({ status: 200, contentLength: 1000, body: FULL }); // range ignored
  const r = await PS.runResumable(makeAttempt(server, part, calls), { sleep: noSleep });
  assert.equal(r.size, 1000);
  const landed = fs.readFileSync(part);
  assert.equal(landed.length, 1000, 'the full body must not be appended onto the partial');
  assert.deepEqual(landed, FULL);
});

test('P0 scan: a 206 starting at the wrong offset is dropped, never appended', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-v61-'));
  const part = path.join(dir, 'f.bin.part');
  fs.writeFileSync(part, FULL.subarray(0, 400));
  const calls = [];
  const server = (partSize) => {
    if (partSize === 400) {
      // a shifted tail: starts at 200, not at the part's end
      return { status: 206, contentLength: 800, contentRange: 'bytes 200-999/1000', body: FULL.subarray(200) };
    }
    return { status: 200, contentLength: 1000, body: FULL };
  };
  const r = await PS.runResumable(makeAttempt(server, part, calls), { sleep: noSleep });
  assert.equal(r.size, 1000);
  assert.equal(calls.length, 2);
  assert.deepEqual(fs.readFileSync(part), FULL);
});

test('P0 scan: main.js fetchWebFileOnce carries the size check and the range parse', () => {
  const main = read('main.js');
  const at = main.indexOf('async function fetchWebFileOnce');
  assert.notEqual(at, -1);
  const body = main.slice(at, at + 9000);
  assert.match(body, /parseContentRange/, 'the Content-Range is parsed whole');
  assert.match(body, /incomplete download/, 'a short body against a known total throws');
  assert.match(body, /received < expected/, 'a short body against a known total throws (6.2.36: a longer decoded body is complete)');
  assert.match(body, /range mismatch/, 'a shifted tail is refused');
});

/* ================= P0: direct file landing checks ================== */

test('P0 files: a job with a promised size only lands at exactly that size', async () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-v61-'));
  const f = path.join(dir, 'app.apk');
  fs.writeFileSync(f, Buffer.alloc(400, 7));
  const short = await svc._verifyFile(f, { expectedSize: 1000 }, 'app.apk');
  assert.equal(short.ok, false);
  assert.match(short.message, /incomplete download/);
  fs.writeFileSync(f, Buffer.alloc(1000, 7));
  const exact = await svc._verifyFile(f, { expectedSize: 1000 }, 'app.apk');
  assert.equal(exact.ok, true);
  const unpromised = await svc._verifyFile(f, {}, 'app.apk');
  assert.equal(unpromised.ok, true, 'jobs without a promised size keep the old checks only');
});

/* ================= P0: yt-dlp output verification ================== */

function tmpFile(dir, name, size) {
  const p = path.join(dir, name);
  fs.writeFileSync(p, Buffer.alloc(size, 7));
  return p;
}

test('P0 yt: a truncated fresh download does not complete', async () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-v61-'));
  const dest = tmpFile(dir, 'v.mp4', 200 * 1024); // 200 KB of a 1 MiB report
  const verdict = await svc._verifyYtOutput({
    job: { kind: 'video' }, outDir: dir, lastDest: dest, mergedPath: '',
    alreadyPath: '', sawAlready: false,
    parts: [{ totalKb: 1024, downKb: 1024 }], partDests: [dest],
  });
  assert.equal(verdict.ok, false);
  assert.match(verdict.message, /incomplete download/);
});

test('P0 yt: a full-size fresh download completes', async () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-v61-'));
  const dest = tmpFile(dir, 'v.mp4', 1024 * 1024);
  const verdict = await svc._verifyYtOutput({
    job: { kind: 'video' }, outDir: dir, lastDest: dest, mergedPath: '',
    alreadyPath: '', sawAlready: false,
    parts: [{ totalKb: 1024, downKb: 1024 }], partDests: [dest],
  });
  assert.equal(verdict.ok, true);
});

test('P0 yt: a mangled destination path falls through to the folder scan (v6.1.3 fix)', async () => {
  // TikTok/SoundCloud 2026-12-02: yt-dlp.exe printed a non-ASCII
  // title in the console codepage, the parsed Destination path
  // carried U+FFFD, and the parts loop returned fatal before the
  // folder-scan fallback - while the real file sat on disk. The
  // verdict must find it by scanning the folder instead.
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-v61-'));
  const real = tmpFile(dir, 'Real Title [abc123].mp4', 1024 * 1024);
  const mangled = path.join(dir, 'Real Titl\uFFFD [abc123].mp4');
  const verdict = await svc._verifyYtOutput({
    job: { kind: 'video' }, outDir: dir, lastDest: mangled, mergedPath: '',
    alreadyPath: '', sawAlready: false,
    parts: [{ totalKb: 1024, downKb: 1024 }], partDests: [mangled],
  });
  assert.equal(verdict.ok, true, `expected ok, got: ${JSON.stringify(verdict)}`);
  assert.equal(verdict.file, real);
});

test('P0 yt: a missing output file does not complete', async () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-v61-'));
  const verdict = await svc._verifyYtOutput({
    job: { kind: 'video' }, outDir: dir, lastDest: path.join(dir, 'gone.mp4'), mergedPath: '',
    alreadyPath: '', sawAlready: false,
    parts: [{ totalKb: 1024, downKb: 1024 }], partDests: [path.join(dir, 'gone.mp4')],
  });
  assert.equal(verdict.ok, false);
});

test('P0 yt: a merged file missing its sound track does not complete', async () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  svc._probeMedia = async () => ({ streams: 1, duration: 600, hasVideo: true, hasAudio: false });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-v61-'));
  const merged = tmpFile(dir, 'v.mp4', 1000 * 1024);
  const verdict = await svc._verifyYtOutput({
    job: { kind: 'video', duration: 600 }, outDir: dir, lastDest: merged, mergedPath: merged,
    alreadyPath: '', sawAlready: false,
    parts: [{ totalKb: 900, downKb: 900 }, { totalKb: 100, downKb: 100 }],
    partDests: [path.join(dir, 'v.f137.mp4'), path.join(dir, 'v.f140.m4a')],
  });
  assert.equal(verdict.ok, false);
  assert.match(verdict.message, /sound track/);
});

test('P0 yt: a healthy merged file completes', async () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  svc._probeMedia = async () => ({ streams: 2, duration: 600, hasVideo: true, hasAudio: true });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-v61-'));
  const merged = tmpFile(dir, 'v.mp4', 1000 * 1024);
  const verdict = await svc._verifyYtOutput({
    job: { kind: 'video', duration: 600 }, outDir: dir, lastDest: merged, mergedPath: merged,
    alreadyPath: '', sawAlready: false,
    parts: [{ totalKb: 900, downKb: 900 }, { totalKb: 100, downKb: 100 }],
    partDests: [path.join(dir, 'v.f137.mp4'), path.join(dir, 'v.f140.m4a')],
  });
  assert.equal(verdict.ok, true);
});

test('P0 yt: a merge that produced almost nothing does not complete', async () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  svc._probeMedia = async () => ({ streams: 2, duration: 600, hasVideo: true, hasAudio: true });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-v61-'));
  const merged = tmpFile(dir, 'v.mp4', 40 * 1024); // 40 KB from 1000 KB of parts
  const verdict = await svc._verifyYtOutput({
    job: { kind: 'video', duration: 600 }, outDir: dir, lastDest: merged, mergedPath: merged,
    alreadyPath: '', sawAlready: false,
    parts: [{ totalKb: 900, downKb: 900 }, { totalKb: 100, downKb: 100 }],
    partDests: [path.join(dir, 'v.f137.mp4'), path.join(dir, 'v.f140.m4a')],
  });
  assert.equal(verdict.ok, false);
  assert.match(verdict.message, /incomplete download/);
});

test('P0 yt: a truncated file found on disk is rejected and removed', async () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  svc._probeMedia = async () => ({ streams: 2, duration: 60, hasVideo: true, hasAudio: true });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-v61-'));
  const found = tmpFile(dir, 'v.mp4', 900 * 1024);
  const verdict = await svc._verifyYtOutput({
    job: { kind: 'video', duration: 600 }, outDir: dir, lastDest: found, mergedPath: '',
    alreadyPath: found, sawAlready: true,
    parts: [{ totalKb: 1, downKb: 1 }], partDests: [found],
  });
  assert.equal(verdict.ok, false, 'a 60 s file is not the 600 s source, however big it is');
  assert.equal(fs.existsSync(found), false, 'the bad file is removed so the retry downloads fresh');
});

/* A fake yt-dlp end to end: exit 0 is no longer enough. */
const FAKE_YT = `#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const out = process.env.FAKE_OUT;
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, Buffer.alloc(parseInt(process.env.FAKE_SIZE || '0', 10), 7));
process.stdout.write('[download] Destination: ' + out + '\\n');
process.stdout.write('[download] 100% of    1.00MiB at    1.00MiB/s ETA 00:00\\n');
process.exit(0);
`;
const FAKE_TASKKILL = `#!/usr/bin/env node
const i = process.argv.indexOf('/PID');
const pid = i >= 0 ? parseInt(process.argv[i + 1], 10) : 0;
if (pid) { try { process.kill(pid, 'SIGKILL'); } catch (_) {} }
process.exit(0);
`;
let fakeVendor;
let oldPath;
// The fake-exe shim routes every shebang file through Git's sh, so a
// #!/usr/bin/env node fake would be parsed as shell. Install each
// fake as a sh wrapper that execs its Node body from a companion
// file - same behaviour, runnable on Windows and Linux alike.
function writeFakeExe(file, content) {
  const body = content.replace(/^#!.*\n/, '');
  const companion = file + '.fake.js';
  fs.writeFileSync(companion, body);
  const node = process.execPath.replace(/\\/g, '/');
  const script = '#!/bin/sh\n'
    + `exec '${node}' '${companion.replace(/\\/g, '/')}' "$@"\n`;
  fs.writeFileSync(file, script);
  fs.chmodSync(file, 0o755);
}
before(() => {
  fakeVendor = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-v61-vendor-'));
  fs.mkdirSync(path.join(fakeVendor, 'yt-dlp'), { recursive: true });
  writeFakeExe(path.join(fakeVendor, 'yt-dlp', 'yt-dlp.exe'), FAKE_YT);
  writeFakeExe(path.join(fakeVendor, 'taskkill'), FAKE_TASKKILL);
  oldPath = process.env.PATH;
  process.env.PATH = fakeVendor + path.delimiter + oldPath;
});
after(() => { process.env.PATH = oldPath; });

function runFakeDownload(size) {
  return new Promise((resolve, reject) => {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-v61-out-'));
    process.env.FAKE_OUT = path.join(outDir, 'v [x]', 'v.mp4');
    process.env.FAKE_SIZE = String(size);
    const svc = new YtdlpService(fakeVendor);
    const events = [];
    const timer = setTimeout(() => reject(new Error('download never settled')), 15000);
    svc.on('event', (e) => {
      events.push(e.type);
      if (e.type === 'done' || e.type === 'error') {
        clearTimeout(timer);
        resolve({ events, message: e.message || '' });
      }
    });
    svc.download({
      kind: 'video', url: 'https://www.youtube.com/watch?v=x', formatId: 'best',
      subsMode: 'separate', thumbMode: 'separate', outDir,
    }, '');
  });
}

test('P0 yt e2e: exit 0 with a truncated file on disk is an error, not a completion', async () => {
  const r = await runFakeDownload(200 * 1024); // reports 1 MiB, leaves 200 KB
  assert.ok(!r.events.includes('done'), `must not complete: ${r.events.join(',')}`);
  assert.ok(r.events.includes('error'));
  assert.match(r.message, /incomplete download/);
});

test('P0 yt e2e: exit 0 with the full file on disk completes', async () => {
  const r = await runFakeDownload(1024 * 1024);
  assert.ok(r.events.includes('done'), `must complete: ${r.events.join(',')}`);
});

/* ================= P1: the scan's remaining miss classes =========== */

test('P1 scan: pluginfile variants with unlisted extensions are files', () => {
  assert.equal(PS.scanKindOf('https://x.example/tokenpluginfile.php/abc/1/mod_folder/content/0/cap.pcap'), 'file');
  assert.equal(PS.scanKindOf('https://x.example/webservice/pluginfile.php/1/mod_folder/content/0/cap.pcap'), 'file');
  assert.equal(PS.scanKindOf('https://x.example/pluginfile.php/1/mod_folder/content/0/cap.pcap'), 'file');
  assert.equal(PS.scanKindOf('https://x.example/pluginfile.php/1/mod_folder/content/0/lec.mp4'), 'video',
    'a known media extension keeps its proper kind on a pluginfile route');
});

test('P1 scan: follow links cross hosts, and the cap is 80', () => {
  const page = 'https://training.example.edu/course/view.php?id=2';
  const html = '<a href="https://lms.example.edu/mod/resource/view.php?id=201">Cross</a>'
    + '<a href="https://training.example.edu/mod/resource/view.php?id=202">Same</a>'
    + '<a href="https://training.example.edu/mod/quiz/view.php?id=9">Quiz</a>';
  const links = PS.parseFollowLinks(html, page);
  assert.equal(links.length, 2, 'the cross-host activity is followed; the quiz is not an activity with files');
  assert.ok(links.some((l) => l.url.includes('lms.example.edu')));
  let many = '';
  for (let i = 0; i < 90; i++) many += `<a href="https://training.example.edu/mod/resource/view.php?id=${1000 + i}">R${i}</a>`;
  assert.equal(PS.parseFollowLinks(many, page).length, 80);
});

test('P1 scan: a 22-file course page mixing every miss class scans to 22', () => {
  const T = 'https://training.example.edu';
  const PF = `${T}/pluginfile.php/77/mod_folder/content/0/`;
  const a = (href, text) => `<a href="${href}">${text}</a>`;
  const base = [
    a(PF + 'a.pdf', 'a.pdf'), a(PF + 'b.zip', 'b.zip'), a(PF + 'c.mp4', 'c.mp4'),
    a(PF + 'd.mp3', 'd.mp3'), a(PF + 'e.png', 'e.png'), a(PF + 'f.docx', 'f.docx'),
    a(PF + 'g.txt', 'g.txt'), a(PF + 'h.pptx', 'h.pptx'),
    a(PF + 'week1/Lab.pdf', 'Lab.pdf'), // same display name, twice:
    a(PF + 'week2/Lab.pdf', 'Lab.pdf'), // dedupe is by address, never by name
    a(PF + 'guide.pdf?forcedownload=1', 'guide.pdf'),
    a(`${T}/tokenpluginfile.php/xyz/77/mod_folder/content/0/cap.pcap`, 'cap.pcap'),
    a(`${T}/webservice/pluginfile.php/77/mod_folder/content/0/ws.zip`, 'ws.zip'),
    a(PF + 'README', 'README'),
    a(PF + 'bundle.tar.gz', 'bundle.tar.gz'),
  ];
  const follows = [
    a('https://lms.example.edu/mod/resource/view.php?id=201', 'Cross host pack'),
    a(`${T}/mod/resource/view.php?id=202`, 'Lecture'),
    a(`${T}/mod/resource/view.php?id=203`, 'Script pack'),
    a(`${T}/mod/folder/view.php?id=204`, 'Folder'),
    a(`${T}/mod/page/view.php?id=205`, 'Page'),
    a(`${T}/mod/assign/view.php?id=206`, 'Task'),
  ];
  const html = `<html><head><title>Course</title></head><body>${base.join('')}${follows.join('')}</body></html>`;
  const pageUrl = `${T}/course/view.php?id=2`;
  const parsed = PS.parsePageFiles(html, pageUrl);
  assert.equal(parsed.items.length, 15, `base page: ${parsed.items.map((i) => i.name).join(', ')}`);
  const links = PS.parseFollowLinks(html, pageUrl);
  assert.equal(links.length, 6);
  const byId = (id) => links.find((l) => l.url.includes(`id=${id}`));
  const followResults = [
    { linkUrl: byId(201).url, linkText: byId(201).text, finalUrl: 'https://lms.example.edu/pluginfile.php/9/mod_resource/content/0/pack.zip', isHtml: false, html: '' },
    { linkUrl: byId(202).url, linkText: byId(202).text, finalUrl: byId(202).url, isHtml: true, html: a(PF + 'lecture.mp4', 'lecture.mp4') },
    // a resource whose page hides its file behind script: no
    // parseable file at all - the resource itself is the item
    { linkUrl: byId(203).url, linkText: byId(203).text, finalUrl: byId(203).url, isHtml: true, html: '<html><body><p>Your file is being prepared.</p><button>Download</button></body></html>' },
    { linkUrl: byId(204).url, linkText: byId(204).text, finalUrl: byId(204).url, isHtml: true, html: a(PF + 'x.pdf', 'x.pdf') + a(PF + 'y.pdf', 'y.pdf') },
    { linkUrl: byId(205).url, linkText: byId(205).text, finalUrl: byId(205).url, isHtml: true, html: a(PF + 'notes.pdf', 'notes.pdf') },
    { linkUrl: byId(206).url, linkText: byId(206).text, finalUrl: byId(206).url, isHtml: true, html: a(PF + 'task.pdf', 'task.pdf') },
  ];
  const items = PS.mergeFollowItems(parsed.items, followResults);
  assert.equal(items.length, 22, `expected 22, got ${items.length}: ${items.map((i) => i.name).join(', ')}`);
  assert.equal(items.filter((i) => i.name === 'Lab.pdf').length, 2, 'both same-name files are listed');
  const fallback = items.find((i) => i.url.includes('id=203'));
  assert.ok(fallback, 'the script-hidden resource still joins the list');
  assert.equal(fallback.name, 'Script pack', 'and it carries its activity name, not view.php');
  // a second identical scan (the other route) must not double the list
  assert.equal(PS.mergeFollowItems(items, followResults).length, 22);
});

/* ================= P2: Iranian hosts, direct-first ================= */

const policy = (u) => R.policyForUrl(u, Prov.detect, (x) => SD.routeForUrl(x));

test('P2 routes: Iranian hosts are direct-first', () => {
  assert.equal(policy('https://telewebion.ir/live'), 'direct-first');
  assert.equal(policy('https://sub.example.ir/file.zip'), 'direct-first');
  assert.equal(policy('https://www.aparat.com/v/xyz'), 'direct-first', 'Aparat: the catalogue Iranian service on a .com domain');
  assert.equal(R.isIranianHost('https://www.aparat.com/v/x'), true);
  assert.equal(R.isIranianHost('https://divar.ir/v/x'), true);
  assert.equal(R.isIranianHost('https://example.com/ir/page'), false, 'a path mention is not an Iranian host');
  assert.equal(R.isIranianHost('https://ir.example.com/'), false);
  assert.equal(R.isIranianHost('https://training.ravinacademy.com/course/'), false);
});

test('P2 routes: direct-first survives every connection mode', () => {
  for (const mode of ['auto', 'direct', 'tunnel', 'nonsense']) {
    assert.equal(R.effectivePolicy(mode, 'direct-first'), 'direct-first', `mode ${mode}`);
    assert.equal(R.effectivePolicy(mode, policy('https://telewebion.ir/live')), 'direct-first', `mode ${mode} end to end`);
  }
  // the other policies keep their v6 mode semantics
  assert.equal(R.effectivePolicy('tunnel', 'direct'), 'tunnel');
  assert.equal(R.effectivePolicy('direct', 'tunnel'), 'direct');
  assert.equal(R.effectivePolicy('auto', 'tunnel'), 'tunnel');
  assert.equal(R.routeArg('direct-first', 'socks5h://127.0.0.1:1080'), 'direct-first');
  assert.equal(R.routeArg('direct-first', ''), 'direct-first');
});

test('P2 routes: main and renderer carry the direct-first fallback', () => {
  const main = read('main.js');
  assert.match(main, /directFirstAttempts/, 'extraction calls try direct, then the tunnel');
  assert.match(main, /proxy === 'direct-first'/, 'the token is understood in the main process');
  const app = read('renderer/app.js');
  assert.match(app, /routePolicy === 'direct-first'/, 'a failed direct download flips to the tunnel once');
  assert.match(app, /forceTunnel/, 'the flip is a real route change in the pump');
});

test('P2 session: a route pinned direct / direct-first never rides the web session', () => {
  // The web session's proxy is global and follows the tunnel, so
  // marking a pinned file job viaSession would re-route it onto
  // the tunnel - and the session's uncapped retry would never
  // hand it to the direct engines (the v6.1.0 live check caught
  // an Iranian-host file sitting at 0% this way). The download
  // handler must hold the session mark back for pinned routes;
  // scan picks keep the session through fromScan in the engine.
  const main = read('main.js');
  assert.match(main, /proxy !== 'direct' && proxy !== 'direct-first'\) job\.viaSession = true/,
    'the session mark skips pinned routes');
});

/* ================= P3: per-platform folders ======================== */

test('P3 folders: explicit beats platform beats general', () => {
  assert.equal(FL.pickDownloadDir('D:/explicit', 'D:/platform', 'D:/general'), 'D:/explicit');
  assert.equal(FL.pickDownloadDir('', 'D:/platform', 'D:/general'), 'D:/platform');
  assert.equal(FL.pickDownloadDir('', '', 'D:/general'), 'D:/general');
  assert.equal(FL.pickDownloadDir(null, undefined, ''), '');
});

test('P3 folders: the queue, the platform page and Play sizes are wired', () => {
  const app = read('renderer/app.js');
  assert.match(app, /FL\.pickDownloadDir\(input\.outDir/, 'enqueue resolves through the shared rule');
  assert.match(app, /platformDirs/, 'the per-platform map lives in the renderer state');
  assert.match(app, /settingSet\('platformDirs'/, 'and persists through the settings store');
  // Round 7, item 12: one app, one queue row - the base APK, its
  // splits and any OBB ride one 'play-bundle' job whose parts[]
  // each carry their size promise, instead of one job per file.
  assert.match(app, /kind: 'play-bundle'/, 'Play files ride one bundle job');
  assert.match(app, /parts: files\.map\(\(f\) => \(\{\s*url: f\.url, name: f\.name, size: f\.size \|\| 0,/,
    'each bundle part carries its promised size');
  assert.match(app, /\.\.\.\(Array\.isArray\(input\.parts\) \? \{ parts: input\.parts \} : \{\}\)/,
    'enqueue carries the parts through to the job');
  assert.match(read('src/yt.js'), /expectedSize: part\.size \|\| 0/,
    'the engine holds every part to its own size on landing');
  assert.match(app, /duration: info\.duration/, 'media jobs carry the source duration into the job');
  const html = read('renderer/index.html');
  assert.match(html, /id="pf-dir-row"/, 'the platform page carries the folder row');
  assert.match(html, /id="pf-dir-pick"/);
  assert.match(html, /id="pf-dir-reset"/);
});

/* ================= P4: simultaneous downloads ====================== */

test('P4 concurrency: the Automatic pick follows the solo speed', () => {
  assert.equal(Q.autoConcurrencyForSpeed(0), 3, 'no sample yet: the long-standing default');
  assert.equal(Q.autoConcurrencyForSpeed(12000), 2);
  assert.equal(Q.autoConcurrencyForSpeed(6000), 2);
  assert.equal(Q.autoConcurrencyForSpeed(5999), 3);
  assert.equal(Q.autoConcurrencyForSpeed(1500), 3);
  assert.equal(Q.autoConcurrencyForSpeed(1499), 4);
  assert.equal(Q.autoConcurrencyForSpeed(400), 4);
  assert.equal(Q.autoConcurrencyForSpeed(399), 5);
  assert.equal(Q.autoConcurrencyForSpeed(1), 5);
});

test('P4 concurrency: the control exists and the queue honours it live', () => {
  const html = read('renderer/index.html');
  assert.match(html, /id="s-conc"/, 'the Settings control exists');
  assert.match(html, /id="s-conc-now"/, 'with the line naming the Automatic pick');
  const app = read('renderer/app.js');
  assert.match(app, /effectiveConcurrency\(\)/, 'the pump reads the effective number');
  assert.match(app, /settingSet\('concurrencyMode'/, 'the choice persists');
  assert.match(app, /noteSoloSpeed/, 'solo speeds are sampled for the Automatic pick');
});

/* ================= P5: the platform page, simplified =============== */

test('P5 platform page: one way to do each thing', () => {
  const html = read('renderer/index.html');
  assert.doesNotMatch(html, /id="pf-search"/, 'the scroll-to-search button is gone');
  assert.doesNotMatch(html, /id="pf-list"/, 'the second fetch path button is gone');
  assert.doesNotMatch(html, /pf-actions/, 'the actions row is gone');
  assert.doesNotMatch(html, /id="pf-listing"/, 'the in-page listing mount is gone');
  const app = read('renderer/app.js');
  assert.doesNotMatch(app, /loadListing\s*\(/, 'the dead second fetch path is removed');
  assert.doesNotMatch(app, /#pf-search'\]/, 'no wiring reaches for the removed buttons');
  // what remains, in order: header, paste box, folder row,
  // login row, search (YouTube) - round 7, item 5 moved the
  // search below the paste box (results used to render between
  // the search box and the link box), and item 22 put the login
  // row between the folder row and the search.
  const head = html.indexOf('id="pf-head"');
  const paste = html.indexOf('id="pf-url"');
  const dir = html.indexOf('id="pf-dir-row"');
  const login = html.indexOf('id="pf-login-row"');
  const search = html.indexOf('id="pf-search-section"');
  assert.ok(head > -1 && paste > head && dir > paste && login > dir && search > login,
    'the platform page reads top to bottom: name, paste, folder, sign-in, search');
});

/* ============ P6: program installers and archives (owner) ==========
 * Owner addition, 2026-11-25: a page offering a program installer
 * (.exe) or an archive (.rar) must list them in a scan and download
 * them like any other file. The classification already lived in
 * files.js FILE_EXTS (exe/msi/rar sit beside zip/7z); these tests
 * pin the whole chain - page scan, direct paste, and a byte-exact
 * landing under the P0 size verification - so the behaviour cannot
 * silently fall out again. */

test('P6 files: installer and archive extensions classify as files', () => {
  for (const u of [
    'https://example.com/get/Setup.exe',
    'https://example.com/get/drivers.rar',
    'https://example.com/get/tool.msi',
    'https://example.com/get/pack.zip',
    'https://example.com/get/pack.7z',
  ]) {
    assert.equal(FL.classifyFileUrl(u), 'file', `paste flow: ${u}`);
    assert.equal(PS.scanKindOf(u), 'file', `scan flow: ${u}`);
  }
});

test('P6 scan: a page offering one .exe and one .rar lists exactly those two', () => {
  const page = 'https://example.com/download/';
  const html = '<html><head><title>Get the program</title></head><body>'
    + '<a href="/download/">Home</a>'
    + '<a href="Setup.exe">Download the program</a>'
    + '<a href="extras.rar">Extra files pack</a>'
    + '<a href="/about">About</a>'
    + '</body></html>';
  const r = PS.parsePageFiles(html, page);
  assert.equal(r.items.length, 2, `expected exactly the two files, got: ${r.items.map((i) => i.name).join(', ')}`);
  assert.deepEqual(
    r.items.map((i) => [i.name, i.kind]).sort(),
    [['Setup.exe', 'file'], ['extras.rar', 'file']],
  );
});

const EXE_BODY = Buffer.alloc(4096, (i) => (i * 7) % 253);
const RAR_BODY = Buffer.alloc(3000, (i) => (i * 13) % 251);

test('P6 download: the .exe fixture lands byte-exact under the size check', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-v61-'));
  const part = path.join(dir, 'Setup.exe.part');
  const calls = [];
  const server = () => ({ status: 200, contentLength: EXE_BODY.length, body: EXE_BODY });
  const r = await PS.runResumable(makeAttempt(server, part, calls), { sleep: noSleep });
  assert.equal(r.size, EXE_BODY.length);
  assert.deepEqual(fs.readFileSync(part), EXE_BODY);
});

/* ============ P7: a folder per platform / site (owner) =============
 * Owner addition #2, 2026-11-25: every platform download lands
 * in a subfolder named after the platform, and every download
 * belonging to a known site in a subfolder named after the
 * site, inside whichever base folder applies - the global one
 * or the platform's own (P3). A bare link keeps the base. */

test('P7 folders: the platform subfolder composes under both bases', () => {
  assert.equal(FL.composeJobDir('D:\\Downloads', 'YouTube', ''), 'D:\\Downloads\\YouTube',
    'under the global folder');
  assert.equal(FL.composeJobDir('E:\\MyTube', 'YouTube', ''), 'E:\\MyTube\\YouTube',
    'under the platform custom (P3) folder');
  assert.equal(FL.composeJobDir('D:\\Downloads\\', 'Instagram', ''), 'D:\\Downloads\\Instagram',
    'a trailing separator on the base does not double');
  assert.equal(FL.composeJobDir('D:\\Downloads', '', ''), 'D:\\Downloads',
    'a bare link keeps the base folder itself');
  assert.equal(FL.composeJobDir('D:\\Downloads', 'GitHub', 'Release assets'),
    'D:\\Downloads\\GitHub\\Release assets', 'a caller tail nests inside the owner folder');
  assert.equal(FL.composeJobDir('D:\\Downloads', 'example.com:8971', ''),
    'D:\\Downloads\\example.com_8971', 'a host owner name is made Windows-legal (the port colon goes)');
});

test('P7 folders: enqueue composes, and the callers pass their parts', () => {
  const app = read('renderer/app.js');
  assert.match(app, /FL\.composeJobDir\(/, 'enqueue composes the landing folder');
  assert.match(app, /jobOwnerName\(input, url, platformKey\)/, 'through the owner-name rule');
  assert.match(app, /youtube: 'YouTube', instagram: 'Instagram', tiktok: 'TikTok'/,
    'the brand names are the folder names');
  assert.match(app, /pinterest: 'Pinterest', x: 'X', play: 'Google Play'/);
  assert.match(app, /ownerName, \.\.\.\(dir \? \{ subDir: dir \} : \{\}\)/,
    'scan picks carry the scanned site as owner and the page folder as tail');
  assert.match(app, /subDir: dir, fileName: baseName/, 'Instagram picks nest their uploader folder');
  assert.match(app, /\{ subDir: folder \}/, 'Play packages nest their package folder');
});

test('P7 download: a file lands byte-exact in the composed platform folder', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-v61-'));
  const dir = FL.composeJobDir(path.join(root, 'base'), 'YouTube', '');
  fs.mkdirSync(dir, { recursive: true });
  const part = path.join(dir, 'clip.bin.part');
  const calls = [];
  const server = (partSize) => {
    if (partSize === 0) {
      return { status: 200, contentLength: 1000, body: FULL.subarray(0, 400) };
    }
    return {
      status: 206, contentLength: 600,
      contentRange: `bytes ${partSize}-999/1000`, body: FULL.subarray(partSize),
    };
  };
  const r = await PS.runResumable(makeAttempt(server, part, calls), { sleep: noSleep });
  assert.equal(r.size, 1000);
  assert.deepEqual(fs.readFileSync(part), FULL, 'byte-exact under the P0 size check, in the subfolder');
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  const verdict = await svc._verifyFile(part, { expectedSize: 1000 }, 'clip.bin');
  assert.equal(verdict.ok, true);
});

test('P6 download: the .rar fixture, cut once, resumes and lands byte-exact', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-v61-'));
  const part = path.join(dir, 'extras.rar.part');
  const calls = [];
  const server = (partSize) => {
    if (partSize === 0) {
      // promises the whole archive, closes cleanly after 1200 bytes
      return { status: 200, contentLength: RAR_BODY.length, body: RAR_BODY.subarray(0, 1200) };
    }
    return {
      status: 206, contentLength: RAR_BODY.length - partSize,
      contentRange: `bytes ${partSize}-${RAR_BODY.length - 1}/${RAR_BODY.length}`,
      body: RAR_BODY.subarray(partSize),
    };
  };
  const r = await PS.runResumable(makeAttempt(server, part, calls), { sleep: noSleep });
  assert.equal(r.size, RAR_BODY.length);
  assert.equal(calls.length, 2, 'the cut archive resumed instead of completing short');
  assert.deepEqual(fs.readFileSync(part), RAR_BODY);
});

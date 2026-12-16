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
  // The session branch ahead of legacyDownload grew live progress
  // (6.2.31), pushing the aria lookup past the old 12000-char
  // window; the sibling session test already reads 30000.
  const body = src.slice(fnAt, fnAt + 30000);
  const socksAt = body.indexOf("if (proxy && /^socks/i.test(proxy))");
  assert.notEqual(socksAt, -1, 'a SOCKS-route branch must exist');
  assert.ok(body.indexOf('const aria = this.aria2Path();') > socksAt,
    'the SOCKS branch must precede the aria2 branch (aria2 cannot carry SOCKS)');
  assert.match(body, /socks5h:\/\//, 'curl must resolve DNS through the tunnel (socks5h)');
  assert.match(body, /_verifyFile\(part, job, name\)/, 'the curl path must verify the landed file (HTML sniff + digest) before renaming');
});

test('site files ride the web session first, before every plain downloader (v4.9/v4.10)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'yt.js'), 'utf8');
  const fnAt = src.indexOf('_downloadFile(job, proxy) {');
  const body = src.slice(fnAt, fnAt + 30000);
  const scanAt = body.indexOf('const useSession');
  assert.notEqual(scanAt, -1, 'a session-eligibility rule must exist');
  assert.match(body, /\(job\.fromScan \|\| job\.viaSession\)/,
    'scan picks AND plain site files are session-eligible');
  assert.match(body, /!job\.headers/, 'jobs carrying API headers skip the session');
  assert.ok(body.indexOf("if (proxy && /^socks/i.test(proxy))") > scanAt,
    'the session branch must precede the curl/aria2/node downloaders');
  assert.match(body, /legacyDownload\(\);\s*\n\s*return;/,
    'a session network failure falls back to the plain downloaders');
  assert.match(body, /if \(!useSession\) legacyDownload\(\);/,
    'non-session jobs run the plain downloaders directly');
});

test('web session download: success lands the file; network failure falls back (v4.10)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-webdl-'));
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7, 7, 7]);
  const run = (svc, job) => new Promise((resolve) => {
    const events = [];
    svc.on('event', (e) => {
      events.push(e);
      if (e.type === 'done' || e.type === 'error') resolve(events);
    });
    svc.download(job, '');
  });

  // Session success: the hook writes the file, the job completes
  // through the session branch and the file is renamed into place.
  let calls = 0;
  const okSvc = new YtdlpService('/nonexistent-vendor-dir', {
    fetchViaSession: async (url, part, { onProgress }) => {
      calls++;
      fs.writeFileSync(part, png);
      if (onProgress) onProgress(png.length, png.length);
      return { size: png.length };
    },
  });
  const okEvents = await run(okSvc, {
    kind: 'file', url: 'https://site.example/pic.png', fileName: 'pic.png',
    viaSession: true, outDir: dir,
  });
  assert.equal(calls, 1);
  assert.equal(okEvents[okEvents.length - 1].type, 'done');
  assert.ok(fs.existsSync(path.join(dir, 'pic.png')), 'the landed file was renamed into place');

  // Session network failure: the plain downloaders get their turn
  // (here the Node fallback against an unroutable address), so the
  // terminal error is the fallback's, not the session's.
  const failSvc = new YtdlpService('/nonexistent-vendor-dir', {
    fetchViaSession: async () => { throw new Error('session boom'); },
  });
  const failEvents = await run(failSvc, {
    kind: 'file', url: 'https://127.0.0.1:9/x.png', fileName: 'x.png',
    viaSession: true, outDir: dir,
  });
  const last = failEvents[failEvents.length - 1];
  assert.equal(last.type, 'error');
  assert.ok(!/session boom/.test(last.message || ''),
    'the fallback ran after the session failure');
  assert.ok(failEvents.some((e) => e.type === 'log' && /plain downloaders/.test(e.message || '')),
    'the fallback was announced in the job log');

  // A job carrying API headers never touches the session.
  let headerCalls = 0;
  const hdrSvc = new YtdlpService('/nonexistent-vendor-dir', {
    fetchViaSession: async () => { headerCalls++; throw new Error('must not run'); },
  });
  const hdrEvents = await run(hdrSvc, {
    kind: 'file', url: 'https://127.0.0.1:9/y.png', fileName: 'y.png',
    viaSession: true, headers: { Authorization: 'Bearer t' }, outDir: dir,
  });
  assert.equal(headerCalls, 0, 'header jobs skip the web session');
  assert.equal(hdrEvents[hdrEvents.length - 1].type, 'error');
});

test('the clipboard link catcher is gone entirely (v4.10, owner order)', () => {
  const root = path.join(__dirname, '..');
  const main = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
  const preload = fs.readFileSync(path.join(root, 'preload.js'), 'utf8');
  const html = fs.readFileSync(path.join(root, 'renderer', 'index.html'), 'utf8');
  const i18n = fs.readFileSync(path.join(root, 'src', 'i18n.js'), 'utf8');
  assert.ok(!/clipboard\.readText/.test(main), 'the main process never reads the clipboard');
  assert.ok(!/'clipboard:link'/.test(main + preload), 'no clipboard IPC remains');
  assert.ok(!/onClipboardLink/.test(preload), 'no clipboard bridge remains');
  assert.ok(!/s-clipwatch/.test(html), 'the Settings toggle is gone');
  assert.ok(!/clipWatch|clipFound/.test(i18n), 'the catcher strings are gone in every language');
});

test('scan jobs get the web session cookies and site files the session flag (v4.10, main)', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(main, /job\.fromScan && !job\.cookiesFile/, 'scan jobs resolve a cookies file');
  assert.match(main, /scanCookiesFile\(job\.url\)/, 'the pagescan session exports cookies scoped to the job host');
  assert.match(main, /job\.kind === 'file' && !job\.headers\s*&& proxy !== 'direct' && proxy !== 'direct-first'\) job\.viaSession = true/,
    'headerless file jobs are flagged for the web session - unless their route is pinned direct / direct-first (v6.1.0: a pinned job must not be re-routed through the tunnel-following session)');
  assert.match(main, /fetchWebFileOnce/, 'the session fetch has a hardened single attempt');
  assert.match(main, /armWatchdog/, 'the session fetch has a stall watchdog');
});

test('HTML sniff: a web page wearing a file name is rejected, real files pass (v4.9)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-sniff-'));
  const html = path.join(dir, 'page.bin');
  fs.writeFileSync(html, '<!DOCTYPE html><html lang="en"><head><title>x</title>');
  const png = path.join(dir, 'img.bin');
  fs.writeFileSync(png, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]));
  assert.equal(plain._sniffHtmlPage(html, 'photo.jpg'), true);
  assert.equal(plain._sniffHtmlPage(html, 'page.html'), false, 'a real .html download is exempt');
  assert.equal(plain._sniffHtmlPage(png, 'photo.png'), false);
  const bad = await plain._verifyFile(html, {}, 'photo.jpg');
  assert.equal(bad.ok, false);
  const good = await plain._verifyFile(png, {}, 'photo.png');
  assert.equal(good.ok, true);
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
  assert.ok(i > 0 && args[i + 1] === '16'); // v6.0.0: raised from 12
  assert.ok(args.includes('--proxy'));
});

test('download args: direct native fallback (aria2c missing) -> concurrent fragments', () => {
  const args = plain._downloadArgs(JOB, '', false, null);
  assert.ok(!args.includes('--external-downloader'));
  assert.equal(args[args.indexOf('--concurrent-fragments') + 1], '16'); // v6.0.0: raised from 12
  // format selection still pins mp4+m4a, now behind a filesize>0
  // guard so a sizeless placeholder format never wins; thumbnail
  // behaviour unchanged
  assert.ok(args.includes(
    'bestvideo[ext=mp4][filesize>0]+bestaudio[ext=m4a]'
    + '/bestvideo[filesize>0]+bestaudio[ext=m4a]'
    + '/bestvideo[ext=mp4]+bestaudio[ext=m4a]/best'));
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

test('download args: Reddit manifest picks video+audio, capped at the chosen height (round 8)', () => {
  const mpd = 'https://v.redd.it/61j51qvwkgwc1/DASHPlaylist.mpd';
  const job = {
    ...JOB, url: 'https://v.redd.it/61j51qvwkgwc1', title: 'Reddit video 61j51qvwkgwc1',
    formatId: 'reddit-mpd-478', directMap: { 1276: mpd, 478: mpd, 390: mpd }, directManifest: true,
  };
  assert.equal(plain._directUrlFor(job), mpd);
  const args = plain._downloadArgs(job, '', false, mpd);
  assert.ok(args.includes('bestvideo[height<=478]+bestaudio/best'));
  assert.ok(!args.includes('bestvideo[ext=mp4]+bestaudio[ext=m4a]/best'));
  // 'best' takes the manifest as-is with the uncapped selector.
  const best = plain._downloadArgs({ ...job, formatId: 'best' }, '', false, mpd);
  assert.ok(best.includes('bestvideo+bestaudio/best'));
  // A playlist cap (maxHeight) applies to the manifest too.
  const capped = plain._downloadArgs({ ...job, formatId: 'best', maxHeight: 480 }, '', false, mpd);
  assert.ok(capped.includes('bestvideo[height<=480]+bestaudio/best'));
  // The title/id pinning uses the Reddit video id, never '[aparat]'.
  const i = args.indexOf('--replace-in-metadata');
  assert.deepEqual(args.slice(i, i + 8), [
    '--replace-in-metadata', 'title', '^.*$', 'Reddit video 61j51qvwkgwc1',
    '--replace-in-metadata', 'id', '^.*$', '61j51qvwkgwc1',
  ]);
});

test('download args: a playlist quality cap applies to direct-URL jobs (round 8)', () => {
  const job = {
    ...JOB, formatId: 'best', maxHeight: 360,
    directMap: { 720: 'https://cdn.example/v-720.mp4', 360: 'https://cdn.example/v-360.mp4', 144: 'https://cdn.example/v-144.mp4' },
  };
  assert.equal(plain._directUrlFor(job), 'https://cdn.example/v-360.mp4');
  assert.equal(plain._directUrlFor({ ...job, maxHeight: 100 }), 'https://cdn.example/v-720.mp4');
  assert.equal(plain._directUrlFor({ ...job, maxHeight: 0 }), 'https://cdn.example/v-720.mp4');
});

test('the fromScan flag survives every hand-off to the engine (v4.9)', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8');
  assert.match(app, /fromScan: true/, 'the scan card flags its picks');
  assert.match(app, /fromScan: !!input\.fromScan/, 'enqueue keeps the flag on the job');
  assert.match(app, /fromScan: j\.fromScan \|\| undefined/, 'the pump payload carries the flag across IPC');
});

test('the webLogin flag survives every hand-off to the engine (round 25, V-1 blocker)', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8');
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const A = require('../src/accounts');
  // The flag is born in accounts: a stored weblogin resolves to
  // { webLogin: <platform> } for every yt-dlp platform.
  for (const id of ['youtube', 'tiktok', 'x', 'pinterest', 'reddit', 'vimeo']) {
    assert.deepEqual(A.resolveForPlatform({ [id]: { mode: 'weblogin' } }, id), { webLogin: id }, id);
  }
  // enqueue() merges it onto the job through jobOptions.
  assert.match(app, /\.\.\.jobOptions\(input\)/, 'enqueue keeps the flag on the job');
  // The pump is the only download send site: it must carry the
  // flag across IPC, next to the other session fields - before
  // this fix it dropped it, so every weblogin download ran
  // anonymously and Vimeo (login mandatory) died on 'The web
  // client only works when logged-in'.
  assert.match(app, /webLogin: j\.webLogin \|\| undefined/, 'the pump payload carries the flag across IPC');
  // Main turns the flag into the derived cookies file before the
  // engine (and its bot-wall rotation guard) ever sees the job.
  assert.match(main, /if \(job && job\.webLogin\)/, 'the download handler translates the flag');
  assert.match(main, /wlRefreshFile\(String\(job\.webLogin\)\)/, 'the flag resolves to the derived cookies file');
  // V-1 note: a detail page whose fetch rode the scan session
  // must download on that session too - base() flags it, enqueue
  // keeps it, the pump already forwarded it.
  assert.match(app, /detailScanHosts\.has\(scanHostOf\(sourceUrl\)\) \? \{ fromScan: true \} : \{\}/,
    'the detail page flags a scan-session download');
});

test('the directMap survives every hand-off to the engine (v6.1.1 fix)', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8');
  // Both callers attach the resolved map: the detail page (base())
  // and the scan page - they share enqueue(), so one carry-through
  // covers both paths.
  assert.match(app, /\.\.\.\(info\.directMap \? \{ directMap: info\.directMap \} : \{\}\)/,
    'the callers attach the resolved map');
  assert.match(app, /\.\.\.\(input\.directMap \? \{ directMap: input\.directMap \} : \{\}\)/,
    'enqueue keeps the map on the job');
  assert.match(app, /directMap: j\.directMap \|\| undefined/,
    'the pump payload carries the map across IPC');
});

test('the yt:download handler resolves the Aparat directMap when the job lacks it (v6.1.3 fix)', () => {
  // Aparat 2026-12-02: a job that reaches the main process without
  // the resolved map fell back to yt-dlp's broken Aparat extractor
  // ("Unable to extract og:title"). The handler must resolve the
  // ladder from Aparat's own API at the IPC boundary, before the
  // engine ever sees the job.
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(main, /require\('\.\/src\/aparat'\)/, 'main requires the Aparat resolver');
  assert.match(main, /aparat\.isAparatUrl\(job\.url\)/, 'the download handler checks for Aparat URLs');
  assert.match(main, /job\.directMap = info\.directMap/, 'the handler attaches the resolved map');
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

test('web session download: a failed rename reports an error, never done (v5.0)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-rename-'));
  // The rename itself is forced to fail (v5.0.3: an occupied name
  // no longer reaches the rename at all - the landing-name picker
  // sidesteps it - so the failure is injected at the fs call).
  const realRename = fs.renameSync;
  fs.renameSync = () => { throw new Error('EPERM: operation not permitted'); };
  process.on('exit', () => { fs.renameSync = realRename; });
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7, 7, 7]);
  const svc = new YtdlpService('/nonexistent-vendor-dir', {
    fetchViaSession: async (url, part) => {
      fs.writeFileSync(part, png);
      return { size: png.length };
    },
  });
  const events = await new Promise((resolve) => {
    const list = [];
    svc.on('event', (e) => {
      list.push(e);
      if (e.type === 'done' || e.type === 'error') resolve(list);
    });
    svc.download({
      kind: 'file', url: 'https://site.example/pic.png', fileName: 'pic.png',
      viaSession: true, outDir: dir,
    }, '');
  });
  fs.renameSync = realRename;
  const last = events[events.length - 1];
  assert.equal(last.type, 'error', 'a failed rename is an error, not a silent done');
  assert.match(last.message || '', /^rename-failed/, 'the renderer maps this token to a plain-language hint');
  assert.ok(fs.existsSync(path.join(dir, 'pic.png.part')),
    'the finished file stays on disk as .part for manual recovery');
});

test('legacy file engines carry time caps (v5.0)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'yt.js'), 'utf8');
  const fnAt = src.indexOf('_downloadFile(job, proxy) {');
  const body = src.slice(fnAt, fnAt + 30000);
  assert.match(body, /'--connect-timeout', '20', '--max-time', '21600'/,
    'curl: a dead route fails fast and the whole transfer is capped');
  assert.match(body, /'--connect-timeout=20', '--timeout=60'/,
    'aria2: connect and request timeouts are set');
  assert.match(src, /aria2c:-x 16 -s 16 -k 1M .*--connect-timeout=20 --timeout=60/,
    'the yt-dlp external-downloader aria2c args carry the same caps');
  assert.equal((body.match(/rename-failed/g) || []).length, 4,
    'every branch (session, curl, aria2, node) reports a failed rename');
});

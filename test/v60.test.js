'use strict';
/**
 * v6.0.0 regression tests for the four owner items folded into
 * this release after the v5.1.0 scope was set:
 *   1. direct-first routing fed by the measured table,
 *   2. mid-download cut resilience (resume + retries),
 *   3. speed levers (fragment concurrency, chunk size, aria2),
 *   4. the scan that showed 8 of 22 files,
 *   5. the three-choice connection mode.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const R = require('../src/routes');
const SD = require('../src/sitedata');
const PS = require('../src/pagescan');
const Prov = require('../src/providers');
const I18N = require('../src/i18n');

const routeOf = (u) => SD.routeForUrl(u);
const policy = (u) => R.policyForUrl(u, Prov.detect, routeOf);

/* ---------- item 1: direct-first routing ---------- */

test('routing: a site proven direct stays direct', () => {
  assert.equal(SD.routeForDomain('www.twitch.tv'), 'direct');
  assert.equal(policy('https://www.twitch.tv/videos/1'), 'auto');
  assert.equal(SD.routeForDomain('dailymotion.com'), 'direct');
  assert.equal(policy('https://www.dailymotion.com/video/x1'), 'measured-direct');
});

test('routing: a tunnel-only site is pinned to the tunnel', () => {
  assert.equal(SD.routeForDomain('imgur.com'), 'tunnel');
  assert.equal(policy('https://imgur.com/a/xyz'), 'tunnel');
  // r25 V-3: Vimeo is filtered in Iran, so its measured route is
  // the tunnel - in 'auto' mode a fetch must never pin to direct.
  assert.equal(SD.routeForDomain('vimeo.com'), 'tunnel');
  assert.equal(policy('https://vimeo.com/76979871'), 'tunnel');
  assert.equal(SD.routeForDomain('player.vimeo.com'), 'tunnel');
  assert.equal(policy('https://player.vimeo.com/video/76979871'), 'tunnel');
});

test('routing: Iranian hosts are direct', () => {
  // v6.1.0 (owner's corrected order): Iranian hosts are
  // 'direct-first' - direct in every connection mode, with the
  // tunnel as fallback when direct fails. In v6.0.0 this test
  // pinned the harder 'direct'; the owner corrected it the
  // same day he first worded it.
  assert.equal(policy('https://divar.ir/v/xyz'), 'direct-first');
  assert.equal(policy('https://sub.example.ir/file.zip'), 'direct-first');
  assert.equal(policy('https://www.snapp.ir/order'), 'direct-first');
});

test('routing: platforms keep their smart default', () => {
  // youtube.com carries a 'direct' route entry (an archive
  // resolver's download posed as evidence); the platform rule
  // must win - YouTube's route is part of its bot-wall handling.
  assert.equal(policy('https://www.youtube.com/watch?v=x'), 'auto');
  assert.equal(policy('https://www.instagram.com/reel/x/'), 'auto');
  // Aparat is an Iranian service: 'direct-first' since v6.1.0.
  assert.equal(policy('https://www.aparat.com/v/xyz'), 'direct-first');
});

test('routing: an unmeasured site stays on the smart default', () => {
  assert.equal(policy('https://totally-unmeasured-site.example/page'), 'auto');
});

test('routing: route table shape - 462 direct, 6 tunnel, no adult keys', () => {
  assert.equal(SD.SITE_ROUTE.direct.length, 462);
  assert.equal(SD.SITE_ROUTE.tunnel.length, 6);
  for (const k of [...SD.SITE_ROUTE.direct, ...SD.SITE_ROUTE.tunnel]) {
    assert.ok(!Prov.ADULT_SITES.includes(k), `adult key leaked into routes: ${k}`);
  }
});

/* ---------- item 5: the connection mode ---------- */

test('conn mode: the mode wins over the per-site policy', () => {
  assert.equal(R.effectivePolicy('direct', 'tunnel'), 'direct');
  assert.equal(R.effectivePolicy('direct', 'auto'), 'direct');
  assert.equal(R.effectivePolicy('tunnel', 'direct'), 'tunnel');
  assert.equal(R.effectivePolicy('tunnel', 'auto'), 'tunnel');
  assert.equal(R.effectivePolicy('auto', 'direct'), 'direct');
  assert.equal(R.effectivePolicy('auto', 'tunnel'), 'tunnel');
  assert.equal(R.effectivePolicy('nonsense', 'direct'), 'direct');
});

test('conn mode: the tunnel engine reads the same vocabulary the UI stores', () => {
  const tunnelSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'tunnel.js'), 'utf8');
  assert.ok(tunnelSrc.includes("tunnelMode === 'tunnel'"), 'forced mode must key on the stored value');
  assert.ok(!tunnelSrc.includes("'forced'"), "the unreadable 'forced' value must be gone");
  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.ok(!mainSrc.includes("'forced'"), 'main.js must not read the dead value either');
});

test('conn mode: one Settings control with the three plain choices', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'index.html'), 'utf8');
  assert.ok(html.includes('id="s-connmode"'));
  for (const v of ['value="auto"', 'value="direct"', 'value="tunnel"']) {
    assert.ok(html.includes(v), v);
  }
  const app = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8');
  assert.ok(app.includes('tunnelModeSet'), 'the control must drive the tunnel channel');
  assert.ok(app.includes('effectivePolicy'), 'routing must apply the mode');
});

test('conn mode: labels exist in all 7 languages, without jargon', () => {
  for (const l of ['fa', 'en', 'de', 'ar', 'es', 'ru', 'zh']) {
    const s = I18N.getI18n(l);
    for (const k of ['connMode', 'connAuto', 'connOwn', 'connApp']) {
      assert.ok(s[k] && s[k].length > 0, `${l}.${k}`);
    }
    const joined = [s.connMode, s.connAuto, s.connOwn, s.connApp].join(' ');
    assert.ok(!/socks|proxy|vpn/i.test(joined), `${l} must not carry jargon: ${joined}`);
  }
});

/* ---------- item 2: cut resilience ---------- */

test('resume: the web-file plan - growing pauses, capped, no attempt cap', () => {
  assert.equal(PS.webFileRetryDelayMs(1), 1500);
  assert.equal(PS.webFileRetryDelayMs(2), 4000);
  assert.equal(PS.webFileRetryDelayMs(3), 9000);
  assert.equal(PS.webFileRetryDelayMs(4), 20000);
  assert.equal(PS.webFileRetryDelayMs(5), 30000);
  assert.equal(PS.webFileRetryDelayMs(50), 30000);
});

test('resume: failure classes - cuts and transient answers resume, permanent ones stop', () => {
  assert.equal(PS.webFileShouldRetry(new Error('socket hang up')), true);
  assert.equal(PS.webFileShouldRetry(new Error('download stalled: under 8 KB in a minute')), true);
  assert.equal(PS.webFileShouldRetry(new Error('HTTP 500')), true);
  assert.equal(PS.webFileShouldRetry(new Error('HTTP 429')), true);
  assert.equal(PS.webFileShouldRetry(new Error('HTTP 408')), true);
  assert.equal(PS.webFileShouldRetry(new Error('HTTP 404')), false);
  assert.equal(PS.webFileShouldRetry(new Error('HTTP 410')), false);
  assert.equal(PS.webFileShouldRetry(new Error('HTTP 401')), false);
  assert.equal(PS.webFileShouldRetry(new Error('blocked by the built-in filter')), false);
});

test('resume: a download cut five times still completes, byte-exact, never re-serving a byte', async () => {
  // The owner's scenario, simulated: a large file whose
  // connection is cut again and again. The attempt function
  // resumes from the partial's exact size - the same contract
  // fetchWebFileOnce's Range request implements - and the loop
  // must keep it going until the file lands whole.
  const SIZE = 100000;
  const source = Buffer.alloc(SIZE);
  for (let i = 0; i < SIZE; i++) source[i] = (i * 31 + 7) % 251;
  let part = Buffer.alloc(0);
  const cuts = [30000, 25000, 20000, 15000, 9999];
  const served = [];
  let call = 0;
  const attemptFn = async () => {
    const from = part.length;
    const want = call < cuts.length ? cuts[call] : SIZE - from;
    call++;
    const n = Math.min(want, SIZE - from);
    served.push([from, from + n]);
    part = Buffer.concat([part, source.subarray(from, from + n)]);
    if (part.length < SIZE) throw new Error('socket hang up');
    return { size: part.length };
  };
  const delays = [];
  const out = await PS.runResumable(attemptFn, { sleep: async (ms) => { delays.push(ms); } });
  assert.equal(out.size, SIZE);
  assert.ok(part.equals(source), 'the landed file is byte-exact');
  assert.equal(call, 6, 'five cuts, six attempts');
  let expect = 0;
  for (const [a, b] of served) {
    assert.equal(a, expect, 'every attempt resumes exactly where the last one stopped');
    expect = b;
  }
  assert.equal(expect, SIZE);
  assert.deepEqual(delays, [1500, 4000, 9000, 20000, 30000], 'backoff grows, then caps');
});

test('resume: a permanent failure stops the loop at once; a cancel stops it too', async () => {
  let calls = 0;
  await assert.rejects(
    PS.runResumable(async () => { calls++; throw new Error('HTTP 404'); }, { sleep: async () => {} }),
    /HTTP 404/);
  assert.equal(calls, 1);
  const ctl = new AbortController();
  let calls2 = 0;
  await assert.rejects(
    PS.runResumable(async () => { calls2++; ctl.abort(); throw new Error('socket hang up'); },
      { signal: ctl.signal, sleep: async () => {} }),
    /socket hang up/);
  assert.equal(calls2, 1, 'after the user cancels, no further attempt runs');
});

test('resume: what a resume answer means', () => {
  assert.equal(PS.webFileResumeAction(500, 206, 1000), 'append');
  assert.equal(PS.webFileResumeAction(500, 200, 0), 'restart');
  assert.equal(PS.webFileResumeAction(1000, 416, 1000), 'done');
  assert.equal(PS.webFileResumeAction(500, 416, 1000), 'restart');
  assert.equal(PS.webFileResumeAction(0, 200, 0), 'restart');
  assert.equal(PS.webFileResumeAction(0, 206, 1000), 'restart');
});

test('resume: the session download keeps the partial and asks for the tail', () => {
  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const start = mainSrc.indexOf('async function fetchScanFile');
  const end = mainSrc.indexOf('async function fetchWebFileOnce');
  const loop = mainSrc.slice(start, end);
  assert.ok(!loop.includes('rmSync'), 'the retry loop must not delete the .part anymore');
  assert.ok(loop.includes('runResumable'), 'the download runs the uncapped resumable loop');
  const once = mainSrc.slice(end, mainSrc.indexOf('function webCookiesText'));
  assert.ok(once.includes('Range:'), 'a resume must send a Range header');
  assert.ok(once.includes("flags: append ? 'a' : 'w'"), 'a 206 answer must append, not truncate');
});

test('resume: an interrupted download survives an app restart', () => {
  // The record: persistQueue must carry downloading jobs across
  // the restart (as queued, so the boot pump restarts them and
  // the engines resume their .part files).
  const app = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8');
  const start = app.indexOf('async function persistQueue');
  const body = app.slice(start, app.indexOf('async function persistHistory'));
  assert.ok(body.includes("'downloading'"), 'downloading jobs are persisted');
  assert.ok(body.includes("'failed'"), 'failed jobs keep their record too');
  assert.ok(body.includes("? 'queued' : j.status"), 'an interrupted job restores as queued');
});

function downloadArgs() {
  const { YtdlpService } = require('../src/yt');
  const os = require('node:os');
  const vd = fs.mkdtempSync(path.join(os.tmpdir(), 'v60-'));
  try {
    const yt = new YtdlpService(vd);
    return yt._downloadArgs({ outDir: '/tmp', kind: 'video' }, null, false, null, null);
  } finally {
    fs.rmSync(vd, { recursive: true, force: true });
  }
}

test('resume: the yt-dlp engine retries in-engine and always continues', () => {
  const args = downloadArgs();
  const val = (flag) => args[args.indexOf(flag) + 1];
  assert.equal(val('--retries'), '5');
  assert.equal(val('--fragment-retries'), '10');
  assert.ok(args.includes('--continue'));
});

/* ---------- item 3: speed levers ---------- */

test('speed: fragment concurrency and chunk size in the yt-dlp args', () => {
  const args = downloadArgs();
  const val = (flag) => args[args.indexOf(flag) + 1];
  assert.equal(val('--concurrent-fragments'), '16');
  assert.equal(val('--http-chunk-size'), '10M');
  const ytSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'yt.js'), 'utf8');
  assert.ok(ytSrc.includes("'--max-tries=8'"), 'aria2 direct downloads carry their own retry plan');
  assert.ok(ytSrc.includes("'--retry', '5'"), 'the curl path retries dropped transfers');
});

/* ---------- item 4: the 22-file scan ---------- */

const LAB = 'https://training.example.edu/pluginfile.php/77/mod_folder/content/0/';
const LISTED = ['intro.mp4', 'guide.pdf', 'pack.zip', 'song.mp3', 'photo.png',
  'lecture.mp4', 'manual.pdf', 'notes.txt'];
const UNLISTED = ['cap1.pcap', 'cap2.pcap', 'cap3.pcapng', 'keys.cap', 'mem.cap',
  'lab.ova', 'backup.ova', 'disk.vmdk', 'run.log', 'trace.log', 'debug.log',
  'cap4.pcap', 'image.ova', 'cap5.pcap'];

function folderPageHtml() {
  // Moodle's folder renderer writes the whole tree - subfolders
  // included - as nested lists of plain pluginfile links; the
  // tree script only restyles it. 22 files: 8 whose extensions
  // the old lists knew, 14 lab files they did not.
  const link = (name, sub) => `<li><span class="fp-filename-icon"><a href="${LAB}${sub || ''}${name}?forcedownload=1">${name}</a></span></li>`;
  const root = [...LISTED.slice(0, 4), ...UNLISTED.slice(0, 4)].map((n) => link(n)).join('');
  const caps = [...UNLISTED.slice(4, 9)].map((n) => link(n, 'Captures/')).join('');
  const rest = [...LISTED.slice(4), ...UNLISTED.slice(9)].map((n) => link(n, 'VMs/')).join('');
  return `<html><head><title>Laboratory</title></head><body>
    <div class="box generalbox foldertree"><ul>${root}
      <li><span class="fp-folder">Captures</span><ul>${caps}</ul></li>
      <li><span class="fp-folder">VMs</span><ul>${rest}</ul></li>
    </ul></div></body></html>`;
}

test('scan: the Laboratory folder surfaces all 22 files, not 8', () => {
  const r = PS.parsePageFiles(folderPageHtml(), 'https://training.example.edu/mod/folder/view.php?id=9');
  assert.equal(r.items.length, 22, `expected 22, got ${r.items.length}: ${r.items.map((i) => i.name).join(', ')}`);
  const lab = r.items.filter((i) => UNLISTED.includes(i.name));
  assert.equal(lab.length, 14);
  assert.ok(lab.every((i) => i.kind === 'file'), 'lab files classify as plain files');
  assert.equal(r.items.find((i) => i.name === 'intro.mp4').kind, 'video');
  assert.equal(r.items.find((i) => i.name === 'song.mp3').kind, 'audio');
});

test('scan: the pluginfile rescue stays scoped to pluginfile addresses', () => {
  assert.equal(PS.scanKindOf('https://training.example.edu/pluginfile.php/1/mod_folder/content/0/x.pcap'), 'file');
  assert.equal(PS.scanKindOf('https://files.example.edu/x.pcap'), null);
  assert.equal(PS.scanKindOf('https://training.example.edu/pluginfile.php/1/mod_folder/content/0/x.mp4'), 'video');
});

function coursePageHtml() {
  const a = (mod, id, text) => `<div class="activity resource"><a href="https://training.example.edu/mod/${mod}/view.php?id=${id}">${text}</a></div>`;
  let h = '<html><head><title>Course</title></head><body>';
  for (let i = 0; i < 16; i++) h += a('resource', 200 + i, `File ${i + 1}`);
  h += a('folder', 301, 'Folder') + a('page', 302, 'Page') + a('assign', 303, 'Assignment');
  h += a('url', 304, 'External link') + a('quiz', 305, 'Quiz');
  return h + '</body></html>';
}

test('scan: a listing page follows resource, folder, page and assign - not url or quiz', () => {
  const links = PS.parseFollowLinks(coursePageHtml(), 'https://training.example.edu/course/view.php?id=3');
  assert.equal(links.length, 19, `expected 19, got ${links.length}`);
  assert.ok(links.some((l) => l.url.includes('/mod/page/')));
  assert.ok(links.some((l) => l.url.includes('/mod/assign/')));
  assert.ok(!links.some((l) => l.url.includes('/mod/url/')));
  assert.ok(!links.some((l) => l.url.includes('/mod/quiz/')));
});

test('scan: the follow merge composes a full listing and dedupes by URL', () => {
  const page = (names) => names.map((n) => `<a href="${LAB}${n}">${n}</a>`).join('');
  const results = [];
  for (let i = 0; i < 16; i++) {
    results.push({ finalUrl: `https://training.example.edu/mod/resource/view.php?id=${200 + i}`, isHtml: true, html: page([`f${i}.pdf`]), linkText: `File ${i + 1}` });
  }
  results.push({ finalUrl: 'https://training.example.edu/mod/folder/view.php?id=301', isHtml: true, html: page(['a.pdf', 'b.pdf', 'c.pdf', 'd.pdf']), linkText: 'Folder' });
  results.push({ finalUrl: 'https://training.example.edu/mod/page/view.php?id=302', isHtml: true, html: page(['p.pdf']), linkText: 'Page' });
  results.push({ finalUrl: 'https://training.example.edu/mod/assign/view.php?id=303', isHtml: true, html: page(['task.pdf']), linkText: 'Assignment' });
  const items = PS.mergeFollowItems([], results);
  assert.equal(items.length, 22, `expected 22, got ${items.length}`);
  // A second activity yielding an already-listed file adds nothing.
  const again = PS.mergeFollowItems(items, [
    { finalUrl: 'https://training.example.edu/mod/resource/view.php?id=999', isHtml: true, html: page(['a.pdf']), linkText: 'Dup' },
  ]);
  assert.equal(again.length, 22);
});

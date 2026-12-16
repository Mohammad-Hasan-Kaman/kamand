'use strict';
/**
 * Regression tests for the v5.0.4 team-review engine findings, driven
 * by a FAKE yt-dlp binary (a node script) so the real YtdlpService
 * runs end to end:
 *   F1 - cancel during the bot-wall retry ladder must not resurrect
 *        the download (old code: events start, canceled, done).
 *   F2 - a cancel must not be followed by a spurious error event
 *        (old code flipped the cancelled row to "failed").
 *   F3 - the subtitle pass is tracked: cancel reaches it, it emits
 *        nothing afterwards, and its process dies.
 * A fake `taskkill` on PATH mirrors the Windows tree-kill _killChild
 * performs, so the same code path runs on this Linux test box.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { YtdlpService } = require('../src/yt');

const FAKE_YT = `#!/usr/bin/env node
const fs = require('fs');
const args = process.argv.slice(2);
const stateDir = process.env.FAKE_STATE_DIR;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  if (args.includes('--skip-download')) {
    // subtitle pass
    if (process.env.FAKE_SUB_MODE === 'hang') await sleep(60000);
    process.exit(0);
  }
  const mode = process.env.FAKE_MODE || 'ok';
  if (mode === 'hang') { await sleep(60000); process.exit(0); }
  if (mode === 'botwall-then-ok') {
    let n = 0;
    try { n = parseInt(fs.readFileSync(stateDir + '/count', 'utf8'), 10) || 0; } catch (_) {}
    n += 1;
    try { fs.writeFileSync(stateDir + '/count', String(n)); } catch (_) {}
    if (n === 1) {
      process.stderr.write("ERROR: Sign in to confirm you're not a bot\\n");
      await sleep(800);
      process.exit(1);
    }
  }
  // v6.1.0: a faithful fake leaves the file a real run leaves -
  // the engine now verifies the output before completing, and a
  // run reporting 100% of 1.00MiB with nothing on disk is (by
  // design) an incomplete download, not a success.
  try { fs.writeFileSync((process.env.FAKE_OUT || '/tmp') + '/f.mp4', Buffer.alloc(1024 * 1024, 7)); } catch (_) {}
  process.stdout.write('[download] Destination: ' + (process.env.FAKE_OUT || '/tmp') + '/f.mp4\\n');
  process.stdout.write('[download] 100% of    1.00MiB at    1.00MiB/s ETA 00:00\\n');
  process.exit(0);
})();
`;

const FAKE_TASKKILL = `#!/usr/bin/env node
const i = process.argv.indexOf('/PID');
const pid = i >= 0 ? parseInt(process.argv[i + 1], 10) : 0;
if (pid) { try { process.kill(pid, 'SIGKILL'); } catch (_) {} }
process.exit(0);
`;

let vendorDir;
let outDir;
let stateDir;
let oldPath;

function writeExe(file, content) {
  // The fake-exe shim routes every shebang file through Git's sh, so
  // a #!/usr/bin/env node fake would be parsed as shell. Install
  // each fake as a sh wrapper that execs its Node body from a
  // companion file - same behaviour on Windows and Linux alike.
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
  vendorDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-fakevendor-'));
  fs.mkdirSync(path.join(vendorDir, 'yt-dlp'));
  writeExe(path.join(vendorDir, 'yt-dlp', 'yt-dlp.exe'), FAKE_YT);
  const binDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-fakebin-'));
  writeExe(path.join(binDir, 'taskkill'), FAKE_TASKKILL);
  oldPath = process.env.PATH;
  process.env.PATH = binDir + path.delimiter + oldPath;
  outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-fakeout-'));
  stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-fakestate-'));
  process.env.FAKE_STATE_DIR = stateDir;
  process.env.FAKE_OUT = outDir;
});

after(() => {
  process.env.PATH = oldPath;
  delete process.env.FAKE_MODE;
  delete process.env.FAKE_SUB_MODE;
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function collect(svc) {
  const events = [];
  svc.on('event', (e) => events.push(e));
  return events;
}
const terminal = (events) => events
  .filter((e) => ['done', 'error', 'canceled'].includes(e.type))
  .map((e) => e.type);

test('F1: cancel during the bot-wall ladder - the download stays cancelled', async () => {
  process.env.FAKE_MODE = 'botwall-then-ok';
  delete process.env.FAKE_SUB_MODE;
  const svc = new YtdlpService(vendorDir);
  const events = collect(svc);
  const id = await svc.download({
    id: 'f1job', kind: 'video', url: 'https://www.youtube.com/watch?v=x',
    formatId: 'best', outDir,
  }, '');
  setTimeout(() => svc.cancel(id), 250);
  await sleep(3500);
  assert.deepEqual(terminal(events), ['canceled'],
    'no done/error may follow a cancel, even when the ladder would have succeeded');
  svc.killAll();
});

test('F2: a cancelled download emits no spurious error afterwards', async () => {
  process.env.FAKE_MODE = 'hang';
  const svc = new YtdlpService(vendorDir);
  const events = collect(svc);
  const id = await svc.download({
    id: 'f2job', kind: 'video', url: 'https://www.youtube.com/watch?v=x',
    formatId: 'best', outDir,
  }, '');
  setTimeout(() => svc.cancel(id), 250);
  await sleep(1500);
  assert.deepEqual(terminal(events), ['canceled']);
  svc.killAll();
});

test('F3: the subtitle pass is tracked, cancellable and dies with the cancel', async () => {
  process.env.FAKE_MODE = 'ok';
  process.env.FAKE_SUB_MODE = 'hang';
  const svc = new YtdlpService(vendorDir);
  const events = collect(svc);
  const id = await svc.download({
    id: 'f3job', kind: 'video', url: 'https://www.youtube.com/watch?v=x',
    formatId: 'best', outDir, subLang: 'en', subLangs: ['en'], subsMode: 'separate',
  }, '');
  // The media run finishes at once; the subtitle pass then hangs.
  await sleep(700);
  const sub = svc._subJobs.get(id);
  assert.ok(sub && sub.pid, 'the subtitle child is tracked while it runs');
  const subPid = sub.pid;
  svc.cancel(id);
  await sleep(900);
  assert.deepEqual(terminal(events), ['canceled'],
    'no done may arrive after cancelling during the subtitle phase');
  assert.equal(svc._subJobs.has(id), false, 'the subtitle pass is untracked after cancel');
  assert.throws(() => process.kill(subPid, 0), 'the subtitle process is dead');
  svc.killAll();
  delete process.env.FAKE_SUB_MODE;
});

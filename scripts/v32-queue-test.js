'use strict';
/**
 * KamanTube v3.2 - live queue + progress verification over CDP.
 * Launch the app with --remote-debugging-port=9222 first, then:
 *   node scripts/v32-queue-test.js
 * Claims under test (owner's v3.1 test reports):
 *   - with concurrency = 1 a real queue forms: job B and C wait, in
 *     order, showing their place in line (#1 / #2);
 *   - the downloading job's percentage never decreases (video+audio
 *     parts are aggregated by the engine);
 *   - when A finishes, B starts on its own (the pump works);
 *   - A's files land in ONE per-video folder: video + .srt + thumbnail
 *     as separate files next to each other.
 */
const fs = require('fs');
const path = require('path');

const PORT = process.env.CDP_PORT || 9222;
const DL_DIR = process.argv[2] || '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
function check(name, ok, extra) {
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + (extra ? '  - ' + extra : ''));
  if (!ok) failures++;
}

async function main() {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = list.find((t) => t.type === 'page' && /renderer/.test(t.url || '')) || list.find((t) => t.type === 'page');
  if (!page) throw new Error('no page target');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let seq = 0;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id); }
  };
  const call = (method, params) => new Promise((res) => {
    const id = ++seq;
    pending.set(id, res);
    ws.send(JSON.stringify({ id, method, params: params || {} }));
  });
  const ev = async (expr) => {
    const r = await call('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r && r.exceptionDetails) throw new Error('eval: ' + (r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text));
    return r && r.result ? r.result.value : undefined;
  };

  await sleep(2500);
  await ev(`cfg.concurrency = 1`);
  await ev(`enqueue({ url: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ', title: 'Big Buck Bunny', kind: 'video', formatId: 'best', maxHeight: 360, subLang: 'en', subsMode: 'separate', thumbMode: 'separate' })`);
  await sleep(1500);
  await ev(`enqueue({ url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', title: 'Job B', kind: 'video', formatId: 'best', maxHeight: 360 })`);
  await ev(`enqueue({ url: 'https://www.youtube.com/watch?v=9bZkp7q19f0', title: 'Job C', kind: 'video', formatId: 'best', maxHeight: 360 })`);
  await sleep(1500);

  const snap = () => ev(`[...jobs.values()].map(j => ({ t: j.title, s: j.status, pct: j.pct }))`);
  let st = await snap();
  console.log('jobs:', JSON.stringify(st));
  check('A downloading first', st[0] && (st[0].s === 'downloading' || st[0].s === 'merging'), JSON.stringify(st[0]));
  check('B waits in queue', st[1] && st[1].s === 'queued', JSON.stringify(st[1]));
  check('C waits in queue', st[2] && st[2].s === 'queued', JSON.stringify(st[2]));
  const posB = await ev(`(function(){ const els=[...document.querySelectorAll('#queue-list [data-f="status"]')]; return els.map(e=>e.textContent).join(' | '); })()`);
  console.log('status texts:', posB);
  check('queue positions shown (#1/#2)', /#1/.test(posB) && /#2/.test(posB), posB);

  // Sample A's progress until done (monotonic?) and B auto-starts.
  let lastPct = -1;
  let monotonic = true;
  let aDone = false;
  let bStarted = false;
  for (let i = 0; i < 150; i++) {
    await sleep(2000);
    st = await snap();
    const a = st[0];
    const b = st[1];
    if (a) {
      if (typeof a.pct === 'number' && a.pct < lastPct - 0.001) { monotonic = false; console.log('pct went backwards:', lastPct, '->', a.pct); }
      if (typeof a.pct === 'number') lastPct = Math.max(lastPct, a.pct);
      if (a.s === 'done') aDone = true;
      if (a.s === 'failed') { console.log('A failed:', JSON.stringify(a)); break; }
    }
    if (b && (b.s === 'downloading' || b.s === 'merging' || b.s === 'done')) bStarted = true;
    if (aDone && bStarted) break;
    if (bStarted && !aDone) { check('B started only after A finished', false, 'B started while A=' + (a && a.s)); break; }
  }
  check('progress never went backwards', monotonic, 'lastPct=' + lastPct);
  check('A completed', aDone);
  check('B auto-started after A', bStarted);

  // Per-video folder: video + srt + thumbnail together.
  if (DL_DIR && aDone) {
    const dirs = fs.readdirSync(DL_DIR, { withFileTypes: true }).filter((d) => d.isDirectory() && /Big Buck Bunny/.test(d.name));
    check('per-video folder created', dirs.length >= 1, dirs.map((d) => d.name).join(','));
    if (dirs.length) {
      const files = fs.readdirSync(path.join(DL_DIR, dirs[0].name));
      console.log('folder files:', files.join(', '));
      check('video file in folder', files.some((f) => /\.mp4$/i.test(f)));
      check('subtitle as separate file', files.some((f) => /\.srt$/i.test(f)), files.join(','));
      check('thumbnail as separate file', files.some((f) => /\.(webp|jpg|jpeg|png)$/i.test(f)), files.join(','));
    }
  }

  // Cleanup: cancel whatever is still active/queued.
  await ev(`(async () => { for (const j of [...jobs.values()]) { if (['queued','downloading','merging','paused'].includes(j.status)) await cancelJob(j); } })()`);
  ws.close();
  console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
  process.exit(failures ? 1 : 0);
}

main().catch((e) => { console.error('TEST ERROR', e.message); process.exit(2); });

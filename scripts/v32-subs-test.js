'use strict';
/** v3.2 subtitle verification: a video WITH a manual 'en' track must
 *  land in its own folder with the .srt as a separate file. */
const fs = require('fs');
const path = require('path');
const PORT = process.env.CDP_PORT || 9222;
const DL_DIR = process.argv[2] || '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = list.find((t) => t.type === 'page' && /renderer/.test(t.url || '')) || list.find((t) => t.type === 'page');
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

  await ev(`enqueue({ url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', title: 'Subs Job', kind: 'video', formatId: 'best', maxHeight: 360, subLang: 'en', subLangs: ['en'], subsMode: 'separate', thumbMode: 'separate' })`);
  let done = false;
  let failed = '';
  for (let i = 0; i < 90; i++) {
    await sleep(2000);
    const st = await ev(`[...jobs.values()].filter(j => j.title === 'Subs Job').map(j => j.status + (j.error ? ':' + j.error : ''))`);
    if (st && st[0] === 'done') { done = true; break; }
    if (st && /^failed/.test(st[0] || '')) { failed = st[0]; break; }
  }
  console.log(done ? 'PASS  subs job completed' : 'FAIL  subs job completed  - ' + failed);
  let fails = done ? 0 : 1;
  if (done && DL_DIR) {
    const dirs = fs.readdirSync(DL_DIR, { withFileTypes: true }).filter((d) => d.isDirectory() && /Never Gonna Give You Up/.test(d.name));
    if (!dirs.length) { console.log('FAIL  folder not found'); fails++; }
    else {
      const files = fs.readdirSync(path.join(DL_DIR, dirs[0].name));
      console.log('folder files:', files.join(', '));
      const has = (re) => files.some((f) => re.test(f));
      if (!has(/\.mp4$/i)) { console.log('FAIL  video file'); fails++; } else console.log('PASS  video file');
      if (!has(/\.srt$/i)) { console.log('FAIL  subtitle .srt separate file'); fails++; } else console.log('PASS  subtitle .srt separate file');
      if (!has(/\.(webp|jpg|jpeg|png)$/i)) { console.log('FAIL  thumbnail file'); fails++; } else console.log('PASS  thumbnail separate file');
    }
  }
  await ev(`(async () => { for (const j of [...jobs.values()]) { if (['queued','downloading','merging','paused'].includes(j.status)) await cancelJob(j); } })()`);
  ws.close();
  console.log(fails ? `\n${fails} FAILURES` : '\nALL PASS');
  process.exit(fails ? 1 : 0);
}

main().catch((e) => { console.error('TEST ERROR', e.message); process.exit(2); });

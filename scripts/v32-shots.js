'use strict';
/** v3.2 layout diagnosis: screenshots of key pages at several widths. */
const fs = require('fs');
const path = require('path');

const PORT = process.env.CDP_PORT || 9222;
const OUT = process.argv[2] || 'shots-v32';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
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
  const shot = async (name) => {
    const s = await call('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(OUT, name), Buffer.from(s.data, 'base64'));
    console.log('shot', name);
  };

  await call('Page.enable');
  await sleep(3000);
  const widths = [1500, 1280, 1024, 900];
  for (const w of widths) {
    await call('Emulation.setDeviceMetricsOverride', { width: w, height: 860, deviceScaleFactor: 1, mobile: false });
    await sleep(700);
    for (const p of ['home', 'settings', 'queue']) {
      await ev(`document.querySelector('[data-page="${p}"]').click()`);
      await sleep(600);
      await shot(`${p}-${w}.png`);
    }
  }
  await call('Emulation.clearDeviceMetricsOverride', {});
  ws.close();
}

main().catch((e) => { console.error('FAIL', e.message); process.exit(1); });

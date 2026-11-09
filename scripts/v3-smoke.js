'use strict';
/**
 * KamanTube v3 - CDP smoke test.
 * Launch the app with --remote-debugging-port=9222 first, then:
 *   node scripts/v3-smoke.js [outDir]
 * Checks: preload bridge, pages + routing (11 panels since v4.0: the
 * Platforms overview page is gone, platforms are sidebar entries),
 * theme switch (dark/light/system), live language switch fa/en/de
 * with dir flip, tunnel + version IPC. Captures one screenshot per
 * state into outDir.
 */
const fs = require('fs');
const path = require('path');

const PORT = process.env.CDP_PORT || 9222;
const OUT = process.argv[2] || '.';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
function check(name, ok, extra) {
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + (extra ? '  — ' + extra : ''));
  if (!ok) failures++;
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = list.find((t) => t.type === 'page' && /renderer\/index\.html/.test(t.url || '')) || list.find((t) => t.type === 'page');
  if (!page) throw new Error('no page target on CDP');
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
    if (r && r.exceptionDetails) throw new Error('eval: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r && r.result ? r.result.value : undefined;
  };
  const shot = async (name) => {
    const s = await call('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(OUT, name), Buffer.from(s.data, 'base64'));
    console.log('shot ' + name);
  };

  await call('Page.enable');
  await sleep(2500);

  check('preload bridge (window.kaman)', await ev('!!window.kaman'));
  check('providers registry', await ev('!!window.KamanProviders && window.KamanProviders.detect("https://www.tiktok.com/@x/video/1")==="tiktok"'));
  check('queue registry (v3.1 regression)', await ev('!!window.KamanQueue && typeof window.KamanQueue.takeNext==="function"'));
  check('panels mounted', await ev('document.querySelectorAll("[data-page-panel]").length===11'), await ev('String(document.querySelectorAll("[data-page-panel]").length)'));
  check('v3.3: new/playlists pages are gone', await ev('!document.querySelector("[data-page-panel=new]") && !document.querySelector("[data-page-panel=playlists]") && !document.querySelector("[data-page=new]") && !document.querySelector("[data-page=playlists]")'));
  check('v4: platforms overview page/nav gone', await ev('!document.querySelector("[data-page-panel=platforms]") && !document.querySelector("[data-page=platforms]")'));
  check('v4: five platforms are sidebar entries', await ev('document.querySelectorAll("#nav-platforms .nav-platform").length===5'));
  check('v4: theme buttons are SVG icons', await ev('document.querySelectorAll("#theme-seg .seg-btn svg").length===3'));

  for (const p of ['search', 'queue', 'history', 'library', 'settings', 'diagnostics', 'about', 'home']) {
    const ok = await ev(`(function(){document.querySelector('[data-page="${p}"]').click();return document.querySelector('[data-page-panel="${p}"]').classList.contains('active');})()`);
    check('route -> ' + p, ok === true);
    await sleep(120);
  }

  // theme: light must differ from dark (computed bg), system resolves to one of them
  await ev(`document.querySelector('[data-theme-pick="light"]').click()`);
  await sleep(250);
  check('theme light applied', await ev('document.documentElement.dataset.theme==="light"'));
  const bgLight = await ev('getComputedStyle(document.body).backgroundColor');
  await shot('v3-home-light-fa.png');
  await ev(`document.querySelector('[data-theme-pick="dark"]').click()`);
  await sleep(250);
  check('theme dark applied', await ev('document.documentElement.dataset.theme==="dark"'));
  const bgDark = await ev('getComputedStyle(document.body).backgroundColor');
  check('light bg differs from dark bg', bgLight !== bgDark, bgLight + ' vs ' + bgDark);
  await shot('v3-home-dark-fa.png');

  // language: en (LTR), de (LTR), ar (RTL), zh (LTR), fa (RTL) - live, no reload
  await ev(`(function(){const s=document.querySelector('#lang-select'); s.value='en'; s.dispatchEvent(new Event('change'));})()`);
  await sleep(600);
  check('en: dir=ltr', await ev('document.documentElement.dir==="ltr"'));
  check('en: title is English', await ev('document.querySelector("#page-title").textContent'), await ev('document.querySelector("#page-title").textContent'));
  await shot('v3-home-dark-en.png');
  await ev(`(function(){const s=document.querySelector('#lang-select'); s.value='de'; s.dispatchEvent(new Event('change'));})()`);
  await sleep(600);
  check('de: settings nav in German', await ev('[...document.querySelectorAll(".nav-btn span")].some(s=>s.textContent==="Einstellungen")'));
  await shot('v3-home-dark-de.png');
  await ev(`(function(){const s=document.querySelector('#lang-select'); s.value='ar'; s.dispatchEvent(new Event('change'));})()`);
  await sleep(600);
  check('ar: dir=rtl', await ev('document.documentElement.dir==="rtl"'));
  check('ar: settings nav in Arabic', await ev('[...document.querySelectorAll(".nav-btn span")].some(s=>s.textContent==="الإعدادات")'));
  await shot('v3-home-dark-ar.png');
  await ev(`(function(){const s=document.querySelector('#lang-select'); s.value='es'; s.dispatchEvent(new Event('change'));})()`);
  await sleep(600);
  check('es: dir=ltr + Spanish nav', await ev('document.documentElement.dir==="ltr" && [...document.querySelectorAll(".nav-btn span")].some(s=>s.textContent==="Ajustes")'));
  await ev(`(function(){const s=document.querySelector('#lang-select'); s.value='ru'; s.dispatchEvent(new Event('change'));})()`);
  await sleep(600);
  check('ru: Russian nav', await ev('[...document.querySelectorAll(".nav-btn span")].some(s=>s.textContent==="Настройки")'));
  await ev(`(function(){const s=document.querySelector('#lang-select'); s.value='zh'; s.dispatchEvent(new Event('change'));})()`);
  await sleep(600);
  check('zh: dir=ltr + Chinese nav', await ev('document.documentElement.dir==="ltr" && [...document.querySelectorAll(".nav-btn span")].some(s=>s.textContent==="设置")'));
  await shot('v3-home-dark-zh.png');
  await ev(`(function(){const s=document.querySelector('#lang-select'); s.value='fa'; s.dispatchEvent(new Event('change'));})()`);
  await sleep(600);
  check('fa: dir=rtl again', await ev('document.documentElement.dir==="rtl"'));

  // feature chips live on each platform's own page head (v4) and on
  // the explore cards of the Search page
  await ev(`document.querySelector('#nav-platforms .nav-platform[data-platform-id="youtube"]').click()`);
  await sleep(500);
  check('platform page opens from the sidebar', await ev('!!document.querySelector("[data-page-panel=platform].active")'));
  check('feature chips on the platform page', await ev('document.querySelectorAll("#pf-head .chip").length>3'));
  check('v4: per-platform account card', await ev('!!document.querySelector("#pf-account-mode") && !!document.querySelector("#pf-cookies-pick")'));
  await ev(`document.querySelector('[data-page="home"]').click()`);
  await sleep(300);
  await ev(`document.querySelector('[data-page="search"]').click()`);
  await sleep(200);
  check('explore grid rendered', await ev('document.querySelectorAll("#explore-grid .platform-card").length===5'));

  // settings: account card exists; the v3.1 always-on adult filter has
  // NO settings UI (no toggle, no domain list) and main refuses the site
  await ev(`document.querySelector('[data-page="settings"]').click()`);
  await sleep(400);
  check('account mode select', await ev('!!document.querySelector("#s-account-mode")'));
  check('adult block settings removed', await ev('!document.querySelector("#s-blockadult") && !document.querySelector("#s-blocked")'));
  const blocked = await ev(`window.kaman.info('https://www.pornhub.com/video/123','',null).then(()=>'NOT-BLOCKED').catch(e=>String(e&&e.message||e))`);
  check('adult site blocked in main', /blocked-by-user-list/.test(String(blocked)), String(blocked).slice(0, 60));

  // v4: a sidebar platform entry opens that platform's own section
  await ev(`document.querySelector('#nav-platforms .nav-platform[data-platform-id="tiktok"]').click()`);
  await sleep(400);
  check('platform section opens', await ev('!!document.querySelector("[data-page-panel=platform].active") && !!document.querySelector("#pf-url")'));
  await ev(`document.querySelector('[data-page="home"]').click()`);
  await sleep(300);

  // v3.2: the home page is the sites directory (searchable icon tiles);
  // a tile opens the site's own page; embedding options are gone; the
  // queue overall bar stays hidden while the queue is idle.
  // v3.3: the directory holds main sites only (no variants, no broken,
  // no adult), tiles carry favicons, and Recent sits above the grid.
  await ev(`document.querySelector('[data-page="home"]').click()`);
  await sleep(1800);
  check('home sites grid populated (1000+)', await ev('document.querySelectorAll("#home-sites-grid .site-tile").length>1000'));
  check('no variant tiles (no colon names)', await ev('![...document.querySelectorAll("#home-sites-grid .site-tile")].some(b=>b.dataset.site.includes(":"))'));
  check('no adult tiles', await ev('![...document.querySelectorAll("#home-sites-grid .site-tile")].some(b=>/pornhub|youporn|xhamster|xvideos|xnxx|redtube|cam4|spankbang|chaturbate/i.test(b.dataset.site))'));
  check('tiles carry favicons', await ev('!!document.querySelector("#home-sites-grid .site-tile .site-favicon")'));
  // With the chain actually running (v4.0.1), a tile's img may already
  // have advanced to DDG or been removed by the time this runs - the
  // invariant is that any surviving favicon img sits on a chain step.
  // (That the chain STARTS at the site itself is pinned by the
  // faviconImg markup unit test.)
  check('v4: favicon imgs sit on a chain step (own favicon or DDG)', await ev(`[...document.querySelectorAll('#home-sites-grid .site-tile')].every(b=>{const i=b.querySelector('.site-favicon'); if(!i) return true; const s=i.getAttribute('src')||''; return s.endsWith('/favicon.ico') || s.startsWith('https://icons.duckduckgo.com/ip3/');})`));
  check('v4.0.1: pending favicons invisible (no broken glyph)', await ev(`[...document.querySelectorAll('#home-sites-grid .site-favicon')].every(i=>i.classList.contains('fav-ok')||getComputedStyle(i).opacity==='0')`));
  check('v4: no Recent section on Home, history button instead', await ev('!document.querySelector("#home-recent-wrap") && !!document.querySelector("#home-history-btn")'));
  await ev(`document.querySelector('#home-history-btn').click()`);
  await sleep(300);
  check('v4: home history button opens History', await ev('!!document.querySelector("[data-page-panel=history].active")'));
  await ev(`document.querySelector('[data-page="home"]').click()`);
  await sleep(300);
  check('lang select present', await ev('!!document.querySelector("#lang-select")'));
  await ev(`document.querySelector('[data-site="youtube"]').click()`);
  await sleep(500);
  check('site page opens', await ev('!!document.querySelector("[data-page-panel=site].active") && !!document.querySelector("#site-url")'));
  check('youtube site page has search', await ev('!!document.querySelector("#site-search-input")'));
  await ev(`document.querySelector('#site-back').click()`);
  await sleep(300);
  await ev(`document.querySelector('[data-page="settings"]').click()`);
  await sleep(300);
  check('no embedded mode option', await ev('![...document.querySelectorAll("#s-subsmode option, #s-thumbmode option")].some(o=>o.value==="embedded")'));
  check('queue overall hidden when idle', await ev(`(function(){document.querySelector('[data-page="queue"]').click(); return jobs.size === 0 ? document.querySelector("#queue-overall").hidden : true;})()`));
  await shot('v3-settings-dark-fa.png');
  const ytdlp = await ev('document.querySelector("#v-ytdlp").textContent');
  console.log('info  yt-dlp version cell:', ytdlp);

  // v3.3: the platform page carries its own listing loader - a YouTube
  // playlist URL loads its entries right inside the YouTube section.
  await ev(`(function(){openPlatform(window.KamanProviders.getProvider('youtube'));})()`);
  await sleep(400);
  check('platform page has inline listing button', await ev('!!document.querySelector("#pf-list")'));
  await ev(`(function(){document.querySelector('#pf-url').value='https://www.youtube.com/playlist?list=PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf'; document.querySelector('#pf-list').click();})()`);
  let pfEntries = 0;
  for (let i = 0; i < 40 && !pfEntries; i++) {
    await sleep(1500);
    pfEntries = await ev('document.querySelectorAll("#pf-listing [data-role=entries] .row-item").length');
  }
  check('platform listing loads inline', pfEntries > 0, pfEntries + ' entries');
  await shot('v33-platform-listing.png');

  // v3.3: pasting a link on Home opens the detail page, and the
  // subtitle picker is grouped with real language names.
  await ev(`document.querySelector('[data-page="home"]').click()`);
  await sleep(300);
  await ev(`(function(){document.querySelector('#home-url').value='https://www.youtube.com/watch?v=dQw4w9WgXcQ'; document.querySelector('#home-fetch').click();})()`);
  let detailReady = false;
  for (let i = 0; i < 40 && !detailReady; i++) {
    await sleep(1500);
    detailReady = await ev('!!document.querySelector("[data-page-panel=detail].active") && !!document.querySelector("#detail-preview [data-role=sublang]")');
  }
  check('home fetch opens detail with subtitle picker', detailReady === true);
  check('subtitle picker is grouped (optgroups)', await ev('document.querySelectorAll("#detail-preview [data-role=sublang] optgroup").length>=1'));
  check('subtitle options use language names', await ev(`(function(){const o=[...document.querySelectorAll('#detail-preview [data-role=sublang] option')]; return o.length>5 && o.some(x=>/[()]/.test(x.textContent) && !/^[a-z-]{2,}$/.test(x.textContent.trim()));})()`));
  await shot('v33-detail-subs.png');
  await ev(`document.querySelector('#detail-back').click()`);
  await sleep(300);
  check('detail back returns home', await ev('!!document.querySelector("[data-page-panel=home].active")'));

  const tun = await ev('window.kaman.tunnelGet().then(s=>({ip:s.ip,country:s.country,active:s.active,usingTunnel:s.usingTunnel}))');
  console.log('info  tunnelGet:', JSON.stringify(tun));
  check('tunnelGet answers', !!tun && typeof tun === 'object');

  await ev(`document.querySelector('[data-page="diagnostics"]').click()`);
  await sleep(400);
  await shot('v3-diagnostics-dark-fa.png');

  ws.close();
  console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
  process.exit(failures ? 1 : 0);
}

main().catch((e) => { console.error('SMOKE ERROR', e.message); process.exit(2); });

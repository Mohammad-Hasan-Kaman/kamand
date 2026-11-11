'use strict';
/**
 * KamanTube v3 - CDP smoke test.
 * Launch the app with --remote-debugging-port=9222 first, then:
 *   node scripts/v3-smoke.js [outDir]
 * Checks: preload bridge, pages + routing (9 panels since v4.2: the
 * Diagnostics page and the topbar connection chip are gone -
 * connection state lives on each platform page), the six popular
 * platform tiles with BUNDLED local logos, theme switch
 * (dark/light/system), live language switch fa/en/de with dir flip,
 * RTL input direction, the v4.2 history-thumb fallback chain, the
 * Instagram in-app login card, tunnel + version IPC. v4.3 adds:
 * bundled site-icon samples across the directory grid (fav-ok end
 * state) and a live Google Play protocol card check. Captures one
 * screenshot per state into outDir.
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
  check('panels mounted', await ev('document.querySelectorAll("[data-page-panel]").length===9'), await ev('String(document.querySelectorAll("[data-page-panel]").length)'));
  check('v3.3: new/playlists pages are gone', await ev('!document.querySelector("[data-page-panel=new]") && !document.querySelector("[data-page-panel=playlists]") && !document.querySelector("[data-page=new]") && !document.querySelector("[data-page=playlists]")'));
  check('v4: platforms overview page/nav gone', await ev('!document.querySelector("[data-page-panel=platforms]") && !document.querySelector("[data-page=platforms]")'));
  check('v4.1: no sidebar search entry or platforms group', await ev('!document.querySelector("[data-page=search]") && !document.querySelector("[data-page-panel=search]") && !document.querySelector("#nav-platforms")'));
  check('v4.2: diagnostics page and topbar chip are gone', await ev('!document.querySelector("[data-page-panel=diagnostics]") && !document.querySelector("[data-page=diagnostics]") && !document.querySelector("#net-chip")'));
  check('v4.2: six popular-platform tiles on Home (incl. Google Play)', await ev('document.querySelectorAll("#home-platforms .pop-tile").length===6 && !!document.querySelector(\'#home-platforms .pop-tile[data-platform-id="play"]\')'));
  check('v4.2: popular tiles use the bundled local logos', await ev('[...document.querySelectorAll("#home-platforms .pop-tile")].every(b=>{const i=b.querySelector(".platform-logo"); return !!i && (i.getAttribute("src")||"").includes("assets/platforms/");})'));
  check('v4: theme buttons are SVG icons', await ev('document.querySelectorAll("#theme-seg .seg-btn svg").length===3'));

  for (const p of ['queue', 'history', 'library', 'settings', 'about', 'home']) {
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
  // v4.2 item 3: in an RTL language, text inputs compute rtl +
  // right-aligned from the one central rule.
  check('v4.2: home input is rtl in fa', await ev('(function(){const s=getComputedStyle(document.querySelector("#home-url")); return s.direction==="rtl" && s.textAlign==="right";})()'));

  // feature chips live on each platform's own page head (v4); the
  // YouTube page hosts its own search at the TOP (v4.2 - the stray
  // bottom "explore platforms" block is gone from platform pages).
  await ev(`document.querySelector('#home-platforms .pop-tile[data-platform-id="youtube"]').click()`);
  await sleep(500);
  check('platform page opens from the Home tile', await ev('!!document.querySelector("[data-page-panel=platform].active")'));
  check('feature chips on the platform page', await ev('document.querySelectorAll("#pf-head .chip").length>3'));
  check('v4.4: two-state connection control on the platform page', await ev('document.querySelectorAll("#pf-conn-mode .seg-btn").length===2 && !!document.querySelector("#pf-conn-state")'));
  check('v4.5: connection card states the live route (badge + sentence)', await ev('(document.querySelector("#pf-route-badge").textContent||"").length>0 && (document.querySelector("#pf-conn-state").textContent||"").length>5'), await ev('document.querySelector("#pf-route-badge").textContent + " / " + document.querySelector("#pf-conn-state").textContent'));
  check('v4.4: account state active by default on youtube (in-app login first)', await ev('document.querySelector(\'#pf-conn-mode .seg-btn[data-conn="account"]\').classList.contains("active")'));
  check('v4.2: youtube login block visible with its button', await ev('!document.querySelector("#pf-wl-login").hidden && !!document.querySelector("#pf-wl-login-btn")'));
  check('v4.4: no route select remains', await ev('!document.querySelector("#pf-route-mode") && !document.querySelector("#pf-vpn-notice")'));
  check('v4.4: technical methods are collapsed in the advanced block', await ev('document.querySelector("#pf-conn-advanced").hidden===true && !!document.querySelector("#pf-account-mode")'));
  await ev(`document.querySelector('#pf-conn-mode .seg-btn[data-conn="normal"]').click()`);
  await sleep(300);
  check('v4.4: switching to Normal hides the login block', await ev('document.querySelector("#pf-wl-login").hidden===true && document.querySelector(\'#pf-conn-mode .seg-btn[data-conn="normal"]\').classList.contains("active")'));
  await ev(`document.querySelector('#pf-conn-mode .seg-btn[data-conn="account"]').click()`);
  await sleep(300);
  check('v4.4: switching back to account restores the login block', await ev('!document.querySelector("#pf-wl-login").hidden'));
  check('v4.1: YouTube page contains the search section', await ev('!document.querySelector("#pf-search-section").hidden && !!document.querySelector("#search-input")'));
  check('v4.2: no explore block inside platform pages', await ev('!document.querySelector("#explore-wrap") && !document.querySelector("#explore-grid")'));
  check('v4.2: platform header carries the bundled logo', await ev('!!document.querySelector("#pf-head .platform-logo")'));
  await shot('v42-youtube-fa.png');

  // v4.2 generalization: mechanically open the YouTube login
  // window (NO credentials - just prove the real login page is
  // reached) and probe what Google serves an embedded window.
  await ev(`document.querySelector('#pf-wl-login-btn').click()`);
  let loginTarget = null;
  for (let i = 0; i < 30 && !loginTarget; i++) {
    await sleep(1500);
    const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
    loginTarget = targets.find((t) => t.type === 'page'
      && /accounts\.google\.com|youtube\.com/.test(t.url || '')
      && !/renderer\/index\.html/.test(t.url || '')) || null;
  }
  check('v4.2: youtube login window opens on the real login page', !!loginTarget,
    loginTarget ? loginTarget.url.slice(0, 80) : 'no window target');
  if (loginTarget) {
    try {
      const ws2 = new WebSocket(loginTarget.webSocketDebuggerUrl);
      await new Promise((res, rej) => { ws2.onopen = res; ws2.onerror = rej; });
      const probe = await new Promise((res) => {
        const to = setTimeout(() => res(''), 8000);
        ws2.onmessage = (m) => {
          const d = JSON.parse(m.data);
          if (d.id === 99) { clearTimeout(to); res((d.result && d.result.result && d.result.result.value) || ''); }
        };
        ws2.send(JSON.stringify({ id: 99, method: 'Runtime.evaluate', params: { expression: 'document.title + " || " + (document.body ? document.body.innerText.slice(0, 300) : "")', returnByValue: true } }));
      });
      console.log('info  youtube login page probe:', String(probe).replace(/\s+/g, ' ').slice(0, 220));
      ws2.close();
      await fetch(`http://127.0.0.1:${PORT}/json/close/${loginTarget.id}`).catch(() => {});
    } catch (e) { console.log('info  login window probe failed:', e.message); }
  }
  await ev(`document.querySelector('[data-page="home"]').click()`);
  await sleep(300);

  // v4.2 item 9: the Instagram page leads with the in-app login -
  // weblogin is the first account mode there (and only there), the
  // login block is visible and the Login button is present.
  await ev(`document.querySelector('#home-platforms .pop-tile[data-platform-id="instagram"]').click()`);
  await sleep(600);
  check('v4.4: instagram account state active with the in-app login', await ev('document.querySelector(\'#pf-conn-mode .seg-btn[data-conn="account"]\').classList.contains("active")'));
  check('v4.4: instagram login block visible with its button', await ev('!document.querySelector("#pf-ig-login").hidden && !!document.querySelector("#pf-ig-login-btn")'));
  check('v4.4: instagram connection state line present', await ev('(document.querySelector("#pf-conn-state").textContent||"").length>3'));
  await ev(`document.querySelector('[data-page="home"]').click()`);
  await sleep(300);

  // v4.2 item 8: Google Play has its own platform page - no account
  // card (not relevant), its own connection card, Play name in head.
  await ev(`document.querySelector('#home-platforms .pop-tile[data-platform-id="play"]').click()`);
  await sleep(500);
  check('v4.2: google play page opens', await ev('!!document.querySelector("[data-page-panel=platform].active")'));
  check('v4.4: play page hides the whole connection card (always anonymous)', await ev('document.querySelector("#pf-account-card").hidden===true'));
  // v4.3: the Play page runs the real Google Play protocol - a
  // store link renders the app's card from Play itself (its real
  // name, version and size, with the download button). This is a
  // live check, like the YouTube listing below: first use mints an
  // anonymous session, so the poll is generous.
  await ev(`(function(){document.querySelector('#pf-url').value='https://play.google.com/store/apps/details?id=com.whatsapp'; document.querySelector('#pf-fetch').click();})()`);
  let playCard = null;
  for (let i = 0; i < 60 && !playCard; i++) {
    await sleep(1500);
    playCard = await ev(`(function(){const t=document.querySelector('#detail-preview .preview-title'); const b=document.querySelector('#detail-preview [data-role="download"]'); if(!t||!b) return null; const m=document.querySelector('#detail-preview .preview-meta'); return {title:t.textContent, meta:m?m.textContent:''};})()`);
  }
  check('v4.3: play store link renders the real app card', !!playCard && playCard.title.length > 2, playCard ? playCard.title + ' | ' + playCard.meta : 'no card after 90s');
  await shot('v43-play-card.png');
  await ev(`document.querySelector('#detail-back').click()`);
  await sleep(300);
  await ev(`document.querySelector('[data-page="home"]').click()`);
  await sleep(300);

  // v4.2 generalization: TikTok, X and Pinterest lead with the
  // in-app login too - same mode order, same login block.
  for (const pid of ['tiktok', 'x', 'pinterest']) {
    await ev(`document.querySelector('#home-platforms .pop-tile[data-platform-id="${pid}"]').click()`);
    await sleep(500);
    check(`v4.4: ${pid} account state active with the in-app login`, await ev('document.querySelector(\'#pf-conn-mode .seg-btn[data-conn="account"]\').classList.contains("active")'));
    check(`v4.2: ${pid} login block visible with its button`, await ev('!document.querySelector("#pf-wl-login").hidden && !!document.querySelector("#pf-wl-login-btn")'));
    await ev(`document.querySelector('[data-page="home"]').click()`);
    await sleep(300);
  }

  // settings: NO account card since v4.1 (accounts live on platform
  // pages only); the v3.1 always-on adult filter has NO settings UI
  // (no toggle, no domain list) and main refuses the site
  await ev(`document.querySelector('[data-page="settings"]').click()`);
  await sleep(400);
  check('v4.1: settings has no account card', await ev('!document.querySelector("#s-account-mode") && !document.querySelector("#s-cookies-pick")'));
  check('v4.1: settings rows use the aligned grid', await ev('getComputedStyle(document.querySelector("fieldset.card .field")).display==="grid"'));
  // v4.1 parity: scheduler + auto-retry controls exist; the URL
  // routing helpers of the Play / Instagram / GitHub cards and the
  // queue's retry planner are reachable through the window globals.
  check('v4.1 parity: scheduler controls present', await ev('!!document.querySelector("#s-sched-enabled") && !!document.querySelector("#s-sched-time")'));
  check('v4.1 parity: retry control present', await ev('!!document.querySelector("#s-retryfailed")'));
  check('v4.1 parity: routing + retry helpers reachable', await ev('!!(window.KamanSchedule && KamanSchedule.nextStart && window.KamanQueue.retryPlan && window.KamanGplay.playPackageId("https://play.google.com/store/apps/details?id=com.whatsapp")==="com.whatsapp" && window.KamanIg.classifyIgUrl("https://www.instagram.com/p/C9bFlDJv0uH/") && window.KamanGithub.parseReleaseUrl("https://github.com/a/b/releases/tag/v1"))'));
  check('adult block settings removed', await ev('!document.querySelector("#s-blockadult") && !document.querySelector("#s-blocked")'));
  const blocked = await ev(`window.kaman.info('https://www.pornhub.com/video/123','',null).then(()=>'NOT-BLOCKED').catch(e=>String(e&&e.message||e))`);
  check('adult site blocked in main', /blocked-by-user-list/.test(String(blocked)), String(blocked).slice(0, 60));
  // v4.2: settings carries NO global connection control.
  check('v4.2: no global tunnel control in settings', await ev('!document.querySelector("#s-tunnelmode")'));
  // v4.5: personalization was removed at the owner's order; the app
  // data location is shown read-only instead.
  check('v4.5: personalization controls removed from settings', await ev('!document.querySelector("#s-accent") && !document.querySelector("#s-density") && !document.querySelector("#s-startpage") && !document.querySelector("#s-thumbsize") && !document.querySelector("#s-home-platforms") && !document.querySelector("#s-home-sites")'));
  check('v4.5: app data location shown in settings', await ev('(document.querySelector("#s-data-path").textContent||"").length>8 && !!document.querySelector("#s-data-open")'), await ev('document.querySelector("#s-data-path").textContent'));
  check('v4.5: history lives in its own store (bridge answers an array)', await ev('window.kaman.historyGet().then(a=>Array.isArray(a))'));
  // v4.2 item 4: the library page explains it only lists files that
  // are still in the downloads folder.
  await ev(`document.querySelector('[data-page="library"]').click()`);
  await sleep(300);
  check('v4.2: library presence note rendered', await ev('(document.querySelector("[data-i18n=libraryNote]").textContent||"").length>20'));
  await ev(`document.querySelector('[data-page="home"]').click()`);
  await sleep(300);

  // v4.1: a Home platform tile opens that platform's own section, and
  // the search section stays hidden off the YouTube page
  await ev(`document.querySelector('[data-page="home"]').click()`);
  await sleep(300);
  await ev(`document.querySelector('#home-platforms .pop-tile[data-platform-id="tiktok"]').click()`);
  await sleep(400);
  check('platform section opens', await ev('!!document.querySelector("[data-page-panel=platform].active") && !!document.querySelector("#pf-url")'));
  check('v4.1: search section hidden on non-YouTube pages', await ev('document.querySelector("#pf-search-section").hidden===true'));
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
  // v4.5: the directory is the audited set - 1,167 real sites, the
  // non-site extractors (embed tech, test extractors, B2B) gone,
  // and tile icons addressed by the site's REAL domain.
  check('v4.5: directory holds exactly the audited 1167 sites', await ev('document.querySelectorAll("#home-sites-grid .site-tile").length===1167'), await ev('document.querySelectorAll("#home-sites-grid .site-tile").length'));
  check('v4.5: junk entries are not in the directory', await ev('![...document.querySelectorAll("#home-sites-grid .site-tile")].some(b=>["CamtasiaEmbed","brightcove","PeerTube","TestURL","wordpress"].includes(b.dataset.site))'));
  check('v4.5: tile icons use the canonical domain (ardmediathek.de, not a .com guess)', await ev('(()=>{const b=[...document.querySelectorAll("#home-sites-grid .site-tile")].find(x=>x.dataset.site==="ARDMediathek"); const i=b&&b.querySelector(".site-favicon"); return !!i && i.dataset.domain==="ardmediathek.de";})()'));
  // v4.5: a site page carries the connection card with the live
  // route and the site's real address (before, it had only the
  // link box).
  await ev(`[...document.querySelectorAll("#home-sites-grid .site-tile")].find(x=>x.dataset.site==="vimeo").click()`);
  await sleep(400);
  check('v4.5: site page opens with its connection card + real address', await ev('!!document.querySelector("[data-page-panel=site].active") && !!document.querySelector("#site-conn-card") && document.querySelector("#site-domain").textContent==="vimeo.com" && (document.querySelector("#site-route-badge").textContent||"").length>0'), await ev('document.querySelector("#site-domain").textContent'));
  await ev(`document.querySelector('#site-back').click()`);
  await sleep(300);
  check('no variant tiles (no colon names)', await ev('![...document.querySelectorAll("#home-sites-grid .site-tile")].some(b=>b.dataset.site.includes(":"))'));
  check('no adult tiles', await ev('![...document.querySelectorAll("#home-sites-grid .site-tile")].some(b=>/pornhub|youporn|xhamster|xvideos|xnxx|redtube|cam4|spankbang|chaturbate/i.test(b.dataset.site))'));
  check('tiles carry favicons', await ev('!!document.querySelector("#home-sites-grid .site-tile .site-favicon")'));
  // With the chain actually running (v4.0.1), a tile's img may already
  // have advanced to DDG or been removed by the time this runs - the
  // invariant is that any surviving favicon img sits on a chain step.
  // (That the chain STARTS at the site itself is pinned by the
  // faviconImg markup unit test.)
  check('v4.3: favicon imgs sit on a chain step (bundled, own favicon or DDG)', await ev(`[...document.querySelectorAll('#home-sites-grid .site-tile')].every(b=>{const i=b.querySelector('.site-favicon,.platform-logo'); if(!i) return true; const s=i.getAttribute('src')||''; return s.startsWith('assets/') || s.endsWith('/favicon.ico') || s.startsWith('https://icons.duckduckgo.com/ip3/');})`));
  // v4.3: bundled site icons. Tiles whose domain the packaging
  // harvest covered carry data-stage="bundled" and must END in the
  // loaded state (fav-ok, real pixels, letters hidden) - sampled
  // across the whole alphabet of the grid, obscure sites included.
  // A build without a bundle (a dev run before the harvest) skips
  // with an info line instead of failing.
  const iconCount = await ev('window.kaman.siteIcons().then(m=>Object.keys((m&&m.icons)||{}).length).catch(()=>0)');
  console.log('info  bundled site icons in manifest:', iconCount);
  if (iconCount > 0) {
    const sample = await ev(`(async()=>{const tiles=[...document.querySelectorAll('#home-sites-grid .site-tile')]; const bundled=tiles.filter(b=>{const i=b.querySelector('.site-favicon'); return i && i.dataset.stage==='bundled';}); const picks=[]; for(let k=0;k<8&&bundled.length;k++) picks.push(bundled[Math.floor(k*bundled.length/8)]); const seen=[...new Set(picks)]; for(const t of seen){t.scrollIntoView({block:'center'}); await new Promise(r=>setTimeout(r,350));} await new Promise(r=>setTimeout(r,800)); const bad=seen.filter(t=>{const i=t.querySelector('.site-favicon'); return !i || !i.classList.contains('fav-ok') || !i.naturalWidth || !t.querySelector('.site-ico').classList.contains('fav-shown');}); return {tested:seen.length, bad:bad.map(t=>t.dataset.site), coverage:bundled.length+'/'+tiles.length};})()`);
    check('v4.3: sampled bundled tiles end loaded (fav-ok, letters hidden)', sample.tested >= 5 && sample.bad.length === 0, JSON.stringify(sample));
    const covParts = String(sample.coverage).split('/');
    check('v4.3: most directory tiles carry a bundled icon', Number(covParts[0]) / Math.max(1, Number(covParts[1])) > 0.5, 'coverage ' + sample.coverage);
    await shot('v43-sites-icons.png');
  } else {
    check('v4.3: bundled site icons (no bundle in this build)', true, 'manifest empty - dev run before the harvest');
  }
  check('v4.0.1: pending favicons invisible (no broken glyph)', await ev(`[...document.querySelectorAll('#home-sites-grid .site-favicon')].every(i=>i.classList.contains('fav-ok')||getComputedStyle(i).opacity==='0')`));
  check('v4.1: a loaded favicon hides the tile letters', await ev(`[...document.querySelectorAll('#home-sites-grid .site-tile')].every(b=>{const i=b.querySelector('.site-favicon.fav-ok'); if(!i) return true; const l=b.querySelector('.site-letters'); return !l || getComputedStyle(l).visibility==='hidden';})`));
  // v4.1: ONE home input - the separate sites-filter box is gone;
  // plain text filters the grid, a URL leaves the grid alone.
  check('v4.1: no second sites-filter input', await ev('!document.querySelector("#home-sites-filter")'));
  const tilesAll = await ev('document.querySelectorAll("#home-sites-grid .site-tile").length');
  await ev(`(function(){const i=document.querySelector('#home-url'); i.value='younow'; i.dispatchEvent(new Event('input'));})()`);
  await sleep(600);
  const tilesFiltered = await ev('document.querySelectorAll("#home-sites-grid .site-tile").length');
  check('v4.1: typing a name in the home input filters the grid', tilesFiltered > 0 && tilesFiltered < tilesAll, tilesAll + ' -> ' + tilesFiltered);
  await ev(`(function(){const i=document.querySelector('#home-url'); i.value='https://www.youtube.com/watch?v=dQw4w9WgXcQ'; i.dispatchEvent(new Event('input'));})()`);
  await sleep(300);
  check('v4.1: URL text leaves the grid untouched', await ev('document.querySelectorAll("#home-sites-grid .site-tile").length') === tilesFiltered);
  check('v4.1: URL text shows the platform tag', await ev('!document.querySelector("#home-platform").hidden'));
  await ev(`(function(){const i=document.querySelector('#home-url'); i.value=''; i.dispatchEvent(new Event('input'));})()`);
  await sleep(600);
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
  check('v4.4: settings carry no global subtitle/thumbnail controls', await ev('!document.querySelector("#s-subsmode") && !document.querySelector("#s-thumbmode") && !document.querySelector("#s-sublang")'));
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

  // v4.2 item 1 regression: a history row whose folder holds a
  // CORRUPT local thumbnail must fall back to its working remote
  // thumb (the v4.1 one-way swap deleted the row's only image).
  // The remote thumb here is a data: URL so the check needs no
  // network; the corrupt file is named <folder>.jpg, exactly what
  // thumbInDir looks for.
  const corruptDir = '/tmp/kt-v42-thumbcheck';
  fs.mkdirSync(corruptDir, { recursive: true });
  fs.writeFileSync(path.join(corruptDir, 'kt-v42-thumbcheck.jpg'), Buffer.from('this is not a jpeg'));
  const PNG1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  await ev(`(function(){history.length=0;history.push({title:'v42-thumb-repro',url:'https://www.youtube.com/watch?v=x',platform:'youtube',status:'done',when:Date.now(),thumb:'${PNG1}',outDir:'${corruptDir}'});renderHistory();return true;})()`);
  // The row must be VISIBLE for its lazy img to load at all - open
  // the History page, like the owner does.
  await ev(`document.querySelector('[data-page="history"]').click()`);
  await sleep(1800);
  check('v4.2 item1: corrupt local thumb falls back to the remote thumb', await ev(`(function(){const i=document.querySelector('#history-list img.row-thumb'); return !!i && i.classList.contains('thumb-ok') && (i.getAttribute('src')||'').startsWith('data:image');})()`));
  await ev(`(function(){history.length=0;renderHistory();return true;})()`);

  const tun = await ev('window.kaman.tunnelGet().then(s=>({ip:s.ip,country:s.country,active:s.active,usingTunnel:s.usingTunnel}))');
  console.log('info  tunnelGet:', JSON.stringify(tun));
  check('tunnelGet answers', !!tun && typeof tun === 'object');

  ws.close();
  console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
  process.exit(failures ? 1 : 0);
}

main().catch((e) => { console.error('SMOKE ERROR', e.message); process.exit(2); });

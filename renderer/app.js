'use strict';
/**
 * KamanTube v4 - renderer.
 * Pages: home, platform, site, detail, queue, library (downloaded
 * files and history in one section since v4.7), settings, about
 * (v4.2: the Diagnostics page and the topbar
 * connection chip are gone - connection state lives on each
 * platform page; v4.1: no sidebar Search page and no sidebar
 * Platforms group - YouTube search lives inside the YouTube
 * platform page, and the platforms are large tiles on Home).
 * All network work goes through the
 * main process (window.kaman); this file owns UI state only.
 * Queue updates are targeted DOM writes keyed by job id - the list
 * is never rebuilt on a progress event (no flicker).
 */

const qs = (s, r) => (r || document).querySelector(s);
const qsAll = (s, r) => [...(r || document).querySelectorAll(s)];
const K = window.kaman;
const P = window.KamanProviders;
const Q = window.KamanQueue;
const A = window.KamanAccounts;
const R = window.KamanRoutes;
const FL = window.KamanFiles;
const GP = window.KamanGplay;
const SV = window.KamanServices;
const PSC = window.KamanPageScan;

/* ------------------------------------------------------------ icons --- */
const IC = {
  home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  grid: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/></svg>',
  plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  playlist: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h12M4 10h12M4 14h7"/><path d="m15 14 6 3.5-6 3.5z"/></svg>',
  queue: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v10m0 0 4-4m-4 4L8 9"/><path d="M4 17v3h16v-3"/></svg>',
  history: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/><path d="M12 7v5l3 3"/></svg>',
  library: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
  settings: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3.2"/><path d="M19 12a7 7 0 0 0-.14-1.4l2-1.55-2-3.46-2.36.95A7 7 0 0 0 14.1 5.1L13.72 2.6h-3.44L9.9 5.1a7 7 0 0 0-2.4 1.44l-2.36-.95-2 3.46 2 1.55a7 7 0 0 0 0 2.8l-2 1.55 2 3.46 2.36-.95a7 7 0 0 0 2.4 1.44l.38 2.5h3.44l.38-2.5a7 7 0 0 0 2.4-1.44l2.36.95 2-3.46-2-1.55c.1-.45.14-.92.14-1.4z"/></svg>',
  activity: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12h4l2.5-6 5 12L17 12h4"/></svg>',
  info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><path d="M12 8h.01"/></svg>',
  folder: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
  play: '<svg viewBox="0 0 24 24" fill="currentColor" stroke="none"><path d="M7 4.5v15l13-7.5z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" fill="currentColor" stroke="none"><rect x="6" y="4" width="4.5" height="16" rx="1"/><rect x="13.5" y="4" width="4.5" height="16" rx="1"/></svg>',
  x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 5l14 14M19 5L5 19"/></svg>',
  trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9 7V4h6v3m-8 0 1 13h8l1-13"/></svg>',
  copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg>',
  dl: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11m0 0 4-4m-4 4-4-4"/><path d="M4 20h16"/></svg>',
  up: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5m0 0-6 6m6-6 6 6"/></svg>',
  down: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14m0 0 6-6m-6 6-6-6"/></svg>',
  sun: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
  moon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 13.5A8.5 8.5 0 1 1 10.5 4a7 7 0 0 0 9.5 9.5z"/></svg>',
  monitor: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M9 20h6m-3-4v4"/></svg>',
  gif: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7.5 5v14M16.5 5v14M3 9.5h4.5M3 14.5h4.5M16.5 9.5H21M16.5 14.5H21"/></svg>',
};
function icon(name) { return IC[name] || ''; }
qsAll('[data-ico]').forEach((el) => { el.innerHTML = icon(el.dataset.ico); });

/* ------------------------------------------------------------ state --- */
let T = {};
let LANG = 'fa';
let page = 'home';
let proxy = '';
let net = { state: 'checking', ip: null, country: null, usingTunnel: false, protocol: null };
let downloadsDir = '';
const cfg = {
  theme: 'system',
  // Connection mode (v6.0.0): 'auto' until boot reads the
  // stored one - see the boot loader and routes.effectivePolicy.
  connMode: 'auto',

  // Quality is per CONTENT since v4.10 (owner's order): each
  // download's own preview asks, starting from best, and nothing
  // is remembered per platform. (v4.7-v4.9 kept a per-platform
  // remembered cap; he rejected it - "quality must be specified
  // for each content, not each platform".)
  platformAccounts: {},
  // Per-platform download folders (v6.1.0, owner's order): a
  // platform id maps to the folder ITS downloads land in, when
  // the user set one on that platform's page; anything unset
  // falls back to the global downloads folder. Persisted as the
  // 'platformDirs' setting.
  platformDirs: {},
  // Simultaneous downloads (v6.1.0, owner's order - this
  // supersedes the v4.6 "no download settings" rule for this
  // one control): 'auto' lets the app pick the number from the
  // connection it observes (queue.autoConcurrencyForSpeed over
  // the solo-download speeds sampled below); a number is the
  // user's own fixed choice. Persisted as 'concurrencyMode'.
  // cfg.concurrency stays the EFFECTIVE number pump() reads,
  // recomputed whenever the mode or the samples change. The
  // rest of the v4.6 policy stands: no speed limit (full speed
  // - aria2 multi-connection on the direct route, concurrent
  // fragments on the tunnel route), and a failed job's retries
  // are policy, not a setting (v6.0.0): network-class failures
  // re-queue without a cap until the job finishes or the user
  // cancels (queue.retryPlanFor); hard failures end at once.
  concurrencyMode: 'auto',
  concurrency: 3, rateLimitKb: 0,
  // Download the thumbnail/cover picture file next to the media
  // (r7c, #1/#10/#20/#31): OFF by default - a thumbnail used to be
  // written with every video whether the user wanted it or not, so
  // every download carried a surprise extra image. The download
  // preview offers it per content (a checkbox when the content has
  // a thumbnail), and Settings holds the global default. Persisted
  // as 'downloadThumb'; the per-content choice always wins.
  downloadThumb: false,
  // The v4.2 personalization keys (accent, density, startPage,
  // thumbSize, homeShowPlatforms, homeShowSites) were removed in
  // v4.5 at the owner's order; values already stored under them are
  // simply never read again.
};

// r7c copy (downloadThumb, thumbOptIn, scTrack, scPlaylist,
// playlistProgress) used to live inline here in fa+en only - it
// now lives in src/i18n.js in all 7 languages; the call sites
// above read T.* directly.
let RTL = true;
const PLATFORM_COLORS = { youtube: '#e62117', pinterest: '#c8232c', instagram: '#b83a7d', tiktok: '#3aa6a0', x: '#888', play: '#00a0ff', web: '#c8871a' };
const NAV_KEYS = { home: 'navHome', detail: 'detailTitle', platform: 'navPlatforms', site: 'supportedSites', scan: 'scanTitle', queue: 'navQueue', library: 'navLibrary', settings: 'navSettings', about: 'navAbout' };

const fmtBytes = (kb) => {
  if (!kb || kb <= 0) return '';
  const mb = kb / 1024;
  return mb >= 1024 ? (mb / 1024).toFixed(2) + ' GB' : mb >= 1 ? mb.toFixed(1) + ' MB' : Math.round(kb) + ' KB';
};
const fmtDur = (s) => {
  if (!s) return '';
  s = Math.round(s);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : String(m)) + ':' + String(ss).padStart(2, '0');
};
const fmtViews = (n) => {
  if (!n) return '';
  const loc = { fa: 'fa-IR', zh: 'zh-CN' }[LANG] || LANG;
  try { return new Intl.NumberFormat(loc, { notation: 'compact' }).format(n); }
  catch (_) { return String(n); }
};
// Publish date for the detail card: yt-dlp, FxTwitter and the
// Instagram API all arrive as YYYYMMDD; a display string (Aparat's
// Persian sdate) passes through as-is.
const fmtDate = (d) => {
  const s = String(d || '').trim();
  if (!s) return '';
  const m = /^(\d{4})(\d{2})(\d{2})$/.exec(s);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : s;
};
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function toast(msg, isErr) {
  const box = qs('#toasts');
  // Coalesce repeats and cap the stack (v5.0.4, team review): a
  // 100-file scan download used to stack a hundred "done" toasts
  // in the corner, each living 4.2 s. The same message now bumps
  // a counter on its own toast instead, and the box holds at
  // most three toasts - the newest events stay readable.
  for (const el of box.children) {
    if (el.dataset && el.dataset.msg === msg) {
      const n = (Number(el.dataset.n) || 1) + 1;
      el.dataset.n = String(n);
      el.textContent = `${msg} ×${n}`;
      return;
    }
  }
  while (box.children.length >= 3) box.firstChild.remove();
  const el = document.createElement('div');
  el.className = 'toast' + (isErr ? ' err' : '');
  el.dataset.msg = msg;
  el.dataset.n = '1';
  el.textContent = msg;
  box.appendChild(el);
  setTimeout(() => el.remove(), 4200);
}

/** Toast carrying one action button (e.g. Fetch for a copied link). */
function toastAction(msg, btnLabel, fn) {
  const box = qs('#toasts');
  const el = document.createElement('div');
  el.className = 'toast toast-action';
  const span = document.createElement('span');
  span.textContent = msg;
  const b = document.createElement('button');
  b.className = 'btn btn-small btn-primary';
  b.textContent = btnLabel;
  b.addEventListener('click', () => { el.remove(); fn(); });
  el.append(span, b);
  box.appendChild(el);
  setTimeout(() => el.remove(), 12000);
}

/* -------------------------------------------------------- i18n -------- */
function applyStrings() {
  document.documentElement.lang = LANG;
  document.documentElement.dir = RTL ? 'rtl' : 'ltr';
  qsAll('[data-i18n]').forEach((el) => { const v = T[el.dataset.i18n]; if (v) el.textContent = v; });
  qsAll('[data-i18n-title]').forEach((el) => { const v = T[el.dataset.i18nTitle]; if (v) el.title = v; });
  // Round 19, item 16: the nav buttons carry their label in a
  // span, so a screen reader saw an icon-only button with no
  // name - the same key now names the button too.
  qsAll('[data-i18n-aria]').forEach((el) => { const v = T[el.dataset.i18nAria]; if (v) el.setAttribute('aria-label', v); });
  qs('#page-title').textContent = T[NAV_KEYS[page]] || '';
  qs('#home-url').placeholder = T.homeInputPh || '';
  qs('#search-input').placeholder = T.searchPlaceholder || '';
  qs('#lib-search').placeholder = T.librarySearchPlaceholder || '';
  const pfUrl = qs('#pf-url'); if (pfUrl) pfUrl.placeholder = T.pastePlaceholder || '';
  const scanOther = qs('#scan-login-other-input'); if (scanOther) scanOther.placeholder = T.scanLoginOtherSitePh || '';
  const scanUrl = qs('#scan-url'); if (scanUrl) scanUrl.placeholder = T.scanInputPh || '';
  const siteUrl = qs('#site-url'); if (siteUrl) siteUrl.placeholder = T.scanInputPh || '';
  const langSel = qs('#lang-select'); if (langSel) langSel.value = LANG;
  if (page === 'platform' && curPlatform) {
    qs('#page-title').textContent = T[curPlatform.nameKey] || '';
    // The platform header is baked markup (name + note), not
    // data-i18n nodes: rebuild it in the new language (v5.0.4,
    // team review - a live language switch used to leave the
    // header behind in the old language).
    paintPfHead(curPlatform);
    paintPfDirRow();
  }
  if (page === 'site' && curSiteDisplay) qs('#page-title').textContent = curSiteDisplay;
  renderPopularPlatforms();
  renderQueue();
  renderHistory();
  paintConcurrencyHint();
  updateOverall();
  paintSiteLoginBtn();
}

/* -------------------------------------------------------- theme ------- */
function effectiveTheme() {
  if (cfg.theme === 'dark' || cfg.theme === 'light') return cfg.theme;
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}
function applyTheme() {
  document.documentElement.dataset.theme = effectiveTheme();
  qsAll('#theme-seg .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.themePick === cfg.theme));
  const sel = qs('#s-theme'); if (sel) sel.value = cfg.theme;
}
window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => { if (cfg.theme === 'system') applyTheme(); });
async function setTheme(v) {
  cfg.theme = v;
  applyTheme();
  await K.themeSet(v);
}

/* -------------------------------------------------------- router ------ */
function go(p) {
  page = p;
  // A site page belongs to Home: keep the parent nav entry highlighted
  // on sub-pages. (Platform pages have no sidebar entry since v4.1.)
  qsAll('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.page === p
    || (p === 'site' && b.dataset.page === 'home')));
  qsAll('[data-page-panel]').forEach((s) => s.classList.toggle('active', s.dataset.pagePanel === p));
  qs('#page-title').textContent = T[NAV_KEYS[p]] || '';
  qs('#pages').scrollTop = 0;
  if (p === 'library') setLibTab(libTab);
}
qsAll('.nav-btn').forEach((b) => b.addEventListener('click', () => go(b.dataset.page)));

/* -------------------------------------------------------- network ----- */
/* Connection state is kept only as data (v4.2): the global status
 * chip, the Diagnostics page and the global connection settings are
 * gone - connection display lives on each platform page's own
 * Connection card (owner's order). The tunnel engine itself is
 * untouched; this snapshot still drives per-URL routing and the
 * platform cards' live state line. */
let wasUsingTunnel = false;
K.onTunnelStatus((s) => {
  net = { ...net, ...s };
  proxy = s && s.usingTunnel && s.port ? `socks5h://127.0.0.1:${s.port}` : '';
  renderConnCards();
  // A route appearing can un-stick jobs queued while the tunnel was down.
  if (s && s.usingTunnel) pump();
  // History rows rendered before the tunnel settled may have lost
  // their remote thumbnails to the dead route (v4.2): rebuild the
  // list once when the tunnel comes up so they get a second chance
  // through the live route.
  if (s && s.usingTunnel && !wasUsingTunnel && history.length) renderHistory();
  wasUsingTunnel = !!(s && s.usingTunnel);
});

/* ------------------------------------------------- download queue ----- */
/**
 * A job: { id, url, title, platform, thumb, kind, formatId, formatLabel,
 * subLang, subLangs, subAutoLangs, subsMode, thumbMode, outDir, playlistId,
 * headers, sha256, sha1, priority, seq,
 * status, pct, downloadedKb, totalKb, speedKb, eta, error }
 * status: queued | downloading | merging | paused | done | skipped | failed | canceled
 * priority/seq drive start order (src/queue.js): highest priority first,
 * insertion order breaks ties; all-default priorities behave as FIFO.
 */
const jobs = new Map();
let jobSeq = 0;
let insertSeq = 0;
const history = [];

async function persistQueue() {
  // v6.0.0: a job that is DOWNLOADING when the app closes is
  // persisted too, as 'queued' - before, only queued/paused
  // jobs were saved, so an interrupted download lost its record
  // at relaunch and could not be continued even though its
  // .part still sat on disk. On restore the boot pump restarts
  // it and every engine resumes the partial. Failed jobs are
  // saved as failed: their record (and the retry button on
  // their row) survives the restart the same way.
  // Round 21, item 5 (candidate 5): a CANCELED job is saved
  // the same way - before, the filter dropped it, so the row
  // vanished on relaunch and the .part it left behind could
  // only be resumed by pasting the link again. A restored
  // canceled row sits idle (the boot pump only starts
  // 'queued' jobs) with its «تلاش دوباره» button, and
  // resumeJob() re-queues it onto the same .part via
  // --continue, exactly like a same-session retry.
  const snap = [...jobs.values()]
    .filter((j) => ['queued', 'paused', 'downloading', 'merging', 'failed', 'canceled'].includes(j.status))
    .map((j) => {
      // Round 25, P4: only pct was zeroed, so a job restarting
      // at boot read "0%" next to the old attempt's sizes (the
      // starting state needs both counters at zero). Idle rows
      // keep their bytes; resumeJob resets them on retry.
      const restarts = j.status === 'queued' || j.status === 'downloading' || j.status === 'merging';
      return {
        ...j,
        status: (j.status === 'downloading' || j.status === 'merging') ? 'queued' : j.status,
        pct: 0, speedKb: 0, eta: '',
        ...(restarts ? { downloadedKb: 0, totalKb: 0, speedEma: 0 } : {}),
      };
    });
  try { await K.settingSet('queueV3', snap); } catch (_) { /* non-fatal */ }
}
async function persistHistory() {
  try { await K.historySet(history.slice(0, 200)); } catch (_) { /* non-fatal */ }
}

/**
 * Account access: the app never asks for or stores a password. It
 * either reads the signed-in session from the user's own browser, or
 * the user's own cookies.txt file - only with the explicit mode
 * chosen, never by default. Since v4.1 the mode lives ENTIRELY on
 * each platform's own page (there is no global Settings card and no
 * 'inherit'); every platform defaults to 'off', and directory sites
 * get no account options at all. Resolution lives in src/accounts.js
 * (shared with the unit tests).
 */
function accountOpts(url) {
  return A.resolveForUrl(cfg.platformAccounts, url, P.detect);
}
/**
 * Connection route for one URL (v4.4): there is no user-facing
 * route choice anymore - the platform page shows only the two
 * connection modes (normal / my account) and the app itself
 * decides the route. The built-in defaults in src/routes.js are
 * the whole policy: 'auto' (the app decides) everywhere, 'direct'
 * for Aparat (an Iranian service - the tunnel is a detour for it).
 * Stored v4.1-v4.3 platformRoutes are no longer read.
 *
 * v6.0.0: the per-URL policy comes from routes.policyForUrl -
 * the platform defaults refined by the measured table (a site
 * proven to download on the user's own connection stays direct;
 * an Iranian host is direct; a tunnel-only site is pinned to
 * the tunnel) - and the user's connection mode
 * (routes.effectivePolicy over cfg.connMode) wins over all of
 * it: 'direct' keeps everything on their own connection, and
 * 'tunnel' sends everything through the app's own separate
 * connection.
 */
function sitePolicyFor(url) {
  // 6.2.23: this read a bare `SD` that no script defines (the
  // table is window.KamanSiteData), so the lookup threw, the
  // policy module swallowed it as "no measurement", and every
  // measured site - Twitch included - silently fell back to
  // 'auto': pinned to the tunnel snapshot with no direct leg
  // when that egress refused it. Name the table properly.
  const SD = (typeof window !== 'undefined') ? window.KamanSiteData : null;
  return R.policyForUrl(url, P.detect, (u) => (SD ? SD.routeForUrl(u) : null));
}
function routeArgFor(url) {
  return R.routeArg(R.effectivePolicy(cfg.connMode, sitePolicyFor(url)), proxy);
}
/* Quality memory lived here until v4.10 (qualityCapFor /
 * rememberQuality, a per-platform height cap). Removed at the
 * owner's order: quality is chosen per content at download time
 * and never carried across downloads or platforms. A stored
 * platformQuality setting from older versions is never read. */
function jobOptions(input) {
  // Subtitle placement is not a global setting (v4.4): the download
  // preview asks per download, and only when the content actually
  // offers subtitles. The thumbnail default IS a global setting
  // again (r7c, #1): 'downloadThumb' off means no thumbnail file
  // unless this download's own preview asked for one - the old
  // 'always written next to the video' rule is what surprised the
  // user with an extra image per video. Library/History visuals do
  // not depend on it: a video without a sidecar image gets a frame
  // grabbed from the video itself. Jobs created without a preview
  // (queue restore, listings) use these defaults.
  const base = {
    subsMode: 'separate', thumbMode: cfg.downloadThumb ? 'separate' : 'disabled',
    rateLimitKb: cfg.rateLimitKb || 0,
  };
  if (!input || input.useAccount !== false) Object.assign(base, accountOpts(input && input.url) || {});
  return base;
}
/** Instant client-side mirror of the main-process site block. */
function urlBlocked(url) {
  return P.isBlocked(url);
}

/* Jobs enqueue() refused as duplicates (v5.0.4, team review):
 * callers toast "already in queue" for these instead of the
 * old behaviour - enqueue toasted "added" itself AND the
 * caller toasted it again, claiming an addition that never
 * happened, twice. A WeakSet keeps the mark off the persisted
 * job objects. */
const dupJobs = new WeakSet();
function toastEnqueued(j) {
  if (!j) return;
  toast(dupJobs.has(j) ? T.alreadyInQueue : T.addedToQueue);
}

/** The subfolder a job's downloads live under (v6.1.0, owner
 * addition): the platform's brand name for platform jobs, the
 * site's name for downloads belonging to a known site (its
 * host when the site has no listed name), and nothing for a
 * bare link - those keep landing in the base folder itself.
 * A caller that knows the owner better than the URL does (the
 * scan results, which belong to the scanned page's site) says
 * so through input.ownerName. */
const PLATFORM_FOLDER_NAMES = {
  youtube: 'YouTube', instagram: 'Instagram', tiktok: 'TikTok',
  pinterest: 'Pinterest', x: 'X', play: 'Google Play',
  soundcloud: 'SoundCloud', aparat: 'Aparat',
};
function jobOwnerName(input, url, platformKey) {
  if (input.ownerName) return input.ownerName;
  if (PLATFORM_FOLDER_NAMES[platformKey]) return PLATFORM_FOLDER_NAMES[platformKey];
  // The origin/page URL names the service (r7c, #2/#25): a job whose
  // URL is a resolved stream address lives on a CDN host, so looking
  // the service up from it named a meaningless folder after the CDN
  // ("playback.media-streaming.soundcloud.cloud"). The page the user
  // pasted (input.originUrl) names the real service instead.
  const lookupUrl = (input && input.originUrl) || url;
  const svc = SV.serviceForUrl(lookupUrl);
  if (svc) return svc.name;
  if (SV.isCatalogued(lookupUrl)) return SV.svcHostOf(lookupUrl) || '';
  return '';
}

/** A file name's stem (no extension), for a file job's own folder. */
function fileStem(name) {
  const n = String(name || '');
  const dot = n.lastIndexOf('.');
  return dot > 0 ? n.slice(0, dot) : n;
}
function enqueue(input) {
  const url = String(input.url || '').trim();
  if (!url) return null;
  if (urlBlocked(url)) { toast(T.blockedMsg, true); return null; }
  const formatId = input.formatId || 'best';
  const platformKey = input.platform || P.detect(url) || 'web';
  // The SoundCloud coercion's format (r7c, #27): a track enqueued as
  // 'video'/'best' is stored as 'audio' - the duplicate check must
  // compare against the stored shape, or the same track queues twice.
  const effScKind = FL.soundCloudKind(input.originUrl || url, input.infoType);
  const effFormatId = (effScKind && (input.kind || 'video') === 'video') ? 'audio' : formatId;
  // Round 25, Q25-4: the duplicate check compares canonical URLs,
  // not the raw string - youtu.be/<id>, watch?v=<id>&t=30s and
  // www.youtube.com/watch?v=<id> are the same video, and queuing
  // it twice ran two yt-dlp processes onto one output file / shared
  // .part. The job keeps the URL the user pasted; only the
  // comparison is canonicalised (FL.sameJobUrl, src/files.js).
  const sameUrl = (a, b) => (FL.sameJobUrl ? FL.sameJobUrl(a, b) : a === b);
  for (const j of jobs.values()) {
    if (sameUrl(j.url, url) && j.formatId === effFormatId && ['queued', 'downloading', 'merging', 'paused'].includes(j.status)) {
      dupJobs.add(j); // already there - the caller words the toast
      go('queue');
      return j;
    }
    // Round 23, N22: the same quality on a row that already
    // ended (canceled/failed) resumes THAT row instead of
    // queueing a second one - the hunt watched a re-add make a
    // third row that resumed from the same shared .part. The
    // reset mirrors resumeJob (counters, error, retry state).
    // A finished row (done/skipped) returns as-is with the
    // already-in-queue toast: the file is on disk, so there is
    // nothing to download. Re-downloading a finished file whose
    // disk copy was deleted needs the row deleted first (the
    // per-row delete exists for that) - a deliberate trade-off,
    // recorded in the round-23 report.
    if (sameUrl(j.url, url) && j.formatId === effFormatId && ['canceled', 'failed'].includes(j.status)) {
      j.status = 'queued'; j.error = ''; j.pct = 0; j.downloadedKb = 0; j.eta = ''; j.speedKb = 0; j.speedEma = 0; j.frozen = false; j.phase = '';
      j.retryCount = 0; j.retryAt = 0; j.userCanceled = false; j.routeUsed = undefined;
      paintJob(j); persistQueue(); pump();
      go('queue');
      return j;
    }
    if (sameUrl(j.url, url) && j.formatId === effFormatId && ['done', 'skipped'].includes(j.status)) {
      dupJobs.add(j); // already there - the caller words the toast
      go('queue');
      return j;
    }
  }
  // A single file's own content folder (r7c, #2): a direct file used
  // to land bare in the platform folder (or the downloads root when
  // the platform had none), with no folder of its own - a lone APK
  // or PDF sat next to every other download. It now gets a folder
  // named after the file's own title stem, unless the caller already
  // named one (an Instagram post, a multi-part Play app).
  const fileSubDir = (input.kind === 'file' && !input.subDir)
    ? FL.contentFolderName(fileStem(input.title || input.fileName || 'download'), '')
    : (input.subDir || '');
  const job = {
    id: 'j' + Date.now().toString(36) + (++jobSeq).toString(36),
    url, title: input.title || url,
    maxHeight: input.maxHeight || 0,
    // Round 12, item 2: the height this download asked for
    // (the quality picker's row, or 'best' = the top height the
    // extractor offered). Feeds ONLY the engine's re-download
    // check - never the format selector (see
    // _qualityVariantForDownload in src/yt.js).
    requestedHeight: input.requestedHeight || 0,
    // Round 25, YT-SKIP-2: the row's fps/HDR/codec ride the job
    // next to its height, so the engine's skip decision can tell
    // a 1080p30 file from a 1080p60 request. 0 / null / '' all
    // mean 'unknown' - 'best', playlist rows and pre-fix jobs.
    requestedFps: input.requestedFps || 0,
    requestedHdr: input.requestedHdr === true ? true : (input.requestedHdr === false ? false : null),
    requestedCodec: input.requestedCodec || '',
    platform: platformKey,
    thumb: input.thumb || '', kind: input.kind || 'video',
    formatId, formatLabel: input.formatLabel || '',
    subLang: input.subLang || '',
    subLangs: Array.isArray(input.subLangs) ? input.subLangs : [],
    subAutoLangs: Array.isArray(input.subAutoLangs) ? input.subAutoLangs : [],
    priority: Number.isFinite(input.priority) ? input.priority : 0,
    seq: ++insertSeq,
    // The landing folder (v6.1.0): the base is an explicit
    // folder for this download, then the platform's own folder
    // when the user set one, then the global folder - and the
    // platform/site subfolder (plus a caller's own tail: a scan
    // page's folder, an uploader's folder, a package folder)
    // is composed inside it, so downloads never mix with the
    // user's other files.
    outDir: FL.composeJobDir(
      FL.pickDownloadDir(input.outDir, cfg.platformDirs[platformKey], downloadsDir),
      jobOwnerName(input, url, platformKey),
      fileSubDir),
    fileName: input.fileName || '',
    fileExt: input.fileExt || '',
    // Completion evidence (v6.1.0): the source's duration for
    // media, the exact promised size for store files - the
    // engine's landing checks hold the file to both.
    duration: input.duration || 0,
    expectedSize: input.expectedSize || 0,
    // Round 17, item 2: the selected formats' size sum (bytes),
    // the download total's ceiling - 0 when the caller did not
    // know it (playlist/scan/file jobs), and the engine falls
    // back to 2x the first estimate.
    sizeCap: input.sizeCap || 0,
    // Round 21, N1 (a): the button-promised file size (bytes),
    // video+audio for video-only rows, as-is for muxed rows,
    // exact sizes only - the engine's progress denominator from
    // the first line. 0 when unknown or guessed; the engine
    // then takes the honest join path instead.
    expectedTotal: input.expectedTotal || 0,
    // Page-scan picks carry this flag so the engine downloads them
    // through the scan session (v4.9) - without it the flag the
    // scan card sets never reaches the main process.
    fromScan: !!input.fromScan,
    headers: input.headers && typeof input.headers === 'object' ? input.headers : null,
    sha256: input.sha256 || '', sha1: input.sha1 || '',
    retryCount: 0, retryAt: 0, userCanceled: false,
    playlistId: input.playlistId || null,
    // The page the user pasted, for folder naming (r7c, #2): the
    // job URL itself can be a resolved stream address on a CDN
    // host, which names no service at all.
    originUrl: input.originUrl || '',
    // SoundCloud labelling (r7c, #25): every SoundCloud item
    // carries whether it is a track or a playlist, so the queue and
    // the details page can say what it is instead of showing a bare
    // pile of entries. 'kind' stays the engine's media kind
    // ('video'/'audio'/...) and is never reused for this.
    scKind: FL.soundCloudKind(input.originUrl || url, input.infoType),
    playlistTitle: input.playlistTitle || '',
    status: 'queued', pct: 0, downloadedKb: 0, totalKb: 0, speedKb: 0, eta: '', error: '',
    // Round 19, items 6/17: per-attempt clocks, set by the pump
    // when the job starts (0 until then). startedAt feeds the
    // "starting download" elapsed time; lastProgressAt feeds the
    // stalled-tail check in paintJobProgress.
    startedAt: 0, lastProgressAt: 0,
    ...jobOptions(input),
    ...(input.subsMode ? { subsMode: input.subsMode } : {}),
    ...(input.thumbMode ? { thumbMode: input.thumbMode } : {}),
    // Resolved direct URLs (Aparat): the detail/scan page resolved
    // the page into a { height: direct mp4 URL } map - it must ride
    // the job, or the engine falls back to the page URL and the
    // download can never succeed (v6.1.1 fix). The same holds for a
    // Pinterest image pin's direct image URL (v6.1.2). sourceId is
    // the resolved page's own id (pin id, video hash) for the
    // engine's output filename - without it a Pinterest image
    // landed as "[aparat]".
    ...(input.directMap ? { directMap: input.directMap } : {}),
    // A resolved DASH manifest (Reddit): the direct URL is a
    // ladder, not one file - the engine must pick video+audio
    // from it instead of '-f best' (src/yt.js).
    ...(input.directManifest ? { directManifest: true } : {}),
    // 6.1.49: video-only (the picture without the sound) rides
    // the job like directManifest does - enqueue builds the job
    // field by field, so the flag must be named here and in the
    // pump's IPC payload or the engine never sees it.
    ...(input.videoOnly ? { videoOnly: true } : {}),
    ...(input.sourceId ? { sourceId: input.sourceId } : {}),
    // Round 7: the IG post page (item 3 - the engine re-downloads
    // from it when a file lands silent) and the Play bundle parts
    // (item 12 - base + splits + OBB as one job). enqueue() builds
    // the job field by field, so new fields must be named here.
    ...(input.sourceUrl ? { sourceUrl: input.sourceUrl } : {}),
    ...(input.pkg ? { pkg: input.pkg } : {}),
    ...(Array.isArray(input.parts) ? { parts: input.parts } : {}),
  };
  // A SoundCloud item is audio (r7c, #27): the preview used to enqueue
  // a track as kind 'video', so the engine merged it into an .mp4 -
  // a fragmented file, or MP3 bytes under an .mp4 name with a broken
  // timeline - that no player can seek. As kind 'audio' it comes
  // down as a regular .m4a with a full index (verified: moov first,
  // correct duration, seek works). The engine's own audio path does
  // the conversion; the queue only has to ask for it.
  if (job.scKind && job.kind === 'video') {
    job.kind = 'audio'; job.formatId = 'audio'; job.formatLabel = T.audioOnly || '';
  }
  jobs.set(job.id, job);
  renderQueueItem(job);
  reorderQueueDom();
  updateQueueChrome();
  persistQueue();
  pump();
  return job;
}

function activeCount() {
  let n = 0;
  for (const j of jobs.values()) if (j.status === 'downloading' || j.status === 'merging') n++;
  return n;
}

/* ------------------------------------------- download core --------
 * Download management lives in the core (v4.6, owner's order):
 * the full-speed transfer policy and the auto-retry plan are
 * fixed policy on cfg, the queue itself (pause / resume /
 * priority / persistence) is the management surface, and the
 * old one-shot start scheduler is removed entirely - a queued
 * job starts when its turn comes. One control joined Settings
 * in v6.1.0 at the owner's order: how many downloads run at
 * once, with Automatic (the app measures and decides) as the
 * default - see cfg.concurrencyMode and effectiveConcurrency. */

/**
 * The folder one platform's downloads land in (v6.1.0): the
 * user's per-platform choice when set, else the global
 * downloads folder. Pure over (cfg.platformDirs, downloadsDir)
 * so the rule is the same at enqueue time everywhere.
 */
function platformDirFor(platform) {
  const own = cfg.platformDirs && cfg.platformDirs[platform];
  return own || downloadsDir;
}

/* The Automatic concurrency sampler (v6.1.0): while exactly one
 * download is active, its speed is what this connection gives a
 * single download - the number the app picks its parallelism
 * from. An exponential average keeps one spike from swinging
 * the choice; the pick itself is queue.autoConcurrencyForSpeed
 * (pure, unit-tested). The effective number is recomputed on a
 * slow cadence and whenever the mode changes, and pump() runs
 * right after, so a raised cap fills its new slots at once and
 * a lowered one simply starts nothing new (running downloads
 * are never cut). */
let soloSpeedKb = 0;
let lastAutoPickAt = 0;
/* Automatic's own pick, kept apart from cfg.concurrency (the
 * effective number). Until 6.2.4 both lived in cfg.concurrency:
 * choosing a manual number overwrote Automatic's pick, so
 * switching back to Automatic read the stale manual number as
 * the "Automatic" one - the Settings hint named it and the pump
 * applied it until the next solo-speed sample. The manual choice
 * must never write here; only the speed sampler does. */
let autoPick = 3;
function noteSoloSpeed(speedKb) {
  if (!(speedKb > 0)) return;
  soloSpeedKb = soloSpeedKb ? Math.round(soloSpeedKb * 0.6 + speedKb * 0.4) : speedKb;
  const now = Date.now();
  if (now - lastAutoPickAt > 15000) {
    lastAutoPickAt = now;
    const pick = Q.autoConcurrencyForSpeed(soloSpeedKb);
    if (pick !== autoPick) {
      autoPick = pick;
      if (cfg.concurrencyMode === 'auto') {
        cfg.concurrency = pick;
        paintConcurrencyHint();
        pump();
      }
    }
  }
}
function effectiveConcurrency() {
  if (cfg.concurrencyMode !== 'auto') {
    const n = parseInt(cfg.concurrencyMode, 10);
    return Number.isFinite(n) && n >= 1 && n <= 6 ? n : 3;
  }
  return autoPick || 3;
}
function applyConcurrencyMode() {
  if (cfg.concurrencyMode === 'auto' && soloSpeedKb > 0) {
    // Returning to Automatic: re-pick from the live speed sample
    // at once, so the hint and the cap name the real Automatic
    // number now, not whatever was effective before the switch.
    autoPick = Q.autoConcurrencyForSpeed(soloSpeedKb);
    lastAutoPickAt = Date.now();
  }
  cfg.concurrency = effectiveConcurrency();
  paintConcurrencyHint();
  pump();
}
/** The Settings hint under the concurrency control: in
 * Automatic it names the number the app is using right now. */
function paintConcurrencyHint() {
  const el = qs('#s-conc-now');
  if (!el) return;
  el.textContent = cfg.concurrencyMode === 'auto'
    ? (T.concAutoNow || '').replace('{n}', effectiveConcurrency())
    : '';
}

/* Queue decision log (6.2.3): the owner watched two downloads
 * sit queued beside a running one while Settings said three at
 * a time, and nothing on the PC could say why. Every pump
 * decision that starts or holds a job is recorded in queue.log
 * next to the other app data: the effective cap and where it
 * came from (Automatic's speed sample or the manual pick), how
 * many are active and queued, what started, and why each held
 * job did not. Identical consecutive decisions are written
 * once, so progress events cannot flood the file. */
let lastQueueLogSig = '';
function logQueueDecision(free, batch) {
  try {
    if (!K.queueLog) return;
    const now = Date.now();
    const startedIds = new Set(batch.map((j) => j.id));
    const queued = [...jobs.values()].filter((j) => j.status === 'queued' && !startedIds.has(j.id));
    if (!batch.length && !queued.length) return;
    const held = queued.map((j) => j.id + ':' + (j.retryAt && j.retryAt > now ? 'retry-backoff' : 'cap-full'));
    const sig = [effectiveConcurrency(), cfg.concurrencyMode, activeCount() + batch.length, queued.length,
      batch.map((j) => j.id).join(','), held.join(',')].join('|');
    if (sig === lastQueueLogSig) return;
    lastQueueLogSig = sig;
    K.queueLog('pump cap=' + effectiveConcurrency()
      + ' mode=' + cfg.concurrencyMode
      + ' soloKb=' + Math.round(soloSpeedKb || 0)
      + ' active=' + (activeCount() + batch.length)
      + ' queued=' + queued.length
      + ' free=' + free
      + ' started=[' + batch.map((j) => j.id).join(',') + ']'
      + ' held=[' + held.join(',') + ']');
  } catch (_) { /* the log is best-effort */ }
}

let pumping = false;
let pumpAgain = false;
async function pump() {
  // Re-entrancy guard + batch marking: pump() is called from enqueue,
  // tunnel-up and every terminal download event. Before v3.2 a second
  // call could run while the first was suspended, see the same jobs
  // as still queued and hand them out again - the concurrency cap
  // leaked and the queue never visibly formed. The whole batch is
  // marked 'downloading' synchronously, so the cap accounting never
  // depends on an await.
  // 6.2.3: the guard must not DROP a call, and the pump must not
  // await a download. A Play bundle's engine promise resolves only
  // when the bundle finishes, so the old `await K.download(...)`
  // held `pumping` true for the whole bundle and every enqueue
  // during it returned at the guard - two downloads added beside a
  // running bundle sat queued until it finished while Settings
  // said three at a time (reproduced live on 6.2.2). Downloads now
  // spawn without blocking the pump (a spawn failure lands in the
  // .catch below and re-pumps), and a call that arrives mid-pump
  // sets pumpAgain so it runs the moment this pass ends.
  if (pumping) { pumpAgain = true; return; }
  pumping = true;
  try {
    for (;;) {
      const free = Math.max(1, effectiveConcurrency()) - activeCount();
      // Auto-retry backoff: a re-queued job waits out its pause in
      // the queue (visible, with its attempt badge) and is only
      // eligible once retryAt has passed.
      const eligible = [...jobs.values()].filter((j) => !j.retryAt || j.retryAt <= Date.now());
      const batch = Q.takeNext(eligible, free);
      logQueueDecision(free, batch);
      if (!batch.length) break;
      for (const j of batch) {
        j.status = 'downloading';
        j.retryAt = 0;
        // Round 19, item 17: the attempt's own clock - the row's
        // "starting download" state counts from here, and the
        // staleness check in paintJobProgress counts from the
        // last progress line. Both reset per attempt, never
        // carried over a retry.
        j.startedAt = Date.now();
        j.lastProgressAt = 0;
        j.frozen = false;
        // Route per job (v4.1): an explicit route flip (geo-block
        // retry) pins direct; otherwise the URL's policy decides
        // (v6.0.0: the measured per-site policy under the user's
        // connection mode). routePolicy is remembered so the
        // geo-flip below never overrides a job pinned to the
        // tunnel - by measurement or by the connection mode.
        j.routePolicy = R.effectivePolicy(cfg.connMode, sitePolicyFor(j.url));
        j.route = j.forceDirect ? 'direct'
          : (j.forceTunnel ? (proxy || 'direct-first') : routeArgFor(j.url));
        // The engine reports the route it actually starts on; until
        // then the pump's decision stands in for the row's label
        // (v6.1.5) - a stale report from a previous attempt must not
        // survive a re-queue.
        j.routeUsed = undefined;
        // 'direct-first' spawns direct in the main process, so
        // it is not a tunnel use for the geo-flip's bookkeeping.
        j.usedProxy = (j.route && j.route !== 'direct' && j.route !== 'direct-first') ? j.route : '';
        paintJob(j);
      }
      for (const j of batch) {
        K.download({
            id: j.id, url: j.url, title: j.title,
            // SoundCloud stays audio at the choke point too (r7c, #27):
            // a job carrying the scKind stamp but still marked 'video'
            // (restored, or built by a path that bypassed enqueue) must
            // not slip through to the engine as a video.
            kind: (j.scKind && j.kind === 'video') ? 'audio' : j.kind,
            maxHeight: j.maxHeight || undefined,
            requestedHeight: j.requestedHeight || undefined,
            requestedFps: j.requestedFps || undefined,
            requestedHdr: j.requestedHdr ?? undefined,
            requestedCodec: j.requestedCodec || undefined,
            formatId: j.formatId === 'best' ? 'best' : j.formatId,
            subLang: j.subLang || undefined,
            subLangs: j.subLangs && j.subLangs.length ? j.subLangs : undefined,
            subAutoLangs: j.subAutoLangs && j.subAutoLangs.length ? j.subAutoLangs : undefined,
            // A restored job predating the thumbnail setting has no
            // thumbMode (r7c, #1): the engine's own default would write
            // a thumbnail - the global setting decides instead.
            subsMode: j.subsMode, thumbMode: j.thumbMode || (cfg.downloadThumb ? 'separate' : 'disabled'),
            rateLimitKb: j.rateLimitKb || 0,
            cookiesBrowser: j.cookiesBrowser || undefined,
            cookiesFile: j.cookiesFile || undefined,
            // Round 25, V-1 (blocker): the in-app login rides the
            // job as webLogin (jobOptions/accountOpts) and main
            // turns it into the derived cookies file - but the
            // pump never sent it, so every weblogin download ran
            // anonymously and Vimeo (login mandatory since round
            // 8) died on 'The web client only works when logged-in'.
            webLogin: j.webLogin || undefined,
            outDir: j.outDir || downloadsDir,
            fileName: j.fileName || undefined,
            fileExt: j.fileExt || undefined,
            // Page-scan jobs must reach the engine flagged, or their
            // files download cookieless and shielded sites answer
            // with an HTML page instead of the file (v4.9).
            fromScan: j.fromScan || undefined,
            // Resolved direct URLs ride the IPC payload too (v6.1.1
            // fix): without this the map dies in the renderer even
            // though the job carries it.
            directMap: j.directMap || undefined,
            // 6.2.25: the poster URL rides too - a direct-file
            // job's thumbnail sidecar is fetched by the engine
            // from it (yt-dlp's generic extractor has no
            // thumbnail for a direct media URL), and without
            // this line the URL died in the renderer.
            thumb: j.thumb || undefined,
            // The resolved page's own id (v6.1.2): the engine pins
            // the output filename to it instead of "[aparat]".
            sourceId: j.sourceId || undefined,
            headers: j.headers || undefined,
            sha256: j.sha256 || undefined,
            sha1: j.sha1 || undefined,
            duration: j.duration || undefined,
            expectedSize: j.expectedSize || undefined,
            sizeCap: j.sizeCap || undefined,
            expectedTotal: j.expectedTotal || undefined,
            // Round 10 (Agent A finding, fixed here): the engine
            // reads these four fields, but the pump dropped them.
            // A Play bundle reached the engine with no parts, so
            // it "finished" at once with zero files on disk; a
            // Reddit DASH job lost its manifest flag and fell back
            // to plain '-f best'; an Instagram file job lost the
            // page URL its silent-audio repair needs.
            parts: j.parts || undefined,
            pkg: j.pkg || undefined,
            directManifest: j.directManifest || undefined,
            videoOnly: j.videoOnly || undefined,
            sourceUrl: j.sourceUrl || undefined,
        }, j.route).catch((e) => {
          // Round 23, N17: a spawn that fails only because the
          // tunnel is still coming up ('tunnel-unavailable'
          // from withProxy, after a route change) is not a
          // failed download - the row re-queues with a 15 s
          // backoff and the pump retries it, instead of failing
          // the row outright (the hunt watched the flip back to
          // the tunnel fail the row; it resumed only after the
          // auto relaunch). Any other spawn failure fails the
          // row as before, with its history entry.
          if (/tunnel-unavailable/.test(String(e && e.message || e))) {
            j.status = 'queued'; j.retryCount = (j.retryCount || 0) + 1;
            j.retryAt = Date.now() + 15000; j.error = terminalErrorText(j, String(e && e.message || e)); j.eta = ''; j.speedKb = 0; j.speedEma = 0;
            // Round 25, P4: this re-queue kept the previous
            // attempt's counters ("54%" through the backoff, no
            // starting state on the next attempt). Reset like resumeJob.
            j.pct = 0; j.downloadedKb = 0; j.totalKb = 0; j.frozen = false; j.phase = '';
            paintJob(j); persistQueue(); updateOverall();
            setTimeout(() => { if (jobs.get(j.id) === j && j.status === 'queued') pump(); }, 15250);
          } else {
            j.status = 'failed';
            // Round 19, item 9: the invoke rejection used to land
            // raw on the row ("Error invoking remote method
            // 'yt:download': Error: tunnel-unavailable") - it goes
            // through the same human mapping as engine errors.
            j.error = terminalErrorText(j, String(e && e.message || e));
            paintJob(j);
            pushHistory(j);
          }
          // The failed/re-queued row freed its slot: fill it now.
          pump();
        });
      }
    }
  } finally {
    pumping = false;
  }
  updateQueueChrome();
  if (pumpAgain) { pumpAgain = false; pump(); }
}

// Round 21, N3: one pin, two jobs, one history entry. A
// Pinterest pin enqueues a video job AND an image job with the
// SAME url, and each terminal event writes its own entry - the
// Dyson pin showed as "skipped" 21:52:51 and "done" 21:52:58,
// which reads as a duplicate. An entry for the same URL that
// lands inside a short window merges into the newest entry
// instead: the history records the pin once, not once per
// medium. The window is 120 s - the pin's two rows finish
// seconds apart, while a genuine re-download minutes later
// stays its own entry. Status precedence: a completed download
// is the record that matters, so 'done' survives a later
// 'skipped' for the same URL (the image finishing after the
// video must not demote the pin to "already downloaded");
// 'failed' outranks 'skipped' the same way. Pure (no DOM) and
// self-contained (its numbers live inside it), revived by the
// test - keep it that way.
// Round 22, N3: the 120 s window was not enough - pin 498's
// video finished ~7 minutes after its image skipped, so the pin
// still shows two entries. Entries of DIFFERENT kinds for the
// same URL are the two halves of one pin, so they merge while
// the pin is still one ongoing download: within PIN_WINDOW_MS
// of the existing entry, or while that entry is still
// 'skipped' (its first half landed but the second half - e.g.
// a long video finishing after its image skipped - has not).
// Round 25, Q25-3: the N3 merge had NO time cap at all, so a
// genuine re-download 8 hours later was swallowed into the old
// entry and left no record of its own. Once the entry records
// a completed pin ('done'), a later cross-kind arrival is a
// fresh download and gets its own entry. PIN_WINDOW_MS is 30
// minutes, not 120 s: the halves can finish ~7 minutes apart,
// and a slow second half must still merge - the cap only has
// to separate "same session" from "hours later". Both kinds
// must be known: entries written before this change carry no
// kind and keep the window rule below, so same-kind pairs still
// need the 120 s window and a genuine re-download minutes later
// stays its own entry.
function mergeHistoryEntry(list, entry, nowMs) {
  const WINDOW_MS = 120000;
  const PIN_WINDOW_MS = 1800000; // 30 minutes, round 25 Q25-3
  const rank = (s) => ({ done: 3, failed: 2, skipped: 1 }[s] || 0);
  const items = Array.isArray(list) ? list.slice() : [];
  const now = Number(nowMs) || Date.now();
  const mergeInto = (idx) => {
    const old = items[idx];
    items[idx] = {
      ...old,
      ...entry,
      status: rank(entry.status) >= rank(old.status) ? entry.status : old.status,
      when: entry.when || now,
    };
    return items;
  };
  const pinPair = (a, b) => (a === 'video' && b === 'image') || (a === 'image' && b === 'video');
  if (entry && entry.kind) {
    const idx = items.findIndex((it) => it && it.url === entry.url && it.kind && pinPair(it.kind, entry.kind));
    if (idx >= 0) {
      // Round 25, Q25-3: the pin halves merge only while the pin
      // is still one ongoing download - inside the pin window,
      // or while the old entry is still 'skipped' (its second
      // half has not landed yet). A completed pin hours old
      // does not swallow a genuine re-download: fall through
      // to the window rule / a fresh entry below.
      const old = items[idx];
      const fresh = (now - Number(old.when || 0)) <= PIN_WINDOW_MS;
      if (fresh || old.status === 'skipped') {
        mergeInto(idx);
        const [row] = items.splice(idx, 1);
        items.unshift(row);
        return items.slice(0, 200);
      }
    }
  }
  const top = items[0];
  if (top && top.url && entry && top.url === entry.url
    && (now - Number(top.when || 0)) <= WINDOW_MS) {
    mergeInto(0);
    return items;
  }
  items.unshift(entry);
  return items.slice(0, 200);
}

function pushHistory(j) {
  const merged = mergeHistoryEntry(history, {
    title: j.title, url: j.url, platform: j.platform, thumb: j.thumb,
    status: j.status, when: Date.now(), outDir: j.fileDir || j.outDir || downloadsDir,
    scKind: j.scKind || null, kind: j.kind || null,
  }, Date.now());
  history.length = 0;
  history.push(...merged);
  persistHistory();
  renderHistory();
}

/**
 * The user-facing text for a job's terminal failure. Known engine
 * codes map to their localized explanations; everything else is
 * the engine's own (truncated) wording. Play file jobs get two
 * extra mappings: a digest mismatch is said plainly (the file was
 * not what Google Play declared, and it was removed), and a
 * transport-stage failure is reported as a connection problem -
 * a bare "aria2c exited with code 1" would blame the app for a
 * route that failed.
 */
function terminalErrorText(j, em) {
  // Round 19, item 9: a queue row showed the raw IPC rejection
  // ("Error invoking remote method 'yt:download': Error:
  // tunnel-unavailable") - strip the invoke prefix and the bare
  // "Error:" first, then map the known engine failures to short
  // human words below; the raw text never stays the main message.
  em = String(em || '').replace(/^Error invoking remote method '[^']+':\s*/, '').replace(/^Error:\s*/, '');
  if (/integrity check failed/i.test(em)) {
    return T.playIntegrity || em.slice(0, 240);
  }
  if (j && j.platform === 'play'
    && /aria2c exited|curl download failed|curl: \(|HTTP 403|HTTP 404|errorCode=22|status=403|timed out|ECONN|ENOTFOUND|EAI_AGAIN|socket hang up/i.test(em)) {
    return T.playRouteHint || em.slice(0, 240);
  }
  // Round 19, item 9: known engine failures, in the user's own
  // words. The tunnel-not-ready code is the zombie-row text from
  // the round-19 hunt; the 451 is TikTok's tunnel-egress refusal
  // (gated on TikTok, so another site's 451 never borrows the
  // wording); "No video formats found" is the Pinterest pin with
  // no video - other hosts fall back to the existing no-media
  // string, since YouTube answers the same words while rotating
  // clients. A timeout is a slow fetch, not a wrong link.
  if (/tunnel-unavailable/.test(em)) return T.errTunnelNotReady || em.slice(0, 240);
  if (/451|Unavailable For Legal Reasons/.test(em) && ((j && j.platform === 'tiktok') || /TikTok/i.test(em))) return T.errTikTokBlocked || em.slice(0, 240);
  // Round 25, F2: an Instagram CDN link is signed - a 403 means
  // the signature expired (the queued URL went stale across an
  // app restart or hours of waiting), not a broken connection;
  // say so plainly instead of showing curl's raw "error: 403".
  if (j && j.platform === 'instagram' && /\b403\b/.test(em)) {
    return T.errIgLinkExpired || em.slice(0, 240);
  }
  if (/reddit-egress-blocked/.test(em)) return T.errRedditBlocked || em.slice(0, 240);
  if (/bilibili-egress-blocked/.test(em)) return T.siteRefusedPlain || em.slice(0, 240);
  // Twitch (6.2.23): the offline-channel sentence in the user's
  // words, never the raw extractor line on the queue row.
  if (/not currently live/i.test(em)) return T.errTwitchOffline || em.slice(0, 240);
  if (/only available to subscribers|subscribers only|subscriber-only/i.test(em)) return T.errTwitchSubOnly || em.slice(0, 240);
  if (/linkedin-login-needed/.test(em)) return T.linkedinLoginNeeded || em.slice(0, 240);
  if (/linkedin-signed-in-refused/.test(em)) return T.noMediaFound || em.slice(0, 240);
  if (j && j.platform === 'linkedin' && /HTTP Error 403\b|HTTP 403\b/i.test(em)) return T.linkedinLoginNeeded || em.slice(0, 240);
  // LinkedIn (6.2.16): a post with no extractable video (image
  // or text post, or a restricted one) says so plainly.
  if (j && j.platform === 'linkedin' && /Unable to extract video/i.test(em)) return T.noMediaFound || em.slice(0, 240);
  if (/No video formats found/i.test(em)) {
    return ((j && j.platform === 'pinterest') || /Pinterest/i.test(em))
      ? (T.errNoVideoFormats || em.slice(0, 240))
      : (T.noMediaFound || em.slice(0, 240));
  }
  if (/timed out|ETIMEDOUT|\btimeout\b/i.test(em)) return T.errFetchTimeout || em.slice(0, 240);
  if (/blocked-by-user-list/.test(em)) return T.blockedMsg || em;
  if (/DRM protection|known to use DRM/i.test(em)) return T.streamMatchFailed || em.slice(0, 240);
  if (/Unsupported URL/i.test(em)) return T.errUnsupportedUrl || em.slice(0, 240);
  if (/HTTP Error 412|Precondition Failed/i.test(em)) return T.siteRefusedPlain || em.slice(0, 240);
  if (/^rename-failed/.test(em)) return T.renameFailedHint || em.slice(0, 240);
  // Round 25, E4: the age gate shares the "Sign in to confirm"
  // wording with the bot wall, but waiting never fixes it - only
  // a signed-in account does. It gets its own message, never the
  // bot-check hint (same split as friendlyError / YT-AGE-1).
  if (/confirm your age|age[- ]restricted|age[- ]gated|age verification/i.test(em)) return T.ageGateNeeded || em.slice(0, 240);
  if (/Sign in to confirm|not a bot/i.test(em)) return T.botCheckHint || em.slice(0, 240);
  // Round 25, E4: a region lock is terminal now (see queue.js),
  // so the row must say so in the user's words instead of
  // leaking the raw extractor sentence.
  if (/not made this video available in your country|not available in your (country|region)|geo[- ]restricted/i.test(em)) return T.errGeoBlocked || em.slice(0, 240);
  if (/login required|sign in|cookies|only works when logged-in|members-only|join this channel/i.test(em) && !j.cookiesBrowser && !j.cookiesFile) {
    return T.loginNeededHint || em.slice(0, 240);
  }
  // 6.2.28: a removed/private item ("[dailymotion] xbt11zm: Not
  // found") says so plainly, and no unknown engine sentence stays
  // the queue row's answer either.
  if (/\bnot found\b|HTTP Error 404\b|HTTP 404\b|video unavailable|private video|has been removed/i.test(em)) return T.errNotFound || T.downloadFailed;
  return T.downloadFailed;
}

K.onYtEvent((e) => {
  const j = jobs.get(e.id);
  if (!j) return;
  // The connection the job actually runs on (v6.1.5, round 5):
  // the engine reports it at start and whenever the job moves
  // routes mid-download; the queue row's label follows it.
  if (e.type === 'start' || e.type === 'route') {
    if (typeof e.routeIsTunnel === 'boolean') { j.routeUsed = e.routeIsTunnel; paintJob(j); }
    return;
  }
  if (e.type === 'parts') {
    // Round 23, N21: the engine reports the exact .part paths
    // this run resumes from - retention keeps those paths, not
    // the whole video id (a cancelled Rick row used to lock
    // BOTH Rick .parts). Persists with the job (persistQueue
    // spreads the whole job object); a done row clears it (see
    // the done branch below - a finished row locks nothing).
    if (Array.isArray(e.paths) && e.paths.length) {
      j.partPaths = [...new Set([...(j.partPaths || []), ...e.paths.map(String)])];
      persistQueue();
    }
    return;
  }
  if (e.type === 'progress') {
    // The engine already aggregates across the job's files; clamp here
    // too so a late event from a previous attempt can never move the
    // bar backwards. Explicit resets (resume, route flip) set pct = 0
    // in their own branches, not through progress events.
    j.pct = Math.max(j.pct || 0, e.pct || 0);
    // Take the event's downloaded as-is, clamped to the event total
    // (round 8, item 5): the old Math.max kept the ballooned HLS peak
    // on screen even after the engine's total converged. The bar
    // itself (pct) still never goes backwards - see the line above.
    j.downloadedKb = e.total > 0 ? Math.min(e.downloaded || 0, e.total) : (e.downloaded || 0); j.totalKb = e.total || j.totalKb || 0;
    // Round 21, N1 (b): a rescaled event is the one exception to
    // the clamp above - a part joined late and the scope grew, so
    // the honest pct sits below the peak the old scope earned and
    // the bar may fall to it. The event is flagged by the engine;
    // anything else still never moves backwards. The phase names
    // the audio part; a plain event clears it.
    if (e.rescaled) j.pct = e.pct || 0;
    j.phase = e.phase || '';
    // Round 15, item 4: one progress line's speed is one sample,
    // so a quiet line reads "17 KB/s" next to a ~450 KB/s average -
    // the row shows an exponential moving average instead.
    const rawSpeed = e.speed || 0;
    j.speedEma = j.speedEma ? Math.round(j.speedEma * 0.7 + rawSpeed * 0.3) : rawSpeed;
    j.speedKb = j.speedEma; j.eta = zeroEta(e.eta) ? '' : (e.eta || '');
    j.lastProgressAt = Date.now();
    // Round 20, item 6: the engine flags a progress event whose
    // values repeated unchanged for 5 s - the row's speed and ETA
    // are frozen, not live. A normal event clears the flag.
    j.frozen = !!e.frozen;
    paintJobProgress(j);
    updateOverall();
    // The Automatic concurrency sampler (v6.1.0): a lone
    // download's speed is the connection's solo speed.
    if (e.speed > 0 && activeCount() === 1) noteSoloSpeed(e.speed);
    return;
  }
  if (e.type === 'merging') { j.status = 'merging'; j.eta = ''; j.speedKb = 0; paintJob(j); return; }
  if (e.type === 'warning') {
    // Only the subtitle token maps to the subtitle text (v5.0.4,
    // team review): every warning used to be announced as a
    // subtitle failure - the fallback to the real message was
    // unreachable because the dictionary string always exists.
    toast(e.message === 'subtitles-failed' ? T.subFailed : friendlyError(e.message, j.url), false);
    return;
  }
  if (e.type === 'done') {
    // Round 14, item 1: a run that moved 0 bytes of media - the
    // file was already on disk at the asked quality - keeps its
    // own row status instead of borrowing "done": the row says
    // "already downloaded", the toast already did since round 13.
    j.status = e.skipped ? 'skipped' : 'done'; j.pct = 100; j.eta = ''; j.speedKb = 0;
    // 6.1.41: a job whose title is still a raw URL (a SoundCloud
    // set row enqueued before the background title fill landed)
    // takes the landed file's name as its row title - the file
    // was always named right, only the row was not. paintJob
    // refreshes the visible title from j.title below.
    if (e.file && /^https?:\/\//.test(j.title || '')) j.title = fileStem(String(e.file));
    // Round 23, N21: a finished row locks nothing - its .part
    // paths are cleared, so the cleanup can reclaim them.
    j.partPaths = undefined;
    // Round 20, item 2: the row's total is the last progress
    // estimate, and it can end below the real file (Golden Berry
    // best: row 201.9/210.1 MB, file 215.9 MB; the Pinterest
    // video row ended on its 21 KB thumbnail-part total). The
    // engine verified the landed file, so the done event carries
    // its real size: the finished row shows the file that is
    // actually on disk, downloaded and total alike.
    if (e.size > 0) { j.totalKb = Math.round(e.size / 1024); j.downloadedKb = j.totalKb; }
    if (e.dir) j.fileDir = e.dir; // the video's own folder (v3.2)
    // Round 13, item 2: a run that moved 0 bytes of media - the
    // file was already on disk at the asked quality - says so.
    // The old toast called every finish "download finished",
    // including a re-download that fetched nothing.
    paintJob(j); pushHistory(j); toast(e.skipped ? T.downloadSkipped : T.downloadDone);
    persistQueue(); pump(); updateOverall();
    return;
  }
  if (e.type === 'canceled') {
    // Round 22, N17: a cancel that is really a route-change
    // restart (see restartJobForRoute) must not flip the
    // re-queued row back to "canceled" - the job is already
    // queued again and the pump owns it now.
    if (j.routeRestart) { j.routeRestart = false; persistQueue(); pump(); updateOverall(); return; }
    if (j.status !== 'paused') { j.status = 'canceled'; j.eta = ''; j.speedKb = 0; paintJob(j); }
    persistQueue(); pump(); updateOverall();
    return;
  }
  if (e.type === 'error') {
    if (j.status === 'paused') return;
    // Iranian direct-first fallback (v6.1.0, owner's corrected
    // order): the job ran direct, as Iranian hosts must by
    // default; a retryable failure means this host apparently
    // needs the other road, so the job flips ONCE to the app's
    // separate connection and tries again there. A hard failure
    // (the file is gone) does not flip - the other route would
    // meet the same answer.
    // Round 25, E4: a geo failure is hard (isRetryableFailure
    // says false) yet per-egress - the tunnel exit sits in
    // another country, so direct-first still earns its one flip
    // to the tunnel here. After the flip the hard list ends
    // the job instead of re-queueing it for ever.
    if (!j.routeFlipped && j.routePolicy === 'direct-first' && (Q.isRetryableFailure(e.message, j) || Q.isGeoBlocked(e.message))) {
      j.routeFlipped = true;
      j.forceTunnel = true;
      j.status = 'queued'; j.pct = 0; j.error = terminalErrorText(j, String(e.message || '')); j.eta = ''; j.speedKb = 0; j.speedEma = 0;
      paintJob(j); persistQueue(); pump(); updateOverall();
      return;
    }
    // Per-site route flip: the tunnel exit is geo-blocked by some sites
    // (TikTok answers HTTP 451). Retry the job once on the direct route.
    // A platform the user pinned to the tunnel never flips (v4.1).
    if (!j.routeFlipped && j.usedProxy && j.routePolicy !== 'tunnel' && /451|Unavailable For Legal|not available in your (country|region)|geo/i.test(String(e.message || ''))) {
      j.routeFlipped = true;
      j.forceDirect = true;
      j.status = 'queued'; j.pct = 0; j.error = terminalErrorText(j, String(e.message || '')); j.eta = ''; j.speedKb = 0; j.speedEma = 0;
      paintJob(j); persistQueue(); pump(); updateOverall();
      return;
    }
    // Auto-retry (v6.0.0, the owner's 2 GB rule): a job cut by
    // the network re-queues itself WITHOUT an attempt cap, after
    // a growing pause - it keeps resuming its partial until it
    // finishes or the user cancels. A hard failure (the file is
    // gone, a sign-in was refused) ends at once with its
    // message. The row shows the attempt number while it waits
    // and runs. A job the user cancelled never reaches here as
    // 'downloading', and retryPlanFor refuses cancelled jobs
    // outright.
    // Round 31 (6.1.44): the last error stays on the row while
    // it waits out its backoff - the row already wears the
    // retry badge, but without the reason the user cannot tell
    // WHY it keeps retrying (Streamable Adebayor cycled 70
    // times with an empty row). A fresh attempt hides it again
    // (see paintJob), and a user reset clears it. (The note
    // lives here, not inside the branch: the P4 test reads the
    // reset within 300 chars of the retryCount line.)
    const plan = Q.retryPlanFor(j, Q.isRetryableFailure(e.message, j));
    if (plan.retry && (j.status === 'downloading' || j.status === 'merging')) {
      j.retryCount = plan.attempt;
      j.status = 'queued'; j.pct = 0; j.downloadedKb = 0; j.error = terminalErrorText(j, String(e.message || '')); j.eta = ''; j.speedKb = 0; j.speedEma = 0;
      j.retryAt = Date.now() + plan.delayMs;
      paintJob(j); persistQueue(); updateOverall();
      setTimeout(() => { if (jobs.get(j.id) === j && j.status === 'queued') pump(); }, plan.delayMs + 250);
      return;
    }
    j.status = 'failed'; j.eta = ''; j.speedKb = 0;
    j.error = terminalErrorText(j, String(e.message || ''));
    paintJob(j); pushHistory(j); toast(T.downloadFailed, true);
    persistQueue(); pump(); updateOverall();
  }
});

/* ---- queue DOM: build once per job, then targeted updates only ------ */
/**
 * The connection label for a queue row (v6.1.5, round 5): 'Aether'
 * when the job rides the app's helper route, the localized
 * 'Direct' on the user's own connection. The engine's 'start' /
 * 'route' events are the truth (the route a fallback actually
 * picked); before the job starts, the pump's own route decision
 * stands in. No label while the route is undecided (a job whose
 * route the main process has not picked yet).
 */
function jobRouteLabel(j) {
  if (typeof j.routeUsed === 'boolean') return j.routeUsed ? 'Aether' : (T.routeBadgeOwn || '');
  if (j.usedProxy) return 'Aether';
  if (j.route === 'direct' || j.route === 'direct-first') return T.routeBadgeOwn || '';
  return '';
}
function statusText(j) {
  return {
    queued: T.statusQueued, downloading: T.statusDownloading, merging: T.statusMerging,
    paused: T.statusPaused, done: T.statusDone, skipped: T.statusSkipped, failed: T.statusFailed, canceled: T.statusCanceled,
  }[j.status] || j.status;
}
function jobEl(j) { return qs(`[data-job-id="${j.id}"]`); }

/**
 * A thumbnail that never loads must not sit as a black box
 * (round 7, item 38): in the dark theme the pending thumb's
 * placeholder is near-black, and an X thumbnail that hangs
 * (pbs.twimg.com unreachable while the route is down) fires
 * neither load nor error, so the row kept a black rectangle
 * where the picture should be. If the image is still pending
 * after 15 s, drop it - the row keeps its text, like a failed
 * thumb. Local thumbnails load in milliseconds; 15 s is ample.
 */
function armThumbTimeout(img) {
  if (!img) return;
  setTimeout(() => {
    if (img.isConnected && img.classList.contains('thumb-pending')) img.remove();
  }, 15000);
}
function renderQueueItem(j) {
  const list = qs('#queue-list');
  const el = document.createElement('div');
  el.className = 'row-item';
  el.dataset.jobId = j.id;
  el.innerHTML = `
    ${j.thumb ? `<img class="row-thumb thumb-img thumb-pending" src="${esc(j.thumb)}" alt="" loading="lazy">` : ''}
    <div class="row-main">
      <div class="row-title bidi" title="${esc(j.title)}">${esc(j.title)}</div>
      <div class="row-meta">
        <span class="status" data-f="status"></span>
        <span class="kind-badge">${esc(T[P.getProvider(j.platform).nameKey] || j.platform)}</span>
        ${j.scKind ? `<span>${esc(j.scKind === 'playlist' ? (T.scPlaylist || '') : (T.scTrack || ''))}</span>` : ''}
        <span class="mono" data-f="pct"></span>
        <span data-f="sizes"></span>
        <span data-f="speed"></span>
        <span data-f="eta"></span>
      </div>
      <div class="bar"><div class="bar-fill" data-f="fill"></div></div>
      <div class="row-err bidi" data-f="err"></div>
    </div>
    <div class="row-actions" data-f="actions"></div>`;
  list.appendChild(el);
  armThumbTimeout(qs('img.row-thumb', el));
  paintJob(j);
}

function paintJob(j) {
  const el = jobEl(j);
  if (!el) { renderQueueItem(j); return; }
  // 6.1.41: the title can change after the row is built (the
  // done backstop adopts the landed file's name for a job whose
  // title was still a raw URL) - keep the visible title on the
  // job's current title.
  const titleEl = qs('.row-title', el);
  if (titleEl && titleEl.textContent !== j.title) { titleEl.textContent = j.title; titleEl.title = j.title; }
  const st = qs('[data-f="status"]', el);
  let stText = statusText(j);
  if (j.status === 'queued') {
    // Show the job's place in line: a queue you cannot see is a queue
    // that feels like it does not exist (owner's report).
    const line = [...jobs.values()].filter((x) => x.status === 'queued')
      .sort((a, b) => (Q.priorityOf(b) - Q.priorityOf(a)) || ((a.seq || 0) - (b.seq || 0)));
    const pos = line.indexOf(j);
    if (pos >= 0) stText += ` · #${pos + 1}`;
  }
  if (j.retryCount > 0 && ['queued', 'downloading', 'merging'].includes(j.status)) {
    stText += ` · ${(T.retryBadge || 'retry {n}').replace('{n}', j.retryCount)}`;
  }
  // Which connection this download uses (v6.1.5, round 5): the
  // queue row names it next to the status, so the user can tell
  // at a glance whether a job rides the app's helper route or
  // their own connection.
  const routeLabel = jobRouteLabel(j);
  if (routeLabel) stText += ` · ${routeLabel}`;
  st.textContent = stText;
  st.className = 'status ' + j.status;
  // Round 31 (6.1.44): a row waiting out its retry backoff shows
  // the last error too - failed rows as before, plus queued rows
  // with a retry count. A fresh attempt (downloading/merging)
  // hides it again; a done row never shows it.
  qs('[data-f="err"]', el).textContent = (j.error && (j.status === 'failed'
    || (j.status === 'queued' && (j.retryCount || 0) > 0))) ? j.error : '';
  const act = qs('[data-f="actions"]', el);
  act.innerHTML = '';
  const mk = (ico, fn, title) => {
    const b = document.createElement('button');
    // Round 21, N6: an icon-only button has no visible text, so
    // the title tooltip alone leaves it without an accessible
    // name (a screen reader - and any textContent read, like the
    // hunt's ["", "", "لغو", ""] - sees nothing). The same title
    // rides as aria-label, so the button is named.
    b.className = 'icon-btn'; b.innerHTML = icon(ico); if (title) { b.title = title; b.setAttribute('aria-label', title); }
    b.addEventListener('click', fn);
    act.appendChild(b);
  };
  // Round 19, item 7: cancel used to be an icon-only "x" the
  // human test could not find - an active job now gets a labelled
  // text button instead, so cancel is visible without hovering
  // for a tooltip. Pause keeps its icon button, unchanged.
  const mkText = (label, fn, title) => {
    const b = document.createElement('button');
    b.className = 'btn btn-small'; b.textContent = label; if (title) b.title = title;
    b.addEventListener('click', fn);
    act.appendChild(b);
  };
  if (j.status === 'downloading' || j.status === 'merging') mk('pause', () => pauseJob(j), T.pause);
  // Round 20 (cancel follow-up): a canceled job's only way back
  // was an icon-only play button the human test could not find -
  // the same class as round 19's cancel button. A canceled or
  // failed row now gets a labelled text button («تلاش دوباره»),
  // a paused row «ادامه», like cancel did.
  if (j.status === 'failed' || j.status === 'canceled') mkText(T.retry, () => resumeJob(j), T.retry);
  else if (j.status === 'paused') mkText(T.resume, () => resumeJob(j), T.resume);
  if (j.status === 'queued') {
    mk('up', () => bumpPriority(j, 1), T.priorityUp);
    mk('down', () => bumpPriority(j, -1), T.priorityDown);
  }
  if (['queued', 'downloading', 'merging', 'paused'].includes(j.status)) mkText(T.cancel, () => cancelJob(j), T.cancel);
  // Round 22, N16: a queued row had no delete button - the only
  // way out was cancel, which turned it into a "canceled · retry"
  // row that still sat in the queue (a two-step delete). A queued
  // row now deletes in one click, like a done/failed/canceled row
  // already did below. removeJob only drops the queue entry; it
  // never touches the disk, so a .part from an earlier attempt
  // stays resumable if the video is added again.
  if (j.status === 'queued') mk('trash', () => removeJob(j), T.remove);
  mk('folder', () => K.openFolder(j.fileDir || j.outDir || downloadsDir), T.openFolder);
  if (['done', 'skipped', 'failed', 'canceled'].includes(j.status)) mk('trash', () => removeJob(j), T.remove);
  paintJobProgress(j);
}

/**
 * A zero remaining time is not an ETA (round 10, item 5): yt-dlp
 * and aria2c both report "00:00" / "0s" while the job is still
 * running - the remaining bytes round to under a second of the
 * current speed - and then the job can sit in its silent tail
 * (last fragment, merge prep) for many seconds with no further
 * progress line, so the row claimed "0 left" next to "downloading"
 * for 17 s (Big Buck Bunny) and 27 s (Rick Astley, incl. 12 s of
 * merging) in the live 6.1.9 check. A zero ETA is stored as no
 * ETA, so the row shows nothing instead of 0; the last real
 * estimate is not kept either, it would be equally stale.
 */
function zeroEta(eta) {
  const s = String(eta || '').trim();
  return /^(0+:)*00$|^0s?$/.test(s);
}

function paintJobProgress(j) {
  const el = jobEl(j);
  if (!el) return;
  // Round 7, item 19: speed and remaining time belong to a RUNNING
  // job only. A finished job used to keep showing its last
  // "time left: 00:07" because nothing ever cleared j.eta - the
  // painter now hides both unless the job is downloading/merging,
  // and the terminal branches below clear the stored values too.
  const running = j.status === 'downloading' || j.status === 'merging';
  // 6.2.31: bytes flowing with no known total is not 0% - the
  // bar moves indeterminate and the sizes line carries the
  // downloaded amount until a total exists.
  const noTotal = running && j.status === 'downloading'
    && j.downloadedKb > 0 && !(j.totalKb > 0);
  const fillEl = qs('[data-f="fill"]', el);
  fillEl.classList.toggle('indeterminate', !!noTotal);
  fillEl.style.width = noTotal ? '' : (j.pct || 0) + '%';
  // Round 19, item 6: a merging job's numbers are frozen by
  // definition - the bytes are all in, only the final file is
  // being built - so the row shows no pct, sizes, speed or ETA
  // next to "building final file"; the bar keeps its position.
  if (j.status === 'merging') {
    qs('[data-f="pct"]', el).textContent = '';
    qs('[data-f="sizes"]', el).textContent = '';
    qs('[data-f="speed"]', el).textContent = '';
    qs('[data-f="eta"]', el).textContent = '';
    return;
  }
  // Round 19, item 17: a download with no bytes and no total yet
  // is still starting, not "0%" - say so, with the time since
  // the pump started this attempt.
  if (j.status === 'downloading' && !(j.downloadedKb > 0) && !(j.totalKb > 0)) {
    qs('[data-f="pct"]', el).textContent = j.startedAt
      ? `${T.downloadStarting || ''} ${scanElapsedText(Date.now() - j.startedAt)}`
      : (T.downloadStarting || '');
    qs('[data-f="sizes"]', el).textContent = '';
    qs('[data-f="speed"]', el).textContent = '';
    qs('[data-f="eta"]', el).textContent = '';
    return;
  }
  // Round 19, item 6 (stalled tail): a downloading job that has
  // sent no progress line for 15 s shows its last speed and ETA
  // as if they were live - Big Buck Bunny sat at "99% | 4.2 MB/s |
  // 02:00 left" for 40+ s with no new line. The counts stay (they
  // are the last known facts); the rates go, they imply motion.
  // Round 20, item 6: the same lie in a shorter freeze - the
  // engine flags values that repeated unchanged for 5 s, and the
  // rates go at once instead of waiting out the 15 s above.
  const stale = j.status === 'downloading' && j.lastProgressAt && (Date.now() - j.lastProgressAt > 15000);
  const frozen = j.status === 'downloading' && j.frozen;
  // 6.2.24: a live recording has no total and no honest pct -
  // the row names the recording and shows bytes + speed instead
  // of a bare 0% (before, it read "starting download" for the
  // whole live download because no progress event ever came).
  qs('[data-f="pct"]', el).textContent = running && j.phase === 'live' && !(j.totalKb > 0)
    ? (T.downloadingLive || 'در حال ضبط پخش زنده…')
    : (noTotal ? '' : (running ? Math.floor(j.pct || 0) + '%' : ''));
  // Round 21, N1 (b): while the audio part downloads after a
  // late join, the row names the phase instead of a bare pct -
  // the number just dropped honestly off its old peak, and a
  // bare "55%" next to it would read as the bar running
  // backwards. The sizes beside it keep updating, so the
  // download is visibly moving.
  if (running && j.phase === 'audio') qs('[data-f="pct"]', el).textContent = (T.downloadingAudio || 'در حال دریافت صدا…');
  qs('[data-f="sizes"]', el).textContent = j.totalKb ? `${fmtBytes(j.downloadedKb)} / ${fmtBytes(j.totalKb)}` : (j.downloadedKb > 0 ? fmtBytes(j.downloadedKb) : '');
  qs('[data-f="speed"]', el).textContent = running && !stale && !frozen && j.speedKb ? `${fmtBytes(j.speedKb)}/s` : '';
  qs('[data-f="eta"]', el).textContent = running && !stale && !frozen && j.eta ? `${T.eta}: ${j.eta}` : '';
}
// Round 19, item 6: the staleness above only matters if the row is
// repainted while no progress line arrives - a 5 s ticker repaints
// downloading rows so a stalled tail drops its frozen speed and ETA
// instead of wearing them for minutes.
setInterval(() => {
  for (const j of jobs.values()) if (j.status === 'downloading') paintJobProgress(j);
}, 5000);

/**
 * Display order mirrors start order (priority desc, insertion asc).
 * Reordering only moves existing row nodes - rows are never rebuilt.
 */
function reorderQueueDom() {
  const list = qs('#queue-list');
  if (!list) return;
  const ordered = [...jobs.values()].sort((a, b) =>
    (Q.priorityOf(b) - Q.priorityOf(a)) || ((a.seq || 0) - (b.seq || 0)));
  for (const j of ordered) {
    const el = jobEl(j);
    if (el) list.appendChild(el);
  }
}
function bumpPriority(j, dir) {
  Q.movePriority(jobs.values(), j.id, dir);
  reorderQueueDom();
  // Round 22, N15: reordering the DOM moved the rows but the
  // #N labels are painted by paintJob, which only runs per
  // job on a status change - after a manual bump the rows sat
  // in their new order wearing their old numbers ([active,
  // #1, Rick #3, Mario #2]). Repaint the queued rows, so the
  // numbers follow the real order at once.
  updateQueueChrome();
  persistQueue();
}

async function pauseJob(j) {
  j.status = 'paused'; // set BEFORE cancel so the canceled event keeps it paused
  paintJob(j);
  await K.cancel(j.id);
  persistQueue(); pump(); updateOverall();
}
async function resumeJob(j) {
  j.status = 'queued'; j.error = ''; j.pct = 0; j.downloadedKb = 0; j.eta = ''; j.speedKb = 0; j.speedEma = 0; j.frozen = false; j.phase = '';
  j.retryCount = 0; j.retryAt = 0; j.userCanceled = false; j.routeUsed = undefined;
  paintJob(j); persistQueue(); pump();
}
async function cancelJob(j) {
  const was = j.status;
  j.status = 'canceled';
  j.userCanceled = true;
  paintJob(j);
  if (was === 'downloading' || was === 'merging') await K.cancel(j.id);
  persistQueue(); pump(); updateOverall();
}
function removeJob(j) {
  jobs.delete(j.id);
  const el = jobEl(j); if (el) el.remove();
  updateQueueChrome(); persistQueue(); updateOverall();
}

/* Playlist group headers (r7c, #26): the queue shows each playlist
 * once, above its first item, with its live progress ("2 of 5
 * downloaded") - a playlist's items are separate jobs, so without
 * the header they read as unrelated downloads. Headers are
 * re-seated after every reorder, next to their group's first job.
 */
const plHeads = new Map(); // playlistId -> header element
function playlistHeadEl(pid, title) {
  let el = plHeads.get(pid);
  if (!el) {
    el = document.createElement('div');
    el.className = 'row-item pl-group-head';
    plHeads.set(pid, el);
  }
  el.innerHTML = `<div class="row-main"><div class="row-title bidi">${esc(title || '')}</div><div class="row-meta" data-f="plprog"></div></div>`;
  return el;
}
function paintPlaylistHeads() {
  const list = qs('#queue-list');
  if (!list) return;
  const byPl = new Map();
  for (const j of jobs.values()) {
    if (!j.playlistId) continue;
    if (!byPl.has(j.playlistId)) byPl.set(j.playlistId, []);
    byPl.get(j.playlistId).push(j);
  }
  for (const [pid, items] of byPl) {
    const title = (items[0] && items[0].playlistTitle) || '';
    const head = playlistHeadEl(pid, title);
    const p = Q.playlistProgress(jobs.values(), pid);
    const meta = qs('[data-f="plprog"]', head);
    if (meta) meta.textContent = (T.playlistProgress || '').replace('{done}', p.done).replace('{total}', p.total) + (p.pct ? ` · ${p.pct}%` : '');
    const firstEl = jobEl(items[0]);
    if (firstEl && head.nextSibling !== firstEl) list.insertBefore(head, firstEl);
  }
  // Drop headers whose playlist left the queue entirely.
  for (const [pid, el] of [...plHeads]) {
    if (!byPl.has(pid)) {
      if (el.parentNode) el.parentNode.removeChild(el);
      plHeads.delete(pid);
    }
  }
}
function renderQueue() {
  const list = qs('#queue-list');
  list.innerHTML = '';
  for (const j of jobs.values()) renderQueueItem(j);
  reorderQueueDom();
  updateQueueChrome();
}
function updateQueueChrome() {
  // Queued positions shift whenever a job starts or leaves the line.
  for (const j of jobs.values()) if (j.status === 'queued') paintJob(j);
  const open = [...jobs.values()].filter((j) => ['queued', 'downloading', 'merging', 'paused'].includes(j.status)).length;
  const badge = qs('#queue-badge');
  badge.hidden = open === 0;
  badge.textContent = String(open);
  qs('#queue-empty').style.display = jobs.size === 0 ? '' : 'none';
  updateOverall();
}
function updateOverall() {
  paintPlaylistHeads();
  // Round 19, item 20: the old bar averaged per-row pct and
  // counted a skipped row as 100% - one skipped row alone read
  // "overall 100%" with zero bytes moved, and a skipped row plus
  // a 61% download read 80%. The bar is now byte-based over jobs
  // with a known total, skipped rows are not counted at all, and
  // the line hides when nothing measurable is running instead of
  // claiming a percentage. A finished job counts its whole total
  // (its downloaded counter is video bytes only, per the hunt).
  // Round 20, item 20: the round-19 rule still lied in two
  // shapes the human test caught - an active row with no numbers
  // yet (totalKb 0, still starting) was dropped from the
  // denominator, so a skipped row plus a starting row read
  // "overall 100%", and a row at 21/21 KB read 100% while still
  // downloading. An active row with no total now counts as 0%
  // of an unknown total (it holds the bar back without adding
  // phantom bytes), and the bar never reads 100% while any row
  // is still downloading, merging, queued or paused - 100% means
  // nothing is left running.
  const counted = [...jobs.values()].filter((j) =>
    ['downloading', 'merging', 'queued', 'paused', 'done'].includes(j.status));
  const wrap = qs('#queue-overall');
  if (!counted.length) { wrap.hidden = true; return; }
  wrap.hidden = false;
  let doneBytes = 0; let totalBytes = 0; let active = false;
  for (const j of counted) {
    if (j.status === 'done') { doneBytes += j.totalKb || 0; totalBytes += j.totalKb || 0; continue; }
    active = true;
    if (j.totalKb > 0) {
      totalBytes += j.totalKb;
      doneBytes += Math.min(j.downloadedKb || 0, j.totalKb);
    }
  }
  let pct = totalBytes > 0 ? (doneBytes / totalBytes) * 100 : 0;
  if (active) pct = Math.min(pct, 99);
  qs('#queue-overall-fill').style.width = pct + '%';
  qs('#queue-overall-pct').textContent = Math.floor(pct) + '%';
}
qs('#queue-pause-all').addEventListener('click', async () => {
  if (!jobs.size) { toast(T.queueEmpty); return; }
  for (const j of [...jobs.values()]) {
    if (j.status === 'downloading' || j.status === 'merging') await pauseJob(j);
    else if (j.status === 'queued') { j.status = 'paused'; paintJob(j); }
  }
  persistQueue(); updateQueueChrome(); updateOverall();
});
qs('#queue-resume-all').addEventListener('click', async () => {
  if (!jobs.size) { toast(T.queueEmpty); return; }
  for (const j of [...jobs.values()]) {
    if (j.status === 'paused') await resumeJob(j);
  }
});
qs('#queue-clear').addEventListener('click', () => {
  if (!jobs.size) { toast(T.queueEmpty); return; }
  for (const j of [...jobs.values()]) {
    if (['done', 'skipped', 'failed', 'canceled'].includes(j.status)) {
      jobs.delete(j.id);
      const el = jobEl(j); if (el) el.remove();
    }
  }
  updateQueueChrome(); persistQueue();
});

/* ------------------------------------------------------- history ------ */
function historyRow(h) {
  const el = document.createElement('div');
  el.className = 'row-item';
  el.innerHTML = `
    ${h.thumb ? `<img class="row-thumb thumb-img thumb-pending" src="${esc(h.thumb)}" alt="" loading="lazy">` : ''}
    <div class="row-main">
      <div class="row-title bidi" title="${esc(h.title)}">${esc(h.title)}</div>
      <div class="row-meta">
        <span class="status ${h.status === 'done' || h.status === 'skipped' ? 'done' : 'failed'}">${h.status === 'skipped' ? (T.statusSkipped || '') : h.status === 'done' ? (T.statusDone || '') : (T.statusFailed || '')}</span>
        <span class="kind-badge">${esc(T[P.getProvider(h.platform || 'web').nameKey] || '')}</span>
        ${h.scKind ? `<span>${esc(h.scKind === 'playlist' ? (T.scPlaylist || '') : (T.scTrack || ''))}</span>` : ''}
        <span>${esc(new Date(h.when).toLocaleString(LANG === 'fa' ? 'fa-IR' : LANG))}</span>
      </div>
    </div>
    <div class="row-actions"></div>`;
  const act = qs('.row-actions', el);
  const b = document.createElement('button');
  // Round 21, N6: icon-only - the title rides as aria-label too
  // (see paintJob's mk), or the button has no accessible name.
  b.className = 'icon-btn'; b.innerHTML = icon('folder'); b.title = T.openFolder || ''; if (T.openFolder) b.setAttribute('aria-label', T.openFolder);
  b.addEventListener('click', () => K.openFolder(h.outDir || downloadsDir));
  act.appendChild(b);
  // Round 22, N16: a history row had no delete at all - the only
  // way to remove one entry was "clear history", all 177 rows.
  // One click now drops just this entry from the record. It never
  // touches the disk: the downloaded file stays where it is.
  const del = document.createElement('button');
  del.className = 'icon-btn'; del.innerHTML = icon('trash'); del.title = T.remove || ''; if (T.remove) del.setAttribute('aria-label', T.remove);
  del.addEventListener('click', () => {
    const i = history.indexOf(h);
    if (i >= 0) history.splice(i, 1);
    persistHistory(); renderHistory();
  });
  act.appendChild(del);
  // Prefer the thumbnail file inside the video's own folder: the
  // stored remote URL expires (signed CDNs) or is unreachable when
  // the tunnel is down, which is why history rows went blank.
  // The swap is a FALLBACK CHAIN, not a replacement (v4.2): the
  // remote URL stays on the img as data-fb, so if the local file
  // fails to load the error listener swaps back to the remote
  // source instead of deleting the row's only image - the one-way
  // swap was the v4.1 history regression (a working remote thumb
  // was discarded the moment a broken local file replaced it).
  if (h.outDir && K.thumbInDir) {
    K.thumbInDir(h.outDir).then((u) => {
      if (!u) return;
      let img = qs('img.row-thumb', el);
      if (!img) {
        img = document.createElement('img');
        img.className = 'row-thumb thumb-img thumb-pending'; img.alt = ''; img.loading = 'lazy';
        el.prepend(img);
      }
      if (h.thumb && img.getAttribute('src') !== u) img.dataset.fb = h.thumb;
      img.classList.add('thumb-pending'); img.classList.remove('thumb-ok');
      img.src = u;
    }).catch(() => { /* keep the remote thumb */ });
  }
  armThumbTimeout(qs('img.row-thumb', el));
  return el;
}
function renderHistory() {
  const list = qs('#history-list');
  if (!list) return;
  list.innerHTML = '';
  for (const h of history) list.appendChild(historyRow(h));
  qs('#history-empty').style.display = history.length ? 'none' : '';
}
qs('#history-clear').addEventListener('click', () => {
  history.length = 0;
  persistHistory(); renderHistory();
});
/* (The Home history shortcut button was removed in v4.9 at the
 * owner's call: History already lives one click away in the
 * Downloads section's tabs, and a duplicate button under the
 * paste box was clutter on the front page.) */

/* ------------------------------------------------------- preview ------ */
/* One detail page for every platform (6.1.48, owner's order): the
 * YouTube preview card - cover image, title, the specs the source
 * actually carries, description, quality choice, audio-only, the
 * save folder and the download button - is THE detail layout.
 * Pick-list cards (a pin, an Instagram post, a playlist, a GitHub
 * release) keep their item list under the same head instead of
 * the old small pl-head, and every card carries the same
 * save-folder row the platform page has. A field the platform
 * does not provide simply does not render - that is the only
 * difference left between platforms. */
function saveDirRowHtml() {
  return `<div class="pf-dir-row" data-role="dir-row">
        <span class="note">${esc(T.pfDirLabel || '')}</span>
        <span class="dir-path" data-role="dir-path"></span>
        <button type="button" class="btn btn-small" data-role="dir-open">${esc(T.openFolder || '')}</button>
        <button type="button" class="btn btn-small" data-role="dir-pick">${esc(T.change || '')}</button>
        <button type="button" class="btn btn-small" data-role="dir-reset" hidden>${esc(T.pfDirDefault || '')}</button>
      </div>`;
}
function wireSaveDirRow(wrap, platform) {
  const row = qs('[data-role="dir-row"]', wrap);
  if (!row || !platform) return;
  if (!cfg.platformDirs) cfg.platformDirs = {};
  const paint = () => {
    const own = cfg.platformDirs[platform] || '';
    qs('[data-role="dir-path"]', row).textContent = own || downloadsDir;
    qs('[data-role="dir-reset"]', row).hidden = !own;
  };
  paint();
  qs('[data-role="dir-open"]', row).addEventListener('click', () => {
    K.openFolder(cfg.platformDirs[platform] || downloadsDir);
  });
  qs('[data-role="dir-pick"]', row).addEventListener('click', async () => {
    const d = await K.pickDir();
    if (!d) return;
    cfg.platformDirs[platform] = d;
    await K.settingSet('platformDirs', cfg.platformDirs);
    paint();
    if (curPlatform && curPlatform.id === platform) paintPfDirRow();
  });
  qs('[data-role="dir-reset"]', row).addEventListener('click', async () => {
    delete cfg.platformDirs[platform];
    await K.settingSet('platformDirs', cfg.platformDirs);
    paint();
    if (curPlatform && curPlatform.id === platform) paintPfDirRow();
  });
}
function detailHeadHtml(info, platform, opts) {
  const o = opts || {};
  const badge = o.badge || T[P.getProvider(platform).nameKey] || platform;
  const thumb = o.thumb !== undefined ? o.thumb : info.thumb;
  return `<div class="preview card">
    <div class="preview-media">${thumb ? `<img class="thumb-img thumb-pending" src="${esc(thumb)}" alt=""${(o.thumbFallback || info.thumbFallback) ? ` data-fb="${esc(o.thumbFallback || info.thumbFallback)}"` : ''}>` : ''}</div>
    <div class="preview-main">
      <h3 class="preview-title bidi">${esc(o.title || info.title || '')}</h3>
      <div class="preview-meta">
        <span class="kind-badge">${esc(badge)}</span>
        ${o.typeLabel ? `<span>${esc(o.typeLabel)}</span>` : ''}
        ${info.uploader ? `<span>${esc(T.channel)}: ${esc(info.uploader)}</span>` : ''}
        ${info.duration ? `<span>${esc(T.duration)}: ${esc(fmtDur(info.duration))}</span>` : ''}
        ${info.views ? `<span>${esc(T.views)}: ${fmtViews(info.views)}</span>` : ''}
        ${info.likes ? `<span>${esc(T.likes)}: ${fmtViews(info.likes)}</span>` : ''}
        ${info.comments ? `<span>${esc(T.comments)}: ${fmtViews(info.comments)}</span>` : ''}
        ${info.uploadDate ? `<span>${esc(T.published)}: ${esc(fmtDate(info.uploadDate))}</span>` : ''}
        ${o.itemsCount ? `<span>${o.itemsCount} ${esc(T.items)}</span>` : ''}
        ${o.extraMeta || ''}
      </div>
      ${info.description ? `<p class="preview-desc bidi">${esc(info.description)}</p>` : ''}
      ${info.audio ? `<div class="preview-meta"><span>${esc(T.audioOnly)}: ${esc(info.audio.ext || '')}${info.audio.size ? ' \u00b7 ' + esc(fmtBytes(info.audio.size / 1024)) : ''}</span></div>` : ''}
      ${saveDirRowHtml()}
    </div>
  </div>`;
}

/**
 * Renders fetched media info into `mount`.
 * info.type 'video'    -> quality picker + subtitle & placement options
 * info.type 'playlist' -> entry checklist with per-item progress via queue
 */
function mountPreview(mount, info, sourceUrl) {
  mount.innerHTML = '';
  if (!info) return; // the caller surfaces the failure; never deref null
  // Round 7, item 32: a stream-match with no YouTube hit is a real
  // state with a next step, not a dead end - the card names the
  // searched track and says what to do, and offers no download
  // button for a match that does not exist.
  if (info.matchStatus === 'none') {
    mount.innerHTML = '';
    const wrap = document.createElement('div');
    wrap.className = 'preview card';
    wrap.innerHTML = `
    <div class="preview-main">
      <h3 class="preview-title bidi">${esc(info.searchedTitle || info.title || '')}</h3>
      <div class="preview-meta"><span class="kind-badge">${esc(T[P.getProvider(P.detect(sourceUrl) || 'web').nameKey] || '')}</span></div>
      <p class="page-sub">${esc(T.streamMatchNone || '')}</p>
    </div>`;
    mount.appendChild(wrap);
    return;
  }
  // 6.2.33: a video shape with no qualities, no duration and
  // no audio track is not downloadable content - an invalid
  // YouTube id answered exactly that (title "youtube video
  // #...", measured live 2026-12-16) and the card offered
  // Download for a video that does not exist. Audio-only
  // tracks carry a duration and an audio row, live streams
  // carry qualities, so neither is caught here.
  if (info.type === 'video' && !(info.qualities || []).length
    && !info.duration && !info.audio) {
    const wrap = document.createElement('div');
    wrap.className = 'preview card';
    wrap.innerHTML = `
    <div class="preview-main">
      <h3 class="preview-title bidi">${esc(info.title || '')}</h3>
      <p class="page-sub">${esc(T.errNotFound || T.fetchFailed || '')}</p>
    </div>`;
    mount.appendChild(wrap);
    return;
  }
  if (info.type === 'playlist') { mountPlaylist(mount, info, sourceUrl); return; }
  if (info.type === 'image') { mountImage(mount, info, sourceUrl); return; }
  if (info.type === 'play') { mountPlay(mount, info, sourceUrl); return; }
  if (info.type === 'ig') { mountIg(mount, info, sourceUrl); return; }
  if (info.type === 'pin') { mountPin(mount, info, sourceUrl); return; }
  if (info.type === 'github') { mountGithub(mount, info, sourceUrl); return; }
  const platform = P.detect(sourceUrl) || 'web';
  const wrap = document.createElement('div');
  wrap.className = 'preview card';
  // Subtitle picker (v3.3): language NAMES in the current UI language,
  // manual tracks and auto-generated captions in separate labelled
  // groups, each sorted by name. The engine's own name field is baked
  // in Persian, so names are recomputed here; the option value stays
  // the language code the engine needs.
  const langName = (code) => {
    try {
      const d = new Intl.DisplayNames([LANG], { type: 'language' });
      return d.of(code) || code;
    } catch (_) { return code; }
  };
  const subGroup = (list, label) => {
    if (!list || !list.length) return '';
    const opts = list.slice()
      .map((s) => ({ lang: s.lang, name: langName(s.lang) }))
      .sort((a, b) => a.name.localeCompare(b.name, LANG))
      .map((s) => `<option value="${esc(s.lang)}">${esc(s.name)} (${esc(s.lang)})</option>`)
      .join('');
    return `<optgroup label="${esc(label)}">${opts}</optgroup>`;
  };
  // One subtitle choice (round 7, item 9): the language IS the
  // choice - picking one downloads it as a separate file, picking
  // none turns subtitles off. The old second select ("subtitle
  // mode": separate/disabled) said the same thing twice, and the
  // owner asked what the difference was. A language offered
  // manually is not offered again as auto.
  const manualLangs = new Set((info.subtitles || []).map((s) => s.lang));
  const subOpts = '<option value="">' + esc(T.subtitleNone) + '</option>'
    + subGroup(info.subtitles, T.subtitles)
    + subGroup((info.autoSubtitles || []).filter((s) => !manualLangs.has(s.lang)), T.subAuto);
  // A quality choice exists only when the extractor offers real
  // heights (v4.9, owner's call): audio-only tracks and fixed
  // streams have nothing to pick, and a lone "best quality" under
  // a Quality heading is meaningless there. The download still
  // defaults to best when the picker is not shown.
  // SoundCloud labelling (round 7, items 25/29): a track or a
  // playlist says so on the card, not just in the queue.
  const scKind = FL.soundCloudKind(sourceUrl || '', info.type);
  const scLabel = scKind === 'playlist' ? (T.scPlaylist || '') : (scKind === 'track' ? (T.scTrack || '') : '');
  // 6.2.32: height-less rows never render as duplicate "Best
  // quality" buttons next to real heights (the engine drops
  // them too; this keeps older cached shapes honest).
  const qualsAll = (info.qualities || []).slice();
  const quals = qualsAll.some((q) => (q.height || 0) > 0)
    ? qualsAll.filter((q) => (q.height || 0) > 0) : qualsAll.slice(0, 1);
  const hasQualityChoice = quals.some((q) => (q.height || 0) > 0);
  // 6.1.49/6.1.50: «only picture» joins «only audio» on every
  // popular platform's detail page (owner's order: all 16
  // curated tiles). A Spotify/Apple Music match IS a YouTube
  // video, so its picture can be taken silent. A SoundCloud
  // track has no picture track at all, so the button stays
  // off there; Google Play (an APK) and GitHub (release
  // files) have no media card to put either button on.
  const hasVideoContent = !scKind && platform !== 'soundcloud';
  wrap.innerHTML = `
    <div class="preview-media">${info.thumb ? `<img class="thumb-img thumb-pending" src="${esc(info.thumb)}" alt="">` : ''}</div>
    <div class="preview-main">
      <h3 class="preview-title bidi">${esc(info.title)}</h3>
      <div class="preview-meta">
        <span class="kind-badge">${esc(T[P.getProvider(platform).nameKey] || platform)}</span>
        ${scLabel ? `<span>${esc(scLabel)}</span>` : ''}
        ${info.uploader ? `<span>${esc(T.channel)}: ${esc(info.uploader)}</span>` : ''}
        ${info.duration ? `<span>${esc(T.duration)}: ${esc(fmtDur(info.duration))}</span>` : ''}
        ${info.views ? `<span>${esc(T.views)}: ${fmtViews(info.views)}</span>` : ''}
        ${info.likes ? `<span>${esc(T.likes)}: ${fmtViews(info.likes)}</span>` : ''}
        ${info.uploadDate ? `<span>${esc(T.published)}: ${esc(fmtDate(info.uploadDate))}</span>` : ''}
      </div>
      ${info.description ? `<p class="preview-desc bidi">${esc(info.description)}</p>` : ''}
      ${info.audio ? `<div class="preview-meta"><span>${esc(T.audioOnly)}: ${esc(info.audio.ext || '')}${info.audio.size ? ' \u00b7 ' + esc(fmtBytes(info.audio.size / 1024)) : ''}</span></div>` : ''}
      ${platform === 'web' ? `<div class="status-line warn-line">${esc(T.genericWarn)}</div>` : ''}
      ${info.streamMatch ? `<div class="status-line warn-line">${esc(T.streamMatchNote)}</div>` : ''}
      ${hasQualityChoice ? `<div class="opt-label">${esc(T.quality)}</div>
      <div class="q-list" data-role="qualities"></div>` : ''}
      ${((info.subtitles && info.subtitles.length) || (info.autoSubtitles && info.autoSubtitles.length) || accountOpts(sourceUrl)) ? `
      <button class="btn btn-small more-opts-toggle" data-role="moreopts">${esc(T.moreOptions)}</button>
      <div class="opt-row" data-role="optrow" hidden>
        ${(info.subtitles && info.subtitles.length) || (info.autoSubtitles && info.autoSubtitles.length) ? `
        <label class="opt-field"><span>${esc(T.subtitles)}</span>
          <select data-role="sublang">${subOpts}</select></label>` : ''}
        ${accountOpts(sourceUrl) ? `<label class="opt-field"><span>${esc(T.sessUse)}</span>
          <select data-role="sessuse">
            <option value="on">${esc(T.sessInherit)}</option>
            <option value="off">${esc(T.sessOff)}</option>
          </select></label>` : ''}
      </div>` : ''}
      ${info.thumb ? `<label class="check-line"><input type="checkbox" data-role="thumb" ${cfg.downloadThumb ? 'checked' : ''}> <span>${esc(T.thumbOptIn || '')}</span></label>` : ''}
      ${saveDirRowHtml()}
      <div class="preview-actions">
        <button class="btn btn-primary" data-role="download">${icon('dl')}<span>${esc(T.download)}</span></button>
        <button class="btn" data-role="audio">${esc(T.audioOnly)}</button>
        ${hasVideoContent ? `<button class="btn" data-role="video">${esc(T.videoOnly)}</button>` : ''}
        <button class="btn" data-role="copyurl">${esc(T.copyStreamUrl || '')}</button>
      </div>
    </div>`;
  mount.appendChild(wrap);
  armThumbTimeout(qs('.preview-media img', wrap));
  wireSaveDirRow(wrap, platform);

  // Secondary options (subtitles, session use) start collapsed
  // behind one toggle (v4.8 declutter); the selects keep their
  // values while hidden, and the download handler reads them at
  // click time either way.
  const moreBtn = qs('[data-role="moreopts"]', wrap);
  if (moreBtn) {
    moreBtn.addEventListener('click', () => {
      const row = qs('[data-role="optrow"]', wrap);
      if (row) row.hidden = !row.hidden;
    });
  }

  // quality options: best + audio are always real; heights come
  // from the extractor. The picker exists only when a real choice
  // does (hasQualityChoice) - otherwise the download uses 'best'.
  const qList = qs('[data-role="qualities"]', wrap);
  // "Best" names the actual top height (owner's request): a bare
  // "Best quality" hides what will really be downloaded.
  const topHeight = quals.reduce((m, q) => Math.max(m, q.height || 0), 0);
  const bestLabel = topHeight ? `${T.qualityBest} (${topHeight}p)` : T.qualityBest;
  let chosen = { formatId: 'best', label: bestLabel, height: topHeight, size: 0, fps: 0, hdr: null, codec: '' };
  // Round 20, item 11: the button used to show the video-only
  // size, but the download merges the best audio track too - the
  // label is the size of the FILE the user will get, video plus
  // audio for video-only rows, as-is for muxed rows. chosen.size
  // stays video-only: videoSizeCap adds the audio itself, and a
  // display sum stored here would count it twice.
  const audioSize = (info.audio && info.audio.size) || 0;
  const mkQ = (formatId, label, size, estimated, height, muxed, fps, hdr, codec) => {
    const displaySize = size ? (muxed ? size : size + audioSize) : 0;
    const b = document.createElement('button');
    b.className = 'q-opt' + (formatId === chosen.formatId ? ' selected' : '');
    // Sizes the extractor only estimated (bitrate x duration, no
    // real filesize reported) carry a '~', like other download tools.
    b.innerHTML = `${esc(label)}${displaySize ? `<small>${estimated ? '~' : ''}${esc(fmtBytes(displaySize / 1024))}</small>` : ''}`;
    b.addEventListener('click', () => {
      chosen = { formatId, label, height, size, fps, hdr, codec };
      qsAll('.q-opt', qList).forEach((x) => x.classList.remove('selected'));
      b.classList.add('selected');
      // The pick is this download's choice only (v4.10): nothing
      // is remembered for the platform or the next download.
    });
    qList.appendChild(b);
  };
  if (qList) {
    // 'Best' names the actual top height (owner's request) AND
    // carries it: a re-download at best must be able to tell the
    // engine it asked for that height (round 12, item 2).
    mkQ('best', bestLabel, 0, false, topHeight, false, 0, null, '');
    // A combined format with no height (TikTok's 'download'
    // fallback) is the best available, not "0p".
    for (const q of quals) mkQ(q.formatId, (q.height || 0) > 0 ? q.height + 'p' + (q.fps > 30 ? ' ' + q.fps : '') + (q.hdr ? ' HDR' : '') : (T.qualityBest || ''), q.size, q.sizeEstimated, q.height, q.muxed, q.fps || 0, q.hdr || false, q.codec || '');
    qsAll('.q-opt', qList).forEach((x) => x.classList.toggle('selected', x.textContent.startsWith(chosen.label)));
    // Round 18, item 5: when the video simply has no 1080p,
    // say so outright. The human test (round 17) polled the
    // page for a 1080p button that could never appear - the
    // 'Best (144p)' label already names the top height, but
    // only by implication, and a slow fetch (62.3 s) looks
    // identical to a missing quality while it runs. The note
    // states the ceiling in plain words, so "no 1080p" and
    // "still loading" stop looking alike.
    if (topHeight > 0 && topHeight < 1080) {
      const note = document.createElement('div');
      note.className = 'status-line';
      note.textContent = (T.maxQualityNote || '').replace('{h}', String(topHeight));
      qList.after(note);
    }
  }

  const subSel = qs('[data-role="sublang"]', wrap);
  const sessSel = qs('[data-role="sessuse"]', wrap);
  const thumbBox = qs('[data-role="thumb"]', wrap);
  const base = () => ({
    url: info.url || sourceUrl, title: info.title, platform,
    // The source's duration rides the job (v6.1.0): the
    // engine's completion check compares the landed file's
    // real length against it, so a truncated file that a
    // previous run left at the destination can no longer be
    // trusted as "already downloaded".
    duration: info.duration || 0,
    thumb: info.thumb, subLang: subSel ? subSel.value || '' : '',
    ...(info.directMap ? { directMap: info.directMap } : {}),
    ...(info.directManifest ? { directManifest: true } : {}),
    subLangs: (info.subtitles || []).map((s) => s.lang),
    subAutoLangs: (info.autoSubtitles || []).map((s) => s.lang),
    // The mode follows the one subtitle choice: a language means
    // a separate subtitle file, none means subtitles off.
    subsMode: subSel && subSel.value ? 'separate' : 'disabled',
    // The thumbnail is this download's own choice (r7c, #1): the
    // checkbox above, starting from the global setting - the old
    // code hardcoded 'separate', so every video carried a surprise
    // extra image. Without a thumbnail on the content there is no
    // box and the global setting decides.
    thumbMode: thumbBox ? (thumbBox.checked ? 'separate' : 'disabled') : (cfg.downloadThumb ? 'separate' : 'disabled'),
    originUrl: sourceUrl,
    // The resolved page's own id (round 12, item 2): the engine
    // finds the file an earlier download of this video left
    // behind by the [id] in its folder name.
    sourceId: info.id || undefined,
    useAccount: sessSel ? sessSel.value !== 'off' : undefined,
    // Round 25, V-1 note: a detail page whose fetch rode the
    // scan session (detailScanHosts, set by the login offer)
    // must download on that session too - the pump already
    // forwards fromScan, but base() never set it, so the
    // post-scan-login download ran anonymously.
    ...(detailScanHosts.has(scanHostOf(sourceUrl)) ? { fromScan: true } : {}),
  });
  // Round 17, item 2: the size sum of the formats this download
  // will fetch - the chosen video row plus the best audio track -
  // rides the job as sizeCap, the stabilizer's ceiling. 'best'
  // carries no row size, so it takes the top row's. A combined
  // (muxed) row already holds its audio, so the sum may count the
  // audio twice: the ceiling only loosens, it never cuts below
  // the real total.
  const videoSizeCap = () => {
    let v = chosen.size || 0;
    if (!v) v = (quals[0] && quals[0].size) || 0;
    return v + ((info.audio && info.audio.size) || 0);
  };
  // Round 21, N1 (a): the size the button promised for the FILE
  // the user will get - video plus audio for video-only rows,
  // as-is for a muxed row - but only when the sizes are exact.
  // A bitrate x duration guess ('~' on the button) is not a
  // promise, and a video-only row with an unknown audio size
  // cannot promise the file either: in both cases the expected
  // total is 0 and the engine falls back to the honest join +
  // audio-phase path instead of flooring on a guess. The row is
  // read off the quality list (no extra state on chosen):
  // 'best' is the top row, an explicit pick is its own row.
  // This is deliberately separate from videoSizeCap above: the
  // cap is the stabilizer's ceiling and may stay loose (a muxed
  // row double-counts the audio there); only this floor must be
  // exact, because the row shows it as the denominator.
  const videoExpectedTotal = () => {
    const row = chosen.formatId === 'best'
      ? quals[0]
      : quals.find((q) => q.formatId === chosen.formatId);
    let v = chosen.size || 0;
    if (!v) v = (row && row.size) || 0;
    if (!v || (row && row.sizeEstimated)) return 0;
    const a = (info.audio && info.audio.size) || 0;
    if (!(row && row.muxed) && !a) return 0;
    return v + ((row && row.muxed) ? 0 : a);
  };
  qs('[data-role="download"]', wrap).addEventListener('click', () => {
    toastEnqueued(enqueue({ ...base(), kind: 'video', formatId: chosen.formatId, formatLabel: chosen.label, requestedHeight: chosen.height || undefined, requestedFps: chosen.fps || undefined, requestedHdr: chosen.hdr ?? undefined, requestedCodec: chosen.codec || undefined, sizeCap: videoSizeCap() || undefined, expectedTotal: videoExpectedTotal() || undefined }));
    go('queue');
  });
  qs('[data-role="audio"]', wrap).addEventListener('click', () => {
    toastEnqueued(enqueue({ ...base(), kind: 'audio', formatId: 'audio', formatLabel: T.audioOnly, sizeCap: (info.audio && info.audio.size) || undefined, expectedTotal: (info.audio && info.audio.size) || undefined }));
    go('queue');
  });
  const videoBtn = qs('[data-role="video"]', wrap);
  if (videoBtn) videoBtn.addEventListener('click', () => {
    toastEnqueued(enqueue({ ...base(), kind: 'video', formatId: 'video-only', videoOnly: true, formatLabel: T.videoOnly, subLang: '', subLangs: [], subAutoLangs: [], subsMode: 'disabled', thumbMode: 'disabled' }));
    go('queue');
  });
  // Copy direct link (v4.1): resolves the signed stream URL of the
  // currently chosen format through the engine (-g equivalent). The
  // URL is signed and expires - the toast says so. 6.2.31:
  // resolver-mapped media (Aparat, Bilibili, Pinterest...) offer
  // it too - the map already holds the direct address, so the
  // button simply copies the chosen height's entry instead of
  // hiding (the owner found no button at all there).
  const copyBtn = qs('[data-role="copyurl"]', wrap);
  if (copyBtn) copyBtn.addEventListener('click', async () => {
    copyBtn.disabled = true;
    // Round 22, N13: resolving the signed URL takes seconds
    // over the tunnel, and the old button gave no sign it was
    // working - the hunt read the clipboard 1.2 s after the
    // click and found the previous value still there. The
    // button now says it is fetching until the write lands.
    const oldLabel = copyBtn.textContent;
    copyBtn.textContent = T.fetchingInfo || '';
    try {
      let link = '';
      if (info.directMap) {
        const keys = Object.keys(info.directMap);
        const pick = info.directMap[chosen.height]
          || info.directMap[keys.sort((a, b) => Number(b) - Number(a))[0]];
        link = typeof pick === 'string' ? pick : (pick && pick.url) || '';
      }
      if (!link) {
        // The same account choice and scan session the download
        // itself would use (base() carries both) - copy used to
        // run anonymous and fail where the download worked.
        const opts = {
          ...((sessSel && sessSel.value === 'off') ? {} : (accountOpts(sourceUrl) || {})),
          ...(detailScanHosts.has(scanHostOf(sourceUrl)) ? { fromScan: true } : {}),
        };
        link = await K.getStreamUrl(info.url || sourceUrl, routeArgFor(sourceUrl), opts, chosen.formatId, chosen.height || 0);
      }
      if (!link) throw new Error('no direct URL');
      // Main-process clipboard first (no focus/gesture expiry
      // after the seconds-long resolve); renderer as fallback.
      if (K.copyText) await K.copyText(link);
      else await navigator.clipboard.writeText(link);
      toast(T.streamUrlCopied || '');
    } catch (e) {
      // 6.2.31: a failed copy leaves the clipboard alone (it
      // used to erase whatever the user had copied before) and
      // a login wall says so plainly instead of the generic
      // failure - Vimeo's copy died exactly that way.
      const m = String((e && e.message) || e || '');
      if (/vimeo\.com/i.test(sourceUrl) && /only works when logged-in|login|sign in|cookies/i.test(m)) {
        toast(T.vimeoLoginNeeded || T.streamUrlFailed || '');
      } else if (/login required|sign in|cookies|only works when logged-in/i.test(m)) {
        toast(T.loginNeededHint || T.streamUrlFailed || '');
      } else {
        toast(T.streamUrlFailed || '');
      }
    } finally {
      copyBtn.textContent = oldLabel;
      copyBtn.disabled = false;
    }
  });
}

/**
 * Direct file card: the URL names a non-media file (.zip, .pdf,
 * .apk, .torrent, ...). No formats exist to pick - the file itself
 * is the download, streamed by the direct-file path in the engine.
 */
function mountFile(mount, url) {
  mount.innerHTML = '';
  const name = FL.fileNameFromUrl(url);
  const wrap = document.createElement('div');
  wrap.className = 'preview card';
  wrap.innerHTML = `
    <div class="preview-media"></div>
    <div class="preview-main">
      <h3 class="preview-title bidi">${esc(name)}</h3>
      <div class="preview-meta"><span class="kind-badge">${esc(T.typeFile || '')}</span></div>
      <p class="page-sub">${esc(T.fileDownloadNote || '')}</p>
      ${saveDirRowHtml()}
      <div class="preview-actions">
        <button class="btn btn-primary" data-role="download">${icon('dl')}<span>${esc(T.download)}</span></button>
      </div>
    </div>`;
  mount.appendChild(wrap);
  wireSaveDirRow(wrap, P.detect(url) || 'web');
  qs('[data-role="download"]', wrap).addEventListener('click', () => {
    toastEnqueued(enqueue({ url, title: name, platform: P.detect(url) || 'web', kind: 'file', formatId: 'file', formatLabel: T.typeFile || '' }));
    go('queue');
  });
}

/**
 * Copy-direct-link wiring shared by the cards that are not the
 * plain video preview (6.2.32): the image card (a Pinterest
 * image pin had no copy button at all, measured live
 * 2026-12-16), pin pick-list rows and Instagram slide rows.
 * resolve() returns the direct address; the button says it is
 * fetching while that takes seconds, a failure leaves the
 * clipboard alone and says so plainly in the UI language.
 */
function wireCopyDirect(btn, resolve) {
  if (!btn) return;
  btn.addEventListener('click', async (ev) => {
    ev.preventDefault(); ev.stopPropagation();
    btn.disabled = true;
    const oldLabel = btn.textContent;
    btn.textContent = T.fetchingInfo || '';
    try {
      const link = await resolve();
      if (!link || !/^https?:\/\//.test(String(link))) throw new Error('no direct URL');
      if (K.copyText) await K.copyText(String(link));
      else await navigator.clipboard.writeText(String(link));
      toast(T.streamUrlCopied || '');
    } catch (e) {
      const m = String((e && e.message) || e || '');
      if (/login required|sign in|cookies|only works when logged-in/i.test(m)) {
        toast(T.loginNeededHint || T.streamUrlFailed || '');
      } else {
        toast(T.streamUrlFailed || '');
      }
    } finally {
      btn.textContent = oldLabel;
      btn.disabled = false;
    }
  });
}

function mountImage(mount, info, sourceUrl) {
  const platform = P.detect(sourceUrl) || 'web';
  const wrap = document.createElement('div');
  wrap.className = 'preview card';
  const dims = info.image && info.image.width ? `${info.image.width}×${info.image.height}` : '';
  wrap.innerHTML = `
    <div class="preview-media">${info.thumb ? `<img class="thumb-img thumb-pending" src="${esc(info.thumb)}" alt="">` : ''}</div>
    <div class="preview-main">
      <h3 class="preview-title bidi">${esc(info.title)}</h3>
      <div class="preview-meta">
        <span class="kind-badge">${esc(T[P.getProvider(platform).nameKey] || platform)}</span>
        <span class="kind-badge">${esc(T.typeImage)}</span>
        ${info.uploader ? `<span>${esc(T.channel)}: ${esc(info.uploader)}</span>` : ''}
        ${dims ? `<span class="mono">${dims}</span>` : ''}
        ${info.image && info.image.size ? `<span>${esc(T.size)}: ${esc(fmtBytes(info.image.size / 1024))}</span>` : ''}
        ${info.likes ? `<span>${esc(T.likes)}: ${fmtViews(info.likes)}</span>` : ''}
        ${info.uploadDate ? `<span>${esc(T.published)}: ${esc(fmtDate(info.uploadDate))}</span>` : ''}
      </div>
      ${info.description ? `<p class="preview-desc bidi">${esc(info.description)}</p>` : ''}
      ${saveDirRowHtml()}
      <div class="preview-actions">
        <button class="btn btn-primary" data-role="download">${icon('dl')}<span>${esc(T.imgDownload)}</span></button>
        <button class="btn" data-role="copyurl">${esc(T.copyStreamUrl || '')}</button>
      </div>
    </div>`;
  mount.appendChild(wrap);
  armThumbTimeout(qs('.preview-media img', wrap));
  wireSaveDirRow(wrap, platform);
  qs('[data-role="download"]', wrap).addEventListener('click', () => {
    toastEnqueued(enqueue({
      url: info.url || sourceUrl, title: info.title, platform, thumb: info.thumb,
      kind: 'image', formatId: info.image ? info.image.formatId : 'best', formatLabel: T.typeImage,
      sourceId: info.id || '',
      ...(info.directMap ? { directMap: info.directMap } : {}),
    }));
    go('queue');
  });
  // 6.2.32: the picture's own direct address - the resolver map
  // already holds it (Pinterest originals, X/LinkedIn photo);
  // a shape without a map resolves through the engine like the
  // video preview's button.
  wireCopyDirect(qs('[data-role="copyurl"]', wrap), async () => {
    if (info.directMap) {
      const keys = Object.keys(info.directMap);
      const pick = info.directMap[keys.sort((a, b) => Number(b) - Number(a))[0]];
      const link = typeof pick === 'string' ? pick : (pick && pick.url) || '';
      if (link) return link;
    }
    return K.getStreamUrl(info.url || sourceUrl, routeArgFor(sourceUrl),
      accountOpts(sourceUrl) || {}, info.image ? info.image.formatId : 'best', 0);
  });
}

function mountPlaylist(mount, info, sourceUrl) {
  const platform = P.detect(sourceUrl) || 'web';
  const plScKind = FL.soundCloudKind(sourceUrl || '');
  const pid = 'pl' + Date.now().toString(36);
  const wrap = document.createElement('div');
  const firstThumb = (info.entries && info.entries[0] && info.entries[0].thumb) || '';
  wrap.innerHTML = `
    ${detailHeadHtml(info, platform, {
      title: info.title || T.playlistBadge, thumb: firstThumb,
      typeLabel: plScKind === 'playlist' ? (T.scPlaylist || '') : (plScKind === 'track' ? (T.scTrack || '') : ''),
      itemsCount: (info.entries || []).length,
    })}
    <div class="pl-toolbar">
      <button class="btn btn-small" data-role="all">${esc(T.selectAll)}</button>
      <button class="btn btn-small" data-role="none">${esc(T.deselectAll)}</button>
      <select data-role="quality" class="pl-quality">
        <option value="">${esc(T.qualityBest)}</option>
        <option value="1080">1080p</option>
        <option value="720">720p</option>
        <option value="480">480p</option>
        <option value="360">360p</option>
      </select>
      <label class="check-line"><input type="checkbox" data-role="thumb" ${cfg.downloadThumb ? 'checked' : ''}> <span>${esc(T.thumbOptIn || '')}</span></label>
      <span class="grow"></span>
      <button class="btn" data-role="audio">${esc(T.audioOnly)}</button>
      ${plScKind === 'playlist' ? '' : `<button class="btn" data-role="video">${esc(T.videoOnly)}</button>`}
      <button class="btn btn-primary" data-role="go">${esc(T.downloadSelected)}</button>
    </div>
    <div class="list" data-role="entries"></div>`;
  mount.appendChild(wrap);
  armThumbTimeout(qs('.preview-media img', wrap));
  wireSaveDirRow(wrap, platform);
  // The playlist quality is chosen here, for this playlist only
  // (v4.10) - it starts from best and is not remembered.
  const list = qs('[data-role="entries"]', wrap);
  for (const e of info.entries || []) {
    const row = document.createElement('label');
    row.className = 'row-item check-line';
    // A flat-playlist entry can arrive with no title and no duration
    // at all (r7c, #25/#26 - a SoundCloud set's entries are bare
    // URLs): the row still has to say what the item is, so the title
    // falls back to the URL's own slug and the kind badge says
    // track/playlist instead of leaving a blank row in a pile.
    const eTitle = e.title || FL.titleFromSlug(e.url) || '';
    const eKind = FL.soundCloudKind(sourceUrl, 'track');
    const eKindLabel = eKind === 'playlist' ? T.scPlaylist || '' : (eKind === 'track' ? T.scTrack || '' : '');
    row.innerHTML = `
      <input type="checkbox" checked data-url="${esc(e.url)}" data-title="${esc(eTitle)}" data-thumb="${esc(e.thumb || '')}" data-duration="${e.duration || 0}" data-vid="${esc(e.videoId || '')}" data-id="${esc(e.id == null ? '' : String(e.id))}">
      ${e.thumb ? `<img class="row-thumb thumb-img thumb-pending" src="${esc(e.thumb)}" alt="" loading="lazy">` : ''}
      <span class="row-main">
        <span class="row-title bidi">${esc(eTitle)}</span>
        <span class="row-meta">${eKindLabel ? `<span>${esc(eKindLabel)}</span>` : ''}${e.uploader ? `<span>${esc(e.uploader)}</span>` : ''}${e.duration ? `<span>${fmtDur(e.duration)}</span>` : ''}</span>
      </span>`;
    list.appendChild(row);
    armThumbTimeout(qs('img.row-thumb', row));
  }
  // 6.1.41: a SoundCloud set's flat entries carry no titles, so
  // the rows above fell back to the raw api-v2 URL as the title.
  // The real names arrive from a background non-flat dump (no
  // added wait for the list): each filled name patches its row
  // and the checkbox's data-title, so a later "download
  // selected" enqueues the real name too. A job enqueued before
  // the fill lands is renamed on completion instead (see the
  // done branch's file-name backstop).
  if (plScKind === 'playlist' && (info.entries || []).some((e) => !e.title) && K.playlistTitles) {
    K.playlistTitles(sourceUrl, routeArgFor(sourceUrl), accountOpts(sourceUrl)).then((titles) => {
      if (!list.isConnected || !Array.isArray(titles)) return;
      const byId = new Map([...list.querySelectorAll('input[type="checkbox"]')].map((b) => [b.dataset.id, b]));
      for (const t of titles) {
        if (!t || !t.title) continue;
        const box = byId.get(String(t.id));
        if (!box) continue;
        box.dataset.title = t.title;
        const row = box.closest('.row-item');
        const titleEl = row && row.querySelector('.row-title');
        if (titleEl) titleEl.textContent = t.title;
      }
    }).catch(() => { /* the rows keep their URL fallback */ });
  }
  const boxes = () => qsAll('input[type="checkbox"]', list);
  qs('[data-role="all"]', wrap).addEventListener('click', () => boxes().forEach((b) => { b.checked = true; }));
  qs('[data-role="none"]', wrap).addEventListener('click', () => boxes().forEach((b) => { b.checked = false; }));
  const enqueueSelected = (mode) => {
    const audioOnly = mode === 'audio';
    const videoOnly = mode === 'video-only';
    const mh = parseInt(qs('[data-role="quality"]', wrap).value, 10) || 0;
    // The playlist's own folder (r7c, #26): every picked item lands
    // in its own content folder under the playlist's folder, under
    // the platform folder - items used to scatter straight under
    // the platform folder with no trace of the playlist they came
    // from. The thumbnail choice is the playlist's own (r7c, #1).
    const plDir = FL.playlistFolderName(info.title, info.id || '');
    const thumbBox = qs('[data-role="thumb"]', wrap);
    const plThumb = thumbBox ? (thumbBox.checked ? 'separate' : 'disabled') : (cfg.downloadThumb ? 'separate' : 'disabled');
    let n = 0;
    let picked = 0;
    for (const b of boxes()) {
      if (!b.checked) continue;
      picked++;
      const j = enqueue({
        url: b.dataset.url, title: b.dataset.title, thumb: b.dataset.thumb,
        platform, kind: audioOnly ? 'audio' : 'video',
        formatId: audioOnly ? 'audio' : (videoOnly ? 'video-only' : 'best'), playlistId: pid,
        ...(videoOnly ? { videoOnly: true } : {}),
        // Round 25, A3: the row's numeric video id. Without
        // it the engine's skip/variant probe has no id for an
        // Aparat URL (_youTubeIdFromUrl rescues nothing here),
        // so a 720p re-download of a 240p file was reported
        // 'already downloaded'. Only Aparat channel entries
        // carry videoId.
        sourceId: b.dataset.vid || undefined,
        playlistTitle: info.title || '', originUrl: sourceUrl, infoType: 'track',
        duration: parseFloat(b.dataset.duration) || 0,
        subDir: plDir, thumbMode: plThumb,
        maxHeight: audioOnly ? 0 : mh,
        formatLabel: audioOnly ? T.audioOnly : (videoOnly ? T.videoOnly : (mh ? `${mh}p` : T.qualityBest)),
        ...((audioOnly || videoOnly) ? { subLang: '', subLangs: [], subAutoLangs: [], subsMode: 'disabled' } : {}),
      });
      if (j && !dupJobs.has(j)) n++;
    }
    // An empty selection gets words, not a dead click (v5.0.4).
    if (!picked) { toast(T.nothingSelected); return; }
    if (n) { toast(T.addedToQueue); go('queue'); }
    else { toast(T.alreadyInQueue); go('queue'); }
  };
  qs('[data-role="go"]', wrap).addEventListener('click', () => enqueueSelected(false));
  qs('[data-role="audio"]', wrap).addEventListener('click', () => enqueueSelected('audio'));
  const plVideoBtn = qs('[data-role="video"]', wrap);
  if (plVideoBtn) plVideoBtn.addEventListener('click', () => enqueueSelected('video-only'));
}

/**
 * Google Play app card (v4.3): everything on it comes from Google
 * Play itself, through the protocol - the app's real name,
 * developer, version and total size, and the download is the file
 * set Play serves for the app (base APK + split APKs + OBB /
 * asset packs when it has them). The note on the card says the
 * files come straight from Google; when there are several, a
 * second note says they belong together. A single-file app lands
 * in the downloads folder as before; a multi-part app gets its
 * own folder, like a playlist or an Instagram post.
 */
function mountPlay(mount, info, sourceUrl) {
  mount.innerHTML = '';
  const wrap = document.createElement('div');
  wrap.className = 'preview card';
  const files = Array.isArray(info.files) ? info.files : [];
  const multi = files.length > 1;
  wrap.innerHTML = `
    <div class="preview-media">${info.icon ? `<img class="thumb-img" src="${esc(info.icon)}" alt="">` : ''}</div>
    <div class="preview-main">
      <h3 class="preview-title bidi">${esc(info.title || info.pkg)}</h3>
      <div class="preview-meta">
        <span class="kind-badge">${esc(T.playBadge || '')}</span>
        <span class="mono" dir="ltr">${esc(info.pkg)}</span>
        ${info.versionString ? `<span dir="ltr">${esc(info.versionString)}</span>` : ''}
        ${info.totalSize ? `<span>${esc(fmtBytes(info.totalSize / 1024))}</span>` : ''}
        ${multi ? `<span>${files.length} ${esc(T.playParts || '')}</span>` : ''}
      </div>
      ${info.developer ? `<div class="preview-meta"><span class="bidi">${esc(info.developer)}</span></div>` : ''}
      <p class="page-sub">${esc(T.playApkNote || '')}</p>
      ${multi ? `<p class="page-sub">${esc(T.playPartsNote || '')}</p>` : ''}
      ${saveDirRowHtml()}
      <div class="preview-actions">
        <button class="btn btn-primary" data-role="download">${icon('dl')}<span>${esc(T.downloadApk || '')}</span></button>
      </div>
    </div>`;
  mount.appendChild(wrap);
  wireSaveDirRow(wrap, 'play');
  qs('[data-role="download"]', wrap).addEventListener('click', () => {
    const folder = multi
      ? (FL.sanitizeFileName(`${info.title || info.pkg} [${info.pkg}]`) || info.pkg)
      : '';
    // No files behind the button is an answer too (v5.0.4).
    if (!files.length) { toast(T.nothingSelected); return; }
    // Round 7, item 12: one app, one queue row. The base APK, its
    // splits and any OBB ride one 'play-bundle' job that downloads
    // them in order into one folder (src/yt.js downloadPlayBundle);
    // the old per-file loop started them all at once. Each part
    // keeps its size promise (v6.1.0) - the engine's landing check
    // still holds every part to it.
    const j = enqueue({
      url: sourceUrl, title: info.title || info.pkg, platform: 'play',
      kind: 'play-bundle', formatId: 'bundle', formatLabel: T.playBundle || '',
      thumb: info.icon || '',
      ...(folder ? { subDir: folder } : {}),
      pkg: info.pkg,
      parts: files.map((f) => ({
        url: f.url, name: f.name, size: f.size || 0,
        headers: f.headers || null, sha256: f.sha256 || '', sha1: f.sha1 || '',
      })),
    });
    if (j && !dupJobs.has(j)) { toast(T.addedToQueue); go('queue'); }
    else { toast(T.alreadyInQueue); go('queue'); }
  });
}

function igItemExt(item) {
  const m = /\.([a-z0-9]{2,5})(?:[?#]|$)/i.exec(String(item.url || '').split('?')[0] + '?');
  if (m) return m[1].toLowerCase();
  return item.kind === 'video' ? 'mp4' : 'jpg';
}

/**
 * Instagram api/v1 card (v4.1): every item of the post - all
 * carousel slides, photos and videos alike - as a pick-list. Picks
 * land in the post's own folder next to the other media folders.
 * Profile pictures arrive as a one-item list (items[0].profilePic).
 */
function mountIg(mount, info, sourceUrl) {
  mount.innerHTML = '';
  const wrap = document.createElement('div');
  wrap.innerHTML = `
    ${detailHeadHtml(info, 'instagram', {
      title: info.title || info.uploader || 'Instagram',
      itemsCount: (info.items || []).length,
    })}
    <div class="pl-toolbar">
      <button class="btn btn-small" data-role="all">${esc(T.selectAll)}</button>
      <button class="btn btn-small" data-role="none">${esc(T.deselectAll)}</button>
      <span class="grow"></span>
      <button class="btn btn-primary" data-role="go">${esc(T.downloadSelected)}</button>
    </div>
    <div class="list" data-role="entries"></div>`;
  mount.appendChild(wrap);
  armThumbTimeout(qs('.preview-media img', wrap));
  wireSaveDirRow(wrap, 'instagram');
  const list = qs('[data-role="entries"]', wrap);
  (info.items || []).forEach((item, i) => {
    const row = document.createElement('label');
    row.className = 'row-item check-line';
    const dims = item.width ? `${item.width}×${item.height}` : '';
    const kindLabel = item.kind === 'video' ? T.typeVideo : T.typeImage;
    // Quality choice per item (v6.1.5, round 5): the item used to
    // download at its largest version only - the user could pick
    // WHICH slide, never at which size. When the API lists more
    // than one version, the row offers them (largest first, the
    // default); a lone version needs no picker.
    const vers = (item.versions || []).slice();
    row.innerHTML = `
      <input type="checkbox" checked data-i="${i}">
      ${item.thumb ? `<img class="row-thumb thumb-img thumb-pending" src="${esc(item.thumb)}" alt="" loading="lazy">` : ''}
      <span class="row-main">
        <span class="row-title bidi">${esc(info.uploader || 'instagram')} · ${i + 1}</span>
        <span class="row-meta"><span>${esc(kindLabel || '')}</span>${dims ? `<span class="mono">${dims}</span>` : ''}</span>
        ${vers.length > 1 ? `<span class="row-meta"><label class="opt-field"><span>${esc(T.quality)}</span>
          <select data-role="quality">
            ${vers.map((v, vi) => `<option value="${vi}">${esc(`${v.width}×${v.height}`)}</option>`).join('')}
          </select></label></span>` : ''}
        <span class="row-meta">${item.kind === 'video' ? `<button type="button" class="btn btn-small" data-role="audio">${esc(T.audioOnly)}</button><button type="button" class="btn btn-small" data-role="video">${esc(T.videoOnly)}</button>` : ''}<button type="button" class="btn btn-small" data-role="copyurl">${esc(T.copyStreamUrl || '')}</button></span>
      </span>`;
    list.appendChild(row);
    armThumbTimeout(qs('img.row-thumb', row));
  });
  const boxes = () => qsAll('input[type="checkbox"]', list);
  qs('[data-role="all"]', wrap).addEventListener('click', () => boxes().forEach((b) => { b.checked = true; }));
  qs('[data-role="none"]', wrap).addEventListener('click', () => boxes().forEach((b) => { b.checked = false; }));
  // 6.2.32: copy the slide's own direct address (the chosen
  // version's URL - the same file the download would take).
  qsAll('[data-role="copyurl"]', list).forEach((btn) => {
    wireCopyDirect(btn, async () => {
      const rowEl = btn.closest('.row-item');
      const box = rowEl ? qs('input[type="checkbox"]', rowEl) : null;
      const item = box ? info.items[Number(box.dataset.i)] : null;
      if (!item) return '';
      const sel = rowEl ? qs('select[data-role="quality"]', rowEl) : null;
      const ver = sel && item.versions ? item.versions[Number(sel.value)] : null;
      return (ver && ver.url) || item.url || '';
    });
  });
  // 6.1.48: audio-only for a video slide, same as the pin card -
  // Instagram serves video+audio muxed in one file, so the audio
  // job rides that direct file URL and the engine's extract-audio
  // path pulls the track out with ffmpeg.
  qsAll('[data-role="audio"]', list).forEach((btn) => {
    btn.addEventListener('click', (ev) => {
      ev.preventDefault(); ev.stopPropagation();
      const rowEl = btn.closest('.row-item');
      const box = rowEl ? qs('input[type="checkbox"]', rowEl) : null;
      const item = box ? info.items[Number(box.dataset.i)] : null;
      if (!item || item.kind !== 'video') return;
      const sel = rowEl ? qs('select[data-role="quality"]', rowEl) : null;
      const ver = sel && item.versions ? item.versions[Number(sel.value)] : null;
      toastEnqueued(enqueue({
        url: (ver && ver.url) || item.url, title: info.title || info.uploader || 'Instagram',
        platform: 'instagram', thumb: item.thumb || info.thumb,
        kind: 'audio', formatId: 'audio', formatLabel: T.audioOnly,
        sourceId: info.code || info.id || undefined,
        sourceUrl: sourceUrl || info.url || '',
        subLang: '', subLangs: [], subAutoLangs: [], subsMode: 'disabled',
        thumbMode: 'disabled',
      }));
      go('queue');
    });
  });
  // 6.1.49: video-only for a video slide - the same direct
  // file, downloaded as a video job the engine strips the
  // sound from (see _verifyYtOutput).
  qsAll('[data-role="video"]', list).forEach((btn) => {
    btn.addEventListener('click', (ev) => {
      ev.preventDefault(); ev.stopPropagation();
      const rowEl = btn.closest('.row-item');
      const box = rowEl ? qs('input[type="checkbox"]', rowEl) : null;
      const item = box ? info.items[Number(box.dataset.i)] : null;
      if (!item || item.kind !== 'video') return;
      const sel = rowEl ? qs('select[data-role="quality"]', rowEl) : null;
      const ver = sel && item.versions ? item.versions[Number(sel.value)] : null;
      toastEnqueued(enqueue({
        url: (ver && ver.url) || item.url, title: info.title || info.uploader || 'Instagram',
        platform: 'instagram', thumb: item.thumb || info.thumb,
        kind: 'video', formatId: 'video-only', videoOnly: true, formatLabel: T.videoOnly,
        sourceId: info.code || info.id || undefined,
        sourceUrl: sourceUrl || info.url || '',
        subLang: '', subLangs: [], subAutoLangs: [], subsMode: 'disabled',
        thumbMode: 'disabled',
      }));
      go('queue');
    });
  });
  qs('[data-role="go"]', wrap).addEventListener('click', () => {
    const folder = FL.sanitizeFileName(`${info.uploader || 'instagram'} [${info.code || info.id || 'ig'}]`) || 'instagram';
    const dir = folder;
    let n = 0;
    let picked = 0;
    for (const b of boxes()) {
      if (!b.checked) continue;
      const item = info.items[Number(b.dataset.i)];
      if (!item) continue;
      picked++;
      // The version the row's quality picker names (v6.1.5) - the
      // largest by default, a smaller rendition when the user
      // chose one. The file job downloads that exact URL, and its
      // name's extension follows the chosen version.
      const rowEl = b.closest('.row-item');
      const sel = rowEl ? qs('select[data-role="quality"]', rowEl) : null;
      const ver = sel && item.versions ? item.versions[Number(sel.value)] : null;
      const itemUrl = (ver && ver.url) || item.url;
      const itemExt = igItemExt({ url: itemUrl, kind: item.kind });
      const baseName = item.profilePic
        ? `${info.uploader || 'instagram'}_profile.${itemExt}`
        : `${info.uploader || 'instagram'}_${info.code || info.id}_${Number(b.dataset.i) + 1}.${itemExt}`;
      const j = enqueue({
        url: itemUrl, title: info.title || baseName, platform: 'instagram',
        thumb: item.thumb || info.thumb, kind: 'file', formatId: 'file',
        formatLabel: item.kind === 'video' ? (T.typeVideo || '') : (T.typeImage || ''),
        subDir: dir, fileName: baseName,
        // Round 7, item 3: the post page, so the engine can
        // re-download the video with audio when the chosen file
        // turns out silent (src/yt.js _repairSilentFile).
        sourceUrl: sourceUrl || info.url || '',
      });
      if (j && !dupJobs.has(j)) n++;
    }
    if (!picked) { toast(T.nothingSelected); return; }
    if (n) { toast(T.addedToQueue); go('queue'); }
    else { toast(T.alreadyInQueue); go('queue'); }
  });
}

/**
 * One image item of a pick-list card (a Pinterest pin's picture,
 * one photo of an X post) as a queue job: the item's own photo URL
 * through its direct map, its own formatId, sourceId and title.
 * An X post's photos share one page URL, so the per-photo
 * ids are what keep the queue's duplicate check - same URL + same
 * formatId - from collapsing four photos into one job, and what
 * keep the four downloads from landing on the same file name.
 * Shared by the card's download button and the multi-link batch
 * path (which has no card to pick from, so it takes every item).
 */
function enqueuePinImageItem(info, item, sourceUrl) {
  return enqueue({
    // Round 25, X1: the item's own title when it has one, so the
    // four photos of one X post land as distinct jobs (Photo 1..4).
    // Pinterest items carry the pin title, same as info.title.
    url: info.url || sourceUrl, title: item.title || info.title, platform: info.platform || 'pinterest',
    thumb: item.thumb || info.thumb, kind: 'image',
    formatId: item.formatId || 'pinterest-0',
    formatLabel: T.typeImage, sourceId: item.sourceId || info.id || '',
    directMap: { 0: item.url },
  });
}

/**
 * Pinterest pin card (v6.1.5, round 5): every medium the pin
 * carries as a pick-list - the video with its quality choice,
 * and the pin's own picture - instead of silently taking the
 * video alone. The owner reported the app "automatically
 * downloads the first video" with no way to choose which
 * content; the choice is the card. Video rows carry a quality
 * select (best + the extractor's heights); the image row
 * downloads the original-size picture through the pin
 * resolver's direct map, exactly like an image pin.
 * (v6.1.9) The same card serves an X photo post's photos:
 * info.platform names the platform instead of the hardcoded
 * 'pinterest', and each image item carries its own formatId
 * and sourceId (see enqueuePinImageItem).
 */
function mountPin(mount, info, sourceUrl) {
  mount.innerHTML = '';
  const plat = info.platform || 'pinterest';
  const platName = T[P.getProvider(plat).nameKey] || plat;
  const wrap = document.createElement('div');
  wrap.innerHTML = `
    ${detailHeadHtml(info, plat, {
      title: info.title || platName, badge: platName,
      itemsCount: (info.items || []).length,
    })}
    <div class="pl-toolbar">
      <button class="btn btn-small" data-role="all">${esc(T.selectAll)}</button>
      <button class="btn btn-small" data-role="none">${esc(T.deselectAll)}</button>
      <span class="grow"></span>
      <button class="btn btn-primary" data-role="go">${esc(T.downloadSelected)}</button>
    </div>
    <div class="list" data-role="entries"></div>`;
  mount.appendChild(wrap);
  armThumbTimeout(qs('.preview-media img', wrap));
  wireSaveDirRow(wrap, plat);
  const list = qs('[data-role="entries"]', wrap);
  (info.items || []).forEach((item, i) => {
    const row = document.createElement('label');
    row.className = 'row-item check-line';
    const isVideo = item.kind === 'video';
    const kindLabel = isVideo ? T.typeVideo : T.typeImage;
    const qualsAll = (item.qualities || []).slice();
    const quals = qualsAll.some((q) => (q.height || 0) > 0)
      ? qualsAll.filter((q) => (q.height || 0) > 0) : qualsAll.slice(0, 1);
    const topHeight = quals.reduce((m, q) => Math.max(m, q.height || 0), 0);
    const bestLabel = topHeight ? `${T.qualityBest} (${topHeight}p)` : T.qualityBest;
    row.innerHTML = `
      <input type="checkbox" checked data-i="${i}">
      ${item.thumb ? `<img class="row-thumb thumb-img thumb-pending" src="${esc(item.thumb)}" alt="" loading="lazy">` : ''}
      <span class="row-main">
        <span class="row-title bidi">${esc(item.title || info.title || platName)}</span>
        <span class="row-meta"><span>${esc(kindLabel || '')}</span>${item.duration ? `<span>${esc(fmtDur(item.duration))}</span>` : ''}</span>
        ${isVideo && quals.length ? `<span class="row-meta"><label class="opt-field"><span>${esc(T.quality)}</span>
          <select data-role="quality">
            <option value="best">${esc(bestLabel)}</option>
            ${quals.map((q) => `<option value="${esc(q.formatId)}">${esc((q.height || 0) > 0 ? q.height + 'p' : (T.qualityBest || '')) + (q.size ? ' \u00b7 ' + esc(fmtBytes(q.size / 1024)) : '')}</option>`).join('')}
          </select></label></span>` : ''}
        <span class="row-meta">${isVideo ? `<button type="button" class="btn btn-small" data-role="audio">${esc(T.audioOnly)}${item.audio && item.audio.size ? ' \u00b7 ' + esc(fmtBytes(item.audio.size / 1024)) : ''}</button><button type="button" class="btn btn-small" data-role="video">${esc(T.videoOnly)}</button>` : ''}<button type="button" class="btn btn-small" data-role="copyurl">${esc(T.copyStreamUrl || '')}</button></span>
      </span>`;
    list.appendChild(row);
    armThumbTimeout(qs('img.row-thumb', row));
  });
  const boxes = () => qsAll('input[type="checkbox"]', list);
  qs('[data-role="all"]', wrap).addEventListener('click', () => boxes().forEach((b) => { b.checked = true; }));
  qs('[data-role="none"]', wrap).addEventListener('click', () => boxes().forEach((b) => { b.checked = false; }));
  // 6.2.32: copy direct link per row - the picture row copies
  // its own original address; the video row resolves the
  // chosen quality through the engine, like the plain preview.
  qsAll('[data-role="copyurl"]', list).forEach((btn) => {
    wireCopyDirect(btn, async () => {
      const rowEl = btn.closest('.row-item');
      const box = rowEl ? qs('input[type="checkbox"]', rowEl) : null;
      const item = box ? info.items[Number(box.dataset.i)] : null;
      if (!item) return '';
      if (item.kind !== 'video') return item.url || '';
      const sel = rowEl ? qs('select[data-role="quality"]', rowEl) : null;
      const formatId = sel ? sel.value : 'best';
      const pQuals = item.qualities || [];
      const picked = formatId === 'best' ? null : pQuals.find((q) => q.formatId === formatId);
      const height = picked ? (picked.height || 0)
        : pQuals.reduce((m, q) => Math.max(m, q.height || 0), 0);
      return K.getStreamUrl(info.url || sourceUrl, routeArgFor(sourceUrl),
        accountOpts(sourceUrl) || {}, formatId, height);
    });
  });
  // 6.1.48: audio-only for the pin's video (owner asked - the pin
  // card was the one preview with no way to take just the sound).
  // Same job shape as the plain preview's audio button; the engine
  // takes the separate audio track when the pin serves one and
  // extracts from the muxed format with ffmpeg when it does not.
  // No size promise rides the job: the extracted .m4a is not the
  // source track's byte count, and a wrong floor freezes the row.
  qsAll('[data-role="audio"]', list).forEach((btn, vi) => {
    btn.addEventListener('click', (ev) => {
      ev.preventDefault(); ev.stopPropagation();
      const item = (info.items || []).filter((it) => it.kind === 'video')[vi];
      if (!item) return;
      toastEnqueued(enqueue({
        url: info.url || sourceUrl, title: info.title, platform: plat,
        thumb: item.thumb || info.thumb, kind: 'audio', formatId: 'audio',
        formatLabel: T.audioOnly, duration: item.duration || info.duration || 0,
        sourceId: info.id || undefined,
        subLang: '', subLangs: [], subAutoLangs: [], subsMode: 'disabled',
        thumbMode: 'disabled',
      }));
      go('queue');
    });
  });
  // 6.1.49: video-only for the pin's video, same job shape as
  // the plain preview's button.
  qsAll('[data-role="video"]', list).forEach((btn, vi) => {
    btn.addEventListener('click', (ev) => {
      ev.preventDefault(); ev.stopPropagation();
      const item = (info.items || []).filter((it) => it.kind === 'video')[vi];
      if (!item) return;
      toastEnqueued(enqueue({
        url: info.url || sourceUrl, title: info.title, platform: plat,
        thumb: item.thumb || info.thumb, kind: 'video', formatId: 'video-only',
        videoOnly: true, formatLabel: T.videoOnly,
        duration: item.duration || info.duration || 0,
        sourceId: info.id || undefined,
        subLang: '', subLangs: [], subAutoLangs: [], subsMode: 'disabled',
        thumbMode: 'disabled',
      }));
      go('queue');
    });
  });
  qs('[data-role="go"]', wrap).addEventListener('click', () => {
    let n = 0;
    let picked = 0;
    for (const b of boxes()) {
      if (!b.checked) continue;
      const item = info.items[Number(b.dataset.i)];
      if (!item) continue;
      picked++;
      let j;
      if (item.kind === 'video') {
        const rowEl = b.closest('.row-item');
        const sel = rowEl ? qs('select[data-role="quality"]', rowEl) : null;
        const formatId = sel ? sel.value : 'best';
        const label = sel ? sel.options[sel.selectedIndex].textContent : T.qualityBest;
        // Round 12, item 2: the height this pick asked for, so a
        // re-download at a higher quality really re-downloads
        // instead of keeping the old file - 'best' means the
        // tallest row the pin offered, an explicit format means
        // that format's own height.
        const pQuals = item.qualities || [];
        const pTop = pQuals.reduce((m, q) => Math.max(m, q.height || 0), 0);
        const pPicked = formatId === 'best' ? null : pQuals.find((q) => q.formatId === formatId);
        const pHeight = pPicked ? (pPicked.height || 0) : pTop;
        j = enqueue({
          url: info.url || sourceUrl, title: info.title, platform: plat,
          thumb: item.thumb || info.thumb, kind: 'video', formatId,
          formatLabel: label, duration: item.duration || info.duration || 0,
          requestedHeight: pHeight || undefined, sourceId: info.id || undefined,
          requestedFps: (pPicked && pPicked.fps) || undefined,
          requestedHdr: (pPicked && pPicked.hdr) ?? undefined,
          requestedCodec: (pPicked && pPicked.codec) || undefined,
          subLang: '', subLangs: (item.subtitles || []).map((s) => s.lang),
          subAutoLangs: (item.autoSubtitles || []).map((s) => s.lang), subsMode: 'separate',
        });
      } else {
        j = enqueuePinImageItem(info, item, sourceUrl);
      }
      if (j && !dupJobs.has(j)) n++;
    }
    if (!picked) { toast(T.nothingSelected); return; }
    if (n) { toast(T.addedToQueue); go('queue'); }
    else { toast(T.alreadyInQueue); go('queue'); }
  });
}

/**
 * GitHub release card (v4.1): the release's assets as plain file
 * downloads with their real names and sizes, through the public
 * REST API. Private repos never reach this card - the fetch fails
 * with ghNotFound before it.
 */
function mountGithub(mount, info, sourceUrl) {
  mount.innerHTML = '';
  const wrap = document.createElement('div');
  wrap.innerHTML = `
    ${detailHeadHtml(info, 'github', {
      title: info.name || info.title, badge: T.ghFiles || 'GitHub', thumb: info.thumb || '',
      itemsCount: (info.assets || []).length,
      extraMeta: `<span class="mono" dir="ltr">${esc(info.title)}</span>${info.tag ? `<span class="mono" dir="ltr">${esc(info.tag)}</span>` : ''}`,
    })}
    <div class="list" data-role="assets"></div>`;
  mount.appendChild(wrap);
  // The header image (6.2.2): the repo's social preview, the
  // owner's avatar behind it via data-fb, and a clean letter
  // tile behind both - if neither loads, the tile remains
  // instead of an empty box.
  const media = qs('.preview-media', wrap);
  if (media) {
    media.classList.add('has-fallback');
    const letter = document.createElement('div');
    letter.className = 'preview-media-fallback';
    letter.setAttribute('aria-hidden', 'true');
    letter.textContent = String(info.title || '').split('/').pop().charAt(0).toUpperCase() || 'G';
    media.prepend(letter);
    armThumbTimeout(qs('img', media));
  }
  wireSaveDirRow(wrap, 'github');
  const list = qs('[data-role="assets"]', wrap);
  // A repo with no releases (6.2.2): the plain sentence rides as
  // a note above the source row instead of blocking the card.
  if (info.noReleases) {
    const row = document.createElement('div');
    row.className = 'row-item';
    row.innerHTML = `<span class="row-main"><span class="row-title">${esc(T.ghNoReleases || '')}</span></span>`;
    list.appendChild(row);
  } else if (!(info.assets || []).some((a) => !a.source)) {
    const row = document.createElement('div');
    row.className = 'row-item';
    row.innerHTML = `<span class="row-main"><span class="row-title">${esc(T.ghNoAssets || '')}</span></span>`;
    list.appendChild(row);
  }
  for (const asset of info.assets || []) {
    const row = document.createElement('div');
    row.className = 'row-item';
    // The source zip is labelled in the user's language (6.2.2),
    // its file name as the row's meta line.
    row.innerHTML = asset.source ? `
      <span class="row-main">
        <span class="row-title">${esc(T.ghSourceCode || asset.name)}</span>
        <span class="row-meta"><span class="mono" dir="ltr">${esc(asset.name)}</span></span>
      </span>
      <button class="btn btn-small btn-primary" data-role="dl">${esc(T.download)}</button>` : `
      <span class="row-main">
        <span class="row-title mono" dir="ltr">${esc(asset.name)}</span>
        ${asset.size ? `<span class="row-meta"><span>${esc(fmtBytes(asset.size / 1024))}</span></span>` : ''}
      </span>
      <button class="btn btn-small btn-primary" data-role="dl">${esc(T.download)}</button>`;
    list.appendChild(row);
    armThumbTimeout(qs('img.row-thumb', row));
    qs('[data-role="dl"]', row).addEventListener('click', () => {
      toastEnqueued(enqueue({
        url: asset.url, title: asset.name, platform: 'github',
        kind: 'file', formatId: 'file', formatLabel: T.typeFile || '',
        fileName: asset.name,
      }));
      go('queue');
    });
  }
}

/* ---------------------------------------------------------- home ------ */
/* The cross-platform Explore block that v4.1 carried inside the
 * YouTube search section is REMOVED (v4.2): exploration belongs to
 * Home's directory and platform strip, not inside one platform's
 * page. The YouTube search surface itself stays - it is the page's
 * own search, at the top of the page. */
/* ----------------------------------------------------- platforms ------
 * Owner's request: every platform gets its OWN section instead of the
 * paste-a-link-and-we-detect-it model, and the app surfaces the full
 * supported-sites list of its engine (the same 1,700+ sites the big
 * Telegram downloader bots advertise, read live from yt-dlp itself). */
let curPlatform = null;
/**
 * The five platforms are large tiles on Home (v4.1), in a
 * 'Popular platforms' strip above the sites directory - the sidebar
 * Platforms group only repeated them behind a narrower target. Each
 * tile carries the platform's REAL logo through the same favicon
 * machinery as the directory tiles (own favicon.ico -> DDG -> letter
 * mark), and a loaded logo hides the letters behind it. Clicking a
 * tile opens the platform's own page, exactly as the sidebar entries
 * did. The generic 'web' fallback needs no tile - every other link
 * in the app already lands on it.
 */
function renderPopularPlatforms() {
  const box = qs('#home-platforms');
  if (!box) return;
  box.innerHTML = '';
  // v4.6: Home shows ONLY the curated popular services (src/
  // services.js) - the engine's full site directory is gone from
  // the page. Provider-backed services open their dedicated
  // platform page; the rest open the shared site page under their
  // real name and domain. Support stays wider than the grid: a
  // pasted link from any engine-known site still opens that site's
  // own page (see homeFetch).
  for (const svc of SV.SERVICES) {
    const b = document.createElement('button');
    b.className = 'pop-tile';
    b.dataset.serviceId = svc.id;
    if (svc.descKey && T[svc.descKey]) {
      b.title = T[svc.descKey];
      b.setAttribute('aria-label', `${svcDisplayName(svc)} — ${T[svc.descKey]}`);
    }
    if (svc.provider) {
      const p = P.getProvider(svc.provider);
      b.dataset.platformId = p.id;
      b.innerHTML = `<span class="site-ico site-ico-big logo-chip"><span class="site-letters">${esc(siteLetters(p.id))}</span>${platformLogoImg(p.id)}</span><span class="pop-name">${esc(T[p.nameKey] || svc.name)}</span>`;
      b.addEventListener('click', () => openPlatform(p));
    } else {
      b.innerHTML = `<span class="site-ico site-ico-big logo-chip"><span class="site-letters">${esc(siteLetters(svc.name))}</span>${faviconImgForDomain(svc.domain)}</span><span class="pop-name">${esc(svcDisplayName(svc))}</span>`;
      b.addEventListener('click', () => openSite(svc.name, svc.domain, svcDisplayName(svc)));
    }
    box.appendChild(b);
  }
}
/* The platform page header (v4.2 design pass): the platform's
 * bundled logo on a light chip next to its name and note - no
 * bare colour dot. v4.9: the capability chips row is gone - it
 * was feature marketing on a working page and a top clutter
 * source in the owner's report; the note line already says what
 * the page does. Painted by a function of its own so a live
 * language switch can repaint it (v5.0.4). */
function paintPfHead(p) {
  qs('#pf-head').innerHTML = `
    <div class="pf-title"><span class="site-ico logo-chip"><span class="site-letters">${esc(siteLetters(p.id))}</span>${platformLogoImg(p.id)}</span>
    <div class="pf-title-text"><span class="platform-name">${esc(T[p.nameKey] || p.id)}</span>
    <p class="page-sub">${esc(T[p.noteKey] || '')}</p></div></div>`;
}

function openPlatform(p) {
  curPlatform = p;
  exitPfResultsMode();
  go('platform');
  renderPfAccount(p);
  qs('#pf-search-section').hidden = p.id !== 'youtube';
  qs('#page-title').textContent = T[p.nameKey] || p.id;
  paintPfHead(p);
  paintPfDirRow();
  qs('#pf-url').value = '';
  // The platform tag names the service of the PREVIOUS page's pasted
  // link (v6.1.5, round 5): the value was cleared here but the tag
  // was not, so a Pinterest download's tag stayed beside the empty
  // input box on the YouTube page. Hide it with the input.
  const tag = qs('#pf-platform');
  if (tag) tag.hidden = true;
  paintPfConn();
  qs('#pf-url').focus();
}
qs('#pf-back').addEventListener('click', () => go('home'));
/* Platform login row (v4.10). Until v4.9 the platform page
 * carried a whole connection card: a route badge, a state line, a
 * Normal/Account mode switch, a details toggle and an Advanced
 * block with browser/cookies-file methods. The owner called the
 * platform pages and their settings "cluttered, confusing and
 * weird" and the card is gone. What remains is the login row: on
 * platforms with an in-app login it shows the sign-in state and
 * one button, and that is all. Stored account entries (including
 * a browser/file setup from older versions) keep resolving
 * through accounts.js exactly as before - they are no longer
 * edited here. */
function renderPfAccount(p) {
  // A first visit with nothing stored defaults the entry to the
  // in-app login so the Login button is simply there; existing
  // entries (off / browser / file / weblogin) are untouched.
  if (A.WEBLOGIN_PLATFORMS.includes(p.id) && !(cfg.platformAccounts && cfg.platformAccounts[p.id])) {
    cfg.platformAccounts[p.id] = { mode: 'weblogin', browser: 'chrome', cookiesFile: '' };
    K.settingSet('platformAccounts', cfg.platformAccounts);
  }
  renderPfAccountRows();
  renderIgLogin();
}
function renderPfAccountRows() {
  const mode = A.modeOf(cfg.platformAccounts, curPlatform ? curPlatform.id : '');
  const ig = qs('#pf-ig-login');
  if (ig) ig.hidden = !(curPlatform && curPlatform.id === 'instagram' && mode === 'weblogin');
  const wl = qs('#pf-wl-login');
  if (wl) {
    wl.hidden = !(curPlatform && curPlatform.id !== 'instagram' && mode === 'weblogin');
    if (!wl.hidden) renderWlLogin();
  }
  const row = qs('#pf-login-row');
  if (row) row.hidden = !((ig && !ig.hidden) || (wl && !wl.hidden));
}
/** Live connection display (v4.5): states plainly HOW the app
 * is connected right now: through the user's own connection, or
 * through Aether (the owner's explicit ask: beside the connection
 * MODE he wants the actual route visible). The badge is the
 * short form, the note under it the full sentence. Refreshed on
 * tunnel status events, when a page opens, and after a language
 * switch. Painting hidden pages' elements too is harmless and
 * keeps them fresh. */
/**
 * Per-platform connection line (v6.1.5, round 5): which connection
 * THIS platform's downloads will use. The platform's effective
 * policy (its default under the user's connection mode) decides
 * the first route: 'direct'/'direct-first' always start on the
 * user's own connection; 'tunnel' is pinned to the app's helper
 * route; 'auto' follows the live tunnel - helper route while it
 * is up, the user's own connection while it is down. A 'tunnel'
 * platform whose helper route is not up yet says so plainly
 * (routeStateTunnelDown) instead of claiming a live connection.
 * Plain language only: the badge is 'Aether' or the localized
 * 'Direct', the sentence is one of the existing route lines.
 */
function pfRouteIsTunnel() {
  if (!curPlatform) return !!net.usingTunnel;
  const hosts = (P.getProvider(curPlatform.id) || {}).hosts || [];
  const sample = hosts.length ? `https://www.${hosts[0]}/` : '';
  const SD = (typeof window !== 'undefined') ? window.KamanSiteData : null;
  const policy = R.effectivePolicy(cfg.connMode,
    sample ? R.policyForUrl(sample, P.detect, (u) => (SD ? SD.routeForUrl(u) : null)) : 'auto');
  if (policy === 'direct' || policy === 'direct-first') return false;
  if (policy === 'tunnel') return true;
  return !!net.usingTunnel;
}
function paintPfConn() {
  const row = qs('#pf-conn-row');
  if (!row || !curPlatform) return;
  const via = pfRouteIsTunnel();
  const b = qs('#pf-route-badge');
  if (b) { b.textContent = via ? 'Aether' : (T.routeBadgeOwn || ''); b.classList.toggle('via-aether', via); }
  const el = qs('#pf-conn-state');
  if (el) {
    el.textContent = via
      ? (net.usingTunnel ? (T.routeAether || '') : (T.routeStateTunnelDown || T.routeAether || ''))
      : (T.routeOwn || '');
  }
  row.hidden = false;
}
function renderPfConnState() {
  // Since v4.10 this paints the SITE pages' connection card -
  // the platform pages carry only the one-line connection row
  // (paintPfConn, v6.1.5) - and, since v5.0, the quiet status
  // line on Home, which is where the user actually is when a
  // route problem matters.
  paintPfConn();
  const viaTunnel = !!net.usingTunnel;
  // 6.2.6: when the tunnel is needed but down, say so - the old
  // line claimed "connected with your own connection" while
  // nothing opened, because it only looked at usingTunnel.
  const tunnelNeededDown = !viaTunnel && cfg.connMode !== 'direct'
    && (net.state === 'error' || net.state === 'checking' || net.state === 'offline'
      || net.country === 'IR');
  const badgeText = viaTunnel ? 'Aether' : (T.routeBadgeOwn || '');
  const lineText = viaTunnel ? (T.routeAether || '')
    : (tunnelNeededDown ? (T.routeStateTunnelDown || T.routeOwn || '') : (T.routeOwn || ''));
  const b = qs('#site-route-badge');
  if (b) { b.textContent = badgeText; b.classList.toggle('via-aether', viaTunnel); }
  const el = qs('#site-conn-state');
  if (el) el.textContent = lineText;
  const home = qs('#home-conn-state');
  if (home) home.textContent = lineText;
}
// v4.5 name: the painter covers the remaining connection cards.
// (The old name stays as the definition because earlier guards
// pin it.)
const renderConnCards = renderPfConnState;
/* ----------------------------------------- Instagram in-app login ----
 * The user logs in on Instagram's own page inside a dedicated app
 * window (main process, its own session); the app never sees the
 * password - afterwards it only reads the session cookies, exactly
 * like a browser would hold them. The card shows three states:
 * not logged in (Login button), waiting/challenge, logged in
 * (Logout button). */
let igSessionState = { loggedIn: false, challenge: false };
async function renderIgLogin() {
  const block = qs('#pf-ig-login');
  if (!block) return;
  if (K.igSessionGet) {
    try { igSessionState = await K.igSessionGet() || igSessionState; } catch (_) { /* keep last */ }
  }
  paintIgLogin();
}
function paintIgLogin() {
  const st = qs('#pf-ig-state');
  if (!st) return;
  st.textContent = igSessionState.loggedIn ? (T.igLoggedIn || '') : (T.igLoggedOut || '');
  qs('#pf-ig-login-btn').hidden = !!igSessionState.loggedIn;
  qs('#pf-ig-logout-btn').hidden = !igSessionState.loggedIn;
  qs('#pf-ig-challenge').hidden = !igSessionState.challenge;
}
qs('#pf-ig-login-btn').addEventListener('click', async () => {
  igSessionState = { loggedIn: false, challenge: false };
  paintIgLogin();
  if (K.igLogin) await K.igLogin().catch(() => {});
});
qs('#pf-ig-logout-btn').addEventListener('click', async () => {
  if (K.igLogout) await K.igLogout().catch(() => {});
  igSessionState = { loggedIn: false, challenge: false };
  paintIgLogin();
});
if (K.onIgSession) {
  K.onIgSession((s) => {
    igSessionState = { loggedIn: !!(s && s.loggedIn), challenge: !!(s && s.challenge) };
    paintIgLogin();
    if (s && s.loggedIn) toast(T.igLoggedIn || '');
  });
}
/* -------------------------------- in-app login, other platforms ----
 * The same card as Instagram's, generalized (owner's directive:
 * the capability is not Instagram-only). The user logs in on the
 * platform's own page inside a dedicated app window; the app
 * never sees the password and afterwards turns the window's
 * session into the cookies the engine reads - no file picking,
 * no technical step anywhere. States mirror Instagram's: not
 * logged in (Login button), waiting/challenge, logged in
 * (Logout button). */
let wlSessionState = { loggedIn: false, challenge: false };
async function renderWlLogin() {
  if (!curPlatform || curPlatform.id === 'instagram') return;
  if (K.wlSessionGet) {
    try { wlSessionState = await K.wlSessionGet(curPlatform.id) || wlSessionState; } catch (_) { /* keep last */ }
  }
  paintWlLogin();
}
function paintWlLogin() {
  const st = qs('#pf-wl-state');
  if (!st) return;
  st.textContent = wlSessionState.loggedIn ? (T.webLoggedIn || '') : (T.webLoggedOut || '');
  qs('#pf-wl-login-btn').hidden = !!wlSessionState.loggedIn;
  qs('#pf-wl-logout-btn').hidden = !wlSessionState.loggedIn;
  qs('#pf-wl-challenge').hidden = !wlSessionState.challenge;
}
qs('#pf-wl-login-btn').addEventListener('click', async () => {
  if (!curPlatform) return;
  wlSessionState = { loggedIn: false, challenge: false };
  paintWlLogin();
  if (K.wlLogin) await K.wlLogin(curPlatform.id).catch(() => {});
});
qs('#pf-wl-logout-btn').addEventListener('click', async () => {
  if (!curPlatform) return;
  if (K.wlLogout) await K.wlLogout(curPlatform.id).catch(() => {});
  wlSessionState = { loggedIn: false, challenge: false };
  paintWlLogin();
});
if (K.onWlSession) {
  K.onWlSession((s) => {
    if (!s || !curPlatform || s.platform !== curPlatform.id) return;
    wlSessionState = { loggedIn: !!s.loggedIn, challenge: !!s.challenge };
    paintWlLogin();
    if (s.loggedIn) toast(T.webLoggedIn || '');
  });
}
/* (savePfAccount and the advanced account controls were removed
 * with the platform connection card in v4.10. Stored account
 * entries keep resolving through accounts.js exactly as before;
 * they are just no longer edited on the platform page.) */
qs('#pf-fetch').addEventListener('click', () => startFetch(qs('#pf-url').value, 'detail', 'platform'));
/* (The Search and Playlists buttons that sat under the paste
 * box were removed in v6.1.0 with the actions row: Search only
 * scrolled to the search section the YouTube page already
 * shows, and Playlists re-fetched the pasted link through a
 * second path - loadListing - when the Fetch button's own
 * flow already lists a playlist link's entries. One way to do
 * each thing.) */

/* --------------------------------- per-platform folder (v6.1.0) ----
 * The quiet row under the paste box: where THIS platform's
 * downloads land. The path shown is the effective one - the
 * platform's own folder when set, the general downloads folder
 * otherwise - and the reset button appears only while an own
 * folder is set. Changing it affects downloads started after
 * the change; queued jobs keep the folder they were born with. */
function paintPfDirRow() {
  const pathEl = qs('#pf-dir-path');
  if (!pathEl || !curPlatform) return;
  const own = cfg.platformDirs[curPlatform.id] || '';
  pathEl.textContent = own || downloadsDir;
  const reset = qs('#pf-dir-reset');
  if (reset) reset.hidden = !own;
}
qs('#pf-dir-open').addEventListener('click', () => {
  if (!curPlatform) return;
  // Open THIS platform's effective folder (6.1.47): its own folder
  // when set, the general downloads folder otherwise - the same
  // path the row shows. The sidebar button always opens the
  // general folder, which is not where a platform-folder download
  // landed.
  K.openFolder(cfg.platformDirs[curPlatform.id] || downloadsDir);
});
qs('#pf-dir-pick').addEventListener('click', async () => {
  if (!curPlatform) return;
  const d = await K.pickDir();
  if (!d) return;
  cfg.platformDirs[curPlatform.id] = d;
  await K.settingSet('platformDirs', cfg.platformDirs);
  paintPfDirRow();
});
qs('#pf-dir-reset').addEventListener('click', async () => {
  if (!curPlatform) return;
  delete cfg.platformDirs[curPlatform.id];
  await K.settingSet('platformDirs', cfg.platformDirs);
  paintPfDirRow();
});

/* --------------------------------------------------------- sites ------
 * The site page survives in v4.6, the directory does not: Home no
 * longer lists every site the engine supports. A site page opens
 * for a popular-service tile, or when a pasted link belongs to a
 * site the engine knows (homeFetch routes it here) - the page is
 * the site's own section: its link box, its connection card, its
 * real domain. */
function siteHue(name) {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return h % 360;
}
function siteLetters(name) {
  const clean = String(name || '?').replace(/[^a-z0-9]/gi, '');
  return (clean.slice(0, 2) || '?').toUpperCase();
}
/**
 * Bundled site icons (v4.3): the packaging-time harvest
 * (scripts/harvest-icons.js) stores one validated icon per
 * directory domain under assets/site-icons/, and the main process
 * serves its manifest through K.siteIcons(). faviconImg tries the
 * bundled file first; the live chain only runs for domains the
 * harvest could not cover (or if the bundle is absent entirely).
 */
let siteIconManifest = {};
async function loadSiteIcons() {
  try {
    const m = await K.siteIcons();
    if (m && m.icons) siteIconManifest = m.icons;
  } catch (_) { /* no bundle: the live chain carries on */ }
}
async function loadSiteIconsOnce() {
  await loadSiteIcons();
  // The bundled manifest decides which tiles can skip the network;
  // repaint the services grid once it is known.
  renderPopularPlatforms();
}
/** Domain for a site: the canonical audit table first (v4.5 - until
 *  then the domain was guessed from the name, name + ".com", which
 *  pointed half the directory at parked or nonexistent hosts and
 *  their icons could never load). The old guess remains only for
 *  names the audit does not know. Mirrors src/siteicons.js. */
function siteDomain(name) {
  const SD = (typeof window !== 'undefined') ? window.KamanSiteData : null;
  if (SD) {
    const d = SD.domainFor(name);
    if (d) return d;
  }
  const n = String(name || '').trim().toLowerCase();
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(n)) return n;
  return n.replace(/[^a-z0-9]/g, '') + '.com';
}
/**
 * Icon for a site tile, with a fallback chain. v4.3 puts the
 * BUNDLED icon first: the packaging-time harvest validated a real
 * icon for most domains, so the tile needs no network at all.
 * Directory entries that are one of the main platforms use their
 * bundled platform logo instead (the same file as the platform
 * strip). Only a domain the harvest missed runs the live chain
 * from v4: the site's OWN favicon.ico (a real icon or a 404,
 * never a placeholder), then DDG's ip3 service (it answers some
 * sites the direct file misses, but for unknown domains it
 * returns a fixed generic globe image, byte-identical for every
 * missing site - verified by download). If every step fails the
 * img is removed and the letter tile remains - the true last
 * resort.
 * The img starts invisible (.fav-pending, opacity 0 in styles.css)
 * and only fades in on load - while the chain is still resolving,
 * the tile shows its letter mark, never a broken-image glyph.
 *
 * The chain and the reveal are wired in JS below, NOT via inline
 * onload/onerror attributes: the page CSP (script-src 'self' in
 * index.html) silently blocks inline event handlers, so the v4
 * inline onerror never ran - a tile whose own favicon.ico failed
 * kept the browser's broken-image glyph forever instead of falling
 * back to DDG or removing itself (found in v4.0.1 by inspecting a
 * loaded tile: complete with naturalWidth 128, still .fav-pending).
 */
const SITE_PLATFORM_LOGOS = { youtube: 'youtube', instagram: 'instagram', tiktok: 'tiktok', pinterest: 'pinterest', twitter: 'x' };
function faviconImg(name) {
  const plat = SITE_PLATFORM_LOGOS[String(name || '').trim().toLowerCase()];
  if (plat) return platformLogoImg(plat);
  return faviconImgForDomain(siteDomain(name));
}
/** The same fallback chain, addressed by domain directly (the
 * popular-services grid knows each service's real domain). */
function faviconImgForDomain(domain) {
  const d = esc(domain);
  const bundled = siteIconManifest[domain];
  if (bundled) {
    return `<img class="site-favicon fav-pending" loading="lazy" alt="" data-domain="${d}" data-stage="bundled" src="assets/site-icons/${esc(bundled)}">`;
  }
  // Parent-domain fallback (v4.4): a subdomain the harvest could
  // not cover (m.example.com, music.example.com) shows its parent
  // domain's bundled icon instead of depending on the network -
  // the same brand, offline. Only when a bundled parent exists.
  const parts = domain.split('.');
  for (let i = 1; i < parts.length - 1; i++) {
    const parent = parts.slice(i).join('.');
    if (siteIconManifest[parent]) {
      return `<img class="site-favicon fav-pending" loading="lazy" alt="" data-domain="${d}" data-stage="bundled" src="assets/site-icons/${esc(siteIconManifest[parent])}">`;
    }
  }
  // Harvest-alias fallback (v5.0.3, owner's report): the harvest
  // keyed a few icons by the extractor's canonical domain, not
  // the site's public host - Reddit's icon is bundled under
  // redditmedia.com while every runtime lookup asks for
  // reddit.com, so the tile fell through to the live chain and
  // never loaded. The audit table knows both spellings: ask it
  // for the host's own name before going to the network.
  const SD = (typeof window !== 'undefined') ? window.KamanSiteData : null;
  if (SD && SD.domainFor) {
    const alias = SD.domainFor(parts[0]);
    if (alias && alias !== domain && siteIconManifest[alias]) {
      return `<img class="site-favicon fav-pending" loading="lazy" alt="" data-domain="${d}" data-stage="bundled" src="assets/site-icons/${esc(siteIconManifest[alias])}">`;
    }
  }
  return `<img class="site-favicon fav-pending" loading="lazy" alt="" data-domain="${d}" src="https://${d}/favicon.ico">`;
}
/**
 * Bundled platform logos (v4.2, simple-icons, CC0): the five
 * platforms + Google Play ship as local SVGs, so their tiles and
 * page headers NEVER depend on the network. In v4.1 the strip
 * fetched favicons live and fell back to the letter mark whenever
 * the route failed - the owner's "ugly big/small letters" report.
 * The letter mark stays only as the last-resort fallback if the
 * bundled file itself cannot load.
 */
const PLATFORM_LOGOS = { youtube: 'youtube', pinterest: 'pinterest', instagram: 'instagram', tiktok: 'tiktok', x: 'x', play: 'googleplay' };
function platformLogoImg(id) {
  const f = PLATFORM_LOGOS[id];
  return f ? `<img class="platform-logo" src="assets/platforms/${f}.svg" alt="">` : '';
}
// Load/error do not bubble, but both can be intercepted in the
// capture phase on the way down to the img.
document.addEventListener('load', (e) => {
  const img = e.target;
  if (img.classList && img.classList.contains('thumb-img')) {
    img.classList.remove('thumb-pending');
    img.classList.add('thumb-ok');
  }
  if (img.classList && img.classList.contains('platform-logo')) {
    const ico = img.closest('.site-ico');
    if (ico) ico.classList.add('fav-shown');
  }
  if (img.classList && img.classList.contains('site-favicon')) {
    img.classList.remove('fav-pending');
    img.classList.add('fav-ok');
    // The loaded favicon REPLACES the letter mark (v4.1): mark the
    // tile so CSS hides its letters - a transparent favicon over the
    // big letters read as a doubled, messy image.
    const ico = img.closest('.site-ico');
    if (ico) ico.classList.add('fav-shown');
  }
}, true);
document.addEventListener('error', (e) => {
  const img = e.target;
  // Row thumbnails (.thumb-img: queue / history / library / listing
  // rows) share these listeners for the same CSP reason: their old
  // inline onerror never ran, so a dead thumb (expired signed URL,
  // tunnel down) sat as a broken glyph. A history img carries its
  // other source as data-fb (v4.2): try that once before giving up;
  // only when no source remains is the img removed and the row
  // keeps its text.
  if (img.classList && img.classList.contains('thumb-img')) {
    const fb = img.dataset.fb;
    if (fb && img.getAttribute('src') !== fb) {
      img.dataset.fb = '';
      img.classList.add('thumb-pending'); img.classList.remove('thumb-ok');
      img.src = fb;
      return;
    }
    img.remove(); return;
  }
  // Bundled platform logos are local files; if one somehow fails,
  // drop the img and let the tile's letter mark show (v4.2).
  if (img.classList && img.classList.contains('platform-logo')) { img.remove(); return; }
  if (!img.classList || !img.classList.contains('site-favicon')) return;
  // A bundled icon that somehow fails (missing file in a partial
  // bundle) falls through to the live chain, it does not end it.
  if (img.dataset.stage === 'bundled') {
    img.dataset.stage = 'own';
    img.src = `https://${img.dataset.domain}/favicon.ico`;
    return;
  }
  if (!img.dataset.ddg) {
    img.dataset.ddg = '1';
    img.src = `https://icons.duckduckgo.com/ip3/${img.dataset.domain}.ico`;
  } else {
    img.remove();
  }
}, true);
let curSite = null;
let curSiteDomain = '';
let curSiteDisplay = '';
let curSiteMajor = ''; // platform id when this site page is one of the
// five login-capable platforms (item 22); '' on every other site.
/** A service's name in the current UI language (v4.9): provider
 * services always had a nameKey; the shared-page services got
 * theirs in v4.9 - the Home grid used to mix Persian provider
 * names with hard-coded English service names (the owner's
 * report). Canonical svc.name stays the lookup key everywhere;
 * this is display only. */
function svcDisplayName(svc) {
  if (!svc) return '';
  if (svc.provider) {
    const p = P.getProvider(svc.provider);
    return (p && T[p.nameKey]) || svc.name;
  }
  return (svc.nameKey && T[svc.nameKey]) || svc.name;
}
function openSite(name, domainOverride, displayName) {
  curSite = name;
  curSiteDisplay = displayName || name;
  // The site's real address: an explicit domain wins (popular
  // services carry theirs; a routed link's host IS its address),
  // else the canonical audit table (v4.5), else the old guess.
  curSiteDomain = domainOverride || siteDomain(name);
  go('site');
  qs('#page-title').textContent = displayName || name;
  qs('#site-name').textContent = displayName || name;
  const ico = qs('#site-ico');
  ico.classList.remove('fav-shown');
  // Round 7, item 35: the icon sits on a plain white chip like the
  // home page - the hashed hsl background landed pink/violet for
  // most services (YouTube 291, GitHub 283, Telegram 265...).
  ico.classList.add('logo-chip');
  ico.style.background = '';
  ico.innerHTML = `<span class="site-letters">${esc(siteLetters(name))}</span>${domainOverride ? faviconImgForDomain(domainOverride) : faviconImg(name)}`;
  qs('#site-url').value = '';
  // Same stale-tag rule as the platform page (v6.1.5): the site
  // tag names the previous page's pasted link; hide it with the
  // input so it never survives a page switch.
  const siteTag = qs('#site-platform');
  if (siteTag) siteTag.hidden = true;
  const domEl = qs('#site-domain');
  if (domEl) domEl.textContent = curSiteDomain;
  // Measured status line (v5.1.0): the full test's verdict for this
  // site, in plain words. Sites the app resolves itself (Aparat's
  // own API) and unmeasured sites show nothing - no invented claim.
  const stEl = qs('#site-status');
  if (stEl) {
    const SD2 = (typeof window !== 'undefined') ? window.KamanSiteData : null;
    const tier = (SD2 && SD2.statusForDomain) ? SD2.statusForDomain(curSiteDomain) : null;
    const key = tier === 'proven' ? 'siteStatusProven'
      : tier === 'login' ? 'siteStatusLogin' : null;
    if (key && T[key]) { stEl.hidden = false; stEl.textContent = T[key]; }
    else stEl.hidden = true;
  }
  renderConnCards();
  const extra = qs('#site-extra');
  extra.innerHTML = '';
  // The five main platforms also have a rich dedicated section (search,
  // listings, capability chips) - link it from their site page.
  // Round 8: Reddit and Vimeo join them - their site pages carry
  // the login button (paintSiteLoginBtn) and this link to their
  // platform page, so the in-app sign-in is reachable from a
  // pasted link. The lookup is lowercase: openSite receives
  // 'Reddit' for the service and 'vimeo.com' for the host.
  const majorOf = { youtube: 'youtube', pinterest: 'pinterest', instagram: 'instagram', tiktok: 'tiktok', twitter: 'x', reddit: 'reddit', vimeo: 'vimeo', 'vimeo.com': 'vimeo' }[String(name || '').trim().toLowerCase()];
  // Round 7, item 22: the button below the connection card is the
  // account login on the five login-capable platforms, and nothing
  // at all on any other site (see paintSiteLoginBtn).
  curSiteMajor = majorOf || '';
  paintSiteLoginBtn();
  // 6.2.27 (owner's order): no "open the dedicated platform
  // section" button on any major platform page (Reddit in
  // 6.2.26, now Vimeo and every other major platform too).
  // The login button above and everything else stay.
  if (name === 'youtube') {
    // YouTube is the one platform with real in-app search - offer it
    // here too, running the YouTube page's own search section.
    const row = document.createElement('div');
    row.className = 'search-row';
    row.innerHTML = `<input type="text" class="url-input" id="site-search-input" spellcheck="false" /><button class="btn btn-primary" id="site-search-btn">${esc(T.searchBtn || '')}</button>`;
    extra.appendChild(row);
    const input = qs('#site-search-input', row);
    input.placeholder = qs('#search-input').placeholder || '';
    const run = () => {
      const q = input.value.trim();
      if (!q) return;
      openPlatform(P.getProvider('youtube'));
      qs('#search-input').value = q;
      qs('#search-btn').click();
    };
    qs('#site-search-btn', row).addEventListener('click', run);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') run(); });
  }
  qs('#site-url').focus();
}
qs('#site-back').addEventListener('click', () => go('home'));
/**
 * The site page's action button (round 7, item 22): on a
 * login-capable platform it signs in through the existing in-app
 * login flow (Instagram's own window, the other platforms' web
 * login) - downloading with an account is the advantage there.
 * On every other site there is no account advantage, so the
 * button is hidden: the old "open site" just opened the site in
 * a browser and the owner called it useless. The label comes
 * from data-i18n="siteLoginBtn" (applyStrings), and a signed-in
 * state shows siteLoggedIn and disables the button.
 */
async function paintSiteLoginBtn() {
  const btn = qs('#site-open-btn');
  if (!btn) return;
  if (!curSiteMajor) { btn.hidden = true; return; }
  btn.hidden = false;
  btn.disabled = false;
  let loggedIn = false;
  try {
    if (curSiteMajor === 'instagram' && K.igSessionGet) loggedIn = !!((await K.igSessionGet()) || {}).loggedIn;
    else if (K.wlSessionGet) loggedIn = !!((await K.wlSessionGet(curSiteMajor)) || {}).loggedIn;
  } catch (_) { /* unknown: offer the login */ }
  btn.textContent = loggedIn ? (T.siteLoggedIn || '') : (T.siteLoginBtn || '');
  btn.disabled = loggedIn;
}
qs('#site-open-btn').addEventListener('click', async () => {
  if (!curSiteMajor) return;
  if (curSiteMajor === 'instagram') { if (K.igLogin) await K.igLogin().catch(() => {}); }
  else if (K.wlLogin) await K.wlLogin(curSiteMajor).catch(() => {});
  paintSiteLoginBtn();
});
qs('#site-fetch').addEventListener('click', () => startFetch(qs('#site-url').value, 'detail', 'site'));
qs('#site-url').addEventListener('kt-fetch', () => startFetch(qs('#site-url').value, 'detail', 'site'));
wirePaste('#site-url', '#site-platform');

function wirePaste(inputSel, tagSel) {
  const input = qs(inputSel), tag = qs(tagSel);
  if (!input) return;
  input.addEventListener('input', () => {
    const id = P.detect(input.value.trim());
    if (id) { tag.hidden = false; tag.textContent = T[P.getProvider(id).nameKey] || id; }
    else tag.hidden = true;
  });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.dispatchEvent(new CustomEvent('kt-fetch')); });
}
wirePaste('#pf-url', '#pf-platform');
qs('#pf-url').addEventListener('kt-fetch', () => startFetch(qs('#pf-url').value, 'detail', 'platform'));

/* ------------------------------------------------- home input -------
 * ONE input on Home: it takes links, nothing else (v4.6 - the
 * directory it used to filter is gone). While a link is being
 * typed the tag names the service it belongs to: a popular
 * service by its own name, another known site by its host. */
function looksLikeUrl(text) {
  const v = String(text || '').trim();
  if (!v || /\s/.test(v)) return false;
  if (/^https?:\/\//i.test(v)) return true;
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+([/?#]\S*)?$/i.test(v);
}
function extractUrls(text) {
  return FL.extractUrls(text);
}
qs('#home-url').addEventListener('input', () => {
  const input = qs('#home-url');
  const tag = qs('#home-platform');
  const v = input.value.trim();
  if (!looksLikeUrl(v)) { tag.hidden = true; return; }
  const url = /^https?:\/\//i.test(v) ? v : 'https://' + v;
  const svc = SV.serviceForUrl(url);
  if (svc) {
    tag.hidden = false;
    tag.textContent = svcDisplayName(svc);
    return;
  }
  const id = P.detect(url);
  if (id && id !== 'web') { tag.hidden = false; tag.textContent = T[P.getProvider(id).nameKey] || id; }
  else if (SV.isCatalogued(url)) { tag.hidden = false; tag.textContent = SV.svcHostOf(url); }
  else tag.hidden = true;
});
/** A queue row for a batch-pasted link that failed before starting. */
function enqueueFailedRow(url, message) {
  const id = `q${++jobSeq}${Date.now().toString(36)}`;
  const j = {
    id, url, title: url, platform: P.detect(url) || 'web', kind: 'video',
    formatId: 'best', formatLabel: T.qualityBest, status: 'failed', pct: 0,
    queuePaused: false, error: message || '', seq: ++insertSeq, retryCount: 0,
  };
  jobs.set(id, j);
  renderQueueItem(j);
  pushHistory(j);
  persistQueue(); // failed rows are persisted too: their record (and
  // the retry button on their row) must survive a restart, the
  // same as any other queue row (persistQueue's filter keeps
  // 'failed'). Before this, a failed row only lived in memory.
}

/**
 * Batch paste (v4.1): every link past the first is enqueued with
 * the default format settings, through the same info pipeline the
 * detail page uses. A link whose info fails becomes a failed queue
 * row carrying its error - never a silent drop. Card types
 * (Play/Instagram/GitHub) need a human pick, so they surface as a
 * row pointing at the detail page instead of a wrong guess.
 * Returns how many jobs were added. onProgress, when given, is
 * called with (done, total) after every link settles, so the
 * caller can show n/m progress while the batch is still running.
 */
async function enqueueBatch(urls, onProgress) {
  let added = 0;
  let done = 0;
  for (const url of urls) {
    try {
      if (urlBlocked(url)) { enqueueFailedRow(url, T.blockedMsg || ''); continue; }
      if (!SV.isSupportedUrl(url)) { enqueueFailedRow(url, T.serviceNotAvailable || ''); continue; }
      if (FL.classifyFileUrl(url)) {
        enqueue({ url, title: FL.fileNameFromUrl(url), platform: P.detect(url) || 'web', kind: 'file', formatId: 'file', formatLabel: T.typeFile || '' });
        added++;
        continue;
      }
      const info = await K.info(url, routeArgFor(url), accountOpts(url));
      const platform = P.detect(url) || 'web';
      if (info && info.type === 'video') {
        enqueue({
          url, title: info.title, platform, thumb: info.thumb, kind: 'video',
          formatId: 'best', formatLabel: T.qualityBest,
          ...(info.directMap ? { directMap: info.directMap } : {}),
          ...(info.directManifest ? { directManifest: true } : {}),
        });
        added++;
      } else if (info && info.type === 'image') {
        enqueue({
          url, title: info.title, platform, thumb: info.thumb, kind: 'image',
          formatId: info.image ? info.image.formatId : 'best', formatLabel: T.typeImage,
          sourceId: info.id || '',
          ...(info.directMap ? { directMap: info.directMap } : {}),
        });
        added++;
      } else if (info && info.type === 'playlist') {
        // The playlist's own folder (round 10, Agent A finding):
        // the detail-page flow passes subDir (r7c, #26) but this
        // batch path did not, so entries pasted as multiple links
        // scattered straight under the platform folder with no
        // trace of the playlist they came from.
        const plDir = FL.playlistFolderName(info.title, info.id || '');
        for (const e of info.entries || []) {
          enqueue({
            url: e.url, title: e.title, thumb: e.thumb, platform, kind: 'video',
            formatId: 'best', formatLabel: T.qualityBest, playlistId: info.id || '',
            subDir: plDir,
          });
          added++;
        }
      } else if (info && info.type === 'pin') {
        // A pick-list card (Pinterest pin, X photo post): every
        // item enqueues as its own job, video at best quality,
        // images through the item's own direct map. (A pin used
        // to land as a failed row here - the batch path knew no
        // 'pin' type - while the same link worked from its card.)
        for (const item of info.items || []) {
          if (item.kind === 'video') {
            // Round 25, P25-1: the batch path has no quality
            // select, so 'best' is the tallest height the pin
            // offered - pass it (and the pin id) exactly like the
            // card's download button does, or the engine's
            // quality/dedup check (_qualityVariantForDownload),
            // the 'best' height cap and the resume state all stay
            // blind for this job (no requestedHeight, no sourceId).
            const pQuals = item.qualities || [];
            const pHeight = pQuals.reduce((m, q) => Math.max(m, q.height || 0), 0);
            enqueue({
              url: info.url, title: info.title, platform: info.platform || 'pinterest',
              thumb: item.thumb || info.thumb, kind: 'video',
              formatId: 'best', formatLabel: T.qualityBest,
              duration: item.duration || info.duration || 0,
              requestedHeight: pHeight || undefined, sourceId: info.id || undefined,
              subLang: '', subLangs: (item.subtitles || []).map((s) => s.lang),
              subAutoLangs: (item.autoSubtitles || []).map((s) => s.lang), subsMode: 'separate',
            });
          } else {
            enqueuePinImageItem(info, item, url);
          }
          added++;
        }
      } else if (info && (info.type === 'play' || info.type === 'ig' || info.type === 'github')) {
        enqueueFailedRow(url, T.multiLinkHint || '');
      } else {
        enqueueFailedRow(url, T.fetchFailed || '');
      }
    } catch (e) {
      enqueueFailedRow(url, friendlyError(e && e.message, url));
    } finally {
      // Fires on every path out of the iteration, including the
      // continue branches above, so done counts settled links.
      done++;
      if (onProgress) onProgress(done, urls.length);
    }
  }
  return added;
}

/**
 * Several links at once: the first opens in the detail page and
 * the rest really enqueue (v4.1 replaced the old toast-only
 * behaviour); the toast reports how many landed. Shared by the
 * Fetch button (value already readable) and the paste handler
 * (decision made on the clipboard text).
 */
async function openBatch(urls) {
  if (!urls || !urls.length) return;
  // B2 (round 25): the first link opens at once, the rest enqueue in
  // the background. The old order awaited the whole sequential batch
  // (up to 60 s of K.info per link) before the detail page appeared;
  // startFetch paints it synchronously, so calling it first is enough.
  startFetch(urls[0], 'detail', 'home');
  const rest = urls.slice(1);
  if (!rest.length) return;
  const total = rest.length;
  const showAdding = (done) => toast((T.multiAdding || 'Adding links… {done}/{total}')
    .replace('{done}', String(done)).replace('{total}', String(total)));
  showAdding(0);
  const added = await enqueueBatch(rest, showAdding);
  if (added) toast((T.multiAdded || '{n} links added').replace('{n}', added));
}

async function homeFetch() {
  const raw = qs('#home-url').value;
  const urls = extractUrls(raw);
  if (urls.length > 1) { openBatch(urls); return; }
  let v = raw.trim();
  // A bare domain ("youtube.com/watch?v=...") fetches like a link.
  if (v && !/^https?:\/\//i.test(v) && looksLikeUrl(v)) v = 'https://' + v;
  if (!v) return;
  // v4.6 routing (owner's order): a link that belongs to a popular
  // service opens THAT service's own section first and fetches
  // there; a link from another site the engine knows opens that
  // site's own page; a direct file goes straight to its card; and
  // anything else lands on the detail page, where a failed read is
  // answered with the not-supported message (startFetch).
  if (!FL.classifyFileUrl(v) && !urlBlocked(v)) {
    const svc = SV.serviceForUrl(v);
    if (svc && svc.provider) {
      openPlatform(P.getProvider(svc.provider));
      qs('#pf-url').value = v;
      startFetch(v, 'detail', 'platform');
      return;
    }
    if (svc) {
      openSite(svc.name, svc.domain, svcDisplayName(svc));
      qs('#site-url').value = v;
      startFetch(v, 'detail', 'site');
      return;
    }
    if (SV.isCatalogued(v)) {
      const host = SV.svcHostOf(v);
      openSite(host, host);
      qs('#site-url').value = v;
      startFetch(v, 'detail', 'site');
      return;
    }
  }
  startFetch(v, 'detail', 'home');
}
qs('#home-fetch').addEventListener('click', homeFetch);
qs('#home-url').addEventListener('keydown', (e) => { if (e.key === 'Enter') homeFetch(); });
// Multi-link paste: the single-line input rewrites pasted text
// before the app can read the value - line breaks vanish and
// newline-separated links arrive glued into one string. So the
// batch decision is made HERE, on the clipboard text: 2+ links
// intercept the paste and run the batch path; a single link (or
// plain text) keeps the normal flow untouched.
qs('#home-url').addEventListener('paste', (e) => {
  const route = FL.pasteAction(e.clipboardData && e.clipboardData.getData('text'));
  if (!route || route.type !== 'batch') return;
  e.preventDefault();
  openBatch(route.urls);
});

function skeletonPreview(mount) {
  mount.innerHTML = `
    <div class="preview card" aria-hidden="true">
      <div class="preview-media"><div class="skl skl-thumb"></div></div>
      <div class="preview-main">
        <div class="skl skl-line w70"></div>
        <div class="skl skl-line w45"></div>
        <div class="skl skl-line w85"></div>
        <div class="skl skl-line w55"></div>
      </div>
    </div>`;
}
function friendlyError(raw, url) {
  // Round 17, item 1c: an IPC rejection arrives prefixed with
  // "Error invoking remote method 'yt:info': " - the prefix
  // alone eats the raw-message budget below, so the useful tail
  // (the extractor's own words) was cut mid-word. Strip it
  // first, then match and cut on the real message. The cap is
  // 500 chars now, not 160: a raw extractor error needs its
  // reason and its URL/host to be identifiable.
  const m = String(raw || '').replace(/^Error invoking remote method '[^']+':\s*/, '').replace(/^Error:\s*/, '');
  if (/blocked-by-user-list/.test(m)) return T.blockedMsg || m;
  if (/ig-account-needed/.test(m)) return T.igAccountNeeded || m;
  // Round 25, F1: a non-account api/v1 failure is terminal - the
  // main process rethrows it as ig-api-error; show the real cause.
  if (/ig-api-error/.test(m)) return T.igApiError || m;
  if (/play-paid/.test(m)) return T.playPaid || m;
  if (/play-not-found/.test(m)) return T.playNotFound || m;
  if (/play-not-supported/.test(m)) return T.playNotSupported || m;
  if (/play-service-down/.test(m)) return T.playServiceDown || m;
  if (/github-no-releases/.test(m)) return T.ghNoReleases || m;
  if (/github-not-found/.test(m)) return T.ghNotFound || m;
  if (/no-media-found/.test(m)) return T.noMediaFound || m;
  // Round 14, item 3: the fetch hit its overall time budget -
  // the route is dead, not the link. Say the wait ended, not
  // that the link is wrong.
  if (/info-timeout/.test(m)) return T.infoTimeout || m;
  // Round 19, item 9: the same known engine failures, mapped
  // here for the detail page as terminalErrorText maps them for
  // queue rows - the raw extractor text never stays the answer.
  if (/tunnel-unavailable/.test(m)) return T.errTunnelNotReady || m;
  if (/451|Unavailable For Legal Reasons/.test(m) && (/TikTok/i.test(m) || /tiktok/i.test(String(url || '')))) return T.errTikTokBlocked || m;
  if (/reddit-egress-blocked/.test(m)) return T.errRedditBlocked || m;
  if (/bilibili-egress-blocked/.test(m)) return T.siteRefusedPlain || m;
  if (/No video formats found/i.test(m)) {
    return (/Pinterest/i.test(m) || /pinterest/i.test(String(url || '')))
      ? (T.errNoVideoFormats || m)
      : (T.noMediaFound || m);
  }
  if (/timed out|ETIMEDOUT|\btimeout\b/i.test(m)) return T.errFetchTimeout || m;
  // Round 15, item 1: a cancelled check says it was cancelled,
  // never the generic fetch failure.
  if (/info-cancelled/.test(m)) return T.fetchCancelled || m;
  if (/github-rate-limited/.test(m)) return T.githubRateLimited || m;
  if (/ig-audio-missing/.test(m)) return T.igAudioMissing || m;
  if (/stream-match-failed/.test(m)) return T.streamMatchFailed || m;
  if (/DRM protection|known to use DRM/i.test(m)) return T.streamMatchFailed || m;
  if (/Unsupported URL/i.test(m)) return T.errUnsupportedUrl || m;
  if (/HTTP Error 412|Precondition Failed/i.test(m)) return T.siteRefusedPlain || m;
  if (/Sign in to confirm|not a bot/i.test(m)) return T.fetchFailed + ' ' + (T.botCheckHint || '');
  // Reddit needs a signed-in account - the in-app login on the
  // Reddit page is the path (round 8), so say that instead of
  // the generic "sign in" hint. Round 25, item R25-1: a bare
  // HTTP 403 ("HTTP Error 403: Blocked") is Reddit's other
  // login-wall wording - no login words in it, so it used to
  // fall through to the raw generic text. Gated on a Reddit
  // URL, so another host's 403 never borrows this wording.
  if (/reddit\.com|redd\.it/i.test(String(url || '')) && /Account authentication is required|login required|sign in|cookies|HTTP Error 403\b|HTTP 403\b/i.test(m)) return T.redditLoginNeeded || m;
  // LinkedIn (6.2.14): its bare 403 gets the plain login
  // wording, never the raw extractor sentence.
  if (/linkedin-login-needed/.test(m)) return T.linkedinLoginNeeded || m;
  if (/linkedin-signed-in-refused/.test(m)) return T.noMediaFound || m;
  if (/linkedin\.com|lnkd\.in/i.test(String(url || '')) && /HTTP Error 403\b|HTTP 403\b/i.test(m)) return T.linkedinLoginNeeded || m;
  if (/linkedin\.com|lnkd\.in/i.test(String(url || '')) && /Unable to extract video/i.test(m)) return T.noMediaFound || m;
  // Vimeo needs a signed-in account for every video now (round 8):
  // yt-dlp's "The web client only works when logged-in" maps to
  // the Vimeo login hint, same as Reddit's above.
  if (/vimeo\.com/i.test(String(url || '')) && /only works when logged-in|login required|sign in|cookies/i.test(m)) return T.vimeoLoginNeeded || m;
  if (/aparat-channel-not-found/.test(m)) return T.aparatChannelNotFound || m;
  // Twitch (6.2.23): an offline channel is a plain state, not a
  // fetch failure - the raw extractor sentence ("The channel is
  // not currently live") never stays the answer. A
  // subscriber-only VOD says what it needs the same way.
  if (/not currently live/i.test(m) && /twitch/i.test(String(url || '') + m)) return T.errTwitchOffline || m;
  if (/only available to subscribers|subscribers only|subscriber-only/i.test(m) && /twitch/i.test(String(url || '') + m)) return T.errTwitchSubOnly || m;
  if (/login required|sign in|cookies/i.test(m) && !accountOpts(url)) return T.fetchFailed + ' ' + (T.loginNeededHint || '');
  // A raw internal error (a TypeError from our own code, say) is
  // never the user's answer: collapse it to the plain message
  // instead of leaking engine wording into the UI.
  if (/\bnot found\b|HTTP Error 404\b|HTTP 404\b|video unavailable|private video|has been removed/i.test(m)) return T.errNotFound || T.fetchFailed;
  if (/Cannot read properties|is not a function|is not defined|undefined is not an object/.test(m)) return T.fetchFailed;
  // 6.2.28: the raw extractor sentence never stays the answer.
  return T.fetchFailed;
}

/* Hosts whose detail fetch already went through the in-app
 * sign-in (round 13): the re-fetch after a login rides the
 * scan session's cookies (opts.fromScan, resolved in the main
 * process), so the second attempt meets the logged-in site
 * instead of the same wall. Keyed by host, not URL - one login
 * covers the site's other pages too. */
const detailScanHosts = new Set();

/**
 * The login entry point on the detail page (round 13): a pasted
 * link whose info call met a login wall used to end in a bare
 * "fetch failed" with nowhere to go, while the scan page's login
 * row - the only way in - sat hidden on another page. The card
 * says what the site needs and opens the same in-app login
 * window the scan page uses; a completed sign-in re-runs the
 * fetch on the scan session's cookies. The window itself is the
 * site's real page, and the actual sign-in stays the user's own
 * step - this code only offers the door.
 */
function mountLoginOffer(mount, url, errText) {
  mount.innerHTML = '';
  const wrap = document.createElement('div');
  wrap.className = 'preview card';
  wrap.innerHTML = `
    <div class="preview-main">
      <p class="page-sub">${esc(errText || T.loginNeededHint || '')}</p>
      <div class="preview-actions">
        <button class="btn btn-primary" data-role="login">${esc(T.scanLoginBtn || '')}</button>
      </div>
    </div>`;
  mount.appendChild(wrap);
  qs('[data-role="login"]', wrap).addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const openUrl = PSC.scanLoginOpenUrl(url, scanLoginHosts);
      await runScanLogin(openUrl, url, (res) => {
        if (!res || res.loggedIn) {
          detailScanHosts.add(scanHostOf(url));
          startFetch(url, 'detail', detailFrom);
        }
      });
    } finally { btn.disabled = false; }
  });
}

/**
 * The not-supported answer (v4.6, owner's order): the engine could
 * not read this link AND its host is not a site the engine knows -
 * say exactly that, offer the developer contact for adding the
 * service, and offer the page scan (the page may still carry
 * plain downloadable files even when no extractor reads it).
 */
function mountUnsupported(mount, url) {
  mount.innerHTML = '';
  const wrap = document.createElement('div');
  wrap.className = 'preview card';
  wrap.innerHTML = `
    <div class="preview-main">
      <h3 class="preview-title bidi">${esc(url)}</h3>
      <p class="page-sub">${esc(T.serviceNotAvailable || '')}</p>
      <div class="preview-actions">
        <button class="btn btn-primary" data-role="contact">${esc(T.contactDeveloper || '')}</button>
        <button class="btn" data-role="scan">${esc(T.scanBtn || '')}</button>
      </div>
    </div>`;
  mount.appendChild(wrap);
  qs('[data-role="contact"]', wrap).addEventListener('click', () => {
    K.openExternal('https://github.com/Mohammad-Hasan-Kaman/youtube-downloader').catch(() => {});
  });
  qs('[data-role="scan"]', wrap).addEventListener('click', () => openScan(url));
}

let detailFrom = 'home';
/* Fetch staleness guard + running UI (v5.0.4, team review
 * F-01/F-02): the scan flow has had a sequence guard since v5.0;
 * the primary fetch flow never did, so a slow fetch resolving
 * late silently overwrote a NEWER fetch's preview - the detail
 * page offered the wrong link's content for download. The
 * detail page also had no elapsed time and no way out but Back
 * (which cancelled nothing); it now mirrors the scan page's
 * cancel row + clock. Round 23-ui-timer (owner correction
 * 2026-12-09 ~07:12, supersedes the first 07:11 order to remove
 * the timer): the clock STAYS - only its place was wrong. The
 * round-19 status-line ticker (which appended "0:01" to the
 * status text, after/below the cancel button) is removed, and
 * the timer lives only in the cancel row's #detail-elapsed span,
 * in the DOM BEFORE the cancel button, ticking mm:ss as before.
 * The status line stays on the static "در حال بررسی اطلاعات"
 * text. Round 25 (owner order 2026-12-09 ~16:02, supersedes the
 * round-23 placement): the separate #detail-elapsed span is GONE
 * - the screenshot showed it beside the cancel button, on a
 * different line from the status text, which the owner called
 * ugly. The counter now ticks INSIDE the status line itself, in
 * the same element: "در حال بررسی اطلاعات · 0:00", one line,
 * counting up there. Round 28 (owner order 2026-12-10): the
 * cancel button itself moves INTO the status line's row - it
 * sat in its own row ABOVE the "fetching info" bar, which the
 * owner called ugly. The button is now the row's end (left in
 * RTL), the status line flexes beside it, and the running UI
 * toggles the button's own hidden flag (the old
 * #detail-cancel-row wrapper is gone). */
let fetchSeq = 0;
// Round 23, N27: the URL a fetch is currently running for, so a
// second startFetch for the same URL does not burn a second 60 s
// budget (the hunt's Rick-on-direct fetch took 120,324 ms: two
// sequential budgets for one fetch). A different URL still
// supersedes it as before; cleared when the owning fetch ends.
let fetchInFlightUrl = '';
let fetchTicker = null;
function setFetchRunningUi(on) {
  qs('#detail-cancel').hidden = !on;
  if (fetchTicker) { clearInterval(fetchTicker); fetchTicker = null; }
  if (on) {
    const startedAt = Date.now();
    const paint = () => {
      const status = qs('#detail-status');
      if (status) status.textContent = `${T.fetchingInfo} · ${scanElapsedText(Date.now() - startedAt)}`;
    };
    paint();
    fetchTicker = setInterval(paint, 500);
  }
}

/* A platform page takes only its own links (6.1.48, owner's
 * order): a Pinterest link pasted on the YouTube page is refused
 * with words, not fetched as if the page were Home. Home stays
 * the general input and accepts every supported link. Returns
 * the refusal text, or '' when the link belongs here. */
function platformLinkRejection(url, from) {
  const msg = (name) => (T.wrongPlatformLink || 'That link is not from {platform}.')
    .split('{platform}').join(name);
  if (from === 'platform' && curPlatform) {
    if (P.canHandle(curPlatform, url)) return '';
    return msg(T[curPlatform.nameKey] || curPlatform.id);
  }
  if (from === 'site' && (curSiteDomain || curSite)) {
    const host = P.hostOf(url);
    const svc = SV.serviceForUrl(url);
    const ok = (curSiteDomain && SV.svcHostMatches(host, curSiteDomain))
      || (svc && (svc.name === curSite || svc.domain === curSiteDomain
        || (curSiteMajor && svc.id === curSiteMajor)))
      || (curSiteMajor && P.detect(url) === curSiteMajor);
    if (ok) return '';
    return msg(curSiteDisplay || curSite || curSiteDomain);
  }
  return '';
}

async function startFetch(raw, dest, from) {
  let url = String(raw || '').trim();
  // A bare domain ("youtube.com/watch?v=...") fetches like a link,
  // on platform and site pages exactly as on Home.
  if (url && !/^https?:\/\//i.test(url) && looksLikeUrl(url)) url = 'https://' + url;
  if (/^https?:\/\//i.test(url)) {
    const rejection = platformLinkRejection(url, from);
    if (rejection) { toast(rejection, true); return; }
  }
  // Everything renders into the dedicated detail page (v3.3: the old
  // New Download page is gone; Home, platform pages, site pages and
  // search results all land here, and Back returns to the caller).
  detailFrom = from || 'home';
  go('detail');
  // Round 23, N27: a fetch for the same URL that is already
  // running owns the page - starting a second one burns a second
  // 60 s budget and the visible error lands at ~120 s (the
  // hunt's Rick-on-direct fetch). The running fetch's result
  // paints when it lands; a different URL still supersedes it.
  // Checked before the sequence advances, so the running fetch
  // keeps its claim on the page.
  if (url && fetchInFlightUrl === url) return;
  const mySeq = ++fetchSeq;
  setFetchRunningUi(false);
  const status = qs('#detail-status');
  const mount = qs('#detail-preview');
  mount.innerHTML = '';
  if (!/^https?:\/\//i.test(url)) {
    status.hidden = false; status.className = 'status-line err'; status.textContent = T.invalidUrl;
    return;
  }
  if (urlBlocked(url)) {
    status.hidden = false; status.className = 'status-line err'; status.textContent = T.blockedMsg;
    return;
  }
  if (FL.classifyFileUrl(url)) {
    status.hidden = true; status.textContent = '';
    mountFile(mount, url);
    return;
  }
  // Round 23, N27: this fetch now owns the URL (see the dedup
  // above); the claim clears in the finally when it ends.
  fetchInFlightUrl = url;
  status.hidden = false; status.className = 'status-line'; status.textContent = T.fetchingInfo;
  skeletonPreview(mount);
  setFetchRunningUi(true);
  // Round 25 (owner order 2026-12-09 ~16:02, supersedes the
  // round-23 placement): the timer STAYS, and it ticks inside
  // the status line itself - the same element shows
  // "در حال بررسی اطلاعات · 0:00" (see
  // setFetchRunningUi). The separate #detail-elapsed span is
  // gone: it sat beside the cancel button, on a different line
  // from the status text. Other states (cancelled, failed)
  // paint the plain status text with no timer.
  // Round 23, N27: the route this fetch runs on, for the timeout
  // text below. Declared here (not inside the try) so the catch
  // can use it too.
  let fetchRoute = '';
  // Round 23, N27: a fetch that timed out on the direct route
  // names the route and the fix (the tunnel) instead of the bare
  // timeout text - the direct route is dead for YouTube on this
  // egress (the hunt: 120 s on direct, 10 s on the tunnel), and
  // the generic text blames the link.
  const timeoutText = (err) => {
    const m = String(err && err.message || err || '');
    if (/info-timeout/.test(m) && (fetchRoute === 'direct' || fetchRoute === 'direct-first')) {
      return T.infoTimeoutDirect || friendlyError(m, url);
    }
    return friendlyError(m, url);
  };
  try {
    // A shallow copy: accountOpts may hand back a stored entry,
    // and the fromScan flag below must not leak into settings.
    const opts = { ...(accountOpts(url) || {}) };
    if (detailScanHosts.has(scanHostOf(url))) opts.fromScan = true;
    const route = routeArgFor(url);
    fetchRoute = route;
    // The last info error, kept for the login offer below: both
    // probes swallow their errors, so without it a login wall
    // would surface as a bare "fetch failed" with no way in.
    let lastInfoErr = null;
    // Ask the endpoint that matches the URL shape first: for a playlist
    // URL the info call only fails after its full timeout, and that dead
    // wait used to be paid before the playlist call even started.
    // Card-flow errors are terminal answers, not "try the other
    // endpoint" cases: an Instagram account refusal and a GitHub
    // not-found must reach the user as themselves (v4.1 parity).
    const tryInfo = async () => {
      try { return await K.info(url, route, opts); }
      catch (e) {
        lastInfoErr = e;
        // A bot wall is terminal too: probing the playlist endpoint
        // would hit the same wall and only double the wait, and the
        // user deserves the bot-check hint friendlyError maps this
        // error to, not a bare failure after minutes of spinner.
        // A GitHub rate limit is terminal the same way (r8b): the
        // main process already tells it apart from a missing
        // release, and swallowing it here showed the generic
        // fetch-failed text instead of the rate-limit message.
        if (e && /ig-account-needed|ig-api-error|github-not-found|github-rate-limited|play-paid|github-no-releases|play-not-found|play-not-supported|play-service-down|aparat-channel-not-found|no-media-found|info-timeout|info-cancelled|Sign in to confirm|not a bot|:\s*not found\b|video unavailable|private video|has been removed/i.test(String(e.message || e))) throw e;
        return null;
      }
    };
    // Round 14, item 3: a timed-out playlist probe is terminal
    // too - the route is dead, so the info probe would only burn
    // a second budget on the same dead route.
    const tryPlaylist = async () => { try { return await K.playlist(url, route, opts); } catch (e) { if (e && /info-timeout|info-cancelled/.test(String(e.message || e))) throw e; return null; } };
    const looksPlaylist = /[?&]list=/.test(url) || /\/playlist(\/|\?|$)/.test(url) || P.isSoundCloudPlaylistUrl(url);
    let info = looksPlaylist
      ? (await tryPlaylist()) || (await tryInfo())
      : (await tryInfo()) || (await tryPlaylist());
    if (mySeq !== fetchSeq) return; // stale: a newer fetch owns this page (F-01)
    if (!info) {
      // Both probes came back empty (their errors were swallowed
      // by tryInfo/tryPlaylist). A login wall is answered with
      // the login offer, not the bare failure (round 13): the
      // kept info error is what the wall actually said.
      mount.innerHTML = '';
      if (PSC.isLoginRequiredError(lastInfoErr && lastInfoErr.message, url)) {
        status.hidden = true; status.textContent = '';
        mountLoginOffer(mount, url, friendlyError(lastInfoErr && lastInfoErr.message, url));
        return;
      }
      // A host the engine does not know gets the not-supported
      // answer; a known host keeps the plain localized failure.
      // (Handing a null info to mountPreview would deref it and
      // leak a raw "Cannot read properties of null" into the
      // status line - v4.1 bug.)
      if (!SV.isSupportedUrl(url)) {
        // Round 12, item 3: hiding the line must also clear its
        // text - the old "fetching" text lingered in the DOM after
        // the card mounted, so anything reading the status (and
        // the owner's live test) saw a fetch that never ended.
        status.hidden = true; status.textContent = '';
        mountUnsupported(mount, url);
        return;
      }
      // Round 14, item 3: a fetch that timed out says so - the
      // bare "fetch failed" would blame the link for a dead route.
      // Round 15, item 1: a cancelled fetch says so too.
      // Round 16, item 1a: any other kept error says what it
      // actually was - both probes swallowed theirs, so the bare
      // fetch-failed hid the extractor's own message (a TikTok
      // 403, a removed video, a dead route all read the same).
      // Only when no error was kept does the bare line stay.
      status.hidden = false; status.className = 'status-line err';
      status.textContent = lastInfoErr
        ? timeoutText(lastInfoErr) : T.fetchFailed;
      return;
    }
    // Round 12, item 3 (see above): the line is hidden AND its
    // text cleared, so no stale "fetching" text survives the
    // completed card. The stale-fetch returns above deliberately
    // touch nothing: a newer fetch owns the line by then.
    status.hidden = true; status.textContent = '';
    mountPreview(mount, info, url);
  } catch (e) {
    if (mySeq !== fetchSeq) return; // stale error must not paint either (F-01)
    mount.innerHTML = '';
    if (!SV.isSupportedUrl(url) && /unsupported url/i.test(String(e && e.message || ''))) {
      status.hidden = true; status.textContent = '';
      mountUnsupported(mount, url);
      return;
    }
    // Round 13: a thrown login wall (a terminal error from
    // tryInfo) earns the login offer, same as the swallowed one
    // in the empty-info branch above.
    if (PSC.isLoginRequiredError(e && e.message, url)) {
      status.hidden = true; status.textContent = '';
      mountLoginOffer(mount, url, friendlyError(e && e.message, url));
      return;
    }
    status.hidden = false; status.className = 'status-line err';
    status.textContent = timeoutText(e);
  } finally {
    if (mySeq === fetchSeq) { fetchInFlightUrl = ''; setFetchRunningUi(false); }
  }
}

/* --------------------------------------------------- page scan ------
 * The web-page grabber (v4.6): give a page address, the main
 * process fetches it and src/pagescan.js lists every downloadable
 * file on it - videos, audio, streams, documents. The list is a
 * checklist like a playlist's: download any pick, a selection, or
 * everything at once (a page with 100 videos queues all 100).
 * Picks land together in one folder named after the page, so a
 * grabbed page stays one bundle in the downloads folder. */
function openScan(url) {
  go('scan');
  if (url) qs('#scan-url').value = url;
  qs('#page-title').textContent = T.scanTitle || '';
  if (url && /^https?:\/\//i.test(url)) runScan();
  else qs('#scan-url').focus();
}
qs('#scan-back').addEventListener('click', () => go('home'));
// The scan opens from its Home card (v4.7; the small button under
// the paste box is gone). A page address already typed on Home
// rides along, as it did with the old button.
qs('#home-scan-open').addEventListener('click', () => {
  const v = qs('#home-url').value.trim();
  openScan(/^https?:\/\//i.test(v) ? v : '');
});
qs('#scan-go').addEventListener('click', runScan);

/* Learned sign-in hosts (v5.0.1): some pages cannot take a
 * sign-in themselves - the account lives on a sibling site,
 * whose form accepts it and hands the user back. When a login
 * window reports its form lived on another host, the pairing
 * is filed here ({ scanned host: sign-in host }, kept in the
 * settings store) and the next scan's login button opens the
 * sign-in host directly, no detour through the dead-end form. */
let scanLoginHosts = {};
/* Remembered sign-in pairs (v5.0.1): keyed by the host whose
 * form takes the account. The renderer holds a PRESENCE map
 * only ({ host: true }): a key's presence paints the "signs in
 * by itself" note, and forgetting is a main-side delete through
 * a dedicated channel (v5.0.4, team review - the pairs, even
 * encrypted, no longer cross the generic settings channel at
 * all). The main process owns the cryptography and does the
 * filling in the login window. */
let scanLoginCreds = {};
async function refreshScanCredHosts() {
  try {
    const hosts = await K.scanCredsHosts();
    const map = {};
    for (const h of hosts || []) map[h] = true;
    return map;
  } catch (_) { return scanLoginCreds; }
}
async function forgetScanCred(host) {
  if (!host) return;
  delete scanLoginCreds[host];
  try { await K.scanCredsForget(host); } catch (_) { /* re-forgotten next time */ }
}
function scanHostOf(url) {
  try { return new URL(String(url || '')).hostname; } catch (_) { return ''; }
}
/* The host a scan of this address would sign in on: the
 * learned pairing when there is one, the scanned host itself
 * otherwise. The saved-pair note keys off it. */
function scanSignInHostFor(targetUrl) {
  const scanned = scanHostOf(targetUrl);
  return scanLoginHosts[scanned] || scanned;
}
/* Show the saved-account note (with its forget button)
 * exactly when a pair is on file for that sign-in host. */
function updateScanLoginAutoNote() {
  const host = scanSignInHostFor(qs('#scan-url').value.trim());
  qs('#scan-login-auto').hidden = !(host && scanLoginCreds[host]);
}
/* The in-app login window, shared by the scan page and the
 * detail page (round 13): openUrl is where the window opens
 * (the scanned address, a learned sign-in host, or a host the
 * user named), targetUrl is the address the watch waits to
 * arrive back on. afterLogin, when given, replaces the scan
 * page's rescan - the detail page re-runs its fetch instead.
 * It receives the window's answer (null when the window closed
 * with no form ever seen, which historically counts as "already
 * signed in" and rescans too). */
async function runScanLogin(openUrl, targetUrl, afterLogin) {
  const btns = [qs('#scan-login-btn'), qs('#scan-login-other-go')];
  btns.forEach((b) => { b.disabled = true; });
  try {
    const res = await K.scanLogin(openUrl, targetUrl);
    // A form that lived on another host is worth filing away:
    // it is a fact about the site, true whether or not this
    // particular sign-in was seen through to the end.
    if (res && res.formHost) {
      const scannedHost = scanHostOf(targetUrl);
      if (scannedHost && res.formHost !== scannedHost && scanLoginHosts[scannedHost] !== res.formHost) {
        scanLoginHosts[scannedHost] = res.formHost;
        try { await K.settingSet('scanLoginHosts', scanLoginHosts); } catch (_) { /* learned again next time */ }
      }
    }
    // The main process may have filed a fresh pair on this
    // sign-in; pick up the host list so the next offer can say so.
    scanLoginCreds = await refreshScanCredHosts();
    if (!res || res.loggedIn) {
      if (typeof afterLogin === 'function') { afterLogin(res); }
      else {
        // If the rescan STILL lands on the login screen, the pair
        // filed for this sign-in evidently does not open the site
        // (a failed sign-in can look successful to the watcher):
        // runScan forgets it instead of auto-submitting a wrong
        // password forever (v5.0.4, team review).
        pendingLoginCheck = res && res.loggedIn
          ? { targetUrl, formHost: res.formHost || scanSignInHostFor(targetUrl) }
          : null;
        runScan();
      }
    }
  } catch (_) { /* window gone */ }
  btns.forEach((b) => { b.disabled = false; });
}
qs('#scan-login-btn').addEventListener('click', async () => {
  const targetUrl = qs('#scan-url').value.trim();
  await runScanLogin(PSC.scanLoginOpenUrl(targetUrl, scanLoginHosts), targetUrl);
});
/* The manual route to the same window: sign-in happens on
 * another site, the user names it, and the window opens there
 * instead - the scanned address stays the target the watch
 * waits to arrive back on. */
qs('#scan-login-other-toggle').addEventListener('click', () => {
  const box = qs('#scan-login-other');
  box.hidden = !box.hidden;
  if (!box.hidden) qs('#scan-login-other-input').focus();
});
async function submitScanLoginOther() {
  const targetUrl = qs('#scan-url').value.trim();
  const openUrl = PSC.normalizeSignInUrl(qs('#scan-login-other-input').value);
  if (!openUrl) { qs('#scan-login-other-input').focus(); return; }
  await runScanLogin(openUrl, targetUrl);
}
qs('#scan-login-other-go').addEventListener('click', submitScanLoginOther);
qs('#scan-login-other-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') submitScanLoginOther(); });
/* Forgetting a saved pair: the entry for the host this scan
 * would sign in on goes away, and with it the note - the next
 * sign-in there is typed by hand again (and re-remembered
 * when it completes). */
qs('#scan-login-forget').addEventListener('click', async () => {
  const host = scanSignInHostFor(qs('#scan-url').value.trim());
  if (host && scanLoginCreds[host]) await forgetScanCred(host);
  qs('#scan-login-auto').hidden = true;
});
qs('#scan-url').addEventListener('keydown', (e) => { if (e.key === 'Enter') runScan(); });

/* Scan run state (v5.0): one scan at a time. While a scan runs,
 * the URL field and the scan button are disabled, a Cancel
 * button shows, and an elapsed clock ticks next to the status
 * line: a healthy two-route scan can take a minute, and it must
 * not look like the hang it used to be able to become.
 * Cancelling bumps scanSeq, so the in-flight run's late settle
 * is ignored, and tells the main process to tear the scan down. */
let scanBusy = false;
let scanSeq = 0;
let scanTicker = null;

function scanElapsedText(ms) {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function setScanRunningUi(on) {
  scanBusy = on;
  qs('#scan-go').disabled = on;
  qs('#scan-url').disabled = on;
  qs('#scan-cancel').hidden = !on;
  qs('#scan-elapsed').hidden = !on;
  if (scanTicker) { clearInterval(scanTicker); scanTicker = null; }
  if (on) {
    const startedAt = Date.now();
    // The readout is re-queried on every tick (v5.0.1): the
    // status area re-renders while a scan runs, and a held
    // element reference can end up detached - the clock then
    // silently freezes on the node nobody sees.
    const paintElapsed = () => {
      const el = qs('#scan-elapsed');
      if (el) el.textContent = scanElapsedText(Date.now() - startedAt);
    };
    paintElapsed();
    scanTicker = setInterval(paintElapsed, 500);
  }
}

qs('#scan-cancel').addEventListener('click', async () => {
  if (!scanBusy) return;
  scanSeq++; // invalidate the in-flight run; its settle is ignored
  setScanRunningUi(false);
  const status = qs('#scan-status');
  status.hidden = false; status.className = 'status-line'; status.textContent = T.scanCancelled;
  try { await K.scanCancel(); } catch (_) { /* nothing to cancel */ }
});

/* Set by runScanLogin right before the automatic rescan: the
 * sign-in host whose freshly filed pair this rescan is about to
 * judge. Consumed by the next runScan only. */
let pendingLoginCheck = null;

async function runScan() {
  if (scanBusy) return;
  const loginCheck = pendingLoginCheck;
  pendingLoginCheck = null;
  const url = qs('#scan-url').value.trim();
  const status = qs('#scan-status');
  const mount = qs('#scan-results');
  mount.innerHTML = '';
  qs('#scan-login-row').hidden = true;
  qs('#scan-login-other').hidden = true;
  qs('#scan-login-auto').hidden = true;
  if (!/^https?:\/\//i.test(url)) {
    status.hidden = false; status.className = 'status-line err'; status.textContent = T.invalidUrl;
    return;
  }
  if (urlBlocked(url)) {
    status.hidden = false; status.className = 'status-line err'; status.textContent = T.blockedMsg;
    return;
  }
  const mySeq = ++scanSeq;
  setScanRunningUi(true);
  status.hidden = false; status.className = 'status-line'; status.textContent = T.scanRunning;
  try {
    const r = await K.scanPage(url, routeArgFor(url));
    if (mySeq !== scanSeq) return; // cancelled while waiting
    const items = (r && r.items) || [];
    if (!items.length && r && r.needsLogin) {
      // The page answered with its login screen (v4.8): offer the
      // in-app login on the site itself; when that window closes
      // the scan runs again on the now-logged-in session.
      if (loginCheck && loginCheck.targetUrl === url && loginCheck.formHost
        && scanLoginCreds[loginCheck.formHost]) {
        // The sign-in just reported success, yet the site still
        // shows its login screen: the filed pair does not work.
        // Forget it - the next sign-in is typed by hand and
        // re-remembered only when it truly opens the site.
        await forgetScanCred(loginCheck.formHost);
      }
      status.hidden = false; status.className = 'status-line'; status.textContent = T.scanLoginNeeded;
      qs('#scan-login-row').hidden = false;
      updateScanLoginAutoNote();
      return;
    }
    if (!items.length) {
      status.hidden = false; status.className = 'status-line'; status.textContent = T.scanNone;
      return;
    }
    status.hidden = false; status.className = 'status-line';
    status.textContent = (T.scanFound || '{n}').replace('{n}', items.length);
    mountScanResults(mount, r, url);
  } catch (e) {
    if (mySeq !== scanSeq) return; // cancelled: the click already painted
    // Round 13: a scan that fails on a login wall offers the
    // login row instead of the bare failure - the wall is the
    // answer, and the row is the way in.
    if (PSC.isLoginRequiredError(e && e.message, url)) {
      status.hidden = false; status.className = 'status-line'; status.textContent = T.scanLoginNeeded;
      qs('#scan-login-row').hidden = false;
      updateScanLoginAutoNote();
      return;
    }
    status.hidden = false; status.className = 'status-line err';
    status.textContent = /blocked-by-user-list/.test(String(e && e.message || '')) ? T.blockedMsg : T.scanFailed;
  } finally {
    if (mySeq === scanSeq) setScanRunningUi(false);
  }
}

function mountScanResults(mount, r, pageUrl) {
  const items = r.items || [];
  const wrap = document.createElement('div');
  wrap.className = 'card scan-results-card';
  const host = SV.svcHostOf(pageUrl) || pageUrl;
  wrap.innerHTML = `
    ${detailHeadHtml({ title: r.title || host }, P.detect(pageUrl) || 'web', {
      badge: host, thumb: '', itemsCount: items.length,
    })}
    <div class="pl-toolbar">
      <button class="btn btn-small" data-role="all">${esc(T.selectAll)}</button>
      <button class="btn btn-small" data-role="none">${esc(T.deselectAll)}</button>
      <span class="grow"></span>
      <button class="btn" data-role="alldl">${esc(T.downloadAll)}</button>
      <button class="btn btn-primary" data-role="go">${esc(T.downloadSelected)}</button>
    </div>
    <div class="list" data-role="entries"></div>`;
  mount.appendChild(wrap);
  wireSaveDirRow(wrap, P.detect(pageUrl) || 'web');
  const list = qs('[data-role="entries"]', wrap);
  const kindLabel = (k) => ({
    video: T.typeVideo, audio: T.typeAudio, image: T.typeImage,
    file: T.typeFile, stream: T.kindStream,
  })[k] || k;
  items.forEach((it, i) => {
    const row = document.createElement('label');
    row.className = 'row-item check-line';
    row.innerHTML = `
      <input type="checkbox" checked data-i="${i}">
      <span class="row-main">
        <span class="row-title bidi" title="${esc(it.url)}">${esc(it.name)}</span>
        <span class="row-meta"><span class="kind-badge">${esc(kindLabel(it.kind))}</span><span class="mono">${esc(it.ext || '')}</span></span>
      </span>`;
    list.appendChild(row);
    armThumbTimeout(qs('img.row-thumb', row));
  });
  const boxes = () => qsAll('input[type="checkbox"]', list);
  qs('[data-role="all"]', wrap).addEventListener('click', () => boxes().forEach((b) => { b.checked = true; }));
  qs('[data-role="none"]', wrap).addEventListener('click', () => boxes().forEach((b) => { b.checked = false; }));
  const downloadPicks = (picks) => {
    if (!picks.length) { toast(T.nothingSelected); return; }
    // The picks belong to the scanned page's site (v6.1.0, owner
    // addition): they land in that site's subfolder, and a
    // multi-pick keeps its page folder inside it.
    const ownerName = (SV.serviceForUrl(pageUrl) || {}).name || host;
    const dir = picks.length > 1
      ? (FL.sanitizeFileName(r.title || host) || host)
      : '';
    let n = 0;
    for (const it of picks) {
      const j = it.kind === 'stream'
        ? enqueue({
          url: it.url, title: it.name, kind: 'video',
          platform: P.detect(pageUrl) || 'web', originUrl: pageUrl,
          formatId: 'best', formatLabel: T.qualityBest, fromScan: true,
          ownerName, ...(dir ? { subDir: dir } : {}),
        })
        : enqueue({
          url: it.url, title: it.name, kind: 'file',
          platform: P.detect(pageUrl) || 'web', originUrl: pageUrl,
          formatId: 'file', formatLabel: kindLabel(it.kind),
          fileName: it.name, fileExt: it.ext || '', fromScan: true,
          ownerName, ...(dir ? { subDir: dir } : {}),
        });
      if (j && !dupJobs.has(j)) n++;
    }
    if (n) { toast(T.addedToQueue); go('queue'); }
    else { toast(T.alreadyInQueue); go('queue'); }
  };
  qs('[data-role="go"]', wrap).addEventListener('click', () => {
    downloadPicks(boxes().filter((b) => b.checked).map((b) => items[Number(b.dataset.i)]));
  });
  qs('[data-role="alldl"]', wrap).addEventListener('click', () => downloadPicks(items));
}

/* -------------------------------------------------------- search ------ */
/**
 * Round 10, item 6: when a search runs, the search area becomes
 * the visible focus - the owner searched YouTube and still saw
 * the header, the link box, the connection/folder rows and the
 * login row above the results, with the results cut off below
 * the fold. Scrolling the search section to the top of the
 * scrollable pages pane moves every unrelated section above it
 * out of view. Called when the search starts (skeletons) and
 * again once the results (or the error) land.
 */
/* Search results view (v6.1.37): while results are shown the
 * platform page hides everything above them - header, link box,
 * connection/folder rows, login row and the search box itself -
 * so the results are a page of their own, with a back button to
 * return. The owner searched YouTube and still saw the page top
 * above the results: with few results the page is shorter than
 * the viewport, so no amount of scrolling can push the header
 * out of view - hiding it is the only fix that always holds.
 * v6.1.39: the search box itself stays (the owner refines the
 * query on the results page) - only the rows above it stay
 * hidden. Back hides the whole search section, so the page
 * really returns to the platform page; re-entering the platform
 * (openPlatform) shows the section again. */
function setPfResultsMode(on) {
  const pg = qs('.page[data-page-panel="platform"]');
  if (pg) pg.classList.toggle('pf-results', !!on);
}
function exitPfResultsMode() {
  setPfResultsMode(false);
  const grid = qs('#search-results');
  if (grid) grid.innerHTML = '';
  const status = qs('#search-status');
  if (status) { status.hidden = true; status.textContent = ''; }
}
function focusSearch() {
  const s = qs('#pf-search-section');
  if (s && s.scrollIntoView) s.scrollIntoView({ block: 'start' });
}
// Round 16, item 4: wait until the tunnel status leaves
// 'checking' (settled to tunnel/direct/offline/error) or the
// cap runs out. Resolves true when it settled, false on
// timeout - a search that fired during bring-up then retries
// once instead of failing at once.
function waitForTunnelSettle(capMs = 30000) {
  return new Promise((resolve) => {
    if (net.state !== 'checking') { resolve(true); return; }
    const t0 = Date.now();
    const iv = setInterval(() => {
      if (net.state !== 'checking' || Date.now() - t0 >= capMs) {
        clearInterval(iv);
        resolve(net.state !== 'checking');
      }
    }, 500);
  });
}

async function runSearch() {
  const q = qs('#search-input').value.trim();
  const status = qs('#search-status');
  const grid = qs('#search-results');
  if (!q) return;
  if (/^https?:\/\//i.test(q)) { startFetch(q, 'detail', 'platform'); return; }
  status.hidden = false;
  status.textContent = T.searching;
  grid.innerHTML = '';
  for (let i = 0; i < 4; i++) {
    const sk = document.createElement('div');
    sk.className = 'vcard';
    sk.innerHTML = '<div class="vcard-thumb skl"></div><div class="vcard-body"><div class="skl skl-line w85"></div><div class="skl skl-line w55"></div></div>';
    grid.appendChild(sk);
  }
  focusSearch();
  setPfResultsMode(true);
  const doSearch = () => K.search(q, routeArgFor('https://www.youtube.com/'), accountOpts('https://www.youtube.com/'));
  const paint = (items) => {
    grid.innerHTML = '';
    // v4.9: no standing hint sentence under the search box - the
    // line speaks only while searching, with a count, or on error.
    status.textContent = items.length ? `${items.length} ${T.results}` : '';
    status.hidden = !items.length;
    if (!items.length) setPfResultsMode(false);
    for (const it of items) grid.appendChild(searchCard(it));
  };
  try {
    paint(await doSearch());
  } catch (e) {
    // Round 16, item 4: a search fired while the tunnel is
    // still coming up fails on a route that is not ready yet,
    // not on the query - wait for the tunnel to settle and
    // retry once. Only a failure after settle is a real
    // search failure.
    if (net.state === 'checking') {
      status.textContent = T.searching;
      const settled = await waitForTunnelSettle(30000);
      if (settled) {
        try { paint(await doSearch()); focusSearch(); return; }
        catch (_) { /* a real failure: the line below */ }
      }
    }
    // Clear the skeleton cards too (v5.0.4, team review): the
    // grid was only emptied on the success path, so a failed
    // search left four pulsing placeholders under the error
    // text forever - the failure read as still-loading.
    grid.innerHTML = '';
    status.textContent = T.searchFailed;
    setPfResultsMode(false);
  }
  focusSearch();
}
function searchCard(it) {
  const el = document.createElement('div');
  el.className = 'vcard';
  el.innerHTML = `
    <div class="vcard-thumb">
      ${it.thumb ? `<img src="${esc(it.thumb)}" alt="" loading="lazy">` : ''}
      ${it.isPlaylist ? `<span class="vcard-pl">${esc(T.playlistBadge)}${it.count ? ' · ' + it.count : ''}</span>` : (it.duration ? `<span class="vcard-dur">${fmtDur(it.duration)}</span>` : '')}
    </div>
    <div class="vcard-body">
      <div class="vcard-title bidi" title="${esc(it.title)}">${esc(it.title)}</div>
      <div class="vcard-meta">${esc(it.uploader || '')}${it.views ? ' · ' + fmtViews(it.views) + ' ' + esc(T.views) : ''}</div>
    </div>`;
  // Owner's request: clicking a result opens that content's own detail
  // page - preview, qualities and download live there - instead of the
  // card carrying inline Download / Quality buttons.
  el.classList.add('clickable');
  el.addEventListener('click', () => {
    if (it.isPlaylist) { startFetch(it.url, 'detail', 'platform'); return; }
    startFetch(it.url, 'detail', 'platform');
  });
  return el;
}
qs('#detail-back').addEventListener('click', () => {
  fetchSeq++; // leaving the page cancels the fetch's claim on it (F-02)
  fetchInFlightUrl = ''; // round 23, N27: the orphaned fetch no longer owns the URL either
  setFetchRunningUi(false);
  go(detailFrom);
});
/* Round 15, item 1: cancelling the check stays on the detail
 * page and says so. The old handler only left the page, so the
 * status line kept its frozen "fetching info" text while the engine call ran on. */
qs('#detail-cancel').addEventListener('click', () => {
  fetchSeq++;
  fetchInFlightUrl = ''; // round 23, N27: the cancelled fetch no longer owns the URL either
  setFetchRunningUi(false);
  qs('#detail-preview').innerHTML = '';
  const status = qs('#detail-status');
  status.hidden = false; status.className = 'status-line';
  status.textContent = T.fetchCancelled || '';
  K.infoCancel().catch(() => { /* nothing to cancel */ });
});
qs('#search-btn').addEventListener('click', runSearch);
qs('#search-back').addEventListener('click', () => {
  exitPfResultsMode();
  // v6.1.39: back leaves the search view entirely - the search
  // section hides and the platform page (header, link box,
  // connection/folder rows) is what the owner sees again.
  // Clearing the grid alone left the section visible with an
  // empty results grid, so the page never read as returned.
  // Re-entering the platform (openPlatform) shows the section
  // again for YouTube.
  const s = qs('#pf-search-section');
  if (s) s.hidden = true;
  qs('#pages').scrollTop = 0;
  const pf = qs('#pf-url');
  if (pf) pf.focus();
});
qs('#search-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') runSearch(); });

/* (The in-page listing loader that lived here was removed in
 * v6.1.0 with the platform page's Playlists button: a playlist
 * link pasted on a platform page now goes through the same
 * Fetch flow as every other link, and its entries mount in the
 * preview like everywhere else.) */

/* ------------------------------------------------------- library ------ */
/* Downloaded files and History are ONE section since v4.7
 * (owner's order): a single nav item, with a segmented toggle
 * inside the page between the files on disk and the download
 * history. Both views keep their own markup and renderers; the
 * toggle only switches which one is visible and refreshes it. */
let libTab = 'files';
function setLibTab(tab) {
  libTab = tab === 'history' ? 'history' : 'files';
  qsAll('#lib-tabs .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.libTab === libTab));
  const fv = qs('#lib-view-files');
  const hv = qs('#lib-view-history');
  if (fv) fv.hidden = libTab !== 'files';
  if (hv) hv.hidden = libTab !== 'history';
  if (libTab === 'files') loadLibrary();
  else renderHistory();
}
qsAll('#lib-tabs .seg-btn').forEach((b) => b.addEventListener('click', () => setLibTab(b.dataset.libTab)));

let libFiles = [];
let libKind = 'all';
async function loadLibrary() {
  try {
    const r = await K.libraryList();
    libFiles = r.files || [];
    if (r.dir) downloadsDir = r.dir;
  } catch (_) { libFiles = []; }
  renderLibrary();
  // Round 25, Q25-5: `library:list` returns immediately now
  // (no frame grabs on the listing path), so the rows are on
  // screen at once. Frame thumbnails fill in afterwards, in the
  // background: the batch is capped and failed grabs are
  // remembered, and a late reply only patches rows that are
  // still listed and still thumb-less, so a reload in between
  // cannot paint a stale thumbnail onto the wrong row.
  const missing = libFiles.filter((f) => f.kind === 'video' && !f.thumb);
  if (missing.length && K.libraryFrameThumbs) {
    K.libraryFrameThumbs(missing.map((f) => ({ path: f.path, size: f.size, mtime: f.mtime })))
      .then((map) => {
        if (!map) return;
        let changed = false;
        for (const f of libFiles) {
          const t = map[f.path];
          if (t && !f.thumb) { f.thumb = t; changed = true; }
        }
        if (changed) renderLibrary();
      }).catch(() => { /* thumbnails are decoration */ });
  }
}
function renderLibrary() {
  const list = qs('#library-list');
  const q = qs('#lib-search').value.trim().toLowerCase();
  list.innerHTML = '';
  const shown = libFiles.filter((f) =>
    (libKind === 'all' || f.kind === libKind) && (!q || f.name.toLowerCase().includes(q)));
  qs('#library-empty').hidden = shown.length > 0;
  for (const f of shown) {
    const el = document.createElement('div');
    el.className = 'row-item';
    el.innerHTML = `
      ${f.thumb ? `<img class="row-thumb thumb-img thumb-pending" src="${esc(f.thumb)}" alt="" loading="lazy">` : ''}
      <div class="row-main">
        <div class="row-title bidi" title="${esc(f.path)}">${esc(f.name)}</div>
        <div class="row-meta">
          <span class="kind-badge">${esc(f.kind === 'video' ? T.typeVideo : f.kind === 'audio' ? T.typeAudio : f.kind === 'file' ? T.typeFile : T.typeImage)}</span>
          <span>${esc(fmtBytes(f.size / 1024))}</span>
          <span>${esc(new Date(f.mtime).toLocaleDateString(LANG === 'fa' ? 'fa-IR' : LANG))}</span>
        </div>
      </div>
      <div class="row-actions"></div>`;
    const act = qs('.row-actions', el);
    const mk = (ico, title, fn) => {
      const b = document.createElement('button');
      // Round 21, N6: icon-only - the title rides as aria-label
      // too (see paintJob's mk), or the button has no name.
      b.className = 'icon-btn'; b.innerHTML = icon(ico); b.title = title || ''; if (title) b.setAttribute('aria-label', title);
      b.addEventListener('click', fn); act.appendChild(b);
    };
    mk('play', T.openFile, () => K.openFolder(f.path));
    if (f.kind === 'video') {
      mk('gif', T.toGif, async () => {
        const r = await K.toGif(f.path).catch(() => null);
        if (r && r.ok) { toast(T.gifDone); loadLibrary(); }
        // Round 22, N12: the failure names its reason (the
        // engine returns ffmpeg's own last line) - a bare
        // "conversion failed" next to a 0-byte file told the
        // user nothing, and the file is gone now either way.
        else toast(T.gifFailed + (r && r.error ? ': ' + r.error : ''), true);
      });
    }
    mk('folder', T.openContaining, () => K.showInFolder(f.path));
    mk('copy', T.copyPath, () => { navigator.clipboard.writeText(f.path).catch(() => {}); });
    mk('trash', T.deleteFile, async () => {
      if (!window.confirm(T.confirmDelete)) return;
      if (await K.libraryDelete(f.path)) loadLibrary();
    });
    list.appendChild(el);
  }
}
qs('#lib-search').addEventListener('input', renderLibrary);
qs('#lib-refresh').addEventListener('click', loadLibrary);
// Round 22, N21 (reworked in round 23): stale .part cleanup,
// manual and confirmed. Retention is by the resumable row's
// EXACT .part path now (round 23, N21): a row that reported
// its paths keeps exactly those, so a cancelled Rick row no
// longer locks both Rick .parts. Rows that never reported
// paths (restored from an older version) fall back to their
// video ids - keeping too much rather than deleting a live
// resume state. A failed row retries from its .part too, so it
// protects its file like a queued one. The scan runs first so
// the confirm shows the real count and size; the delete then
// removes only those orphans, never a complete file and never
// a live row's resume state.
qs('#lib-clean-parts').addEventListener('click', async () => {
  const keepIds = new Set();
  const keepPaths = new Set();
  for (const j of jobs.values()) {
    if (!['queued', 'downloading', 'merging', 'paused', 'canceled', 'failed'].includes(j.status)) continue;
    if (Array.isArray(j.partPaths) && j.partPaths.length) {
      for (const p of j.partPaths) keepPaths.add(p);
    } else {
      for (const id of (FL.videoIdsFromUrl ? FL.videoIdsFromUrl(j.url) : [])) keepIds.add(id);
    }
  }
  const keep = { keepIds: [...keepIds], keepPaths: [...keepPaths] };
  const found = await K.libraryScanParts(keep).catch(() => []);
  if (!found || !found.length) { toast(T.cleanPartsNone || ''); return; }
  const bytes = found.reduce((a, f) => a + (Number(f.size) || 0), 0);
  if (!window.confirm((T.cleanPartsConfirm || '').replace('{n}', String(found.length)).replace('{size}', fmtBytes(Math.round(bytes / 1024))))) return;
  const r = await K.libraryCleanParts(keep).catch(() => null);
  const n = r && r.deleted ? r.deleted.length : 0;
  toast((T.cleanPartsDone || '').replace('{n}', String(n)).replace('{size}', fmtBytes(Math.round(((r && r.bytes) || 0) / 1024))));
  loadLibrary();
});
// Round 23, N7: merge split download folders - one video's
// files spread over several folders (the same title downloaded
// at different times landed in different folders). The plan is
// computed from the library listing; the confirm shows how many
// files move, how many identical duplicates are deleted (hash
// verified, canonical copy kept) and how many conflicts are
// left untouched. A plan with no moves and nothing to delete
// reports that plainly instead of asking.
qs('#lib-consolidate').addEventListener('click', async () => {
  const listing = await K.libraryList().catch(() => null);
  // Round 24, N7: the same-name duplicates and the content
  // duplicates (same video + quality + size, different names)
  // are listed but never moved. Deleting them is the user's
  // choice at the confirm: deleteGroups only holds files the
  // planner verified as identical content, and the main process
  // re-verifies by hash before deleting - a mismatch skips.
  const plan = await K.libraryPlanConsolidation(listing || { files: [] }).catch(() => null);
  const delCount = (plan && plan.deleteGroups ? plan.deleteGroups.reduce((n, g) => n + (g.remove || []).length, 0) : 0);
  const dupCount = (plan && plan.duplicates ? plan.duplicates.length : 0)
    + (plan && plan.contentDuplicates ? plan.contentDuplicates.length : 0);
  if (!plan || (!plan.moves.length && !delCount)) {
    toast((T.consolidateNone || '').replace('{n}', String(dupCount)));
    return;
  }
  const msg = (T.consolidateConfirm || '')
    .replace('{n}', String(plan.moves.length))
    .replace('{d}', String(delCount))
    .replace('{c}', String((plan.conflicts || []).length));
  if (!window.confirm(msg)) return;
  const r = await K.libraryConsolidateFolders(plan).catch(() => null);
  const n = r && r.moved ? r.moved.length : 0;
  const d = r && r.deleted ? r.deleted.length : 0;
  toast((T.consolidateDone || '').replace('{n}', String(n)).replace('{d}', String(d)));
  loadLibrary();
});
qsAll('#lib-filter .seg-btn').forEach((b) => b.addEventListener('click', () => {
  libKind = b.dataset.libKind;
  qsAll('#lib-filter .seg-btn').forEach((x) => x.classList.toggle('active', x === b));
  renderLibrary();
}));

/* ------------------------------------------------------ settings ------ */
/* The global thumbnail default (r7c, #1): a row injected into the
 * General settings card - the card's own markup lives in
 * index.html, which this round does not touch, so the row is built
 * here and seated after the simultaneous-downloads row. A real
 * switch (the .switch style), labelled in the current language.
 * The per-content checkbox in every download preview starts from
 * this setting and always wins over it. */
let thumbSettingPaint = null;
function mountThumbSettingRow() {
  const conc = qs('#s-conc');
  const concRow = conc ? conc.closest('.set-row') : null;
  if (!concRow || qs('#s-thumb')) return;
  const row = document.createElement('div');
  row.className = 'set-row';
  row.innerHTML = `
    <div class="set-text"><label for="s-thumb" data-r7c="thumbLabel"></label><p class="note" data-r7c="thumbHint"></p></div>
    <div class="set-control"><input type="checkbox" class="switch" id="s-thumb"></div>`;
  concRow.after(row);
  const box = qs('#s-thumb', row);
  const paint = () => {
    const l = qs('[data-r7c="thumbLabel"]', row);
    const h = qs('[data-r7c="thumbHint"]', row);
    if (l) l.textContent = T.downloadThumb || '';
    if (h) h.textContent = T.downloadThumbHint || '';
    if (box) box.checked = !!cfg.downloadThumb;
  };
  paint();
  thumbSettingPaint = paint;
  box.addEventListener('change', async () => {
    cfg.downloadThumb = !!box.checked;
    await K.settingSet('downloadThumb', cfg.downloadThumb);
  });
}
/* Core updater (6.1.43): a Settings card listing the bundled engines
 * (yt-dlp, Aether, FFmpeg, aria2) with their installed / latest
 * versions and a per-engine update button. Manual only: the check
 * runs when the user presses the check button, and an update runs
 * only when the user presses that engine's button. A running
 * download blocks an update (the swap cannot replace a binary a
 * download is using). A failed update stays visible as a banner
 * until dismissed. The card is injected like the thumbnail row
 * (index.html untouched); language switches repaint it through
 * updaterPaint, like thumbSettingPaint. */
let updaterPaint = null;
let updaterBusy = false;
let updaterRows = null; // last updater:status payload (+ latest check rows)
let updaterProgress = {}; // engineId -> {phase, detail}: live install state, painted by every render (6.2.5)
function mountUpdaterCard() {
  // 6.2.21: core updates live inside the About card (owner:
  // merge the two settings sections; the reset-all button
  // stays, last in the merged card).
  const aboutCard = qs('#about-card');
  const grid = qs('.settings-grid');
  if ((!aboutCard && !grid) || qs('#upd-card')) return;
  const card = document.createElement('div');
  card.id = 'upd-card';
  card.innerHTML = `
    <h3 class="set-title" data-i18n="updTitle"></h3>
    <p class="note" data-i18n="updNote"></p>
    <div id="upd-fail" class="upd-fail" hidden style="border:1px solid #c0392b;border-radius:8px;padding:8px 10px;margin:8px 0;display:flex;gap:8px;align-items:center;justify-content:space-between;">
      <span id="upd-fail-text"></span>
      <button class="btn btn-small" id="upd-fail-dismiss" data-i18n="updDismiss"></button>
    </div>
    <div id="upd-rows"></div>
    <div class="set-row">
      <div class="set-text"><span id="upd-status" class="note"></span></div>
      <div class="set-control"><button class="btn btn-small" id="upd-check" data-i18n="updCheck"></button></div>
    </div>`;
  if (aboutCard) {
    const foot = qs('.set-foot', aboutCard);
    if (foot) aboutCard.insertBefore(card, foot);
    else aboutCard.appendChild(card);
  } else {
    card.className = 'card set-card';
    grid.appendChild(card);
  }
  qs('#upd-fail-dismiss', card).addEventListener('click', async () => {
    await K.updaterDismissFailure().catch(() => {});
    refreshUpdaterCard();
  });
  qs('#upd-check', card).addEventListener('click', async () => {
    if (updaterBusy) return;
    const st = qs('#upd-status', card);
    if (st) st.textContent = T.updChecking || '';
    try {
      const rows = await K.updaterCheck();
      updaterRows = updaterRows || {};
      updaterRows.latest = rows;
    } catch (_) { toast(T.updCheckFailed || ''); }
    refreshUpdaterCard();
  });
  K.onUpdaterProgress((ev) => {
    updaterProgress[ev.engine] = { phase: ev.phase, detail: ev.detail || '' };
    const row = qs(`#upd-row-${ev.engine} .upd-row-status`);
    if (row) row.textContent = updPhaseText(ev.phase, ev.detail);
  });
  updaterPaint = () => { refreshUpdaterCard(); };
  refreshUpdaterCard();
}
function updPhaseText(phase, detail) {
  const map = { downloading: 'updPhaseDownloading', verifying: 'updPhaseVerifying', 'backing-up': 'updPhaseBackingUp', swapping: 'updPhaseSwapping', health: 'updPhaseHealth', done: 'updDone', failed: 'updFailed', checking: 'updChecking' };
  const k = map[phase];
  return (k && T[k] ? T[k] : phase) + (detail ? ' ' + detail : '');
}
async function refreshUpdaterCard() {
  const card = qs('#upd-card');
  if (!card) return;
  let st = null;
  try { st = await K.updaterStatus(); } catch (_) { st = null; }
  if (st) updaterRows = st;
  const rowsEl = qs('#upd-rows', card);
  const failEl = qs('#upd-fail', card);
  const failText = qs('#upd-fail-text', card);
  const statusEl = qs('#upd-status', card);
  const fail = updaterRows && updaterRows.lastFailure;
  if (failEl) {
    failEl.hidden = !fail;
    if (fail && failText) failText.textContent = (T.updFailedBanner || '').replace('{engine}', fail.engineName || fail.engineId || '');
  }
  if (!rowsEl) return;
  const engines = (updaterRows && updaterRows.engines) || [];
  const latest = (updaterRows && updaterRows.lastCheck && updaterRows.lastCheck.engines) || (updaterRows && updaterRows.latest) || [];
  const latestById = {};
  for (const r of latest) latestById[r.id] = r;
  rowsEl.innerHTML = engines.map((e) => {
    const l = latestById[e.id] || {};
    const cur = e.version || (e.present ? (T.updNoCheck || '') : (T.missing || '—'));
    const lat = l.latestTag || (l.error ? '—' : (T.updNoCheck || ''));
    // 6.2.5: a stored check from before an install can still claim
    // an update; if the installed version already equals the latest
    // tag, it is up to date and no button is offered.
    const normTag = (v) => String(v || '').replace(/^v/, '').replace(/^release-/, '');
    const avail = !!l.updateAvailable && !(e.version && l.latestTag && normTag(e.version) === normTag(l.latestTag));
    const prog = updaterProgress[e.id];
    const progText = prog ? updPhaseText(prog.phase, prog.detail) : '';
    return `<div class="set-row upd-row" id="upd-row-${e.id}">
      <div class="set-text"><span>${e.name}</span><p class="note">${T.updCurrent || ''}: ${cur} · ${T.updLatest || ''}: ${lat}${avail ? ' · ' + (T.updNewAvailable || '') : ''}</p><p class="note upd-row-status">${progText}</p></div>
      <div class="set-control"><button class="btn btn-small" data-upd-id="${e.id}" ${(!avail || updaterBusy) ? 'disabled' : ''}>${T.updUpdate || ''}</button></div>
    </div>`;
  }).join('') || `<p class="note">${T.updNoCheck || ''}</p>`;
  if (statusEl) {
    const normTag2 = (v) => String(v || '').replace(/^v/, '').replace(/^release-/, '');
    const anyNew = latest.some((r) => {
      if (!r.updateAvailable) return false;
      const eng = engines.find((x) => x.id === r.id);
      return !(eng && eng.version && r.latestTag && normTag2(eng.version) === normTag2(r.latestTag));
    });
    statusEl.textContent = updaterBusy ? (T.updUpdating || '')
      : latest.length ? (anyNew ? '' : (T.updUpToDate || '')) : (T.updNoCheck || '');
  }
  const checkBtn = qs('#upd-check', card);
  if (checkBtn) checkBtn.disabled = updaterBusy;
  rowsEl.querySelectorAll('[data-upd-id]').forEach((b) => {
    b.addEventListener('click', async () => {
      if (updaterBusy) return;
      for (const j of [...jobs.values()]) {
        if (['downloading', 'merging'].includes(j.status)) { toast(T.updBusy || ''); return; }
      }
      updaterBusy = true;
      updaterProgress[b.dataset.updId] = { phase: 'checking', detail: '' };
      // Paint the live phase on the existing row at once; the async
      // refresh below re-renders from updaterProgress, but fetching
      // fresh versions takes a moment and the row must not sit blank.
      const rowNow = qs(`#upd-row-${b.dataset.updId} .upd-row-status`);
      if (rowNow) rowNow.textContent = updPhaseText('checking', '');
      b.disabled = true;
      await refreshUpdaterCard();
      try {
        const r = await K.updaterUpdate(b.dataset.updId);
        updaterProgress[b.dataset.updId] = { phase: 'done', detail: '' };
        if (r && r.changed) toast((T.updDone || '') + ' ' + b.dataset.updId);
        else toast(T.updUpToDate || '');
      } catch (e) {
        updaterProgress[b.dataset.updId] = { phase: 'failed', detail: '' };
        toast(T.updCheckFailed || '');
      } finally {
        updaterBusy = false;
        refreshUpdaterCard();
      }
    });
  });
}
async function loadSettingsIntoForm() {
  qs('#s-dir-path').textContent = downloadsDir;
  qs('#dir-path').textContent = downloadsDir;
  // App data location (v4.5): shown so the user can find and open
  // it; the location itself is not editable.
  try {
    const dp = await K.dataDir();
    if (dp) qs('#s-data-path').textContent = dp;
  } catch (_) { /* display only */ }
}
function bindSetting(sel, key, parse) {
  qs(sel).addEventListener('change', async (e) => {
    const v = parse ? parse(e.target.value) : e.target.value;
    cfg[key] = v;
    await K.settingSet(key, v);
  });
}
// #s-theme is deliberately NOT bindSetting-wired (v5.0.4, team
// review): it was bound twice - the generic settings write AND
// the dedicated listener below - so one change fired two IPC
// writes through two different channels. setTheme owns it.
qs('#s-theme').addEventListener('change', (e) => setTheme(e.target.value));
// The connection mode (v6.0.0) goes through its own channel for
// the same reason #s-theme does: tunnelModeSet also starts or
// stops the app's separate connection, which a generic settings
// write would not do.
qs('#s-connmode').addEventListener('change', async (e) => {
  cfg.connMode = e.target.value;
  await K.tunnelModeSet(cfg.connMode).catch(() => {});
  // Round 22, N17: a running download's yt-dlp child keeps the
  // OLD route's proxy, so flipping the mode left it talking to
  // a dead SOCKS endpoint in silence until the 180 s watchdog
  // (the hunt watched Mario 240p sit 60 s with no error, no
  // retry). Running jobs restart on the new route at once. Every
  // running job restarts, not just ones whose route changed:
  // the tunnel proxy string updates through an async status
  // event, so comparing routes right here would race it - and a
  // restart only costs one resume cycle, the .part stays on disk
  // and the new run resumes from it (round 22, N8 snapshot
  // guards the range-refusing case).
  for (const j of [...jobs.values()]) {
    if (['downloading', 'merging'].includes(j.status)) restartJobForRoute(j);
  }
});

// Round 22, N17: restart a running job on the new route after a
// connection-mode change. The row re-queues (its counters reset,
// like resumeJob) and the engine child on the dead route is
// cancelled; the pump then dispatches it on the new route. The
// routeRestart flag tells the canceled-event handler this cancel
// is a restart, not a user cancel.
async function restartJobForRoute(j) {
  j.routeRestart = true;
  j.status = 'queued'; j.error = ''; j.pct = 0; j.downloadedKb = 0; j.eta = ''; j.speedKb = 0; j.speedEma = 0; j.frozen = false; j.phase = '';
  j.retryCount = 0; j.retryAt = 0; j.userCanceled = false; j.routeUsed = undefined;
  paintJob(j);
  await K.cancel(j.id).catch(() => {});
  persistQueue(); pump();
}
// Simultaneous downloads (v6.1.0): 'auto' or a fixed 1-6. The
// queue honours a change at once - applyConcurrencyMode
// recomputes the effective number and pumps, so raising the
// number starts waiting downloads immediately.
qs('#s-conc').addEventListener('change', async (e) => {
  cfg.concurrencyMode = e.target.value;
  await K.settingSet('concurrencyMode', cfg.concurrencyMode);
  applyConcurrencyMode();
});
// v4.7: the Downloads section (the global quality select) is
// gone from Settings at the owner's order - quality is chosen
// per platform on its page and per download in the preview. A
// stored defaultQuality from older versions is simply never
// read again.
// Round 19, item 16: the Settings language row is gone too -
// the header's #lang-select is the one language control now, so
// there is no second select to keep in sync. Its change
// listener lives with the other topbar controls below.
/* (The clipboard link catcher toggle that lived here was removed
 * with the feature in v4.10, at the owner's order.) */
// v4.6: the IDM-style download settings that used to live here
// (concurrency, speed limit, retry count, the start scheduler)
// are gone from Settings - the values are core policy on cfg and
// the scheduler is removed. See the download-core note above pump().
/* The v4.2 personalization block (accent presets, density,
 * thumbnail size, Home section toggles, start page) was removed in
 * v4.5 at the owner's order: the design keeps its one built-in
 * accent and rhythm, Home always shows both sections, and the app
 * always starts on Home. */
qs('#s-data-open').addEventListener('click', async () => {
  try {
    const dp = await K.dataDir();
    if (dp) K.openFolder(dp);
  } catch (_) { /* display only */ }
});
qs('#s-reset').addEventListener('click', async () => {
  if (!window.confirm(T.confirmReset)) return;
  await K.resetConfig();
  // Say what happened and make it true on screen (v5.0.4, team
  // review): the only feedback used to be the page title
  // ("Settings"), and the running UI kept the old language,
  // theme and folder - as if nothing had been reset. A reload
  // re-reads the fresh defaults through the normal boot path;
  // the flag lets the boot show the confirmation toast after it.
  try { sessionStorage.setItem('kt-reset-done', '1'); } catch (_) { /* ignore */ }
  location.reload();
});
async function pickDownloadsDir() {
  // The Settings picker is the only one that may move the
  // app-wide folder (v6.1.46); the per-platform row uses the
  // plain K.pickDir(), which persists nothing by itself.
  const d = await K.pickDownloadsDir();
  if (d) {
    downloadsDir = d;
    qs('#dir-path').textContent = d;
    qs('#s-dir-path').textContent = d;
    paintPfDirRow();
  }
}
qs('#s-dir-pick').addEventListener('click', pickDownloadsDir);
qs('#s-dir-open').addEventListener('click', () => K.openFolder(downloadsDir));
qs('#btn-open-folder').addEventListener('click', () => K.openFolder(downloadsDir));

/* ------------------------------------------- topbar quick controls ---- */
qsAll('#theme-seg .seg-btn').forEach((b) => b.addEventListener('click', () => setTheme(b.dataset.themePick)));
qs('#lang-select').addEventListener('change', async (e) => {
  if (e.target.value === LANG) return;
  const r = await K.langSet(e.target.value);
  if (r && r.strings) { LANG = r.language; RTL = !!r.rtl; T = r.strings; applyStrings(); applyTheme(); renderConnCards(); }
});
K.onLang(({ language, strings, rtl }) => { LANG = language; RTL = !!rtl; T = strings; applyStrings(); renderConnCards(); if (thumbSettingPaint) thumbSettingPaint(); if (updaterPaint) updaterPaint(); });


/* ---------------------------------------------------------- versions -- */
async function loadVersions() {
  try {
    const v = await K.versions();
    qs('#v-app').textContent = v.app || '—';
    qs('#v-ytdlp').textContent = v.ytDlp || (T.missing || '—');
    qs('#v-ffmpeg').textContent = v.ffmpeg ? (T.present || '✓') : (T.missing || '—');
    qs('#v-aether').textContent = v.aether ? (T.present || '✓') : (T.missing || '—');
    qs('#a-version').textContent = 'v' + (v.app || '');
  } catch (_) { /* dev without vendor */ }
}

/* -------------------------------------------------------------- boot -- */
(async function boot() {
  const lg = await K.langGet();
  LANG = lg.language || 'fa';
  RTL = !!lg.rtl;
  T = lg.strings || {};
  // The declared default is 'system' (cfg initializer): a fresh
  // install follows the OS until the user picks otherwise
  // (v5.0.4, team review - the boot fallback forced dark).
  cfg.theme = (await K.themeGet().catch(() => 'system')) || 'system';
  // The connection mode (v6.0.0) lives with the tunnel, not the
  // generic settings: 'auto' (smart), 'direct' (my own
  // connection), 'tunnel' (the app's own separate connection).
  cfg.connMode = (await K.tunnelModeGet().catch(() => 'auto')) || 'auto';
  const connSel = qs('#s-connmode'); if (connSel) connSel.value = cfg.connMode;

  const savedAccounts = await K.settingGet('platformAccounts').catch(() => null);
  if (savedAccounts && typeof savedAccounts === 'object') cfg.platformAccounts = savedAccounts;
  // Per-platform download folders + the simultaneous-downloads
  // choice (v6.1.0).
  const savedPfDirs = await K.settingGet('platformDirs').catch(() => null);
  if (savedPfDirs && typeof savedPfDirs === 'object') cfg.platformDirs = savedPfDirs;
  const savedConc = await K.settingGet('concurrencyMode').catch(() => null);
  if (savedConc === 'auto' || /^[1-6]$/.test(String(savedConc || ''))) cfg.concurrencyMode = String(savedConc);
  const concSel = qs('#s-conc'); if (concSel) concSel.value = cfg.concurrencyMode;
  applyConcurrencyMode();
  // The global thumbnail default (r7c, #1): off unless the user
  // turned it on - a stored 'downloadThumb' from an older build
  // never existed, so nothing here can surprise.
  const savedThumb = await K.settingGet('downloadThumb').catch(() => null);
  if (savedThumb === true || savedThumb === false) cfg.downloadThumb = savedThumb;
  mountThumbSettingRow();
  mountUpdaterCard();
  const savedScanHosts = await K.settingGet('scanLoginHosts').catch(() => null);
  if (savedScanHosts && typeof savedScanHosts === 'object') scanLoginHosts = savedScanHosts;
  scanLoginCreds = await refreshScanCredHosts();
  // v4.4: stored platformRoutes and the global subsMode /
  // defaultSubLang settings are no longer read. Routing is the app's
  // own decision (src/routes.js defaults) and subtitle choices live
  // in the download preview only. The thumbnail DOES have a global
  // default again (r7c, #1: 'downloadThumb', off unless turned on) -
  // it is only the starting point for the per-content checkbox.
  // Stored values are left in place, unused.
  // v4.1 migration: the global account triple (accountMode /
  // accountBrowser / cookiesFile) and the v3.0 cookiesBrowser key are
  // no longer read - account access is per platform only, and a
  // stored 'inherit' platform entry resolves to 'off' in
  // src/accounts.js. The stored values are left in place, unused.
  downloadsDir = await K.getDownloads().catch(() => '');
  applyTheme();
  applyStrings();
  // The settings-reset reload lands here (v5.0.4): confirm the
  // reset in words, once, now that the fresh defaults are live.
  try {
    if (sessionStorage.getItem('kt-reset-done')) {
      sessionStorage.removeItem('kt-reset-done');
      toast(T.settingsResetDone);
    }
  } catch (_) { /* ignore */ }
  loadSiteIconsOnce();
  await loadSettingsIntoForm();
  loadVersions();
  // restore queue + history
  const savedQ = await K.settingGet('queueV3').catch(() => null);
  if (Array.isArray(savedQ)) {
    // Round 25, Q25-2: one corrupt entry used to throw inside this
    // loop (a null, a string, a row with no id) and kill the whole
    // boot - history never loaded and the boot pump never ran.
    // Q.sanitizeRestoredQueue (src/queue.js) validates each row
    // and drops the bad ones; a row that passes validation but
    // still fails to render is dropped on its own too, so no single
    // row can strand the rest of the queue, the history, or the pump.
    const restored = Q.sanitizeRestoredQueue(savedQ, insertSeq);
    insertSeq = restored.insertSeq;
    let skippedQ = restored.skipped;
    for (const j of restored.jobs) {
      try {
        // 6.2.28: rows saved before Dailymotion/Bilibili/TED/
        // Archive.org had provider entries carry platform 'web';
        // re-stamp from the URL so their tag reads the real site.
        if (!j.platform || j.platform === 'web') {
          const detected = P.detect(j.originUrl || j.url || '');
          if (detected && detected !== 'web') j.platform = detected;
        }
        jobs.set(j.id, j);
        renderQueueItem(j);
      } catch (_) { jobs.delete(j.id); skippedQ++; }
    }
    if (skippedQ) console.warn('[boot] skipped ' + skippedQ + ' corrupt queueV3 entr' + (skippedQ === 1 ? 'y' : 'ies'));
    reorderQueueDom();
  }
  // History lives in its own store since v4.5 (src/history.js):
  // it must survive settings resets and can no longer be lost to a
  // whole-file settings rewrite. The store migrates any legacy
  // historyV3 array out of settings.json on first read.
  const savedH = await K.historyGet().catch(() => null);
  if (Array.isArray(savedH)) {
    for (const h of savedH) {
      if (h && (!h.platform || h.platform === 'web')) {
        const detected = P.detect(h.url || '');
        if (detected && detected !== 'web') h.platform = detected;
      }
    }
    history.push(...savedH); renderHistory();
  }
  updateQueueChrome();
  // Start whatever the restore brought back: without this, jobs persisted
  // as 'queued' sat in the queue forever after a restart - every other
  // pump() call site is an enqueue or a download event that never comes
  // for a restored job.
  // Round 19, item 1: not before the tunnel settles. The boot
  // pump used to fire while proxy was still '', so in tunnel
  // mode every restored job spawned with route '' and failed at
  // once with tunnel-unavailable - one zombie failed row per
  // launch. When the tunnel comes up, the tunnel-status
  // handler pumps on its own; the bounded fallback pumps
  // anyway, so a tunnel that never settles cannot strand the
  // queue - those jobs then fail honestly, with retry buttons.
  if (R.shouldHoldBootPump(cfg.connMode, proxy, net.state, [...jobs.values()].some((j) => j.status === 'queued'))) {
    setTimeout(() => pump(), R.BOOT_PUMP_TUNNEL_WAIT_MS);
  } else {
    pump();
  }
  // The app always starts on Home (the v4.2 start-page choice was
  // removed with the rest of personalization in v4.5).
  go('home');
  // Loading-window handover (v6.1.3): the main window stays hidden
  // behind the splash until this boot finishes - first paint alone
  // is an empty shell, not a ready app.
  try { if (K.rendererReady) K.rendererReady(); } catch (_) { /* the safety timeout shows the window instead */ }
  // Hang watchdog heartbeat (6.2.0): ping the main process
  // every 2 s so a frozen renderer leaves a timed trace.
  if (K.hangPing) {
    // 6.2.26: carry document visibility - an occluded window's
    // timers are throttled to ~once a minute and the watchdog
    // must not log that expected quiet as a renderer freeze.
    const ping = () => {
      try { K.hangPing({ hidden: !!document.hidden }); } catch (_) { /* ignore */ }
    };
    setInterval(ping, 2000);
    document.addEventListener('visibilitychange', ping);
    ping();
  }
})().catch((e) => {
  // A boot that throws must still release the splash: the window
  // shows (possibly half-built) instead of hanging on loading.
  console.error('[boot]', e);
  try { if (K.rendererReady) K.rendererReady(); } catch (_) { /* ignore */ }
});

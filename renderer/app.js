'use strict';
/**
 * KamanTube v4 - renderer.
 * Pages: home, platform, site, detail, queue, history, library,
 * settings, about (v4.2: the Diagnostics page and the topbar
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
const SCH = window.KamanSchedule;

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
  theme: 'system', defaultQuality: 'best', concurrency: 2, rateLimitKb: 0,
  subsMode: 'separate', thumbMode: 'separate', defaultSubLang: '',
  platformAccounts: {}, platformRoutes: {}, clipboardWatch: false,
  retryFailed: 0, scheduleEnabled: false, scheduleTime: '', scheduleArmedFor: 0,
  // Personalization (v4.2): accent preset name, interface density,
  // start page, list thumbnail size, Home section visibility.
  accent: 'brass', density: 'comfortable', startPage: 'home', thumbSize: 'medium',
  homeShowPlatforms: true, homeShowSites: true,
};
let RTL = true;
const PLATFORM_COLORS = { youtube: '#e62117', pinterest: '#c8232c', instagram: '#b83a7d', tiktok: '#3aa6a0', x: '#888', play: '#00a0ff', web: '#c8871a' };
const NAV_KEYS = { home: 'navHome', detail: 'detailTitle', platform: 'navPlatforms', site: 'supportedSites', queue: 'navQueue', history: 'navHistory', library: 'navLibrary', settings: 'navSettings', about: 'navAbout' };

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
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function toast(msg, isErr) {
  const box = qs('#toasts');
  const el = document.createElement('div');
  el.className = 'toast' + (isErr ? ' err' : '');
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
  qs('#page-title').textContent = T[NAV_KEYS[page]] || '';
  qs('#home-url').placeholder = T.homeInputPh || '';
  qs('#search-input').placeholder = T.searchPlaceholder || '';
  qs('#lib-search').placeholder = T.librarySearchPlaceholder || '';
  const pfUrl = qs('#pf-url'); if (pfUrl) pfUrl.placeholder = T.pastePlaceholder || '';
  const langSel = qs('#lang-select'); if (langSel) langSel.value = LANG;
  const sel = qs('#s-lang'); if (sel) sel.value = LANG;
  if (page === 'platform' && curPlatform) qs('#page-title').textContent = T[curPlatform.nameKey] || '';
  renderPopularPlatforms();
  renderQueue();
  renderHistory();
  updateOverall();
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
  if (p === 'library') loadLibrary();
  if (p === 'home') loadHomeSites();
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
  renderPfRouteState();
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
 * status: queued | downloading | merging | paused | done | failed | canceled
 * priority/seq drive start order (src/queue.js): highest priority first,
 * insertion order breaks ties; all-default priorities behave as FIFO.
 */
const jobs = new Map();
let jobSeq = 0;
let insertSeq = 0;
const history = [];

async function persistQueue() {
  const snap = [...jobs.values()]
    .filter((j) => ['queued', 'paused'].includes(j.status))
    .map((j) => ({ ...j, status: j.status === 'queued' ? 'queued' : 'paused', pct: 0, speedKb: 0, eta: '' }));
  try { await K.settingSet('queueV3', snap); } catch (_) { /* non-fatal */ }
}
async function persistHistory() {
  try { await K.settingSet('historyV3', history.slice(0, 200)); } catch (_) { /* non-fatal */ }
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
 * Connection route for one URL (v4.1): the per-platform policy in
 * cfg.platformRoutes (src/routes.js) decides between the tunnel
 * snapshot and the explicit 'direct' route. Aparat defaults to
 * 'direct' (an Iranian service - the tunnel is a detour for it).
 */
function routeArgFor(url) {
  const id = R.routeIdForUrl(url, P.detect);
  return R.routeArg(R.policyOf(cfg.platformRoutes, id), proxy);
}
function jobOptions(input) {
  const base = {
    subsMode: cfg.subsMode, thumbMode: cfg.thumbMode,
    rateLimitKb: cfg.rateLimitKb || 0,
  };
  if (!input || input.useAccount !== false) Object.assign(base, accountOpts(input && input.url) || {});
  return base;
}
/** Instant client-side mirror of the main-process site block. */
function urlBlocked(url) {
  return P.isBlocked(url);
}

function enqueue(input) {
  const url = String(input.url || '').trim();
  if (!url) return null;
  if (urlBlocked(url)) { toast(T.blockedMsg, true); return null; }
  const formatId = input.formatId || 'best';
  for (const j of jobs.values()) {
    if (j.url === url && j.formatId === formatId && ['queued', 'downloading', 'merging', 'paused'].includes(j.status)) {
      toast(T.addedToQueue); // already there - do not duplicate
      go('queue');
      return j;
    }
  }
  const job = {
    id: 'j' + Date.now().toString(36) + (++jobSeq).toString(36),
    url, title: input.title || url,
    maxHeight: input.maxHeight || 0,
    platform: input.platform || P.detect(url) || 'web',
    thumb: input.thumb || '', kind: input.kind || 'video',
    formatId, formatLabel: input.formatLabel || '',
    subLang: input.subLang || '',
    subLangs: Array.isArray(input.subLangs) ? input.subLangs : [],
    subAutoLangs: Array.isArray(input.subAutoLangs) ? input.subAutoLangs : [],
    priority: Number.isFinite(input.priority) ? input.priority : 0,
    seq: ++insertSeq,
    outDir: input.outDir || downloadsDir,
    fileName: input.fileName || '',
    headers: input.headers && typeof input.headers === 'object' ? input.headers : null,
    sha256: input.sha256 || '', sha1: input.sha1 || '',
    retryCount: 0, retryAt: 0, userCanceled: false,
    playlistId: input.playlistId || null,
    status: 'queued', pct: 0, downloadedKb: 0, totalKb: 0, speedKb: 0, eta: '', error: '',
    ...jobOptions(input),
    ...(input.subsMode ? { subsMode: input.subsMode } : {}),
    ...(input.thumbMode ? { thumbMode: input.thumbMode } : {}),
  };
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

/* ------------------------------------------- start scheduler ------
 * IDM parity (v4.1): while the one-shot scheduler is armed and its
 * target is ahead, the queue holds - jobs stay queued and the Queue
 * header shows when they will start. The time math lives in
 * src/schedule.js; this is only the wiring (arm/fire bookkeeping on
 * a slow tick, the hold check inside pump, the countdown line). */
function scheduleState() {
  return { enabled: !!cfg.scheduleEnabled, time: cfg.scheduleTime || '', armedFor: cfg.scheduleArmedFor || 0 };
}
function isScheduleHolding() {
  return SCH && SCH.isHolding(scheduleState(), Date.now());
}
function updateScheduleLine() {
  const line = qs('#queue-schedule-line');
  if (!line) return;
  const target = cfg.scheduleArmedFor || 0;
  if (!isScheduleHolding() || !target || jobs.size === 0) { line.hidden = true; return; }
  const d = new Date(target);
  const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const remain = fmtDur(Math.max(0, Math.round((target - Date.now()) / 1000)));
  line.hidden = false;
  line.textContent = (T.scheduleStartsIn || '').replace('{time}', remain ? `${hhmm} · ${remain}` : hhmm);
}
async function tickSchedule() {
  if (!SCH) return;
  const g = SCH.gate(scheduleState(), Date.now());
  if (g.action === 'arm') {
    cfg.scheduleArmedFor = g.target;
    try { await K.settingSet('scheduleArmedFor', g.target); } catch (_) { /* non-fatal */ }
  } else if (g.action === 'fire') {
    cfg.scheduleArmedFor = 0;
    try { await K.settingSet('scheduleArmedFor', 0); } catch (_) { /* non-fatal */ }
    updateScheduleLine();
    pump();
    return;
  } else if (g.action === 'idle') {
    // Scheduler off, or its time was cleared: nothing may stay
    // held. A MANUAL disarm lands here - gate never returns 'fire'
    // for a disabled schedule, so without this pump the jobs the
    // gate was holding would sit queued forever (v4.1 live bug).
    // pump() is idempotent, so the 15 s tick doing this is cheap.
    pump();
  }
  updateScheduleLine();
}
setInterval(tickSchedule, 15000);

let pumping = false;
async function pump() {
  // Scheduler hold: nothing starts until the armed time; the tick
  // fires pump() again when it is reached.
  if (isScheduleHolding()) { updateScheduleLine(); return; }
  // Re-entrancy guard + batch marking: pump() is called from enqueue,
  // tunnel-up and every terminal download event, and it awaits IPC.
  // Before v3.2 a second call could run while the first was suspended,
  // see the same jobs as still queued (they were only marked one await
  // at a time) and hand them out again - the concurrency cap leaked and
  // the queue never visibly formed. Now the whole batch is marked
  // 'downloading' synchronously before the first await.
  if (pumping) return;
  pumping = true;
  try {
    for (;;) {
      const free = Math.max(1, cfg.concurrency || 2) - activeCount();
      // Auto-retry backoff: a re-queued job waits out its pause in
      // the queue (visible, with its attempt badge) and is only
      // eligible once retryAt has passed.
      const eligible = [...jobs.values()].filter((j) => !j.retryAt || j.retryAt <= Date.now());
      const batch = Q.takeNext(eligible, free);
      if (!batch.length) break;
      for (const j of batch) {
        j.status = 'downloading';
        j.retryAt = 0;
        // Route per job (v4.1): an explicit route flip (geo-block
        // retry) pins direct; otherwise the URL's platform policy
        // decides. routePolicy is remembered so the geo-flip below
        // never overrides a platform pinned to the tunnel.
        j.routePolicy = R.policyOf(cfg.platformRoutes, R.routeIdForUrl(j.url, P.detect));
        j.route = j.forceDirect ? 'direct' : routeArgFor(j.url);
        j.usedProxy = j.route && j.route !== 'direct' ? j.route : '';
        paintJob(j);
      }
      for (const j of batch) {
        try {
          await K.download({
            id: j.id, url: j.url, title: j.title, kind: j.kind,
            maxHeight: j.maxHeight || undefined,
            formatId: j.formatId === 'best' ? 'best' : j.formatId,
            subLang: j.subLang || undefined,
            subLangs: j.subLangs && j.subLangs.length ? j.subLangs : undefined,
            subAutoLangs: j.subAutoLangs && j.subAutoLangs.length ? j.subAutoLangs : undefined,
            subsMode: j.subsMode, thumbMode: j.thumbMode,
            rateLimitKb: j.rateLimitKb || 0,
            cookiesBrowser: j.cookiesBrowser || undefined,
            cookiesFile: j.cookiesFile || undefined,
            outDir: j.outDir || downloadsDir,
            fileName: j.fileName || undefined,
            headers: j.headers || undefined,
            sha256: j.sha256 || undefined,
            sha1: j.sha1 || undefined,
          }, j.route);
        } catch (e) {
          j.status = 'failed';
          j.error = String(e && e.message || e).slice(0, 240);
          paintJob(j);
          pushHistory(j);
        }
      }
    }
  } finally {
    pumping = false;
  }
  updateQueueChrome();
}

function pushHistory(j) {
  history.unshift({
    title: j.title, url: j.url, platform: j.platform, thumb: j.thumb,
    status: j.status, when: Date.now(), outDir: j.fileDir || j.outDir || downloadsDir,
  });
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
  if (/integrity check failed/i.test(em)) {
    return T.playIntegrity || em.slice(0, 240);
  }
  if (j && j.platform === 'play'
    && /aria2c exited|curl download failed|curl: \(|HTTP 403|HTTP 404|errorCode=22|status=403|timed out|ECONN|ENOTFOUND|EAI_AGAIN|socket hang up/i.test(em)) {
    return T.playRouteHint || em.slice(0, 240);
  }
  if (/blocked-by-user-list/.test(em)) return T.blockedMsg || em;
  if (/Sign in to confirm|not a bot/i.test(em)) return T.botCheckHint || em.slice(0, 240);
  if (/login required|sign in|cookies/i.test(em) && !j.cookiesBrowser && !j.cookiesFile) {
    return T.loginNeededHint || em.slice(0, 240);
  }
  return em.slice(0, 240);
}

K.onYtEvent((e) => {
  const j = jobs.get(e.id);
  if (!j) return;
  if (e.type === 'progress') {
    // The engine already aggregates across the job's files; clamp here
    // too so a late event from a previous attempt can never move the
    // bar backwards. Explicit resets (resume, route flip) set pct = 0
    // in their own branches, not through progress events.
    j.pct = Math.max(j.pct || 0, e.pct || 0);
    j.downloadedKb = Math.max(j.downloadedKb || 0, e.downloaded || 0); j.totalKb = e.total || j.totalKb || 0;
    j.speedKb = e.speed || 0; j.eta = e.eta || '';
    paintJobProgress(j);
    updateOverall();
    return;
  }
  if (e.type === 'merging') { j.status = 'merging'; paintJob(j); return; }
  if (e.type === 'warning') { toast(T.subFailed || e.message || '', false); return; }
  if (e.type === 'done') {
    j.status = 'done'; j.pct = 100;
    if (e.dir) j.fileDir = e.dir; // the video's own folder (v3.2)
    paintJob(j); pushHistory(j); toast(T.downloadDone);
    persistQueue(); pump(); updateOverall();
    return;
  }
  if (e.type === 'canceled') {
    if (j.status !== 'paused') { j.status = 'canceled'; paintJob(j); }
    persistQueue(); pump(); updateOverall();
    return;
  }
  if (e.type === 'error') {
    if (j.status === 'paused') return;
    // Per-site route flip: the tunnel exit is geo-blocked by some sites
    // (TikTok answers HTTP 451). Retry the job once on the direct route.
    // A platform the user pinned to the tunnel never flips (v4.1).
    if (!j.routeFlipped && j.usedProxy && j.routePolicy !== 'tunnel' && /451|Unavailable For Legal|not available in your (country|region)|geo/i.test(String(e.message || ''))) {
      j.routeFlipped = true;
      j.forceDirect = true;
      j.status = 'queued'; j.pct = 0; j.error = '';
      paintJob(j); persistQueue(); pump(); updateOverall();
      return;
    }
    // Auto-retry (IDM parity, v4.1): a failed job re-queues itself
    // up to the user's retry count, after a growing pause. The row
    // shows the attempt number while it waits and runs. A job the
    // user cancelled never reaches here as 'downloading', and
    // retryPlan refuses cancelled jobs outright.
    const plan = Q.retryPlan(j, cfg.retryFailed);
    if (plan.retry && (j.status === 'downloading' || j.status === 'merging')) {
      j.retryCount = plan.attempt;
      j.status = 'queued'; j.pct = 0; j.downloadedKb = 0; j.error = '';
      j.retryAt = Date.now() + plan.delayMs;
      paintJob(j); persistQueue(); updateOverall();
      setTimeout(() => { if (jobs.get(j.id) === j && j.status === 'queued') pump(); }, plan.delayMs + 250);
      return;
    }
    j.status = 'failed';
    j.error = terminalErrorText(j, String(e.message || ''));
    paintJob(j); pushHistory(j); toast(T.downloadFailed, true);
    persistQueue(); pump(); updateOverall();
  }
});

/* ---- queue DOM: build once per job, then targeted updates only ------ */
function statusText(j) {
  return {
    queued: T.statusQueued, downloading: T.statusDownloading, merging: T.statusMerging,
    paused: T.statusPaused, done: T.statusDone, failed: T.statusFailed, canceled: T.statusCanceled,
  }[j.status] || j.status;
}
function jobEl(j) { return qs(`[data-job-id="${j.id}"]`); }

function renderQueueItem(j) {
  const list = qs('#queue-list');
  const el = document.createElement('div');
  el.className = 'row-item';
  el.dataset.jobId = j.id;
  el.innerHTML = `
    ${j.thumb ? `<img class="row-thumb thumb-img thumb-pending" src="${esc(j.thumb)}" alt="" loading="lazy">` : ''}
    <div class="row-main">
      <div class="row-title bidi" dir="auto" title="${esc(j.title)}">${esc(j.title)}</div>
      <div class="row-meta">
        <span class="kind-badge">${esc(T[P.getProvider(j.platform).nameKey] || j.platform)}</span>
        <span class="status" data-f="status"></span>
        <span class="mono" data-f="pct"></span>
        <span data-f="sizes"></span>
        <span data-f="speed"></span>
        <span data-f="eta"></span>
      </div>
      <div class="bar"><div class="bar-fill" data-f="fill"></div></div>
      <div class="row-meta" data-f="err" style="color:var(--err)"></div>
    </div>
    <div class="row-actions" data-f="actions"></div>`;
  list.appendChild(el);
  paintJob(j);
}

function paintJob(j) {
  const el = jobEl(j);
  if (!el) { renderQueueItem(j); return; }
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
  st.textContent = stText;
  st.className = 'status ' + j.status;
  qs('[data-f="err"]', el).textContent = j.status === 'failed' && j.error ? j.error : '';
  const act = qs('[data-f="actions"]', el);
  act.innerHTML = '';
  const mk = (ico, fn, title) => {
    const b = document.createElement('button');
    b.className = 'icon-btn'; b.innerHTML = icon(ico); if (title) b.title = title;
    b.addEventListener('click', fn);
    act.appendChild(b);
  };
  if (j.status === 'downloading' || j.status === 'merging') mk('pause', () => pauseJob(j), T.pause);
  if (j.status === 'paused' || j.status === 'failed' || j.status === 'canceled') mk('play', () => resumeJob(j), j.status === 'failed' ? T.retry : T.resume);
  if (j.status === 'queued') {
    mk('up', () => bumpPriority(j, 1), T.priorityUp);
    mk('down', () => bumpPriority(j, -1), T.priorityDown);
  }
  if (['queued', 'downloading', 'merging', 'paused'].includes(j.status)) mk('x', () => cancelJob(j), T.cancel);
  mk('folder', () => K.openFolder(j.fileDir || j.outDir || downloadsDir), T.openFolder);
  if (['done', 'failed', 'canceled'].includes(j.status)) mk('trash', () => removeJob(j), T.remove);
  paintJobProgress(j);
}

function paintJobProgress(j) {
  const el = jobEl(j);
  if (!el) return;
  qs('[data-f="fill"]', el).style.width = (j.pct || 0) + '%';
  qs('[data-f="pct"]', el).textContent = j.status === 'downloading' || j.status === 'merging' ? Math.floor(j.pct || 0) + '%' : '';
  qs('[data-f="sizes"]', el).textContent = j.totalKb ? `${fmtBytes(j.downloadedKb)} / ${fmtBytes(j.totalKb)}` : '';
  qs('[data-f="speed"]', el).textContent = j.speedKb ? `${fmtBytes(j.speedKb)}/s` : '';
  qs('[data-f="eta"]', el).textContent = j.eta ? `${T.eta}: ${j.eta}` : '';
}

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
  persistQueue();
}

async function pauseJob(j) {
  j.status = 'paused'; // set BEFORE cancel so the canceled event keeps it paused
  paintJob(j);
  await K.cancel(j.id);
  persistQueue(); pump(); updateOverall();
}
async function resumeJob(j) {
  j.status = 'queued'; j.error = ''; j.pct = 0; j.downloadedKb = 0;
  j.retryCount = 0; j.retryAt = 0; j.userCanceled = false;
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
  updateScheduleLine();
  updateOverall();
}
function updateOverall() {
  const act = [...jobs.values()].filter((j) => ['downloading', 'merging', 'queued', 'done'].includes(j.status));
  const wrap = qs('#queue-overall');
  if (!act.length) { wrap.hidden = true; return; }
  wrap.hidden = false;
  const pct = act.reduce((a, j) => a + (j.status === 'done' ? 100 : j.pct || 0), 0) / act.length;
  qs('#queue-overall-fill').style.width = pct + '%';
  qs('#queue-overall-pct').textContent = Math.floor(pct) + '%';
}
qs('#queue-pause-all').addEventListener('click', async () => {
  for (const j of [...jobs.values()]) {
    if (j.status === 'downloading' || j.status === 'merging') await pauseJob(j);
    else if (j.status === 'queued') { j.status = 'paused'; paintJob(j); }
  }
  persistQueue(); updateQueueChrome(); updateOverall();
});
qs('#queue-resume-all').addEventListener('click', async () => {
  for (const j of [...jobs.values()]) {
    if (j.status === 'paused') await resumeJob(j);
  }
});
qs('#queue-clear').addEventListener('click', () => {
  for (const j of [...jobs.values()]) {
    if (['done', 'failed', 'canceled'].includes(j.status)) {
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
      <div class="row-title bidi" dir="auto" title="${esc(h.title)}">${esc(h.title)}</div>
      <div class="row-meta">
        <span class="kind-badge">${esc(T[P.getProvider(h.platform || 'web').nameKey] || '')}</span>
        <span class="status ${h.status === 'done' ? 'done' : 'failed'}">${h.status === 'done' ? (T.statusDone || '') : (T.statusFailed || '')}</span>
        <span>${esc(new Date(h.when).toLocaleString(LANG === 'fa' ? 'fa-IR' : LANG))}</span>
      </div>
    </div>
    <div class="row-actions"></div>`;
  const act = qs('.row-actions', el);
  const b = document.createElement('button');
  b.className = 'icon-btn'; b.innerHTML = icon('folder'); b.title = T.openFolder || '';
  b.addEventListener('click', () => K.openFolder(h.outDir || downloadsDir));
  act.appendChild(b);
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
qs('#home-history-btn').addEventListener('click', () => go('history'));

/* ------------------------------------------------------- preview ------ */
/**
 * Renders fetched media info into `mount`.
 * info.type 'video'    -> quality picker + subtitle & placement options
 * info.type 'playlist' -> entry checklist with per-item progress via queue
 */
function mountPreview(mount, info, sourceUrl) {
  mount.innerHTML = '';
  if (!info) return; // the caller surfaces the failure; never deref null
  if (info.type === 'playlist') { mountPlaylist(mount, info, sourceUrl); return; }
  if (info.type === 'image') { mountImage(mount, info, sourceUrl); return; }
  if (info.type === 'play') { mountPlay(mount, info, sourceUrl); return; }
  if (info.type === 'ig') { mountIg(mount, info, sourceUrl); return; }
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
  const subOpts = '<option value="">' + esc(T.subtitleNone) + '</option>'
    + subGroup(info.subtitles, T.subtitles)
    + subGroup(info.autoSubtitles, T.subAuto);
  wrap.innerHTML = `
    <div class="preview-media">${info.thumb ? `<img src="${esc(info.thumb)}" alt="">` : ''}</div>
    <div class="preview-main">
      <h3 class="preview-title bidi" dir="auto">${esc(info.title)}</h3>
      <div class="preview-meta">
        <span class="kind-badge">${esc(T[P.getProvider(platform).nameKey] || platform)}</span>
        ${info.uploader ? `<span>${esc(T.channel)}: ${esc(info.uploader)}</span>` : ''}
        ${info.duration ? `<span>${esc(T.duration)}: ${fmtDur(info.duration)}</span>` : ''}
        ${info.views ? `<span>${esc(T.views)}: ${fmtViews(info.views)}</span>` : ''}
      </div>
      ${platform === 'web' ? `<div class="status-line warn-line">${esc(T.genericWarn)}</div>` : ''}
      ${info.streamMatch ? `<div class="status-line warn-line">${esc(T.streamMatchNote)}</div>` : ''}
      <div class="opt-label">${esc(T.quality)}</div>
      <div class="q-list" data-role="qualities"></div>
      <div class="opt-row">
        <label class="opt-field"><span>${esc(T.subtitles)}</span>
          <select data-role="sublang">${subOpts}</select></label>
        <label class="opt-field"><span>${esc(T.subsMode)}</span>
          <select data-role="subsmode">
            <option value="separate">${esc(T.modeSeparate)}</option>
            <option value="disabled">${esc(T.modeDisabled)}</option>
          </select></label>
        <label class="opt-field"><span>${esc(T.thumbMode)}</span>
          <select data-role="thumbmode">
            <option value="separate">${esc(T.modeSeparate)}</option>
            <option value="disabled">${esc(T.modeDisabled)}</option>
          </select></label>
        ${accountOpts(sourceUrl) ? `<label class="opt-field"><span>${esc(T.sessUse)}</span>
          <select data-role="sessuse">
            <option value="on">${esc(T.sessInherit)}</option>
            <option value="off">${esc(T.sessOff)}</option>
          </select></label>` : ''}
      </div>
      <div class="preview-actions">
        <button class="btn btn-primary" data-role="download">${icon('dl')}<span>${esc(T.download)}</span></button>
        <button class="btn" data-role="audio">${esc(T.audioOnly)}</button>
        ${info.directMap ? '' : `<button class="btn" data-role="copyurl">${esc(T.copyStreamUrl || '')}</button>`}
      </div>
    </div>`;
  mount.appendChild(wrap);

  // quality options: best + audio are always real; heights come from the extractor
  const qList = qs('[data-role="qualities"]', wrap);
  const quals = (info.qualities || []).slice();
  // "Best" names the actual top height (owner's request): a bare
  // "Best quality" hides what will really be downloaded.
  const topHeight = quals.reduce((m, q) => Math.max(m, q.height || 0), 0);
  const bestLabel = topHeight ? `${T.qualityBest} (${topHeight}p)` : T.qualityBest;
  let chosen = { formatId: 'best', label: bestLabel };
  const mkQ = (formatId, label, size, estimated) => {
    const b = document.createElement('button');
    b.className = 'q-opt' + (formatId === chosen.formatId ? ' selected' : '');
    // Sizes the extractor only estimated (bitrate x duration, no
    // real filesize reported) carry a '~', like other download tools.
    b.innerHTML = `${esc(label)}${size ? `<small>${estimated ? '~' : ''}${esc(fmtBytes(size / 1024))}</small>` : ''}`;
    b.addEventListener('click', () => {
      chosen = { formatId, label };
      qsAll('.q-opt', qList).forEach((x) => x.classList.remove('selected'));
      b.classList.add('selected');
    });
    qList.appendChild(b);
  };
  mkQ('best', bestLabel, 0);
  if (cfg.defaultQuality !== 'best') {
    const want = Number(cfg.defaultQuality);
    const near = quals.filter((q) => q.height <= want).sort((a, b) => b.height - a.height)[0] || quals[0];
    if (near) chosen = { formatId: near.formatId, label: near.height + 'p' };
  }
  for (const q of quals) mkQ(q.formatId, q.height + 'p' + (q.fps > 30 ? ' ' + q.fps : '') + (q.hdr ? ' HDR' : ''), q.size, q.sizeEstimated);
  qsAll('.q-opt', qList).forEach((x) => x.classList.toggle('selected', x.textContent.startsWith(chosen.label)));

  qs('[data-role="subsmode"]', wrap).value = cfg.subsMode;
  qs('[data-role="thumbmode"]', wrap).value = cfg.thumbMode;
  const subSel = qs('[data-role="sublang"]', wrap);
  if (cfg.defaultSubLang) {
    const has = [...subSel.options].some((o) => o.value === cfg.defaultSubLang);
    if (has) subSel.value = cfg.defaultSubLang;
  }
  const sessSel = qs('[data-role="sessuse"]', wrap);
  const base = () => ({
    url: info.url || sourceUrl, title: info.title, platform,
    thumb: info.thumb, subLang: subSel.value || '',
    ...(info.directMap ? { directMap: info.directMap } : {}),
    subLangs: (info.subtitles || []).map((s) => s.lang),
    subAutoLangs: (info.autoSubtitles || []).map((s) => s.lang),
    subsMode: qs('[data-role="subsmode"]', wrap).value,
    thumbMode: qs('[data-role="thumbmode"]', wrap).value,
    useAccount: sessSel ? sessSel.value !== 'off' : undefined,
  });
  qs('[data-role="download"]', wrap).addEventListener('click', () => {
    enqueue({ ...base(), kind: 'video', formatId: chosen.formatId, formatLabel: chosen.label });
    toast(T.addedToQueue);
    go('queue');
  });
  qs('[data-role="audio"]', wrap).addEventListener('click', () => {
    enqueue({ ...base(), kind: 'audio', formatId: 'audio', formatLabel: T.audioOnly });
    toast(T.addedToQueue);
    go('queue');
  });
  // Copy direct link (v4.1): resolves the signed stream URL of the
  // currently chosen format through the engine (-g equivalent). The
  // URL is signed and expires - the toast says so. Not offered for
  // resolver-mapped media (Aparat), whose stream URL the engine
  // already holds and yt-dlp cannot re-probe.
  const copyBtn = qs('[data-role="copyurl"]', wrap);
  if (copyBtn) copyBtn.addEventListener('click', async () => {
    copyBtn.disabled = true;
    try {
      const link = await K.getStreamUrl(sourceUrl, routeArgFor(sourceUrl), accountOpts(sourceUrl), chosen.formatId);
      await navigator.clipboard.writeText(link);
      toast(T.streamUrlCopied || '');
    } catch (_) {
      toast(T.streamUrlFailed || '');
    } finally {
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
    <div class="preview-main">
      <h3 class="preview-title bidi" dir="auto">${esc(name)}</h3>
      <div class="preview-meta"><span class="kind-badge">${esc(T.typeFile || '')}</span></div>
      <p class="page-sub">${esc(T.fileDownloadNote || '')}</p>
      <div class="preview-actions">
        <button class="btn btn-primary" data-role="download">${icon('dl')}<span>${esc(T.download)}</span></button>
      </div>
    </div>`;
  mount.appendChild(wrap);
  qs('[data-role="download"]', wrap).addEventListener('click', () => {
    enqueue({ url, title: name, platform: 'web', kind: 'file', formatId: 'file', formatLabel: T.typeFile || '' });
    toast(T.addedToQueue);
    go('queue');
  });
}

function mountImage(mount, info, sourceUrl) {
  const platform = P.detect(sourceUrl) || 'web';
  const wrap = document.createElement('div');
  wrap.className = 'preview card';
  const dims = info.image && info.image.width ? `${info.image.width}×${info.image.height}` : '';
  wrap.innerHTML = `
    <div class="preview-media">${info.thumb ? `<img src="${esc(info.thumb)}" alt="">` : ''}</div>
    <div class="preview-main">
      <h3 class="preview-title bidi" dir="auto">${esc(info.title)}</h3>
      <div class="preview-meta">
        <span class="kind-badge">${esc(T[P.getProvider(platform).nameKey] || platform)}</span>
        <span class="kind-badge">${esc(T.typeImage)}</span>
        ${dims ? `<span class="mono">${dims}</span>` : ''}
        ${info.image && info.image.size ? `<span>${esc(T.size)}: ${esc(fmtBytes(info.image.size / 1024))}</span>` : ''}
      </div>
      <div class="preview-actions">
        <button class="btn btn-primary" data-role="download">${icon('dl')}<span>${esc(T.imgDownload)}</span></button>
      </div>
    </div>`;
  mount.appendChild(wrap);
  qs('[data-role="download"]', wrap).addEventListener('click', () => {
    enqueue({
      url: info.url || sourceUrl, title: info.title, platform, thumb: info.thumb,
      kind: 'image', formatId: info.image ? info.image.formatId : 'best', formatLabel: T.typeImage,
    });
    toast(T.addedToQueue);
    go('queue');
  });
}

function mountPlaylist(mount, info, sourceUrl) {
  const platform = P.detect(sourceUrl) || 'web';
  const pid = 'pl' + Date.now().toString(36);
  const wrap = document.createElement('div');
  const firstThumb = (info.entries && info.entries[0] && info.entries[0].thumb) || '';
  wrap.innerHTML = `
    <div class="pl-head card">
      ${firstThumb ? `<img src="${esc(firstThumb)}" alt="">` : ''}
      <div>
        <div class="pl-head-title bidi" dir="auto">${esc(info.title || T.playlistBadge)}</div>
        <div class="preview-meta"><span class="kind-badge">${esc(T[P.getProvider(platform).nameKey] || platform)}</span>
        <span>${(info.entries || []).length} ${esc(T.items)}</span></div>
      </div>
    </div>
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
      <span class="grow"></span>
      <button class="btn btn-primary" data-role="go">${esc(T.downloadSelected)}</button>
    </div>
    <div class="list" data-role="entries"></div>`;
  mount.appendChild(wrap);
  const list = qs('[data-role="entries"]', wrap);
  for (const e of info.entries || []) {
    const row = document.createElement('label');
    row.className = 'row-item check-line';
    row.innerHTML = `
      <input type="checkbox" checked data-url="${esc(e.url)}" data-title="${esc(e.title)}" data-thumb="${esc(e.thumb || '')}">
      ${e.thumb ? `<img class="row-thumb thumb-img thumb-pending" src="${esc(e.thumb)}" alt="" loading="lazy">` : ''}
      <span class="row-main">
        <span class="row-title bidi" dir="auto">${esc(e.title)}</span>
        <span class="row-meta">${e.uploader ? `<span>${esc(e.uploader)}</span>` : ''}${e.duration ? `<span>${fmtDur(e.duration)}</span>` : ''}</span>
      </span>`;
    list.appendChild(row);
  }
  const boxes = () => qsAll('input[type="checkbox"]', list);
  qs('[data-role="all"]', wrap).addEventListener('click', () => boxes().forEach((b) => { b.checked = true; }));
  qs('[data-role="none"]', wrap).addEventListener('click', () => boxes().forEach((b) => { b.checked = false; }));
  qs('[data-role="go"]', wrap).addEventListener('click', () => {
    const mh = parseInt(qs('[data-role="quality"]', wrap).value, 10) || 0;
    let n = 0;
    for (const b of boxes()) {
      if (!b.checked) continue;
      enqueue({
        url: b.dataset.url, title: b.dataset.title, thumb: b.dataset.thumb,
        platform, kind: 'video', formatId: 'best', playlistId: pid,
        maxHeight: mh, formatLabel: mh ? `${mh}p` : T.qualityBest,
      });
      n++;
    }
    if (n) { toast(T.addedToQueue); go('queue'); }
  });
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
    <div class="preview-main">
      <h3 class="preview-title bidi" dir="auto">${esc(info.title || info.pkg)}</h3>
      <div class="preview-meta">
        <span class="kind-badge">${esc(T.playBadge || '')}</span>
        <span class="mono" dir="ltr">${esc(info.pkg)}</span>
        ${info.versionString ? `<span dir="ltr">${esc(info.versionString)}</span>` : ''}
        ${info.totalSize ? `<span>${esc(fmtBytes(info.totalSize / 1024))}</span>` : ''}
        ${multi ? `<span>${files.length} ${esc(T.playParts || '')}</span>` : ''}
      </div>
      ${info.developer ? `<div class="preview-meta"><span class="bidi" dir="auto">${esc(info.developer)}</span></div>` : ''}
      ${info.icon ? `<img class="play-icon" src="${esc(info.icon)}" alt="">` : ''}
      <p class="page-sub">${esc(T.playApkNote || '')}</p>
      ${multi ? `<p class="page-sub">${esc(T.playPartsNote || '')}</p>` : ''}
      <div class="preview-actions">
        <button class="btn btn-primary" data-role="download">${icon('dl')}<span>${esc(T.downloadApk || '')}</span></button>
      </div>
    </div>`;
  mount.appendChild(wrap);
  qs('[data-role="download"]', wrap).addEventListener('click', () => {
    const folder = multi
      ? downloadsDir.replace(/[\\/]+$/, '') + '\\'
        + (FL.sanitizeFileName(`${info.title || info.pkg} [${info.pkg}]`) || info.pkg)
      : '';
    let n = 0;
    for (const f of files) {
      enqueue({
        url: f.url, title: info.title || info.pkg, platform: 'play',
        kind: 'file', formatId: 'file',
        formatLabel: f.kind === 'obb' ? 'OBB' : 'APK',
        fileName: f.name, thumb: info.icon || '',
        ...(folder ? { outDir: folder } : {}),
        headers: f.headers || null,
        sha256: f.sha256 || '', sha1: f.sha1 || '',
      });
      n++;
    }
    if (n) { toast(T.addedToQueue); go('queue'); }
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
    <div class="pl-head card">
      ${info.thumb ? `<img src="${esc(info.thumb)}" alt="">` : ''}
      <div>
        <div class="pl-head-title bidi" dir="auto">${esc(info.title || info.uploader || 'Instagram')}</div>
        <div class="preview-meta"><span class="kind-badge">${esc(T[P.getProvider('instagram').nameKey] || 'Instagram')}</span>
        <span>${(info.items || []).length} ${esc(T.items)}</span></div>
      </div>
    </div>
    <div class="pl-toolbar">
      <button class="btn btn-small" data-role="all">${esc(T.selectAll)}</button>
      <button class="btn btn-small" data-role="none">${esc(T.deselectAll)}</button>
      <span class="grow"></span>
      <button class="btn btn-primary" data-role="go">${esc(T.downloadSelected)}</button>
    </div>
    <div class="list" data-role="entries"></div>`;
  mount.appendChild(wrap);
  const list = qs('[data-role="entries"]', wrap);
  (info.items || []).forEach((item, i) => {
    const row = document.createElement('label');
    row.className = 'row-item check-line';
    const dims = item.width ? `${item.width}×${item.height}` : '';
    const kindLabel = item.kind === 'video' ? T.typeVideo : T.typeImage;
    row.innerHTML = `
      <input type="checkbox" checked data-i="${i}">
      ${item.thumb ? `<img class="row-thumb thumb-img thumb-pending" src="${esc(item.thumb)}" alt="" loading="lazy">` : ''}
      <span class="row-main">
        <span class="row-title bidi" dir="auto">${esc(info.uploader || 'instagram')} · ${i + 1}</span>
        <span class="row-meta"><span>${esc(kindLabel || '')}</span>${dims ? `<span class="mono">${dims}</span>` : ''}</span>
      </span>`;
    list.appendChild(row);
  });
  const boxes = () => qsAll('input[type="checkbox"]', list);
  qs('[data-role="all"]', wrap).addEventListener('click', () => boxes().forEach((b) => { b.checked = true; }));
  qs('[data-role="none"]', wrap).addEventListener('click', () => boxes().forEach((b) => { b.checked = false; }));
  qs('[data-role="go"]', wrap).addEventListener('click', () => {
    const folder = FL.sanitizeFileName(`${info.uploader || 'instagram'} [${info.code || info.id || 'ig'}]`) || 'instagram';
    const dir = downloadsDir.replace(/[\\/]+$/, '') + '\\' + folder;
    let n = 0;
    for (const b of boxes()) {
      if (!b.checked) continue;
      const item = info.items[Number(b.dataset.i)];
      if (!item) continue;
      const baseName = item.profilePic
        ? `${info.uploader || 'instagram'}_profile.${igItemExt(item)}`
        : `${info.uploader || 'instagram'}_${info.code || info.id}_${Number(b.dataset.i) + 1}.${igItemExt(item)}`;
      enqueue({
        url: item.url, title: info.title || baseName, platform: 'instagram',
        thumb: item.thumb || info.thumb, kind: 'file', formatId: 'file',
        formatLabel: item.kind === 'video' ? (T.typeVideo || '') : (T.typeImage || ''),
        outDir: dir, fileName: baseName,
      });
      n++;
    }
    if (n) { toast(T.addedToQueue); go('queue'); }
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
    <div class="pl-head card">
      <div>
        <div class="pl-head-title bidi" dir="auto">${esc(info.name || info.title)}</div>
        <div class="preview-meta"><span class="kind-badge">${esc(T.ghFiles || '')}</span>
        <span class="mono" dir="ltr">${esc(info.title)}</span>${info.tag ? `<span class="mono" dir="ltr">${esc(info.tag)}</span>` : ''}</div>
      </div>
    </div>
    <div class="list" data-role="assets"></div>`;
  mount.appendChild(wrap);
  const list = qs('[data-role="assets"]', wrap);
  for (const asset of info.assets || []) {
    const row = document.createElement('div');
    row.className = 'row-item';
    row.innerHTML = `
      <span class="row-main">
        <span class="row-title mono" dir="ltr">${esc(asset.name)}</span>
        <span class="row-meta"><span>${esc(fmtBytes((asset.size || 0) / 1024))}</span></span>
      </span>
      <button class="btn btn-small btn-primary" data-role="dl">${esc(T.download)}</button>`;
    list.appendChild(row);
    qs('[data-role="dl"]', row).addEventListener('click', () => {
      enqueue({
        url: asset.url, title: asset.name, platform: 'web',
        kind: 'file', formatId: 'file', formatLabel: T.typeFile || '',
        fileName: asset.name,
      });
      toast(T.addedToQueue);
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
  for (const p of P.PROVIDERS) {
    const b = document.createElement('button');
    b.className = 'pop-tile';
    b.dataset.platformId = p.id;
    b.innerHTML = `<span class="site-ico site-ico-big logo-chip"><span class="site-letters">${esc(siteLetters(p.id))}</span>${platformLogoImg(p.id)}</span><span class="pop-name">${esc(T[p.nameKey] || p.id)}</span>`;
    b.addEventListener('click', () => openPlatform(p));
    box.appendChild(b);
  }
}
function openPlatform(p) {
  curPlatform = p;
  go('platform');
  renderPfAccount(p);
  renderPfRoute(p);
  maybeShowVpnNotice(p);
  qs('#pf-search-section').hidden = p.id !== 'youtube';
  // Google Play has no account concept (v4.2): its card is hidden;
  // every other platform keeps its own account card.
  qs('#pf-account-card').hidden = p.id === 'play';
  qs('#page-title').textContent = T[p.nameKey] || p.id;
  const chips = (p.features || []).map((f) => `<span class="chip">${esc(T[f] || '')}</span>`).join('');
  // Page header (v4.2 design pass): the platform's bundled logo on a
  // light chip next to its name and note - no bare colour dot.
  qs('#pf-head').innerHTML = `
    <div class="pf-title"><span class="site-ico logo-chip"><span class="site-letters">${esc(siteLetters(p.id))}</span>${platformLogoImg(p.id)}</span>
    <div class="pf-title-text"><span class="platform-name">${esc(T[p.nameKey] || p.id)}</span>
    <p class="page-sub">${esc(T[p.noteKey] || '')}</p></div></div>
    ${chips ? `<div class="feat-chips">${chips}</div>` : ''}`;
  qs('#pf-url').value = '';
  qs('#pf-search').hidden = !(p.capabilities && p.capabilities.search);
  qs('#pf-list').hidden = !(p.capabilities && (p.capabilities.playlists || p.capabilities.collections));
  qs('#pf-status').hidden = true;
  qs('#pf-kind').hidden = true;
  qs('#pf-listing').innerHTML = '';
  qs('#pf-url').focus();
}
qs('#pf-back').addEventListener('click', () => go('home'));
function renderPfAccount(p) {
  // The primary account path on every restricted platform is the
  // in-app login (v4.2, owner's design directive: assume the user
  // can do nothing technical - and his generalization: it is not
  // an Instagram-only feature). A first visit with nothing stored
  // defaults the entry to that mode so the Login button is simply
  // there; existing entries (off / browser / file) are untouched.
  if (A.WEBLOGIN_PLATFORMS.includes(p.id) && !(cfg.platformAccounts && cfg.platformAccounts[p.id])) {
    cfg.platformAccounts[p.id] = { mode: 'weblogin', browser: 'chrome', cookiesFile: '' };
    K.settingSet('platformAccounts', cfg.platformAccounts);
  }
  syncWebLoginOption(p);
  const entry = (cfg.platformAccounts && cfg.platformAccounts[p.id]) || {};
  // modeOf normalises a stored v4.0 'inherit' to the new default 'off'.
  qs('#pf-account-mode').value = A.modeOf(cfg.platformAccounts, p.id);
  qs('#pf-account-browser').value = entry.browser || 'chrome';
  qs('#pf-cookies-path').textContent = entry.cookiesFile
    ? entry.cookiesFile.split(/[\\/]/).pop()
    : (T.accountFileNone || '');
  qs('#pf-cookies-path').title = entry.cookiesFile || '';
  renderPfAccountRows();
  renderIgLogin();
}
/** The 'weblogin' mode belongs on every restricted platform's
 *  page (Instagram, YouTube, TikTok, X, Pinterest): its option is
 *  inserted as the FIRST choice there and removed everywhere else
 *  (e.g. Google Play, whose account card is hidden anyway). */
function syncWebLoginOption(p) {
  const sel = qs('#pf-account-mode');
  const existing = sel.querySelector('option[value="weblogin"]');
  if (A.WEBLOGIN_PLATFORMS.includes(p.id) && !existing) {
    const o = document.createElement('option');
    o.value = 'weblogin';
    o.dataset.i18n = 'accountWebLogin';
    o.textContent = T.accountWebLogin || '';
    sel.insertBefore(o, sel.firstChild);
  } else if (!A.WEBLOGIN_PLATFORMS.includes(p.id) && existing) {
    existing.remove();
  }
}
function renderPfAccountRows() {
  const mode = qs('#pf-account-mode').value;
  qs('#pf-account-browser-row').hidden = mode !== 'browser';
  qs('#pf-account-file-row').hidden = mode !== 'file';
  const ig = qs('#pf-ig-login');
  if (ig) ig.hidden = !(curPlatform && curPlatform.id === 'instagram' && mode === 'weblogin');
  const wl = qs('#pf-wl-login');
  if (wl) {
    wl.hidden = !(curPlatform && curPlatform.id !== 'instagram' && mode === 'weblogin');
    if (!wl.hidden) renderWlLogin();
  }
}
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
async function savePfAccount() {
  if (!curPlatform) return;
  const prev = (cfg.platformAccounts && cfg.platformAccounts[curPlatform.id]) || {};
  cfg.platformAccounts[curPlatform.id] = {
    mode: qs('#pf-account-mode').value,
    browser: qs('#pf-account-browser').value,
    cookiesFile: prev.cookiesFile || '',
  };
  await K.settingSet('platformAccounts', cfg.platformAccounts);
}
qs('#pf-account-mode').addEventListener('change', () => { renderPfAccountRows(); savePfAccount(); });
qs('#pf-account-browser').addEventListener('change', savePfAccount);
qs('#pf-cookies-pick').addEventListener('click', async () => {
  const f = await K.pickCookiesFile();
  if (f && curPlatform) {
    cfg.platformAccounts[curPlatform.id] = {
      ...(cfg.platformAccounts[curPlatform.id] || { mode: 'file', browser: 'chrome' }),
      cookiesFile: f,
    };
    await K.settingSet('platformAccounts', cfg.platformAccounts);
    renderPfAccount(curPlatform);
  }
});
/* ------------------------------------------- platform connection ----
 * Per-platform route policy (v4.1): the select on each platform page
 * writes cfg.platformRoutes; resolution lives in src/routes.js. */
function renderPfRoute(p) {
  qs('#pf-route-mode').value = R.policyOf(cfg.platformRoutes, p.id);
  renderPfRouteState();
}
/**
 * Live route state (v4.2): the Connection card also says what route
 * this platform's traffic takes RIGHT NOW - the stored policy
 * resolved against the tunnel's live state, mirroring the main
 * process's own resolution (direct policy -> direct; tunnel policy
 * -> the tunnel, up or down; auto -> the tunnel when it is up,
 * direct otherwise). Refreshed on tunnel status events.
 */
function pfRouteStateText(p) {
  const policy = R.policyOf(cfg.platformRoutes, p.id);
  if (policy === 'direct') return T.routeStateDirect || '';
  if (policy === 'tunnel') return net.usingTunnel ? (T.routeStateTunnelUp || '') : (T.routeStateTunnelDown || '');
  return net.usingTunnel ? (T.routeStateTunnelUp || '') : (T.routeStateDirect || '');
}
function renderPfRouteState() {
  const el = qs('#pf-route-state');
  if (!el || !curPlatform || page !== 'platform') return;
  el.textContent = ((T.routeCurrent || '') + ' ' + pfRouteStateText(curPlatform)).trim();
}
async function savePfRoute() {
  if (!curPlatform) return;
  cfg.platformRoutes[curPlatform.id] = qs('#pf-route-mode').value;
  await K.settingSet('platformRoutes', cfg.platformRoutes);
  renderPfRouteState();
  maybeShowVpnNotice(curPlatform);
}
qs('#pf-route-mode').addEventListener('change', savePfRoute);

/* ------------------------------------------- VPN-on notice ----------
 * Quiet inline heads-up (v4.1): when a platform's effective route is
 * DIRECT but a system proxy/VPN is on, the user's own proxy - not the
 * app - is what would carry (and slow) the traffic. Detection runs in
 * the main process (Electron session.resolveProxy on a probe session
 * the app never reconfigures), once per platform per app session.
 * Inline only, dismissible, remembered for the session; if detection
 * is unavailable nothing is shown. */
const PLATFORM_HOME_URLS = {
  youtube: 'https://www.youtube.com/',
  pinterest: 'https://www.pinterest.com/',
  instagram: 'https://www.instagram.com/',
  tiktok: 'https://www.tiktok.com/',
  x: 'https://x.com/',
  play: 'https://play.google.com/',
};
const vpnProbeCache = new Map();
const vpnDismissed = new Set();
async function maybeShowVpnNotice(p) {
  const box = qs('#pf-vpn-notice');
  if (!box) return;
  box.hidden = true;
  if (!p || vpnDismissed.has(p.id)) return;
  if (R.policyOf(cfg.platformRoutes, p.id) !== 'direct') return;
  const url = PLATFORM_HOME_URLS[p.id];
  if (!url || !K.systemProxyFor) return;
  if (!vpnProbeCache.has(p.id)) {
    try { vpnProbeCache.set(p.id, String(await K.systemProxyFor(url) || '')); }
    catch (_) { vpnProbeCache.set(p.id, ''); }
  }
  if (curPlatform !== p || page !== 'platform') return; // user moved on
  if (/\bPROXY\b|\bSOCKS/.test(vpnProbeCache.get(p.id))) box.hidden = false;
}
qs('#pf-vpn-close').addEventListener('click', () => {
  if (curPlatform) vpnDismissed.add(curPlatform.id);
  qs('#pf-vpn-notice').hidden = true;
});

qs('#pf-fetch').addEventListener('click', () => startFetch(qs('#pf-url').value, 'detail', 'platform'));
qs('#pf-search').addEventListener('click', () => {
  // Search lives inside the YouTube page itself now (v4.1): the
  // button just takes the user down to that section.
  qs('#pf-search-section').scrollIntoView({ block: 'start' });
  qs('#search-input').focus();
});
qs('#pf-list').addEventListener('click', () => {
  loadListing(qs('#pf-url').value, qs('#pf-listing'), qs('#pf-status'), qs('#pf-kind'));
});

/* --------------------------------------------------------- sites ------
 * The home page IS the directory (owner's v3.2 call): every site the
 * engine supports - 1,700+ names read live from yt-dlp
 * --list-extractors - as a searchable grid of icon tiles. A tile opens
 * that site's own page: paste a link there, and search too where the
 * platform supports it (YouTube). */
let sitesCache = null;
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
async function loadHomeSites() {
  const grid = qs('#home-sites-grid');
  if (!grid || sitesCache) return;
  await loadSiteIcons();
  try { sitesCache = P.cleanSiteList(await K.extractors()); } catch (_) { sitesCache = []; }
  const count = qs('#home-sites-count');
  if (count) count.textContent = sitesCache.length ? sitesCache.length.toLocaleString() : '';
  renderHomeSites(homeFilterText());
}
/** Best-guess domain for a site's favicon: dotted names are domains
 *  already; bare names get .com. A wrong guess 404s and the tile keeps
 *  its letter mark - the icon is decoration, never required. */
function siteDomain(name) {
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
  const domain = siteDomain(name);
  const d = esc(domain);
  const bundled = siteIconManifest[domain];
  if (bundled) {
    return `<img class="site-favicon fav-pending" loading="lazy" alt="" data-domain="${d}" data-stage="bundled" src="assets/site-icons/${esc(bundled)}">`;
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
function renderHomeSites(filter) {
  const grid = qs('#home-sites-grid');
  if (!grid || !sitesCache) return;
  const f = String(filter || '').trim().toLowerCase();
  const names = f ? sitesCache.filter((n) => n.toLowerCase().includes(f)) : sitesCache;
  grid.innerHTML = names.slice(0, 2500).map((n) => `<button class="site-tile" data-site="${esc(n)}"><span class="site-ico" style="background:hsl(${siteHue(n)} 42% 30%)"><span class="site-letters">${esc(siteLetters(n))}</span>${faviconImg(n)}</span><span class="site-name">${esc(n)}</span></button>`).join('');
}
qs('#home-sites-grid').addEventListener('click', (e) => {
  const b = e.target.closest('[data-site]');
  if (b) openSite(b.dataset.site);
});

let curSite = null;
function openSite(name) {
  curSite = name;
  go('site');
  qs('#page-title').textContent = name;
  qs('#site-name').textContent = name;
  const ico = qs('#site-ico');
  ico.classList.remove('fav-shown');
  ico.innerHTML = `<span class="site-letters">${esc(siteLetters(name))}</span>${faviconImg(name)}`;
  ico.style.background = `hsl(${siteHue(name)} 42% 30%)`;
  qs('#site-url').value = '';
  const extra = qs('#site-extra');
  extra.innerHTML = '';
  // The five main platforms also have a rich dedicated section (search,
  // listings, capability chips) - link it from their site page.
  const majorOf = { youtube: 'youtube', pinterest: 'pinterest', instagram: 'instagram', tiktok: 'tiktok', twitter: 'x' }[name];
  if (majorOf) {
    const b = document.createElement('button');
    b.className = 'btn';
    b.textContent = T.openPlatformSection || '';
    b.addEventListener('click', () => openPlatform(P.getProvider(majorOf)));
    extra.appendChild(b);
  }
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
 * ONE input on Home (v4.1): it takes a link OR filters the sites
 * directory - the old second search box only duplicated it and
 * crowded the page. URL-looking text goes to the platform tag (and
 * Fetch/Enter as always); anything else live-filters the grid.
 * URL text never re-renders the grid, so pasting a link feels
 * instant (no filtering flicker). */
function looksLikeUrl(text) {
  const v = String(text || '').trim();
  if (!v || /\s/.test(v)) return false;
  if (/^https?:\/\//i.test(v)) return true;
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+([/?#]\S*)?$/i.test(v);
}
function extractUrls(text) {
  return FL.extractUrls(text);
}
function homeFilterText() {
  const v = qs('#home-url').value;
  return looksLikeUrl(v) ? '' : v;
}
let homeFilterTimer = null;
qs('#home-url').addEventListener('input', () => {
  const input = qs('#home-url');
  const tag = qs('#home-platform');
  const v = input.value.trim();
  if (looksLikeUrl(v)) {
    // A link: show its platform, leave the grid exactly as it is.
    clearTimeout(homeFilterTimer);
    const id = P.detect(/^https?:\/\//i.test(v) ? v : 'https://' + v);
    if (id) { tag.hidden = false; tag.textContent = T[P.getProvider(id).nameKey] || id; }
    else tag.hidden = true;
    return;
  }
  tag.hidden = true;
  clearTimeout(homeFilterTimer);
  homeFilterTimer = setTimeout(() => renderHomeSites(input.value), 120);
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
}

/**
 * Batch paste (v4.1): every link past the first is enqueued with
 * the default format settings, through the same info pipeline the
 * detail page uses. A link whose info fails becomes a failed queue
 * row carrying its error - never a silent drop. Card types
 * (Play/Instagram/GitHub) need a human pick, so they surface as a
 * row pointing at the detail page instead of a wrong guess.
 * Returns how many jobs were added.
 */
async function enqueueBatch(urls) {
  let added = 0;
  for (const url of urls) {
    try {
      if (urlBlocked(url)) { enqueueFailedRow(url, T.blockedMsg || ''); continue; }
      if (FL.classifyFileUrl(url)) {
        enqueue({ url, title: FL.fileNameFromUrl(url), platform: 'web', kind: 'file', formatId: 'file', formatLabel: T.typeFile || '' });
        added++;
        continue;
      }
      const info = await K.info(url, routeArgFor(url), accountOpts(url));
      const platform = P.detect(url) || 'web';
      if (info && info.type === 'video') {
        enqueue({
          url, title: info.title, platform, thumb: info.thumb, kind: 'video',
          formatId: 'best', formatLabel: T.qualityBest,
          maxHeight: /^\d+$/.test(String(cfg.defaultQuality)) ? Number(cfg.defaultQuality) : 0,
          ...(info.directMap ? { directMap: info.directMap } : {}),
        });
        added++;
      } else if (info && info.type === 'image') {
        enqueue({
          url, title: info.title, platform, thumb: info.thumb, kind: 'image',
          formatId: info.image ? info.image.formatId : 'best', formatLabel: T.typeImage,
        });
        added++;
      } else if (info && info.type === 'playlist') {
        for (const e of info.entries || []) {
          enqueue({
            url: e.url, title: e.title, thumb: e.thumb, platform, kind: 'video',
            formatId: 'best', formatLabel: T.qualityBest, playlistId: info.id || '',
          });
          added++;
        }
      } else if (info && (info.type === 'play' || info.type === 'ig' || info.type === 'github')) {
        enqueueFailedRow(url, T.multiLinkHint || '');
      } else {
        enqueueFailedRow(url, T.fetchFailed || '');
      }
    } catch (e) {
      enqueueFailedRow(url, friendlyError(e && e.message, url));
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
  const added = await enqueueBatch(urls.slice(1));
  if (added) toast((T.multiAdded || '{n} links added').replace('{n}', added));
  startFetch(urls[0], 'detail', 'home');
}

async function homeFetch() {
  const raw = qs('#home-url').value;
  const urls = extractUrls(raw);
  if (urls.length > 1) { openBatch(urls); return; }
  let v = raw.trim();
  // A bare domain ("youtube.com/watch?v=...") fetches like a link.
  if (v && !/^https?:\/\//i.test(v) && looksLikeUrl(v)) v = 'https://' + v;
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
  const m = String(raw || '');
  if (/blocked-by-user-list/.test(m)) return T.blockedMsg || m;
  if (/ig-account-needed/.test(m)) return T.igAccountNeeded || m;
  if (/play-paid/.test(m)) return T.playPaid || m;
  if (/play-not-found/.test(m)) return T.playNotFound || m;
  if (/play-not-supported/.test(m)) return T.playNotSupported || m;
  if (/play-service-down/.test(m)) return T.playServiceDown || m;
  if (/github-not-found/.test(m)) return T.ghNotFound || m;
  if (/stream-match-failed/.test(m)) return T.streamMatchFailed || m;
  if (/Sign in to confirm|not a bot/i.test(m)) return T.fetchFailed + ' ' + (T.botCheckHint || '');
  if (/login required|sign in|cookies/i.test(m) && !accountOpts(url)) return T.fetchFailed + ' ' + (T.loginNeededHint || '');
  // A raw internal error (a TypeError from our own code, say) is
  // never the user's answer: collapse it to the plain message
  // instead of leaking engine wording into the UI.
  if (/Cannot read properties|is not a function|is not defined|undefined is not an object/.test(m)) return T.fetchFailed;
  return T.fetchFailed + ' — ' + m.slice(0, 160);
}

let detailFrom = 'home';
async function startFetch(raw, dest, from) {
  const url = String(raw || '').trim();
  // Everything renders into the dedicated detail page (v3.3: the old
  // New Download page is gone; Home, platform pages, site pages and
  // search results all land here, and Back returns to the caller).
  detailFrom = from || 'home';
  go('detail');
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
    status.hidden = true;
    mountFile(mount, url);
    return;
  }
  status.hidden = false; status.className = 'status-line'; status.textContent = T.fetchingInfo;
  skeletonPreview(mount);
  try {
    const opts = accountOpts(url);
    const route = routeArgFor(url);
    // Ask the endpoint that matches the URL shape first: for a playlist
    // URL the info call only fails after its full timeout, and that dead
    // wait used to be paid before the playlist call even started.
    // Card-flow errors are terminal answers, not "try the other
    // endpoint" cases: an Instagram account refusal and a GitHub
    // not-found must reach the user as themselves (v4.1 parity).
    const tryInfo = async () => {
      try { return await K.info(url, route, opts); }
      catch (e) {
        if (e && /ig-account-needed|github-not-found|play-paid|play-not-found|play-not-supported|play-service-down/.test(String(e.message || e))) throw e;
        return null;
      }
    };
    const tryPlaylist = async () => { try { return await K.playlist(url, route, opts); } catch (_) { return null; } };
    const looksPlaylist = /[?&]list=/.test(url) || /\/playlist(\/|\?|$)/.test(url);
    let info = looksPlaylist
      ? (await tryPlaylist()) || (await tryInfo())
      : (await tryInfo()) || (await tryPlaylist());
    if (!info) {
      // Both probes came back empty (their errors were swallowed
      // by tryInfo/tryPlaylist): show the plain localized failure.
      // Handing a null info to mountPreview would deref it and
      // leak a raw "Cannot read properties of null" into the
      // status line (v4.1 Instagram live-test bug).
      mount.innerHTML = '';
      status.hidden = false; status.className = 'status-line err';
      status.textContent = T.fetchFailed;
      return;
    }
    status.hidden = true;
    mountPreview(mount, info, url);
  } catch (e) {
    mount.innerHTML = '';
    status.hidden = false; status.className = 'status-line err';
    status.textContent = friendlyError(e && e.message, url);
  }
}

/* -------------------------------------------------------- search ------ */
async function runSearch() {
  const q = qs('#search-input').value.trim();
  const status = qs('#search-status');
  const grid = qs('#search-results');
  if (!q) return;
  if (/^https?:\/\//i.test(q)) { startFetch(q, 'detail', 'platform'); return; }
  status.textContent = T.searching;
  grid.innerHTML = '';
  for (let i = 0; i < 4; i++) {
    const sk = document.createElement('div');
    sk.className = 'vcard';
    sk.innerHTML = '<div class="vcard-thumb skl"></div><div class="vcard-body"><div class="skl skl-line w85"></div><div class="skl skl-line w55"></div></div>';
    grid.appendChild(sk);
  }
  try {
    const items = await K.search(q, routeArgFor('https://www.youtube.com/'), accountOpts('https://www.youtube.com/'));
    grid.innerHTML = '';
    status.textContent = items.length ? `${items.length} ${T.results}` : (T.searchHint || '');
    for (const it of items) grid.appendChild(searchCard(it));
  } catch (e) {
    status.textContent = T.searchFailed;
  }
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
      <div class="vcard-title bidi" dir="auto" title="${esc(it.title)}">${esc(it.title)}</div>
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
qs('#detail-back').addEventListener('click', () => go(detailFrom));
qs('#search-btn').addEventListener('click', runSearch);
qs('#search-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') runSearch(); });

/* ----------------------------------------------------- playlists ------ */
/**
 * Listing loader (v3.3): lives inside each platform's own page - paste a
 * playlist / channel / profile / board link there and the entries mount
 * under it. The standalone Playlists page is gone.
 */
async function loadListing(rawUrl, mount, status, kindLine) {
  const url = String(rawUrl || '').trim();
  mount.innerHTML = '';
  kindLine.hidden = true;
  if (!/^https?:\/\//i.test(url)) {
    status.hidden = false; status.className = 'status-line err'; status.textContent = T.invalidUrl;
    return;
  }
  if (urlBlocked(url)) {
    status.hidden = false; status.className = 'status-line err'; status.textContent = T.blockedMsg;
    return;
  }
  const kindKey = P.kindOf(url);
  kindLine.hidden = false;
  kindLine.textContent = (T.listDetected || '').replace('{kind}', T[kindKey] || '');
  status.hidden = false; status.className = 'status-line'; status.textContent = T.loadingPlaylist;
  const route = routeArgFor(url);
  try {
    const info = await K.playlist(url, route, accountOpts(url));
    status.hidden = true;
    mountPlaylist(mount, info, url);
  } catch (e) {
    try {
      const info = await K.info(url, route, accountOpts(url));
      status.hidden = true;
      mountPlaylist(mount, info, url);
    } catch (e2) {
      status.hidden = false; status.className = 'status-line err'; status.textContent = friendlyError(e2 && e2.message, url);
    }
  }
}

/* ------------------------------------------------------- library ------ */
let libFiles = [];
let libKind = 'all';
async function loadLibrary() {
  try {
    const r = await K.libraryList();
    libFiles = r.files || [];
    if (r.dir) downloadsDir = r.dir;
  } catch (_) { libFiles = []; }
  renderLibrary();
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
        <div class="row-title bidi" dir="auto" title="${esc(f.path)}">${esc(f.name)}</div>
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
      b.className = 'icon-btn'; b.innerHTML = icon(ico); b.title = title || '';
      b.addEventListener('click', fn); act.appendChild(b);
    };
    mk('play', T.openFile, () => K.openFolder(f.path));
    if (f.kind === 'video') {
      mk('gif', T.toGif, async () => {
        const r = await K.toGif(f.path).catch(() => null);
        if (r && r.ok) { toast(T.gifDone); loadLibrary(); }
        else toast(T.gifFailed, true);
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
qsAll('#lib-filter .seg-btn').forEach((b) => b.addEventListener('click', () => {
  libKind = b.dataset.libKind;
  qsAll('#lib-filter .seg-btn').forEach((x) => x.classList.toggle('active', x === b));
  renderLibrary();
}));

/* ------------------------------------------------------ settings ------ */
async function loadSettingsIntoForm() {
  qs('#s-concurrency').value = cfg.concurrency;
  qs('#s-ratelimit').value = cfg.rateLimitKb;
  qs('#s-quality').value = cfg.defaultQuality;
  qs('#s-subsmode').value = cfg.subsMode;
  qs('#s-thumbmode').value = cfg.thumbMode;
  qs('#s-sublang').value = cfg.defaultSubLang;
  qs('#s-clipwatch').checked = !!cfg.clipboardWatch;
  qs('#s-retryfailed').value = String(cfg.retryFailed || 0);
  qs('#s-sched-enabled').checked = !!cfg.scheduleEnabled;
  qs('#s-sched-time').value = cfg.scheduleTime || '';
  qs('#s-dir-path').textContent = downloadsDir;
  qs('#dir-path').textContent = downloadsDir;
  // Personalization controls (v4.2).
  qs('#s-density').value = cfg.density;
  qs('#s-startpage').value = cfg.startPage;
  qs('#s-thumbsize').value = cfg.thumbSize;
  qs('#s-home-platforms').checked = cfg.homeShowPlatforms !== false;
  qs('#s-home-sites').checked = cfg.homeShowSites !== false;
  markAccentSwatches();
}
function bindSetting(sel, key, parse) {
  qs(sel).addEventListener('change', async (e) => {
    const v = parse ? parse(e.target.value) : e.target.value;
    cfg[key] = v;
    await K.settingSet(key, v);
  });
}
bindSetting('#s-theme', 'theme');
qs('#s-theme').addEventListener('change', (e) => setTheme(e.target.value));
bindSetting('#s-quality', 'defaultQuality');
bindSetting('#s-concurrency', 'concurrency', (v) => Math.min(5, Math.max(1, parseInt(v, 10) || 2)));
bindSetting('#s-ratelimit', 'rateLimitKb', (v) => Math.max(0, parseInt(v, 10) || 0));
bindSetting('#s-subsmode', 'subsMode');
bindSetting('#s-thumbmode', 'thumbMode');
bindSetting('#s-sublang', 'defaultSubLang');
qs('#s-clipwatch').addEventListener('change', async (e) => {
  cfg.clipboardWatch = e.target.checked;
  await K.settingSet('clipboardWatch', cfg.clipboardWatch);
});
bindSetting('#s-retryfailed', 'retryFailed', (v) => Math.min(3, Math.max(0, parseInt(v, 10) || 0)));
// Scheduler: changing the switch or the time re-derives the armed
// target on the next tick (and right away, so the Queue line and
// the hold react without waiting 15 s).
async function onScheduleSetting() {
  cfg.scheduleEnabled = qs('#s-sched-enabled').checked;
  cfg.scheduleTime = qs('#s-sched-time').value || '';
  cfg.scheduleArmedFor = 0;
  await K.settingSet('scheduleEnabled', cfg.scheduleEnabled);
  await K.settingSet('scheduleTime', cfg.scheduleTime);
  await K.settingSet('scheduleArmedFor', 0);
  tickSchedule();
}
qs('#s-sched-enabled').addEventListener('change', onScheduleSetting);
qs('#s-sched-time').addEventListener('change', onScheduleSetting);
qs('#s-lang').addEventListener('change', async (e) => {
  const r = await K.langSet(e.target.value);
  if (r && r.strings) { LANG = r.language; RTL = !!r.rtl; T = r.strings; applyStrings(); }
});
/* ------------------------------------------- personalization (v4.2) --
 * Accent presets drive the --accent / --accent-strong variables the
 * whole design system already consumes; density flips one attribute
 * the stylesheet keys compact spacing on; the thumbnail size drives
 * --thumb-w for every row; the Home toggles hide whole sections;
 * the start page is honoured at boot. All persisted in cfg and
 * applied live. */
const ACCENTS = {
  brass: ['#c8871a', '#a96f0e'],
  blue: ['#4a90d9', '#3570b0'],
  teal: ['#0e9594', '#0b7473'],
  green: ['#2e9e5b', '#257f49'],
  rose: ['#d64570', '#b23558'],
  violet: ['#7a5fd0', '#6349ae'],
};
const THUMB_WIDTHS = { small: '64px', medium: '92px', large: '128px' };
function applyAccent() {
  const pair = ACCENTS[cfg.accent] || ACCENTS.brass;
  document.documentElement.style.setProperty('--accent', pair[0]);
  document.documentElement.style.setProperty('--accent-strong', pair[1]);
}
function markAccentSwatches() {
  qsAll('#s-accent .swatch').forEach((b) => b.classList.toggle('active', b.dataset.accent === cfg.accent));
}
qsAll('#s-accent .swatch').forEach((b) => b.addEventListener('click', async () => {
  cfg.accent = b.dataset.accent;
  await K.settingSet('accent', cfg.accent);
  applyAccent(); markAccentSwatches();
}));
function applyDensity() {
  document.documentElement.dataset.density = cfg.density === 'compact' ? 'compact' : 'comfortable';
}
function applyThumbSize() {
  document.documentElement.style.setProperty('--thumb-w', THUMB_WIDTHS[cfg.thumbSize] || THUMB_WIDTHS.medium);
}
function applyHomeSections() {
  const pop = qs('#home-pop-wrap'); if (pop) pop.hidden = cfg.homeShowPlatforms === false;
  const sites = qs('#home-sites-wrap'); if (sites) sites.hidden = cfg.homeShowSites === false;
}
function applyPersonalization() { applyAccent(); applyDensity(); applyThumbSize(); applyHomeSections(); }
bindSetting('#s-density', 'density');
qs('#s-density').addEventListener('change', applyDensity);
bindSetting('#s-startpage', 'startPage');
bindSetting('#s-thumbsize', 'thumbSize');
qs('#s-thumbsize').addEventListener('change', applyThumbSize);
qs('#s-home-platforms').addEventListener('change', async (e) => {
  cfg.homeShowPlatforms = e.target.checked;
  await K.settingSet('homeShowPlatforms', cfg.homeShowPlatforms);
  applyHomeSections();
});
qs('#s-home-sites').addEventListener('change', async (e) => {
  cfg.homeShowSites = e.target.checked;
  await K.settingSet('homeShowSites', cfg.homeShowSites);
  applyHomeSections();
});
qs('#s-reset').addEventListener('click', async () => {
  if (!window.confirm(T.confirmReset)) return;
  await K.resetConfig();
  toast(T.settingsTitle);
});
async function pickDownloadsDir() {
  const d = await K.pickDir();
  if (d) {
    downloadsDir = d;
    qs('#dir-path').textContent = d;
    qs('#s-dir-path').textContent = d;
  }
}
qs('#s-dir-pick').addEventListener('click', pickDownloadsDir);
qs('#btn-open-folder').addEventListener('click', () => K.openFolder(downloadsDir));

/* ------------------------------------------- topbar quick controls ---- */
qsAll('#theme-seg .seg-btn').forEach((b) => b.addEventListener('click', () => setTheme(b.dataset.themePick)));
qs('#lang-select').addEventListener('change', async (e) => {
  if (e.target.value === LANG) return;
  const r = await K.langSet(e.target.value);
  if (r && r.strings) { LANG = r.language; RTL = !!r.rtl; T = r.strings; applyStrings(); applyTheme(); }
});
K.onLang(({ language, strings, rtl }) => { LANG = language; RTL = !!rtl; T = strings; applyStrings(); });
if (K.onClipboardLink) {
  K.onClipboardLink((url) => {
    toastAction(T.clipFound || '', T.fetchBtn || '', () => startFetch(url, 'detail', page));
  });
}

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
  cfg.theme = (await K.themeGet().catch(() => 'dark')) || 'dark';
  for (const key of ['defaultQuality', 'concurrency', 'rateLimitKb', 'subsMode', 'thumbMode', 'defaultSubLang', 'clipboardWatch',
    'retryFailed', 'scheduleEnabled', 'scheduleTime', 'scheduleArmedFor',
    'accent', 'density', 'startPage', 'thumbSize', 'homeShowPlatforms', 'homeShowSites']) {
    const v = await K.settingGet(key).catch(() => null);
    if (v !== null && v !== undefined) cfg[key] = v;
  }
  const savedAccounts = await K.settingGet('platformAccounts').catch(() => null);
  if (savedAccounts && typeof savedAccounts === 'object') cfg.platformAccounts = savedAccounts;
  const savedRoutes = await K.settingGet('platformRoutes').catch(() => null);
  if (savedRoutes && typeof savedRoutes === 'object') cfg.platformRoutes = savedRoutes;
  // v3.2: subtitle/thumbnail embedding was removed - a stored 'embedded'
  // mode now means 'separate' (files next to the video).
  if (cfg.subsMode === 'embedded') cfg.subsMode = 'separate';
  if (cfg.thumbMode === 'embedded') cfg.thumbMode = 'separate';
  // v4.1 migration: the global account triple (accountMode /
  // accountBrowser / cookiesFile) and the v3.0 cookiesBrowser key are
  // no longer read - account access is per platform only, and a
  // stored 'inherit' platform entry resolves to 'off' in
  // src/accounts.js. The stored values are left in place, unused.
  downloadsDir = await K.getDownloads().catch(() => '');
  applyTheme();
  applyPersonalization();
  applyStrings();
  await loadSettingsIntoForm();
  loadVersions();
  // restore queue + history
  const savedQ = await K.settingGet('queueV3').catch(() => null);
  if (Array.isArray(savedQ)) {
    for (const j of savedQ) {
      if (!Number.isFinite(j.priority)) j.priority = 0;
      if (!Number.isFinite(j.seq)) j.seq = ++insertSeq;
      if (j.seq > insertSeq) insertSeq = j.seq;
      jobs.set(j.id, j);
      renderQueueItem(j);
    }
    reorderQueueDom();
  }
  const savedH = await K.settingGet('historyV3').catch(() => null);
  if (Array.isArray(savedH)) { history.push(...savedH); renderHistory(); }
  updateQueueChrome();
  // Scheduler: arm (or re-arm) against the restored settings before
  // the first pump, so a scheduled start survives a restart.
  await tickSchedule();
  // Start whatever the restore brought back: without this, jobs persisted
  // as 'queued' sat in the queue forever after a restart - every other
  // pump() call site is an enqueue or a download event that never comes
  // for a restored job.
  pump();
  // Start page (v4.2 personalization): the page the app opens on,
  // falling back to Home for anything unknown.
  go(['home', 'queue', 'history', 'library'].includes(cfg.startPage) ? cfg.startPage : 'home');
})();

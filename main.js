'use strict';
/**
 * KamanTube - main process
 * Electron app: window + IPC wiring between renderer and the
 * tunnel (Aether) and yt-dlp services.
 */
const { app, BrowserWindow, ipcMain, shell, dialog, nativeImage, session, safeStorage, clipboard, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const { execFile } = require('child_process');
const crypto = require('crypto');

/* UserData pin (v5.0) - FIRST, before any other require: the
 * product is "Kamand" now, and package.json's productName says
 * so - but Electron derives the default userData folder from
 * that very productName, so an unpinned rename would silently
 * move the folder and strand every existing setting, history
 * entry and saved login session in the old one. Pin the folder
 * to the name it has always had. It MUST stay here: src/tunnel.js
 * reads state at load time (BLOCKED_COUNTRIES), which caches
 * settings.json under the then-current userData folder - while
 * the pin ran after the requires (until v6.1.39), every rename
 * stranded settings + history in a fresh folder (see
 * src/legacyMigrate.js for the one-time recovery).
 * A --user-data-dir switch (dev runs, QA profiles) still wins:
 * it is an explicit per-launch choice, not the default. */
if (!app.commandLine.hasSwitch('user-data-dir')) {
  try {
    app.setPath('userData', path.join(app.getPath('appData'), 'KamanTube'));
  } catch (_) { /* an unpinnable path keeps the Electron default */ }
}

const { SmartRoutingManager } = require('./src/routing');
const routes = require('./src/routes');
const { YtdlpService, isBotWall } = require('./src/yt');
const aparat = require('./src/aparat');
const { getI18n, isRtl, langs: I18N_LANGS } = require('./src/i18n');
const providers = require('./src/providers');
const media = require('./src/media');
const files = require('./src/files');
const libraryThumbs = require('./src/library-thumbs');
const streammatch = require('./src/streammatch');
const gplay = require('./src/gplay');
const playclient = require('./src/gplayapi');
const ig = require('./src/ig');
const weblogin = require('./src/weblogin');
const logout = require('./src/logout');
const github = require('./src/github');
const { CoreUpdater } = require('./src/updater');
const pagescan = require('./src/pagescan');
const state = require('./src/state');

/* Login-window browser identity (6.2.26): Google rejected the
 * in-app "Continue with Google" (owner's Vimeo login) as an
 * insecure browser. Measured live in that window: the UA said
 * Chrome/130 (a static string) while the client hints said
 * Chromium 144 with no Google Chrome brand - the mismatch is
 * the tell, and any popup the login page opens fell back to
 * the default Electron UA on top of it. Every login window now
 * presents as the Chrome this app actually ships: UA, session
 * UA and client-hints metadata all derived from
 * process.versions.chrome, popups included. */
const LOGIN_CHROME_UA = weblogin.chromeUaFor(process.versions.chrome);
try { app.userAgentFallback = LOGIN_CHROME_UA; } catch (_) { /* cosmetic */ }
function presentAsChrome(wc, ses) {
  try { if (ses && ses.setUserAgent) ses.setUserAgent(LOGIN_CHROME_UA); } catch (_) { /* cosmetic */ }
  try { wc.setUserAgent(LOGIN_CHROME_UA); } catch (_) { /* cosmetic */ }
  try {
    if (!wc.debugger.isAttached()) wc.debugger.attach('1.3');
    wc.debugger.sendCommand('Emulation.setUserAgentOverride', {
      userAgent: LOGIN_CHROME_UA,
      acceptLanguage: 'en-US,en',
      platform: 'Win32',
      userAgentMetadata: weblogin.userAgentMetadataFor(process.versions.chrome),
    }).catch(() => {});
  } catch (_) { /* UA alone still beats the Electron default */ }
}
/* A login page's own popup (Google OAuth above all) must stay
 * in the same session and carry the same identity - the default
 * popup window is a fresh Electron window and Google refuses
 * it. Recurses so a popup's popup is covered too. */
function hookLoginWindow(w, ses) {
  presentAsChrome(w.webContents, ses);
  try {
    w.webContents.setWindowOpenHandler(() => ({
      action: 'allow',
      overrideBrowserWindowOptions: {
        autoHideMenuBar: true,
        webPreferences: {
          session: ses, sandbox: true,
          contextIsolation: true, nodeIntegration: false,
        },
      },
    }));
    w.webContents.on('did-create-window', (child) => hookLoginWindow(child, ses));
  } catch (_) { /* the window itself still works */ }
}

let win = null;
let tunnel = null;
let yt = null;
let updater = null;
let isDevRun = false;
let watchdogTimer = null;
let retryTimer = null;
let monitorTimer = null;

/* (The userData pin lives at the top of this file, before the
 * requires - see the note there.) */

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  // Another instance owns the app. Quit WITHOUT registering the
  // ready work below: until v4.7 this process still ran the whole
  // startup (its own window, tunnel and child processes) on its
  // way out, which raced the real instance for the tunnel port
  // and the app data folder.
  app.quit();
} else {
  app.on('second-instance', () => {
    // The stored window may be gone (closed while a login window
    // kept the process alive): calling methods on a destroyed
    // window throws, and the relaunch looked dead. Recreate the
    // window instead when there is none.
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.focus();
    } else if (app.isReady()) {
      createWindow(isDevRun);
    }
  });

  app.whenReady().then(() => {
    isDevRun = !!process.env.KAMANTUBE_DEV;
    const resourcesDir = process.resourcesPath || path.join(__dirname, 'vendor');
    const vendorDir = isDevRun
      ? path.join(__dirname, 'vendor')
      : path.join(resourcesDir, 'vendor');

    yt = new YtdlpService(vendorDir, {
      fetchViaSession: fetchScanFile,
      // Bot-wall tunnel fallback (v6.1.3): when a YouTube call is
      // walled on the direct route, the engine asks here for the
      // tunnel proxy. The tunnel is brought up on demand (forced -
      // the direct IP is walled, the tunnel egress is not) and the
      // call is retried once there. 'direct' mode never starts it.
      // Bounded at 5 minutes: the first forced start takes ~2.5-4.5
      // minutes (MASQUE h3 connects first; h2 is only a last fallback); if it is not
      // up by then, the call fails as before and a later call finds
      // the tunnel still starting in the background.
      // fresh=true: the tunnel is already up but its egress IP is
      // walled (the egress is a small pool and the wall is per-IP),
      // so restart it for a new draw from the pool - a 2 s pause
      // lets the old process die before the new one starts.
      getTunnelProxy: async (fresh) => {
        if (!tunnel) return '';
        if (state.get('tunnelMode', 'auto') === 'direct') return '';
        const bringUp = () => Promise.race([
          tunnel.ensureForced().catch(() => false),
          new Promise((r) => setTimeout(() => r(false), 300000)),
        ]).catch(() => false);
        if (fresh) {
          // Round 17, item 1b: a fresh draw must hand back a
          // really fresh egress, not the same exit behind a new
          // process. The rebuild reuses the stored WARP identity
          // and the cached recipe, so Cloudflare may hand back
          // the same exit IP - and the 451 that triggered the
          // draw would repeat on it. The exit IP is read before
          // the stop and compared after the rebuild (cleared
          // first, so a stale value cannot read as "same"); one
          // extra rebuild is allowed when the egress did not
          // change. The identity itself is never archived: that
          // could trade a tunnel that fails one host for no
          // tunnel at all. A draw that still lands on the same
          // egress is returned anyway - the 451 may have been
          // transient, and in 'tunnel' mode there is no other
          // route to offer (direct is never used there).
          const prevExit = tunnel.exitIp || null;
          tunnel.stop();
          await new Promise((r) => setTimeout(r, 2000));
          tunnel.exitIp = null;
          tunnel.exitCountry = null;
          let ok = await bringUp();
          if (ok && prevExit && tunnel.exitIp && tunnel.exitIp === prevExit) {
            tunnel.stop();
            await new Promise((r) => setTimeout(r, 2000));
            tunnel.exitIp = null;
            tunnel.exitCountry = null;
            ok = await bringUp();
          }
          return ok && tunnel.usingTunnel && tunnel.port ? tunnel.proxyUrl() : '';
        }
        if (tunnel.usingTunnel && tunnel.port) {
          return tunnel.proxyUrl();
        }
        const ok = await bringUp();
        return ok && tunnel.usingTunnel && tunnel.port ? tunnel.proxyUrl() : '';
      },
      // The user's own OS proxy as a route (v6.1.6, TikTok):
      // when the tunnel fails for a host, the engine asks here
      // for the live system proxy (their VPN) and retries once
      // there. 'tunnel' mode never uses it - that mode means the
      // app's own connection only. The hook returns '' when
      // nothing is configured or the proxy does not answer, so
      // the ladder keeps its old shape on machines without one.
      getSystemProxy: async (url) => {
        if (state.get('tunnelMode', 'auto') === 'tunnel') return '';
        // Round 25, VPN separation: while separated, the
        // app's own connection stands alone - the ladder
        // never falls back onto the system proxy (the
        // user's VPN).
        if (separatedFromSystem()) return '';
        const proxy = await systemProxyFor(url).catch(() => '');
        if (!proxy) return '';
        const alive = await systemProxyAlive(proxy, url).catch(() => false);
        return alive ? proxy : '';
      },
      // Round 25, B1: the direct leg of the info ladder (see
      // src/yt.js _withTunnelFallback). In 'auto' mode a fetch
      // pinned to the tunnel must still fall back to the user's
      // own connection when the tunnel egress is refused (TikTok
      // HTTP 451) - the direct route is the documented fallback
      // there. In 'tunnel' mode the answer is false: the mode is
      // the user's explicit choice and direct is never used
      // (round 17, item 1b). While separated from the system VPN
      // the answer is also false: separation means the app's own
      // connection stands alone, so the ladder never falls back
      // onto the user's connection either.
      allowDirectFallback: () => state.get('tunnelMode', 'auto') !== 'tunnel' && !separatedFromSystem(),
      // The alternate egress (round 25, Psiphon fallback): when a
      // platform refuses the normal WARP egress (TikTok 451, Reddit
      // 403), the engine asks here for the Psiphon chain's proxy
      // and retries once there. The chain is spawned on demand -
      // it is a fallback, never the default route - and 'direct'
      // mode never starts it (the user chose their own
      // connection). 'tunnel' mode MAY use it: it is the app's own
      // connection, a second egress of it, not the user's. The
      // chain is a standalone Aether process on its own port;
      // it neither depends on the user's VPN nor disturbs it,
      // and no process outside this manager is ever touched.
      // Bounded by the caller's own budget (the ladder races the
      // hook); a spawn that outruns it keeps warming up in the
      // background for the next call.
      getPsiphonProxy: async () => {
        if (!tunnel) return '';
        if (state.get('tunnelMode', 'auto') === 'direct') return '';
        return tunnel.ensurePsiphon().catch(() => '');
      },
      // The country exit (6.2.0, owner's ladder order): normal
      // routes first, then a country exit (Aether 2.5.0 gool GB,
      // then h3 DE), and only then the Psiphon chain. Same mode
      // rules as the chain: 'direct' never starts it, 'tunnel'
      // may (it is the app's own connection, another egress of
      // it). Spawned on demand, never always-on.
      getCountryProxy: async () => {
        if (!tunnel) return '';
        if (state.get('tunnelMode', 'auto') === 'direct') return '';
        return tunnel.ensureCountryExit().catch(() => '');
      },
    });
    tunnel = new SmartRoutingManager(vendorDir);

    // Core updater (6.1.43): the bundled engines (yt-dlp, Aether,
    // FFmpeg, aria2) update in-app, manually, from Settings. The
    // updater owns no UI: progress goes to the renderer as
    // 'updater:progress', and a failed update shows the disruption
    // dialog (the owner's order) and is remembered in settings.
    updater = new CoreUpdater({
      vendorDir,
      userDataDir: app.getPath('userData'),
      getTunnelProxy: () => (tunnel && tunnel.usingTunnel ? tunnel.proxyUrl() : ''),
      getSystemProxy: (url) => liveSystemProxy(url),
      stopTunnel: () => { if (tunnel) tunnel.stop(); },
      ensureTunnel: () => tunnel.ensure(),
      tunnelUp: () => !!(tunnel && tunnel.usingTunnel),
      showDisruptionDialog: (engineName, restored) => showUpdaterDisruptionDialog(engineName, restored),
      store: { get: (k) => state.get(k, null), set: (k, v) => state.set(k, v) },
      onProgress: (ev) => { if (win && !win.isDestroyed()) win.webContents.send('updater:progress', ev); },
    });

    tunnel.on('status', (s) => {
      if (win && !win.isDestroyed()) win.webContents.send('tunnel:status', s);
      applySessionProxy();
    });
    tunnel.on('log', (msg) => win && !win.isDestroyed() && win.webContents.send('tunnel:log', msg));

    yt.on('event', (e) => win && !win.isDestroyed() && win.webContents.send('yt:event', e));

    createWindow(isDevRun);
    initWebLogins();
    // Warm up connection in background once the UI is up
    setTimeout(() => { tunnel.ensure().catch(() => {}); }, 800);

    // Watchdog: if the tunnel dies mid-download, reconnect automatically.
    watchdogTimer = setInterval(() => watchTunnel(), 15000);
    // Reconnect loop: if the tunnel is needed but down, keep trying (no lock).
    retryTimer = setInterval(() => { tryTunnelAgain(); }, 30000);
    // Connection monitor (v4.7): the connection is re-checked
    // continuously, not only at startup. If the user's own
    // connection or VPN drops or changes, refresh() re-detects the
    // egress and re-evaluates the route; the status event it emits
    // updates every connection card in the UI.
    monitorTimer = setInterval(() => {
      if (tunnel && typeof tunnel.refresh === 'function') {
        tunnel.refresh().catch(() => {});
      }
    }, 45000);
  });
}

let tunnelCheckBusy = false;
async function watchTunnel() {
  if (!tunnel || !tunnel.usingTunnel || !tunnel.port) return;
  if (tunnel.ensureRunning || tunnelCheckBusy) return;
  tunnelCheckBusy = true;
  try {
    const ok = await tunnel.verifyProxy(tunnel.proxyUrl(), 12000, 2);
    if (!ok) {
      tunnel.emit('log', 'Tunnel health check failed - reconnecting...');
      // One guarded rebuild shared with the monitor (v4.8): the
      // watchdog and refresh() used to stop()+ensure() over each
      // other and rebuild twice.
      if (typeof tunnel.rebuild === 'function') await tunnel.rebuild().catch(() => {});
      else { tunnel.stop(); await tunnel.ensure().catch(() => {}); }
    }
  } catch (_) { /* keep going */ } finally {
    tunnelCheckBusy = false;
  }
}

let retryBusy = false;
async function tryTunnelAgain() {
  if (!tunnel || !win) return;
  if (retryBusy || tunnel.ensureRunning) return;
  // only when the network actually needs the tunnel but it is down
  if (tunnel.isActive && !tunnel.usingTunnel) {
    const mode = state.get('tunnelMode', 'auto');
    const needed = mode === 'tunnel'
      || (tunnel.lastCountry && ['IR'].includes(tunnel.lastCountry))
      // Round 25, VPN separation: while separated, the own
      // tunnel is needed even when the detected (VPN egress)
      // country is not a blocked one.
      || separatedFromSystem();
    if (needed) {
      retryBusy = true;
      try { await tunnel.ensure().catch(() => {}); } finally { retryBusy = false; }
    }
  }
}

/** Route the renderer's own web traffic (thumbnails etc.) through the tunnel when it is up. */
function applySessionProxy() {
  if (!win) return;
  const rules = tunnel && tunnel.usingTunnel
    ? `socks5://127.0.0.1:${tunnel.port}`
    : '';
  win.webContents.session.setProxy({
    mode: rules ? 'fixed_servers' : 'direct',
    proxyRules: rules,
    proxyBypassRules: '<local>',
  }).catch(() => {});
}

/* The clipboard link catcher that lived here (a watcher polling
 * the clipboard and offering copied links in a toast) was removed
 * entirely in v4.10 at the owner's order - he called it nonsense
 * and buggy. Nothing in the app reads the clipboard anymore; a
 * stored clipboardWatch key from older versions is never read. */

let splashWin = null;

// Renderer readiness (v6.1.3, loading-window fix): ready-to-show fires
// at the first paint - the shell, before the renderer's boot (i18n,
// queue restore, history) has run - so it no longer hands the window
// over on its own. The renderer signals 'renderer-ready' when its boot
// finishes; the hand-over waits for that signal. pendingHandOver is the
// live window's tryHandOver, so the signal reaches it.
let rendererReady = false;
let pendingHandOver = null;

// Startup trace (v6.1.3, loading-window verification): with
// KEMAND_STARTUP_TRACE=1, append timestamped window milestones to
// startup-trace.log in the app data dir - the hand-over order
// (splash -> main ready-to-show -> renderer ready -> main shown)
// is then checkable without watching the screen.
function traceStartup(msg) {
  if (!process.env.KEMAND_STARTUP_TRACE) return;
  try { fs.appendFileSync(path.join(app.getPath('userData'), 'startup-trace.log'), `${new Date().toISOString()} ${msg}\n`); } catch (_) {}
}
ipcMain.on('renderer-ready', () => {
  rendererReady = true;
  traceStartup('renderer-ready');
  if (pendingHandOver) pendingHandOver();
});

/**
 * Startup splash (v4.7): a small window shown the moment the app
 * launches and closed the moment the main window is ready, so a
 * slow start (engine warm-up, connection check) never looks like
 * a hang. It is a self-contained page; the palette, direction and
 * loading word of the user's language ride in as query parameters.
 */
function showSplash() {
  if (splashWin && !splashWin.isDestroyed()) return splashWin;
  const lang = state.get('language', 'fa');
  const strings = getI18n(lang);
  const theme = state.get('theme', 'dark') === 'light' ? 'light' : 'dark';
  splashWin = new BrowserWindow({
    width: 340,
    height: 250,
    frame: false,
    resizable: false,
    movable: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    backgroundColor: theme === 'light' ? '#f4f1ea' : '#101216',
    // The icon loads from the renderer's copy (v5.0.4, team
    // review): assets/ is not in the packaged file set, so the
    // old assets/icon.png path silently produced an empty image
    // in every shipped build.
    icon: nativeImage.createFromPath(path.join(__dirname, 'renderer', 'assets', 'app-icon.png')),
    webPreferences: { contextIsolation: true, nodeIntegration: false },
  });
  splashWin.on('closed', () => { splashWin = null; });
  const q = new URLSearchParams({
    theme,
    dir: isRtl(lang) ? 'rtl' : 'ltr',
    t: strings.appLoading || 'Loading',
  });
  splashWin.loadFile(path.join(__dirname, 'renderer', 'splash.html'), { search: q.toString() });
  traceStartup('splash-created');
  return splashWin;
}

function closeSplash() {
  if (splashWin && !splashWin.isDestroyed()) splashWin.close();
  splashWin = null;
}

function createWindow(isDev) {
  // A fresh window means a fresh renderer boot: the previous window's
  // ready signal must not hand this one over early.
  rendererReady = false;
  // Splash timing (v4.8): the v4.7 hand-over raced the splash's own
  // first paint - the main window loads from local disk so fast that
  // it fired ready-to-show and closed the splash before the splash
  // had painted a single frame, and the owner reported the splash
  // simply never appears. The hand-over now waits until the splash
  // has been ON SCREEN for a minimum time (counted from its own
  // ready-to-show; from window creation if it never paints).
  const MIN_SPLASH_MS = 1200;
  const splashCreatedAt = Date.now();
  let splashPaintedAt = 0;
  showSplash();
  if (splashWin && !splashWin.isDestroyed()) {
    splashWin.once('ready-to-show', () => { splashPaintedAt = Date.now(); traceStartup('splash-painted'); });
  }

  // 6.2.31: the fixed 1250x820 window hid Home's page-scan
  // card below the fold - the owner had to fullscreen the app
  // to see every Home section. Open sized to the screen's work
  // area instead (capped, so a large monitor still gets a
  // window, not a wall), with the compact Home layout below.
  const work = screen.getPrimaryDisplay().workAreaSize;
  const winW = Math.min(1400, Math.max(860, work.width - 32));
  const winH = Math.min(920, Math.max(640, work.height - 32));
  win = new BrowserWindow({
    width: Math.min(winW, work.width),
    height: Math.min(winH, work.height),
    minWidth: Math.min(860, work.width),
    minHeight: Math.min(640, work.height),
    center: true,
    show: false,
    title: 'Kamand',
    icon: nativeImage.createFromPath(path.join(__dirname, 'renderer', 'assets', 'app-icon.png')),
    backgroundColor: '#0b0e17',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  win.setMenuBarVisibility(false);

  // The main window appears only when its first frame is ready AND
  // the renderer has finished its boot (v6.1.3: ready-to-show alone
  // is an empty shell - the owner saw the main window before the app
  // was loaded) AND the splash has had its minimum on-screen time;
  // the timeout is the safety net: a page that never signals ready
  // must not leave the splash (or a hidden main window) up forever.
  let handedOver = false;
  let mainReady = false;
  const handOver = () => {
    if (handedOver) return;
    handedOver = true;
    traceStartup('handover main-show');
    closeSplash();
    if (win && !win.isDestroyed()) win.show();
  };
  const tryHandOver = () => {
    if (handedOver || !mainReady || !rendererReady) return;
    const since = Date.now() - (splashPaintedAt || splashCreatedAt);
    const wait = MIN_SPLASH_MS - since;
    if (wait > 0) { setTimeout(tryHandOver, wait); return; }
    handOver();
  };
  pendingHandOver = tryHandOver;
  win.once('ready-to-show', () => { mainReady = true; traceStartup('main-ready-to-show'); tryHandOver(); });
  setTimeout(handOver, 15000);

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  win.on('closed', () => {
    // The main window owns the login windows: if one of them is
    // still open it must not keep the process alive on its own.
    // Until v4.7 a leftover login window held the single-instance
    // lock with no UI anywhere - the app was running but
    // invisible, and every relaunch just nudged that ghost.
    pendingHandOver = null;
    closeLoginWindows();
    win = null;
  });

  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  // surface renderer console errors in the main-process stderr (dev runs)
  win.webContents.on('console-message', (_e, level, message, line, source) => {
    if (level >= 2) console.error('[renderer]', source && source.split(/[\\/]/).pop(), line, message);
  });
  win.webContents.on('preload-error', (_e, path_, err) => {
    console.error('[preload-error]', path_, err && err.message);
  });
  // Round 22, B5: the app once closed mid-fetch with no trace -
  // the uncaught-exception handler only wrote to stderr, which
  // is not persisted on the user's PC, so the crash was
  // uninvestigable. Persist main-process crashes (and rejected
  // promises) to main-errors.log next to the other app data, so
  // the next one leaves evidence. Logging must never crash the
  // app itself, and a failure to write the log stays silent.
  const logMainError = (label, err) => {
    try {
      const logPath = path.join(app.getPath('userData'), 'main-errors.log');
      fs.appendFileSync(logPath, `${new Date().toISOString()} ${label}: ${(err && err.stack) || err}\n`);
    } catch (_) { /* the log is best-effort */ }
  };
  process.on('uncaughtException', (err) => {
    console.error('[main]', err && err.stack || err);
    logMainError('uncaughtException', err);
  });
  process.on('unhandledRejection', (err) => {
    console.error('[main] unhandledRejection', err && err.stack || err);
    logMainError('unhandledRejection', err);
  });
  startHangWatchdog();

  if (isDev) win.webContents.openDevTools({ mode: 'detach' });
}

/* Hang watchdog (6.2.0): the owner reported the new version
 * freezing for a few seconds and recovering, and nothing on the
 * PC could say why - no Windows hang event, no crash dump, and
 * the app kept no timing log. This records the evidence for the
 * next one: main-process event-loop lag over a second, and a
 * renderer heartbeat (preload hangPing, every 2 s) going quiet
 * for over 5 s while the window is visible. One line per event
 * in hang.log next to the other app data, with memory and tunnel
 * state; a start line per launch marks the sessions. Logging is
 * best-effort and must never disturb the app. */
let hangWatchdogStarted = false;
let hangLastPingAt = 0;
let hangRendererHidden = false;
function hangLog(line) {
  try {
    const logPath = path.join(app.getPath('userData'), 'hang.log');
    fs.appendFileSync(logPath, `${new Date().toISOString()} ${line}\n`);
  } catch (_) { /* the log is best-effort */ }
}
function startHangWatchdog() {
  if (hangWatchdogStarted) return;
  hangWatchdogStarted = true;
  try {
    const logPath = path.join(app.getPath('userData'), 'hang.log');
    if (fs.existsSync(logPath) && fs.statSync(logPath).size > 1024 * 1024) {
      fs.renameSync(logPath, logPath + '.old');
    }
  } catch (_) { /* rotation is best-effort */ }
  hangLog(`watchdog-start version=${app.getVersion()}`);
  hangLastPingAt = Date.now();
  const hangStartedAt = Date.now();
  ipcMain.on('hang:ping', (_e, payload) => {
    hangLastPingAt = Date.now();
    // 6.2.26: the heartbeat carries document visibility. An
    // occluded window's timers are intensively throttled by
    // Chromium (the 2 s ping wakes ~once a minute), which the
    // watchdog logged as renderer-quiet every minute - a false
    // positive that buried real freezes. A hidden renderer
    // going quiet is expected, not a hang.
    hangRendererHidden = !!(payload && payload.hidden);
  });
  let expectedAt = Date.now() + 500;
  let rendererQuietLogged = false;
  const timer = setInterval(() => {
    const now = Date.now();
    const lagMs = now - expectedAt;
    expectedAt = now + 500;
    if (lagMs > 1000) {
      const mem = process.memoryUsage();
      hangLog(`main-lag lagMs=${lagMs} rssMb=${Math.round(mem.rss / 1048576)}`
        + ` heapMb=${Math.round(mem.heapUsed / 1048576)}`
        + ` tunnel=${tunnel && tunnel.usingTunnel ? 'on' : 'off'}`
        + ` jobs=${yt && yt._jobs ? yt._jobs.size : 0}`);
    }
    const pingAgeMs = now - hangLastPingAt;
    // Boot grace: the renderer's first heartbeat lands after
    // its boot, so quiet in the first seconds is startup, not
    // a freeze (measured: renderer-quiet 5.2 s after start).
    const visible = !!(win && !win.isDestroyed() && win.isVisible() && !win.isMinimized())
      && !hangRendererHidden && now - hangStartedAt > 15000;
    if (visible && pingAgeMs > 5000 && !rendererQuietLogged) {
      rendererQuietLogged = true;
      hangLog(`renderer-quiet pingAgeMs=${pingAgeMs}`);
    } else if (pingAgeMs <= 5000) {
      rendererQuietLogged = false;
    }
  }, 500);
  if (timer.unref) timer.unref();
}

/* Queue decision log (6.2.3): the renderer records every pump
 * decision that starts or holds a job (cap, mode, speed sample,
 * active/queued, started, held reasons) so a queue anomaly can be
 * read off the disk instead of guessed at. One line per decision
 * in queue.log next to the other app data, rotated at 1 MB like
 * hang.log. Best-effort; never disturbs the app. */
let queueLogReady = false;
function queueLog(line) {
  try {
    const logPath = path.join(app.getPath('userData'), 'queue.log');
    if (!queueLogReady) {
      queueLogReady = true;
      try {
        if (fs.existsSync(logPath) && fs.statSync(logPath).size > 1024 * 1024) {
          fs.renameSync(logPath, logPath + '.old');
        }
      } catch (_) { /* rotation is best-effort */ }
      fs.appendFileSync(logPath, `${new Date().toISOString()} queue-log-start version=${app.getVersion()}\n`);
    }
    fs.appendFileSync(logPath, `${new Date().toISOString()} ${String(line).slice(0, 2000)}\n`);
  } catch (_) { /* the log is best-effort */ }
}
ipcMain.on('queue:log', (_e, line) => queueLog(line));

/* ------------------------------------------------------------------ IPC --- */

// Language - applied live by the renderer (strings + dir flip), no reload.
ipcMain.handle('lang:get', () => ({
  language: state.get('language', 'fa'),
  strings: getI18n(state.get('language', 'fa')),
  rtl: isRtl(state.get('language', 'fa')),
}));
ipcMain.handle('lang:set', (_e, lang) => {
  // Only a language the dictionaries actually carry may be
  // stored (v5.0.4, team review): an arbitrary string used to be
  // persisted verbatim and then silently masked by the i18n
  // fallback on every later read.
  const valid = I18N_LANGS.includes(lang) ? lang : 'fa';
  state.set('language', valid);
  const payload = { language: valid, strings: getI18n(valid), rtl: isRtl(valid) };
  if (win) win.webContents.send('lang:updated', payload);
  return payload;
});

// Settings
/* Credential-bearing keys never cross the generic settings
 * channel (v5.0.4, team review): the Instagram session header
 * and the remembered scan sign-ins live in the store for the
 * main process's own use; the renderer gets purpose-built,
 * value-free answers instead (ig:sessionGet's booleans,
 * page:scan-creds' host list). */
const SETTINGS_SECRET_KEYS = new Set(['igWebSession', 'playSessionV1', 'scanLoginCreds']);
ipcMain.handle('settings:get', (_e, key) => (SETTINGS_SECRET_KEYS.has(key) ? null : state.get(key, null)));
ipcMain.handle('settings:set', (_e, key, value) => {
  if (SETTINGS_SECRET_KEYS.has(key)) return false;
  state.set(key, value);
  return true;
});
ipcMain.handle('settings:reset', async () => {
  state.reset();
  // A reset means a clean slate (v5.0.4, team review) - and
  // round 25 found it was not one: the settings file went, but
  // the login sessions lived on in their persistent partitions
  // and were rebuilt on the next boot (initWebLogins, and
  // ig:sessionGet re-reading 'persist:kaman-ig'), so the reset
  // never logged anybody out while the platformAccounts record
  // saying "logged in" was already gone. Log every partition
  // out first, then drop the derived cookie files.
  //
  // Order matters: the login windows are closed first, but
  // their 'closed' handlers poll the partitions and can
  // re-store a session they still find there - so the stored
  // Instagram session is cleared only AFTER the partitions
  // are empty, when a late poll finds no cookies to rebuild
  // from. The renderer reloads right after this returns, and
  // its boot-time sessionGet calls then report logged out.
  try { if (igLoginWin && !igLoginWin.isDestroyed()) igLoginWin.close(); } catch (_) { /* none open */ }
  for (const w of wlWins.values()) {
    try { if (w && !w.isDestroyed()) w.close(); } catch (_) { /* none open */ }
  }
  await logout.clearAllLoginPartitions(session).catch(() => {});
  igStoreSession(null);
  logout.removeDerivedCookieFiles(app.getPath('userData'));
  igSessionEvent({ loggedIn: false, challenge: false });
  for (const id of weblogin.PLATFORM_IDS) {
    wlSessionEvent({ platform: id, loggedIn: false, challenge: false });
  }
  if (tunnel) tunnel.stop();
  return true;
});

// History (v4.5): a dedicated store, independent of the settings
// file, so resetting the configuration can no longer erase the
// download history. First read migrates a legacy historyV3 array
// still sitting in the settings.
const { createHistoryStore } = require('./src/history');
const historyStore = createHistoryStore({
  dir: path.dirname(state.file()),
  legacyGet: () => state.get('historyV3', null),
});
ipcMain.handle('history:get', () => historyStore.get());
ipcMain.handle('history:set', (_e, items) => historyStore.set(items));

// History + settings recovery (v6.1.39): the v5.0 userData pin ran
// after the requires, and src/tunnel.js reads state at load time -
// so settings + history lived in the Electron-default folder and
// every rename stranded them (see src/legacyMigrate.js). The pin
// now runs first; merge the orphaned files in once. Skipped for
// explicit --user-data-dir launches (a QA profile must not inherit
// the owner's data). Best-effort: a failure here must never stop
// the app from starting.
if (!app.commandLine.hasSwitch('user-data-dir')) {
  try {
    const { runLegacyMigration } = require('./src/legacyMigrate');
    runLegacyMigration({ appDataDir: app.getPath('appData'), liveDir: path.dirname(state.file()), state, historyStore });
  } catch (_) { /* recovery is best-effort */ }
}

// App data location (v4.5): Settings displays it read-only, with
// an open-folder button; the location itself never changes.
ipcMain.handle('app:dataDir', () => path.dirname(state.file()));
ipcMain.handle('shell:openExternal', (_e, url) => {
  if (typeof url === 'string' && /^https?:\/\//i.test(url)) { shell.openExternal(url); return true; }
  return false;
});

// Theme / tunnel mode
ipcMain.handle('theme:get', () => state.get('theme', 'system'));
ipcMain.handle('theme:set', (_e, theme) => {
  state.set('theme', ['system', 'light', 'dark'].includes(theme) ? theme : 'system');
  return true;
});
ipcMain.handle('tunnelMode:get', () => state.get('tunnelMode', 'auto'));
ipcMain.handle('tunnelMode:set', (_e, mode) => {
  // Normalize to the three modes the tunnel understands
  // (v5.0.4, team review): anything else used to be stored
  // verbatim and silently behaved as 'auto' at every read.
  const clean = ['auto', 'tunnel', 'direct'].includes(mode) ? mode : 'auto';
  state.set('tunnelMode', clean);
  mode = clean;
  if (tunnel) {
    if (mode === 'direct') tunnel.stop();
    else tunnel.ensure().catch(() => {});
  }
  return true;
});

// Tunnel / network info
ipcMain.handle('tunnel:get', async () => ({
  ip: tunnel.lastIp,
  country: tunnel.lastCountry,
  canTunnel: tunnel.tunnelNeeded,
  active: tunnel.isActive,
  usingTunnel: tunnel.usingTunnel,
  protocol: tunnel.protocolLabel,
  // v6.1.40: whether the app's own connection stands apart
  // from the system connection right now - derived from the
  // connection mode, see tunnel.refreshSeparation().
  separated: tunnel.separated,
  separationReason: tunnel.separationReason,
  // Round 27, P0-1: the alternate egress, wired the same way as
  // emitStatus in src/tunnel.js - the live drivers read tunnel:get
  // (not the pushed status event), so without these fields a
  // running Psiphon chain is invisible to them.
  psiphonUp: tunnel._psiphonReady && !!tunnel.psiphonPort,
  psiphonPort: tunnel.psiphonPort,
  psiphonExitIp: tunnel.psiphonExitIp,
  // 6.2.0: the country exit, same wiring as the chain above.
  countryUp: tunnel._countryReady && !!tunnel.countryPort,
  countryPort: tunnel.countryPort,
  countryExitIp: tunnel.countryExitIp,
  countryExitCountry: tunnel.countryExitCountry,
}));


ipcMain.handle('tunnel:recheck', async () => { await tunnel.ensure(); return null; });

// System proxy / VPN detection (v4.1): the platform pages with a
// 'direct' route policy warn (inline, once per session) when the
// OS-level proxy would carry their traffic instead. resolveProxy
// must NOT run on the default session - applySessionProxy points
// that one at the app's own tunnel, which would flag the app itself.
// A dedicated probe partition is never reconfigured, so it stays in
// 'system' proxy mode and reports the OS setting (VPN clients
// included). If partitioning is unavailable, fall back to the
// default session and strip the app's own tunnel address.
let probeSession = null;
/**
 * The OS proxy for one URL, as Electron's resolveProxy reports
 * it (v4.1, extracted v6.1.6 so the engine hook shares it):
 * "PROXY host:port", "SOCKS5 host:port", "DIRECT", or a
 * '; '-joined list. resolveProxy must NOT run on the default
 * session - applySessionProxy points that one at the app's own
 * tunnel, which would flag the app itself. A dedicated probe
 * partition is never reconfigured, so it stays in 'system'
 * proxy mode and reports the OS setting (VPN clients included).
 * If partitioning is unavailable, fall back to the default
 * session and strip the app's own tunnel address.
 */
async function resolveSystemProxy(url) {
  const target = typeof url === 'string' && /^https?:\/\//.test(url) ? url : 'https://www.youtube.com/';
  try {
    if (!probeSession && session && typeof session.fromPartition === 'function') {
      probeSession = session.fromPartition('kaman-probe');
    }
    if (probeSession) return await probeSession.resolveProxy(target);
  } catch (_) { /* fall through to the default session */ }
  try {
    const raw = await session.defaultSession.resolveProxy(target);
    if (tunnel && tunnel.usingTunnel && tunnel.port) {
      const own = `127.0.0.1:${tunnel.port}`;
      const parts = String(raw).split(';').map((s) => s.trim())
        .filter((s) => s && !s.includes(own));
      return parts.length ? parts.join('; ') : 'DIRECT';
    }
    return raw;
  } catch (_) { return ''; }
}
ipcMain.handle('net:systemProxy', async (_e, url) => resolveSystemProxy(url));

/**
 * The user's own OS proxy as a yt-dlp --proxy URL (v6.1.6,
 * TikTok): resolveProxy's answer parsed by routes, or '' when
 * nothing is configured. The tunnel's own address never reaches
 * here - resolveSystemProxy strips it.
 */
async function systemProxyFor(url) {
  const raw = await resolveSystemProxy(url).catch(() => '');
  return routes.systemProxyForResolveProxy(raw);
}

// Liveness of the OS proxy, cached 5 minutes per proxy+host
// (v6.1.6): a configured proxy is not a working one - the VPN
// may have died with its setting still on, which is exactly the
// failure the NO_PROXY hardening (src/yt.js _spawnEnv) protects
// the direct route against. A quick curl through the proxy to
// the destination itself decides: any HTTP answer (even a 403)
// proves the proxy delivers, 000 means it does not. The cache
// keeps the ladder from paying the probe on every retry; a proxy
// that dies mid-session is re-probed at most 5 minutes later,
// and a failed attempt still falls through to the next route.
const systemProxyAliveCache = new Map(); // key -> { at, alive }
function systemProxyAlive(proxy, url) {
  const host = (() => { try { return new URL(url).hostname; } catch (_) { return String(url || ''); } })();
  const key = `${proxy}|${host}`;
  const hit = systemProxyAliveCache.get(key);
  if (hit && Date.now() - hit.at < 300000) return Promise.resolve(hit.alive);
  return new Promise((resolve) => {
    execFile(process.platform === 'win32' ? 'curl.exe' : 'curl',
      ['--proxy', proxy, '--max-time', '15', '-s', '-o', process.platform === 'win32' ? 'nul' : '/dev/null', '-w', '%{http_code}', url],
      { windowsHide: true, timeout: 12000 },
      (err, stdout) => {
        if (err && err.code === 'ENOENT') { resolve(false); return; }
        const code = parseInt(String(stdout || '').trim(), 10);
        const alive = Number.isFinite(code) && code >= 200 && code < 500;
        // Round 7, item 7: a failed probe must not be cached - the
        // TikTok probe took 8,042 ms once, just over the old 8 s
        // cap, and the failure was then cached dead for 5 minutes
        // while the proxy itself was alive. Only a live answer is
        // worth remembering.
        if (alive) systemProxyAliveCache.set(key, { at: Date.now(), alive });
        resolve(alive);
      });
  });
}

/**
 * Round 25, VPN separation: true while the app's own
 * connection is separated from the system VPN - the tunnel
 * manager owns the live answer (mode + adapter snapshot).
 */
function separatedFromSystem() {
  return !!(tunnel && typeof tunnel.isSeparated === 'function' && tunnel.isSeparated());
}

/**
 * The live system (OS/VPN) proxy for one URL, or '' (round 7,
 * items 7/15): systemProxyFor resolves it, systemProxyAlive
 * proves it answers - the same pair the engine's getSystemProxy
 * hook uses. 'tunnel' mode never uses it: that mode means the
 * app's own separate connection only.
 */
async function liveSystemProxy(url) {
  if (state.get('tunnelMode', 'auto') === 'tunnel') return '';
  // Round 25, VPN separation: while separated, no app call
  // rides the system proxy - see the getSystemProxy hook.
  if (separatedFromSystem()) return '';
  const proxy = await systemProxyFor(url).catch(() => '');
  if (!proxy) return '';
  const alive = await systemProxyAlive(proxy, url).catch(() => false);
  return alive ? proxy : '';
}

// yt-dlp operations
// Per-site routing (mission section 7.3): the best route depends on the
// destination, not just the country. YouTube from Iran needs the tunnel
// (direct hits a bot wall), while TikTok geo-blocks the tunnel exit
// (HTTP 451) and works direct. Extraction calls therefore try the
// preferred route first and fall back to the other route on failure.
// 'direct' as proxy is an explicit renderer request for a direct route.
function withProxy(proxy) {
  if (proxy === 'direct') return '';
  // 'direct-first' (v6.1.0, Iranian hosts): a spawn through this
  // helper goes DIRECT. The fallback half of direct-first lives
  // with the callers that can retry - the extraction handlers
  // use directFirstAttempts() below, downloads are flipped to
  // the tunnel by the queue when the direct attempt fails.
  if (proxy === 'direct-first') return '';
  if (proxy) return proxy;
  // Unpinned call: the connection mode decides (v6.0.0). 'direct'
  // never touches the tunnel. 'tunnel' with its route down must
  // NOT quietly become a direct call on the user's connection -
  // the one unpinned caller is the download spawn, and failing
  // here lets the queue's auto-retry pick the job up again once
  // the app's own connection is back.
  const mode = state.get('tunnelMode', 'auto');
  if (mode === 'direct') return '';
  if (mode === 'tunnel' && !(tunnel && tunnel.usingTunnel)) {
    throw new Error('tunnel-unavailable');
  }
  return (tunnel && tunnel.usingTunnel) ? tunnel.proxyUrl() : '';
}
/**
 * The info-family handlers below resolve their route from the
 * tunnel's live state at call time (withProxy / routeOrder, and
 * igCurlGet for the Instagram API call). Exactly like yt:download,
 * they first wait for the tunnel attempt to settle when the
 * renderer did not pin a route: a fetch fired in the first
 * moments after launch otherwise reads usingTunnel=false, goes
 * out direct and fails once (cold-start race - see the v4.1.0
 * DEV-NOTES). tunnel.ensure() hands back the in-flight run, so
 * this waits for the settle itself, not just for a run to start.
 * A pinned route ('direct' or an explicit proxy) skips the wait,
 * and once the tunnel is up this is a no-op.
 */
async function settleRoute(proxy) {
  if (!proxy && tunnel) {
    try {
      // Bounded wait (v4.8): this used to await ensure() for as
      // long as a rebuild took - with four recipe attempts and
      // their verifications, minutes - so after any connection
      // hiccup every fetch, scan and preview in the app sat frozen
      // behind the "connection check" (the owner's repeat report).
      // A healthy settle returns instantly; 2.5 s covers the
      // cold-start race this wait exists for. A rebuild still runs
      // to completion in the background, and callers fall back per
      // route (withRouteFallback) meanwhile.
      await Promise.race([
        tunnel.ensure(),
        new Promise((r) => setTimeout(r, 2500)),
      ]);
    } catch (_) { /* proceed on current route */ }
  }
}
/**
 * Round 17, item 1a: wait until an in-flight tunnel bring-up
 * settles (tunnel up, or the attempt over with the tunnel still
 * down), capped at capMs. Resolves true when the tunnel came up.
 * Only for a bring-up that is actually running: when nothing is
 * in flight the attempt already ended, so there is nothing to
 * wait for and it resolves false at once.
 */
async function waitForTunnelUp(capMs = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < capMs) {
    if (tunnel && tunnel.usingTunnel && tunnel.port) return true;
    if (!tunnel || !tunnel.ensureRunning) return false;
    await new Promise((r) => setTimeout(r, 500));
  }
  return !!(tunnel && tunnel.usingTunnel && tunnel.port);
}
function routeOrder() {
  // The connection mode bounds the fallback (v6.0.0): 'direct'
  // (my own connection) never touches the tunnel; 'tunnel'
  // (the app's own separate connection) never falls back to
  // the user's connection - when its route is down the call
  // fails honestly instead of leaking onto the wrong network.
  const mode = state.get('tunnelMode', 'auto');
  const t = (tunnel && tunnel.usingTunnel) ? tunnel.proxyUrl() : '';
  if (mode === 'direct') return [''];
  if (mode === 'tunnel') return t ? [t] : [];
  return t ? [t, ''] : [''];
}
/**
 * The attempt order for a 'direct-first' call (v6.1.0): the
 * user's own connection first, the app's separate connection
 * second - in every connection mode, per the owner's order for
 * Iranian hosts. When the tunnel is down the order is just the
 * direct route.
 */
function directFirstAttempts() {
  const t = (tunnel && tunnel.usingTunnel) ? tunnel.proxyUrl() : '';
  return t ? ['', t] : [''];
}
async function withRouteFallback(fn, opts, attempts) {
  let lastErr = null;
  for (const p of attempts || routeOrder()) {
    try { return await fn(p); } catch (e) {
      lastErr = e;
      // A bot wall is the platform's application-level answer, not
      // a reachability failure: the other route presents the same
      // account-less client and gets the same wall, so retrying it
      // only doubles the user's wait (v5.0.1 stress finding).
      if (opts && opts.stopOnBotWall && isBotWall(e && e.message)) throw e;
      // Round 14, item 3: an info timeout already spent the whole
      // time budget inside - the other route would burn a second
      // budget on the same dead network, so the wait ends here.
      // Round 15, item 1: a cancelled check is over too.
      if (/info-timeout|info-cancelled/.test(String(e && e.message || ''))) throw e;
      // 6.2.33: a definitive not-found verdict (dead link) is
      // terminal the same way - retrying it on the other
      // route burned minutes on a dead Bilibili id.
      if (/video unavailable|no-media-found|aparat-channel-not-found|github-not-found|play-not-found/.test(String(e && e.message || ''))) throw e;
    }
  }
  throw lastErr || new Error('request failed');
}
// Site blocking: the built-in adult list is always on and cannot be
// configured by the user (v3.1 product decision). Enforced here so no
// code path in the renderer can bypass it.
function assertNotBlocked(url) {
  if (providers.isBlocked(url)) {
    throw new Error('blocked-by-user-list');
  }
}
ipcMain.handle('yt:search', async (_e, q, proxy, opts) => {
  await settleRoute(proxy);
  opts = await resolveSessionOpts(opts || null);
  if (proxy === 'direct-first') return withRouteFallback((p) => yt.search(q, p, opts), null, directFirstAttempts());
  if (proxy) return yt.search(q, withProxy(proxy), opts);
  return withRouteFallback((p) => yt.search(q, p, opts));
});

/** Fetch through the app session (follows the tunnel proxy rules). */
function sessionFetch(url, opts) {
  const ses = session && session.defaultSession;
  if (ses && typeof ses.fetch === 'function') return ses.fetch(url, opts);
  return fetch(url, opts);
}

/**
 * Spotify / Apple Music track links: DRM-locked, no direct download
 * exists. Read the track title/artist from public metadata, search
 * YouTube for the same track, and return the match's info flagged
 * with streamMatch so the UI can say what happened.
 */
async function streamMatchInfo(url, proxy, opts) {
  const source = streammatch.streamSource(url);
  let query = '';
  let entKind = '';
  try {
    if (source === 'spotify') {
      const res = await sessionFetch(
        `https://open.spotify.com/oembed?url=${encodeURIComponent(url)}`);
      if (res.ok) query = streammatch.spotifyQuery(await res.json());
      // Shows/episodes/artists: oEmbed often has no author (bare
      // title only), which makes the YouTube search useless. The
      // embed page's entity carries name + subtitle; prefer the
      // longer, more specific query when it answers (6.2.10).
      const ent = streammatch.spotifyEntity(url);
      if (ent) entKind = ent.kind;
      if (ent) {
        try {
          const eres = await sessionFetch(
            `https://open.spotify.com/embed/${ent.kind}/${ent.id}`,
            { headers: { 'User-Agent': 'Mozilla/5.0' } });
          if (eres.ok) {
            const eq = streammatch.spotifyEmbedQuery(await eres.text());
            // Show/episode: the embed name+subtitle always wins;
            // oEmbed can carry the long marketing title, and
            // preferring the longer query searched that verbatim
            // and found nothing (6.2.11, owner report 2026-12-14).
            if (eq && (ent.kind === 'show' || ent.kind === 'episode' || eq.length > query.length)) query = eq;
          }
        } catch (_) { /* oEmbed query stands */ }
      }
    } else if (source === 'apple') {
      entKind = streammatch.appleEntity(url);
      const res = await sessionFetch(url, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15' },
      });
      if (res.ok) query = streammatch.appleQuery(await res.text());
    }
  } catch (_) { query = ''; }
  // Show/episode with only the long oEmbed marketing title left
  // (embed read failed): search the short title, not the slogan.
  if ((entKind === 'show' || entKind === 'episode') && query) {
    query = streammatch.cleanShowQuery(query);
  }
  if (!query) return null;
  const call = (fn) => (proxy === 'direct-first'
    ? withRouteFallback(fn, null, directFirstAttempts())
    : (proxy ? fn(withProxy(proxy)) : withRouteFallback(fn)));
  // Search with and without the "audio" suffix and merge: for a
  // podcast/audiobook show the suffixed search can return only
  // hits whose info extraction fails (owner report 2026-12-14,
  // Spotify show -> raw "yt-dlp failed").
  const seen = new Set();
  const videos = [];
  for (const q of streammatch.searchQueries(query, entKind)) {
    let hits = [];
    try { hits = await call((p) => yt.search(q, p, opts || null)); } catch (_) { hits = []; }
    for (const h of hits || []) {
      if (h && h.type === 'video' && h.url && !seen.has(h.url)) {
        seen.add(h.url); videos.push(h);
      }
    }
    if (streammatch.rankHits(query, videos, entKind).length >= 5) break;
  }
  const ranked = streammatch.rankHits(query, videos, entKind).slice(0, 5);
  videos.length = 0;
  videos.push(...ranked);
  // Round 7, item 32: no YouTube match is a real state with a
  // next step, not a dead end - the info result carries
  // matchStatus 'none' plus the searched title.
  if (!videos.length) return streammatch.noMatchInfo(source, query, url);
  let lastErr = null;
  for (const hit of videos) {
    try {
      const info = await call((p) => yt.info(hit.url, p, opts || null));
      info.streamMatch = { source, query };
      return info;
    } catch (e) { lastErr = e; }
  }
  // Every hit failed extraction: that is the plain no-match state
  // with the searched title, never the raw engine error.
  void lastErr;
  return streammatch.noMatchInfo(source, query, url);
}

/* ------------------------------------------------ Google Play --------
 * The Play protocol client (src/gplayapi.js) performs its calls
 * through curl - the transport src/ig.js already uses for
 * Instagram's api - because curl speaks the SOCKS tunnel natively
 * and streams binary protobuf without encoding surprises. The
 * proxy is bound per route attempt; when curl is missing entirely
 * the session fetch is the fallback (it follows the app session's
 * own proxy rules, like the other main-process fetches).
 */
let playBodySeq = 0;
function playHttpViaCurl(req, proxy) {
  return new Promise((resolve, reject) => {
    // The request body goes through a temp file, never stdin:
    // Node's execFile input pipe and curl's stdin read deadlock
    // on Windows (proven live - see src/gplayapi.js curlArgsFor).
    let bodyFile = '';
    if (req.body) {
      bodyFile = path.join(require('os').tmpdir(), `kaman-play-${process.pid}-${++playBodySeq}.bin`);
      try { fs.writeFileSync(bodyFile, req.body); } catch (_) { bodyFile = ''; }
    }
    const cleanup = () => { if (bodyFile) { try { fs.unlinkSync(bodyFile); } catch (_) { /* gone */ } } };
    execFile(process.platform === 'win32' ? 'curl.exe' : 'curl',
      playclient.curlArgsFor(req, proxy, bodyFile || undefined),
      {
        windowsHide: true, timeout: 180000, maxBuffer: 32 * 1024 * 1024,
        encoding: 'buffer',
      },
      (err, stdout) => {
        cleanup();
        if (err && err.code === 'ENOENT') { reject(err); return; }
        const parsed = playclient.parseCurlBuffer(stdout || Buffer.alloc(0));
        // A parsed answer counts only when it is whole: a route
        // that drops mid-body leaves a truncated payload whose
        // status line still parses, and acting on half a protobuf
        // (or half a session) corrupts everything downstream.
        const whole = parsed.status
          && (!err || parsed.contentLength < 0
            || parsed.body.length >= parsed.contentLength);
        if (whole) { resolve(parsed); return; }
        const e = new Error('play request failed (curl)');
        e.transport = true;
        reject(e);
      });
  });
}

async function playHttpViaFetch(req) {
  try {
    const res = await sessionFetch(req.url, {
      method: req.method || 'GET',
      headers: req.headers || {},
      body: req.body || undefined,
    });
    return { status: res.status, body: Buffer.from(await res.arrayBuffer()) };
  } catch (_) {
    const e = new Error('play request failed (fetch)');
    e.transport = true;
    throw e;
  }
}

function playHttp(proxy) {
  return (req) => playHttpViaCurl(req, proxy).catch((e) => {
    if (e && e.code === 'ENOENT') return playHttpViaFetch(req);
    throw e;
  });
}

/**
 * One Play client per route attempt; the anonymous session cache
 * is shared across attempts through app state (a session is not
 * bound to the route that minted it). The session belongs to
 * Aurora's anonymous pool - no user credential is ever involved.
 */
function playClientFor(proxy) {
  return playclient.createPlayClient({
    http: playHttp(proxy),
    cacheGet: () => state.get('playSessionV1', null),
    cacheSet: (v) => state.set('playSessionV1', v),
  });
}

/**
 * Google Play app links (v4.3): the app speaks the Play protocol
 * itself - an anonymous dispenser session, then details, purchase
 * and delivery - so the card carries the app's real name,
 * developer, version and total size, and the download is the very
 * file set Google serves (base APK + split APKs + OBB / asset
 * packs), each with the SHA-256 Play declares for it. The icon
 * still comes from the store page's public meta, best effort.
 * Protocol refusals surface as their stable codes (play-paid,
 * play-not-found, ...) - the renderer's friendlyError owns the
 * wording.
 */
async function playInfo(url, proxy) {
  const pkg = gplay.playPackageId(url);
  let meta = { title: '', icon: '' };
  try {
    const res = await sessionFetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
    });
    if (res.ok) meta = gplay.parseStoreMeta(await res.text());
  } catch (_) { /* the icon is decoration; the protocol carries the card */ }
  const locales = gplay.deliveryLocales(state.get('language', 'fa'));
  // The route ladder (v6.1.4 per-route retry, extended v6.1.8,
  // round 8): a dispenser refusal is per-egress, not per-app -
  // round 7 saw direct 403 while the tunnel minted a session,
  // round 8 saw the VPN egress 403 while direct and two fresh
  // tunnel draws all minted one - so a refusal on one route must
  // not end the call, and the ladder must not stop at the routes
  // the snapshot happened to offer. Per-APP verdicts
  // (play-not-found, play-paid, play-not-supported) are the same
  // on every route, so they still throw at once. A run out of
  // routes reports play-service-down (the protocol's own
  // contract: transport failures finally report as service-down).
  const mode = state.get('tunnelMode', 'auto');
  const pinned = !!(proxy && proxy !== 'direct-first');
  const attempts = proxy === 'direct-first' ? directFirstAttempts()
    : (proxy ? [withProxy(proxy)] : routeOrder());
  const tried = new Set(attempts);
  let resolved = null;
  const tryResolve = async (p) => {
    try {
      resolved = await playClientFor(p).resolve(pkg, locales);
      return true;
    } catch (e) {
      // v6.1.4: a per-ROUTE refusal tries the next route, not just a
      // transport failure.
      if (e && (e.code === 'play-transport' || e.code === 'play-service-down')) return false;
      throw new Error((e && e.code) || 'play-service-down');
    }
  };
  for (const p of attempts) {
    if (await tryResolve(p)) break;
  }
  // The user's own OS proxy (their VPN), when the call was not
  // pinned to a route - the step the engine ladder has had since
  // v6.1.6 and this path never did. liveSystemProxy already
  // returns '' in 'tunnel' mode and when nothing answers, so the
  // mode rule lives there, not here.
  if (!resolved && !pinned) {
    const sp = await liveSystemProxy(gplay.DISPENSER_URLS[0]).catch(() => '');
    if (sp && !tried.has(sp)) {
      tried.add(sp);
      await tryResolve(sp);
    }
  }
  // One fresh tunnel draw: a new egress from the pool. This is the
  // step the round-7 failure needed - the tunnel down at call
  // time left only the direct route, which the dispenser was
  // refusing that morning, and the call died although a fresh
  // draw minted a session minutes later. The rebuild is the
  // guarded one the watchdog uses, so overlapping callers share
  // it instead of restarting twice; the wait is capped at 5
  // minutes like the engine's fresh-draw hook, and a rebuild
  // still running when the cap hits simply means this step has
  // no proxy to try. 'direct' mode never starts the tunnel -
  // that mode means the user's own connection only. A fresh
  // proxy is tried even when its port matches an old one: the
  // rebuild guarantees a new process behind it.
  if (!resolved && !pinned && mode !== 'direct' && tunnel && typeof tunnel.rebuild === 'function') {
    try {
      await Promise.race([
        tunnel.rebuild().catch(() => {}),
        new Promise((r) => setTimeout(r, 300000)),
      ]);
    } catch (_) { /* the step below reads the live state */ }
    const fresh = (tunnel.usingTunnel && tunnel.port) ? tunnel.proxyUrl() : '';
    if (fresh) await tryResolve(fresh);
  }
  if (!resolved) throw new Error('play-service-down');
  const { details, delivery } = resolved;
  const files = gplay.shapeFiles(pkg, details.versionCode, delivery);
  const cookie = gplay.cookieHeader(delivery.cookies);
  const headers = cookie ? { Cookie: cookie } : {};
  return {
    type: 'play', pkg, url,
    title: details.title || meta.title || pkg,
    developer: details.creator || '',
    versionString: details.versionString || '',
    versionCode: details.versionCode || 0,
    icon: meta.icon || '',
    files: files.map((f) => ({ ...f, headers })),
    totalSize: files.reduce((a, f) => a + (f.size || 0), 0),
  };
}

/**
 * Instagram session for api/v1, two sources (v4.2):
 *  - the in-app login (primary): the session stored from the login
 *    window's own session store when the user logged in there;
 *  - the cookies FILE of the Instagram platform's account
 *    (advanced alternative), parsed into a header.
 * Browser mode resolves to no session - nothing in the app ever
 * materialises a browser's cookies outside yt-dlp (see src/ig.js).
 */
/* The stored Instagram session is a bearer credential (the
 * full cookie header, sessionid included), so at rest it gets
 * the same treatment as the remembered scan passwords (v5.0.4,
 * team review): safeStorage ciphertext or nothing. When OS
 * encryption is unavailable the session lives only in memory
 * for this run - the persistent login partition can always
 * re-derive it on the next poll. */
let igSessionMem = null;
function igStoreSession(built) {
  igSessionMem = built || null;
  if (!built) { state.set('igWebSession', null); return; }
  if (safeStorage && safeStorage.isEncryptionAvailable()) {
    try {
      state.set('igWebSession', { enc: safeStorage.encryptString(JSON.stringify(built)).toString('base64') });
      return;
    } catch (_) { /* fall through to memory-only */ }
  }
  state.set('igWebSession', null);
}
function igLoadSession() {
  if (igSessionMem) return igSessionMem;
  const stored = state.get('igWebSession');
  if (!stored) return null;
  if (stored.enc) {
    if (!safeStorage || !safeStorage.isEncryptionAvailable()) return null;
    try {
      const parsed = JSON.parse(safeStorage.decryptString(Buffer.from(String(stored.enc), 'base64')));
      if (parsed && parsed.header) { igSessionMem = parsed; return parsed; }
    } catch (_) { /* corrupt entry */ }
    return null;
  }
  if (stored.header) {
    // Legacy plaintext entry from before v5.0.4: use it, and
    // re-store it encrypted so the plaintext does not stay.
    igStoreSession(stored);
    return stored;
  }
  return null;
}

async function igSession(opts) {
  if (opts && opts.igWebLogin) {
    return igLoadSession();
  }
  if (opts && opts.cookiesFile) {
    try { return ig.cookieHeaderFromText(fs.readFileSync(String(opts.cookiesFile), 'utf8')); }
    catch (_) { return null; }
  }
  return null;
}

/* ------------------------------------------- Instagram in-app login --
 * The user logs in on Instagram's OWN page in a dedicated window
 * with its own persistent session ('persist:kaman-ig'). The app
 * never sees or stores the password - it is typed into Instagram's
 * page, inside Instagram's session. After a login lands (a
 * sessionid cookie exists), the main process reads that session's
 * cookies and stores the built session for igApiGet - the same
 * cookies a browser would hold. If Instagram interrupts with a
 * verification (challenge/checkpoint) page, the window stays open
 * for the user to finish it there and the renderer is told to say
 * so in plain words. */
const IG_PARTITION = 'persist:kaman-ig';
let igLoginWin = null;
let igLoginTimer = null;

function igSessionEvent(payload) {
  if (win) win.webContents.send('ig:session', payload);
}
async function igReadWebSession() {
  try {
    const ses = session.fromPartition(IG_PARTITION);
    const cookies = await ses.cookies.get({ url: 'https://www.instagram.com' });
    return ig.sessionFromCookies(cookies);
  } catch (_) { return null; }
}
async function igPollLogin() {
  const built = await igReadWebSession();
  if (built) {
    igStoreSession(built);
    igSessionEvent({ loggedIn: true, challenge: false });
    if (igLoginWin && !igLoginWin.isDestroyed()) igLoginWin.close();
    return true;
  }
  return false;
}
ipcMain.handle('ig:login', async () => {
  if (igLoginWin && !igLoginWin.isDestroyed()) { igLoginWin.focus(); return true; }
  const ses = session.fromPartition(IG_PARTITION);
  // The login page itself may be filtered: give this session the
  // same route the app session uses.
  try {
    const rules = tunnel && tunnel.usingTunnel ? `socks5://127.0.0.1:${tunnel.port}` : '';
    await ses.setProxy({ mode: rules ? 'fixed_servers' : 'direct', proxyRules: rules, proxyBypassRules: '<local>' });
  } catch (_) { /* direct it is */ }
  igLoginWin = new BrowserWindow({
    width: 460, height: 720, title: 'Instagram',
    autoHideMenuBar: true,
    webPreferences: { partition: IG_PARTITION, contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  hookLoginWindow(igLoginWin, ses);
  igLoginWin.loadURL('https://www.instagram.com/accounts/login/', { userAgent: LOGIN_CHROME_UA });
  const onNav = (_e, url) => {
    if (/\/(challenge|checkpoint|two_factor|accounts\/suspended)/.test(String(url || ''))) {
      igSessionEvent({ loggedIn: false, challenge: true });
    }
    igPollLogin().catch(() => {});
  };
  igLoginWin.webContents.on('did-navigate', onNav);
  igLoginWin.webContents.on('did-navigate-in-page', onNav);
  igLoginTimer = setInterval(() => { igPollLogin().catch(() => {}); }, 2500);
  igLoginWin.on('closed', () => {
    igLoginWin = null;
    if (igLoginTimer) { clearInterval(igLoginTimer); igLoginTimer = null; }
    igPollLogin().catch(() => {});
  });
  return true;
});
ipcMain.handle('ig:logout', async () => {
  try {
    const ses = session.fromPartition(IG_PARTITION);
    const cookies = await ses.cookies.get({ url: 'https://www.instagram.com' });
    for (const c of cookies) {
      const url = `https://${c.domain.replace(/^\./, '')}${c.path || '/'}`;
      await ses.cookies.remove(url, c.name).catch(() => {});
    }
    await ses.clearStorageData({ storages: ['localstorage', 'indexdb', 'serviceworkers'] }).catch(() => {});
  } catch (_) { /* nothing to clear */ }
  igStoreSession(null);
  igSessionEvent({ loggedIn: false, challenge: false });
  return true;
});
ipcMain.handle('ig:sessionGet', async () => {
  if (igLoadSession()) return { loggedIn: true, challenge: false };
  // A login may have completed in a previous run: the partition is
  // persistent, so re-read it once before declaring logged-out.
  const built = await igReadWebSession();
  if (built) { igStoreSession(built); return { loggedIn: true, challenge: false }; }
  return { loggedIn: false, challenge: false };
});

/* --------------------------------- in-app login, yt-dlp platforms --
 * The generalization of the Instagram login above (owner's
 * directive: the capability is not Instagram-only). Each of
 * YouTube / TikTok / X / Pinterest gets the same treatment: its
 * own login window on the platform's OWN login page, in its own
 * persistent partition ('persist:kaman-<id>'), the same card
 * states and the same security model - the password is typed into
 * the platform's page and never touches the app.
 *
 * The difference is only in what the session feeds: yt-dlp takes
 * cookies from a FILE, so the partition's platform cookies are
 * converted (src/weblogin.js, pure) into a Netscape file in the
 * user-data dir, and the IPC layer rewrites a { webLogin: <id> }
 * opts/job flag into { cookiesFile: <that file> } before anything
 * reaches the engine - from there on it is the exact file plumbing
 * the advanced cookies-file mode has always used, and the bot-wall
 * client rotation stays off because cookies are in use. */
const wlWins = new Map();   // platformId -> BrowserWindow
const wlTimers = new Map(); // platformId -> interval id

function wlSessionEvent(payload) {
  if (win) win.webContents.send('wl:session', payload);
}
function wlCookiesPath(id) {
  return path.join(app.getPath('userData'), 'weblogin-cookies', `${id}.txt`);
}
async function wlPartitionProxy(ses) {
  // The login pages themselves may be filtered: give these
  // sessions the same route the app session uses (as IG's does).
  try {
    const rules = tunnel && tunnel.usingTunnel ? `socks5://127.0.0.1:${tunnel.port}` : '';
    await ses.setProxy({ mode: rules ? 'fixed_servers' : 'direct', proxyRules: rules, proxyBypassRules: '<local>' });
  } catch (_) { /* direct it is */ }
}
/**
 * Rebuild one platform's derived cookies file from its login
 * partition. Returns the file path when a live session exists;
 * with no session, removes any stale file and returns null.
 * The write is skipped when the content is unchanged.
 */
async function wlRefreshFile(id) {
  const spec = weblogin.specFor(id);
  if (!spec) return null;
  let cookies = [];
  try { cookies = await session.fromPartition(weblogin.partitionFor(id)).cookies.get({}); }
  catch (_) { return null; }
  const text = weblogin.sessionFileText(cookies, spec);
  const file = wlCookiesPath(id);
  if (!text) {
    try { fs.rmSync(file, { force: true }); } catch (_) { /* none */ }
    return null;
  }
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    let cur = '';
    try { cur = fs.readFileSync(file, 'utf8'); } catch (_) { /* new */ }
    if (cur !== text) fs.writeFileSync(file, text, 'utf8');
  } catch (_) { return null; }
  return file;
}
async function wlHasSession(id) {
  const spec = weblogin.specFor(id);
  if (!spec) return false;
  try {
    const cookies = await session.fromPartition(weblogin.partitionFor(id)).cookies.get({});
    return weblogin.hasSession(cookies, spec);
  } catch (_) { return false; }
}
async function wlPollLogin(id) {
  if (await wlHasSession(id)) {
    await wlRefreshFile(id);
    wlSessionEvent({ platform: id, loggedIn: true, challenge: false });
    const w = wlWins.get(id);
    if (w && !w.isDestroyed()) w.close();
    return true;
  }
  return false;
}
ipcMain.handle('wl:login', async (_e, id) => {
  const spec = weblogin.specFor(id);
  if (!spec) return false;
  const existing = wlWins.get(id);
  if (existing && !existing.isDestroyed()) { existing.focus(); return true; }
  const ses = session.fromPartition(weblogin.partitionFor(id));
  await wlPartitionProxy(ses);
  const w = new BrowserWindow({
    width: 480, height: 760, title: spec.title,
    autoHideMenuBar: true,
    webPreferences: { partition: weblogin.partitionFor(id), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  wlWins.set(id, w);
  hookLoginWindow(w, ses);
  w.loadURL(spec.loginUrl, { userAgent: LOGIN_CHROME_UA });
  const onNav = (_ev, url) => {
    if (spec.challengePattern.test(String(url || ''))) {
      wlSessionEvent({ platform: id, loggedIn: false, challenge: true });
    }
    wlPollLogin(id).catch(() => {});
  };
  w.webContents.on('did-navigate', onNav);
  w.webContents.on('did-navigate-in-page', onNav);
  wlTimers.set(id, setInterval(() => { wlPollLogin(id).catch(() => {}); }, 2500));
  w.on('closed', () => {
    wlWins.delete(id);
    const t = wlTimers.get(id);
    if (t) { clearInterval(t); wlTimers.delete(id); }
    wlPollLogin(id).catch(() => {});
  });
  return true;
});
ipcMain.handle('wl:logout', async (_e, id) => {
  if (!weblogin.specFor(id)) return false;
  try {
    const ses = session.fromPartition(weblogin.partitionFor(id));
    const cookies = await ses.cookies.get({});
    for (const c of cookies) {
      const url = `https://${c.domain.replace(/^\./, '')}${c.path || '/'}`;
      await ses.cookies.remove(url, c.name).catch(() => {});
    }
    await ses.clearStorageData({ storages: ['localstorage', 'indexdb', 'serviceworkers'] }).catch(() => {});
  } catch (_) { /* nothing to clear */ }
  try { fs.rmSync(wlCookiesPath(id), { force: true }); } catch (_) { /* none */ }
  wlSessionEvent({ platform: id, loggedIn: false, challenge: false });
  return true;
});
ipcMain.handle('wl:sessionGet', async (_e, id) => {
  if (!weblogin.specFor(id)) return { loggedIn: false, challenge: false };
  const loggedIn = await wlHasSession(id);
  if (loggedIn) await wlRefreshFile(id);
  return { loggedIn, challenge: false };
});
/**
 * Boot + live maintenance of the derived files: regenerate each
 * platform's file from its persistent partition (a login from a
 * previous run keeps working), and keep it in step when the
 * partition's cookies change - a login landing, a logout on the
 * site, a session expiring.
 */
function initWebLogins() {
  for (const id of weblogin.PLATFORM_IDS) {
    wlRefreshFile(id).catch(() => {});
    try {
      session.fromPartition(weblogin.partitionFor(id)).cookies.on('changed', () => {
        wlRefreshFile(id).catch(() => {});
      });
    } catch (_) { /* partition unavailable - lazy refresh still covers it */ }
  }
}
/**
 * Translate the renderer's { webLogin: <id> } flag into the
 * cookies-file plumbing, at the IPC boundary. Returns the opts
 * to hand the engine: with a stored login, { cookiesFile } (any
 * file the user picked themselves still wins - an explicit choice
 * beats the captured one); without one, the flag drops and the
 * call runs anonymously, like 'off'.
 */
async function resolveSessionOpts(opts) {
  if (!opts || !opts.webLogin) return opts || null;
  const out = { ...opts };
  const id = String(out.webLogin);
  delete out.webLogin;
  const file = await wlRefreshFile(id).catch(() => null);
  if (file && !out.cookiesFile) out.cookiesFile = file;
  return out;
}

/**
 * One api/v1 GET through the system curl. The transport had to
 * leave the fetch stack: Electron's session fetch answers a
 * redirect:'manual' call with an OPAQUE redirect (status 0, no
 * Location header, empty URL), so the anonymous 302-to-login -
 * the exact response igResponseVerdict maps to the account
 * refusal - never reached the verdict and the caller collapsed
 * to the generic fetch-failed message (packaged verification,
 * release-v4.1.0 DEV-NOTES). curl -i exposes the raw status line
 * and Location instead. Route mirrors the app session: the
 * tunnel proxy while it is up, direct otherwise. Rejects ONLY
 * when the spawn itself fails (curl missing - ENOENT); a curl
 * run that got no HTTP answer resolves with status 0, which the
 * verdict maps to a plain error like any other API failure.
 */
function igCurlGet(url, session) {
  return new Promise((resolve, reject) => {
    const proxy = tunnel && tunnel.usingTunnel ? tunnel.proxyUrl() : '';
    const args = ig.curlArgsFor(url, { proxy, session });
    execFile(process.platform === 'win32' ? 'curl.exe' : 'curl', args,
      { windowsHide: true, timeout: 40000, maxBuffer: 16 * 1024 * 1024 },
      async (err, stdout) => {
        if (err && err.code === 'ENOENT') return reject(err);
        const first = ig.parseCurlOutput(String(stdout || ''));
        // Round 7: the tunnel egress is the one Instagram
        // rate-limits anonymously (login redirect / status 0) -
        // retry once through the user's own system proxy before
        // giving up, exactly like the engine ladder does.
        const verdict = ig.igResponseVerdict(first.status, first.location, url);
        if ((verdict !== 'ok') && state.get('tunnelMode', 'auto') !== 'tunnel') {
          const sp = await liveSystemProxy(url).catch(() => '');
          if (sp && sp !== proxy) {
            const args2 = ig.curlArgsFor(url, { proxy: sp, session });
            execFile(process.platform === 'win32' ? 'curl.exe' : 'curl', args2,
              { windowsHide: true, timeout: 40000, maxBuffer: 16 * 1024 * 1024 },
              (err2, stdout2) => {
                if (err2 && err2.code === 'ENOENT') return reject(err2);
                resolve(ig.parseCurlOutput(String(stdout2 || '')));
              });
            return;
          }
        }
        resolve(first);
      });
  });
}

/**
 * The pre-curl fetch transport, kept only as the fallback for a
 * machine with no curl at all (the spawn failed with ENOENT).
 * Same verdict mapping; on this stack a manual-redirect answer
 * degrades to the opaque status 0, i.e. a plain API error.
 */
async function igApiGetViaFetch(path, session) {
  const res = await sessionFetch(`https://i.instagram.com/api/v1/${path}`, {
    headers: ig.igHeaders(session),
    redirect: 'manual',
  });
  const verdict = ig.igResponseVerdict(
    res.status,
    res.headers && typeof res.headers.get === 'function' ? res.headers.get('location') : '',
    res.url || '');
  if (verdict === 'account') throw new Error('ig-account-needed');
  if (verdict !== 'ok') throw new Error(`instagram api HTTP ${res.status}`);
  return res.json();
}

async function igApiGet(path, session) {
  const url = `https://i.instagram.com/api/v1/${path}`;
  let got;
  try {
    got = await igCurlGet(url, session);
  } catch (e) {
    if (e && e.code === 'ENOENT') return igApiGetViaFetch(path, session);
    throw e;
  }
  const verdict = ig.igResponseVerdict(got.status, got.location, url);
  if (verdict === 'account') throw new Error('ig-account-needed');
  if (verdict !== 'ok') throw new Error(`instagram api HTTP ${got.status}`);
  if (!got.json) throw new Error('instagram api invalid json');
  return got.json;
}

/**
 * Instagram posts / reels / stories / profile pictures via api/v1
 * (src/ig.js): full carousels and photo posts, which stock yt-dlp
 * cannot deliver. A session refusal (401/429, or the anonymous
 * login redirect - see ig.igResponseVerdict) becomes the
 * account-needed error and is shown as-is; any other failure
 * returns null so the caller falls back to the stock extractor.
 */
async function igInfo(url, opts) {
  const cls = ig.classifyIgUrl(url);
  if (!cls) return null;
  const session = await igSession(opts);
  if (cls.kind === 'profile') {
    const json = await igApiGet(
      `users/web_profile_info/?username=${encodeURIComponent(cls.username)}`, session);
    const pic = ig.parseProfilePic(json);
    if (!pic) return null;
    const user = (json && json.data && json.data.user) || {};
    return {
      type: 'ig', id: cls.username, code: '', url,
      title: String(user.full_name || cls.username),
      uploader: cls.username, thumb: pic,
      items: [{ kind: 'image', url: pic, thumb: pic, width: 0, height: 0, profilePic: true }],
    };
  }
  const json = await igApiGet(`media/${cls.mediaId}/info/`, session);
  return ig.parseMediaInfo(json, url);
}

/** GitHub links (repo page, releases page, one release, one
 * release file): public REST API, assets as file downloads. */
async function githubInfo(url) {
  const parsed = github.parseGithubUrl(url);
  if (!parsed) return null;
  // Round 7, item 15: the tunnel egress is rate-limited by GitHub
  // (403 "API rate limit exceeded") while direct and the system
  // proxy answer 200, so one tunnel-following fetch is the wrong
  // shape. Try curl per route (tunnel -> direct -> system proxy),
  // take the first 200, and tell a rate limit apart from a
  // genuinely missing release. Uses github.curlArgsFor /
  // github.parseCurlOutput (src/github.js).
  const tryProxies = [];
  const t = (tunnel && tunnel.usingTunnel) ? tunnel.proxyUrl() : '';
  if (t) tryProxies.push(t);
  tryProxies.push('');
  const sp = await liveSystemProxy(github.apiUrlFor(parsed)).catch(() => '');
  if (sp && !tryProxies.includes(sp)) tryProxies.push(sp);
  let sawRateLimit = false;
  const ghFetch = async (apiUrl) => {
    for (const proxy of tryProxies) {
      const got = await new Promise((resolve) => {
        execFile(process.platform === 'win32' ? 'curl.exe' : 'curl',
          github.curlArgsFor(apiUrl, proxy),
          { windowsHide: true, timeout: 30000, maxBuffer: 16 * 1024 * 1024 },
          (err, stdout) => {
            if (err && err.code === 'ENOENT') { resolve({ status: 0, body: '', json: null }); return; }
            resolve(github.parseCurlOutput(String(stdout || '')));
          });
      });
      if (got.status === 200 && got.json) return got.json;
      if (got.status === 403 && /API rate limit exceeded/i.test(got.body || '')) sawRateLimit = true;
    }
    return null;
  };
  // One release file: the card shows that file. The API answer
  // only adds its real size - a rate limit must not block a file
  // whose link already names it.
  if (parsed.kind === 'asset') {
    const json = await ghFetch(github.apiUrlFor(parsed));
    return github.parseAssetInfo(parsed, url, json);
  }
  // The source zip beside the release files (6.2.2): a repo
  // card offers the default branch, which only the repository
  // answer names; a release card offers its own tag and needs
  // no extra call. A failed repository call degrades to the
  // tag's source, never to a blocked card.
  const branchSource = async () => {
    const repo = await ghFetch(github.repoApiUrlFor(parsed));
    return (repo && repo.default_branch)
      ? github.sourceAsset(parsed, repo.default_branch, false)
      : undefined;
  };
  const json = await ghFetch(github.apiUrlFor(parsed));
  if (json) {
    return github.parseRelease(json, url, parsed,
      parsed.kind === 'repo' ? await branchSource() : undefined);
  }
  // A repo page / bare releases page whose latest-release call
  // 404ed: the list tells "no releases yet" (and a prerelease-only
  // repo, whose newest release is still a release) apart from a
  // repo that is private or missing. No releases is no longer an
  // error (6.2.2): the card opens on the source zip alone and
  // says so in a note.
  if (!parsed.tag) {
    const list = await ghFetch(github.releasesListUrlFor(parsed));
    if (Array.isArray(list)) {
      if (list.length) {
        return github.parseReleaseList(list, url, parsed,
          parsed.kind === 'repo' ? await branchSource() : undefined);
      }
      const repo = await ghFetch(github.repoApiUrlFor(parsed));
      if (repo && repo.default_branch) {
        return github.parseSourceInfo(parsed, url, repo.default_branch);
      }
    }
  }
  // A private repo answers 404 to anonymous calls, exactly like a
  // missing release - the UI states that plainly (ghNotFound).
  if (sawRateLimit) throw new Error('github-rate-limited');
  throw new Error('github-not-found');
}


/* LinkedIn short links (6.2.14): lnkd.in answers yt-dlp and curl
 * with a bare HTTP 403 on every route (direct and tunnel both,
 * verified 2026-12-14) while the linkedin.com post itself opens
 * fine. The shortener only lets a real browser stack through, so
 * resolve it on the scan session (Chromium fetch, the user's own
 * cookies if signed in) and hand yt-dlp the final post URL. A
 * failed resolve keeps the original URL: the 403 then maps to
 * the plain login wording and the in-app login offer. */
const lnkdCache = new Map();
async function resolveLinkedInShortOnMode(url, mode) {
  let host = '';
  try { host = new URL(String(url || '')).hostname.toLowerCase(); } catch (_) { return url; }
  if (host !== 'lnkd.in') return url;
  if (lnkdCache.has(url)) return lnkdCache.get(url);
  try {
    const ses = await scanSession(mode);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20000);
    let finalUrl = '';
    try {
      const resp = await ses.fetch(url, { redirect: 'follow', signal: ctrl.signal });
      finalUrl = resp && resp.url ? resp.url : '';
      try { if (resp && resp.body) await resp.body.cancel(); } catch (_) { /* ignore */ }
    } finally { clearTimeout(timer); }
    // A sign-in redirect still names the post (6.2.17):
    // unwrap it instead of handing yt-dlp the login page.
    finalUrl = pagescan.linkedinRedirectTarget(finalUrl) || finalUrl;
    let finalHost = '';
    try { finalHost = new URL(finalUrl).hostname.toLowerCase(); } catch (_) { /* keep original */ }
    if ((finalHost === 'linkedin.com' || finalHost.endsWith('.linkedin.com'))
      && !pagescan.linkedinRedirectTarget(finalUrl)
      && !/\/(uas\/)?(login|signin|authwall|signup|checkpoint)\b/i.test(new URL(finalUrl).pathname)) {
      lnkdCache.set(url, finalUrl);
      return finalUrl;
    }
  } catch (_) { /* fall through to the hidden window */ }
  // The session fetch met the same 403 (verified 2026-12-14):
  // the shortener wants a real navigation, not a fetch. A
  // hidden window on the same session follows the redirect
  // like the user's own browser; only the final URL is read.
  try {
    const ses = await scanSession(mode);
    // 6.2.22: this was const, and the reassignment below threw
    // into the catch - every short link whose session fetch met
    // the 403 stayed lnkd.in, never became a post URL, and the
    // native resolver never ran ("no photo or video").
    let finalUrl = await new Promise((resolve) => {
      const win = new BrowserWindow({
        show: false,
        webPreferences: { session: ses, sandbox: true, contextIsolation: true },
      });
      let done = false;
      const finish = (u) => {
        if (done) return;
        done = true;
        try { win.destroy(); } catch (_) { /* already gone */ }
        resolve(u || '');
      };
      const timer = setTimeout(() => finish(''), 25000);
      const check = (u) => {
        let h = '';
        try { h = new URL(String(u || '')).hostname.toLowerCase(); } catch (_) { return; }
        if (h === 'linkedin.com' || h.endsWith('.linkedin.com')) {
          // 6.2.21: only a post-shaped landing finishes early.
          // An intermediate authwall/login navigation used to
          // end the resolve with a non-post URL, and the post
          // media was then never identified.
          let p = '';
          try { p = new URL(String(u || '')).pathname; } catch (_) { /* keep waiting */ }
          if (/^\/(posts|pulse|video|events)\//.test(p) || /^\/feed\/update\//.test(p)
            || /^\/(company|school|showcase)\/[^/]+\/posts\//.test(p)) {
            clearTimeout(timer);
            finish(u);
          }
        }
      };
      win.webContents.on('did-navigate', (_e, u) => check(u));
      win.webContents.on('did-redirect-navigation', (_e, u) => check(u));
      win.webContents.on('did-finish-load', () => {
        clearTimeout(timer);
        finish(win.webContents.getURL());
      });
      win.webContents.on('did-fail-load', () => { clearTimeout(timer); finish(''); });
      try { win.webContents.setUserAgent(SCAN_UA['User-Agent']); } catch (_) { /* cosmetic */ }
      win.loadURL(url).catch(() => { clearTimeout(timer); finish(''); });
    });
    finalUrl = pagescan.linkedinRedirectTarget(finalUrl) || finalUrl;
    let finalHost = '';
    try { finalHost = new URL(finalUrl).hostname.toLowerCase(); } catch (_) { /* keep original */ }
    if ((finalHost === 'linkedin.com' || finalHost.endsWith('.linkedin.com'))
      && !/\/(uas\/)?(login|signin|authwall|signup|checkpoint)\b/i.test(new URL(finalUrl).pathname)) {
      lnkdCache.set(url, finalUrl);
      return finalUrl;
    }
  } catch (_) { /* fall through with the original URL */ }
  return url;
}


/* LinkedIn short-link route ladder (6.2.22): the resolve used
 * to ride only the last scan mode - direct on an Iranian IP -
 * and lnkd.in 403s some links there while the post itself
 * opens through the tunnel. Try the current mode first, then
 * bring the tunnel up (never in 'direct' connection mode) and
 * resolve again on it, like every other route ladder. */
async function resolveLinkedInShort(url) {
  let host = '';
  try { host = new URL(String(url || '')).hostname.toLowerCase(); } catch (_) { return url; }
  if (host !== 'lnkd.in') return url;
  if (lnkdCache.has(url)) return lnkdCache.get(url);
  const first = await resolveLinkedInShortOnMode(url, lastScanMode || undefined);
  if (first !== url) return first;
  try {
    if (state.get('tunnelMode', 'auto') !== 'direct' && tunnel && tunnel.ensureForced) {
      if (await tunnel.ensureForced()) {
        const second = await resolveLinkedInShortOnMode(url, 'tunnel');
        if (second !== url) return second;
      }
    }
  } catch (_) { /* keep the original URL */ }
  return url;
}


/* LinkedIn signed-in session (6.2.16): the sign-in lives in the
 * scan partition (persist:pagescan), but it only ever rode a
 * fetch when the renderer remembered the login in THIS run
 * (detailScanHosts, an in-memory set filled only when the login
 * watcher counted a verdict). The owner's sign-in landed, the
 * watcher never counted it, and every later fetch - same run or
 * after a restart - met the anonymous 403 again while a valid
 * session sat unused in the partition. Now a LinkedIn fetch or
 * download attaches the scan session's cookies whenever that
 * session actually holds the auth cookie, whoever asks and
 * whenever the sign-in happened. No auth cookie, no attach:
 * the anonymous path and its login offer stay exactly as they
 * were. Cookie values never leave the session store - only
 * names are read here, and the export is the same scoped
 * Netscape file the fromScan path already writes. */
async function linkedinSignedIn() {
  try {
    const ses = session.fromPartition('persist:pagescan');
    const cookies = await ses.cookies.get({ url: 'https://www.linkedin.com/' });
    const nowSec = Date.now() / 1000;
    const names = (cookies || [])
      .filter((c) => c && (!c.expirationDate || c.expirationDate > nowSec))
      .map((c) => c.name);
    return pagescan.hasLinkedInAuthCookie(names);
  } catch (_) { return false; }
}

async function linkedinSessionCookiesFile(url) {
  let host = '';
  try { host = new URL(String(url || '')).hostname.toLowerCase(); } catch (_) { return null; }
  if (!pagescan.isLinkedInHost(host)) return null;
  if (!(await linkedinSignedIn())) return null;
  return scanCookiesFile(url).catch(() => null);
}

/* LinkedIn session liveness (6.2.22): li_at can sit in the
 * partition long after LinkedIn invalidated it server-side
 * (proven 2026-12-15 - a probe with a copied session killed
 * it). Presence then read as "signed in", every refusal was
 * tagged signed-in-refused, and the UI answered "this post
 * has no photo or video" for a post that has media. Ask the
 * session itself: a live one opens /feed/, a dead one lands
 * on login/authwall. Only names/paths are read, never values. */
async function linkedinSessionAlive() {
  try {
    const ses = await scanSession(lastScanMode || undefined);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    try {
      const resp = await ses.fetch('https://www.linkedin.com/feed/', { redirect: 'follow', signal: ctrl.signal });
      const finalUrl = resp && resp.url ? resp.url : '';
      try { if (resp && resp.body) await resp.body.cancel(); } catch (_) { /* ignore */ }
      let p = '';
      try { p = new URL(finalUrl).pathname; } catch (_) { return false; }
      if (/\/(uas\/)?(login|signin|authwall|signup|checkpoint)\b/i.test(p)) return false;
      return !resp || resp.status < 400;
    } finally { clearTimeout(timer); }
  } catch (_) { return false; }
}

async function attachLinkedInSession(opts, url) {
  if (opts && opts.cookiesFile) return opts;
  const f = await linkedinSessionCookiesFile(url);
  if (!f) return opts;
  const out = { ...(opts || {}) };
  out.cookiesFile = f;
  return out;
}

/* LinkedIn extraction order (6.2.16, proven live on the
 * owner's session): a public post extracts ANONYMOUSLY, and
 * attaching the signed-in cookies makes yt-dlp's LinkedIn
 * extractor fail ("Unable to extract video") on the logged-in
 * page variant. So a LinkedIn fetch runs anonymous first -
 * the short link itself already resolved on the signed-in
 * session above - and only a login-wall answer (403 / sign-in
 * wording, or the extractor finding no video on the anonymous
 * variant of a restricted post) retries with the session
 * attached, which is the private-post path. Any other failure
 * is the answer. */
async function withLinkedInSessionFallback(url, opts, attempt) {
  let host = '';
  try { host = new URL(String(url || '')).hostname.toLowerCase(); } catch (_) { /* not LinkedIn */ }
  if (!pagescan.isLinkedInHost(host)) return attempt(opts);
  const anonOpts = opts && opts.cookiesFile ? { ...opts } : opts;
  if (anonOpts && anonOpts.cookiesFile) delete anonOpts.cookiesFile;
  try {
    return await attempt(anonOpts);
  } catch (e) {
    const m = String(e && e.message || e || '');
    if (!/403|login|sign in|cookies|unable to extract/i.test(m)) throw e;
    const withSession = await attachLinkedInSession(opts || {}, url);
    if (!withSession || !withSession.cookiesFile) {
      if (await linkedinSignedIn()) {
        // 6.2.22: a dead session (cookie present, invalidated
        // server-side) earns the login offer again; only a
        // live session's refusal means restricted/no media.
        if (!(await linkedinSessionAlive())) throw new Error('linkedin-login-needed');
        throw new Error('linkedin-signed-in-refused');
      }
      throw e;
    }
    try {
      return await attempt(withSession);
    } catch (e2) {
      const m2 = String(e2 && e2.message || e2 || '');
      if (/403|login|sign in|cookies/i.test(m2) && (await linkedinSignedIn())) {
        if (!(await linkedinSessionAlive())) throw new Error('linkedin-login-needed');
        throw new Error('linkedin-signed-in-refused');
      }
      throw e2;
    }
  }
}

ipcMain.handle('yt:info', async (_e, url, proxy, opts) => {
  assertNotBlocked(url);
  url = await resolveLinkedInShort(url);
  await settleRoute(proxy);
  // Round 17, item 1a: in 'tunnel' mode with the tunnel still
  // coming up, routeOrder() is [] and withRouteFallback throws
  // 'request failed' without spawning yt-dlp once - the same
  // too-early failure the search retry fixed in the renderer
  // (round 16, item 4). Give the in-flight bring-up up to 30 s
  // to settle, then resolve the route again; a tunnel that is
  // down with nothing in flight fails at once, as before.
  if (!proxy && tunnel && routeOrder().length === 0 && tunnel.ensureRunning) {
    await waitForTunnelUp(30000);
  }
  opts = await resolveSessionOpts(opts || null);
  // Round 13: a fetch that follows an in-app sign-in rides the
  // scan session's cookies - the same file the download handler
  // already attaches to fromScan jobs. Without it the re-fetch
  // after a Vimeo/Reddit login would meet the same wall again.
  // The flag is consumed here, never passed on to the engine.
  if (opts && opts.fromScan) {
    if (!opts.cookiesFile) {
      const f = await scanCookiesFile(url).catch(() => null);
      if (f) opts.cookiesFile = f;
    }
    delete opts.fromScan;
  }
  if (gplay.isPlayUrl(url)) return playInfo(url, proxy);
  if (github.isGithubUrl(url)) {
    const info = await githubInfo(url);
    if (info) return info;
  }
  if (ig.isIgUrl(url)) {
    try {
      const info = await igInfo(url, opts || null);
      if (info) return info;
    } catch (e) {
      if (e && e.message === 'ig-account-needed') throw e;
      // Round 25, F1: a non-account api/v1 failure (no answer / 500 /
      // invalid JSON) used to be swallowed here and end in a generic timeout.
      if (e && /^instagram api /.test(e.message)) throw new Error('ig-api-error: ' + e.message);
      // any other api failure falls through to the stock extractor
    }
  }
  if (streammatch.isStreamMatchUrl(url)) {
    const matched = await streamMatchInfo(url, proxy, opts);
    if (matched) return matched;
    throw new Error('stream-match-failed');
  }
  const infoAttempt = (o) => {
    if (proxy === 'direct-first') return withRouteFallback((p) => yt.info(url, p, o || null), { stopOnBotWall: true }, directFirstAttempts());
    if (proxy) return yt.info(url, withProxy(proxy), o || null);
    return withRouteFallback((p) => yt.info(url, p, o || null), { stopOnBotWall: true });
  };
  return withLinkedInSessionFallback(url, opts, infoAttempt);
});
ipcMain.handle('yt:playlist', async (_e, url, proxy, opts) => {
  assertNotBlocked(url);
  url = await resolveLinkedInShort(url);
  await settleRoute(proxy);
  // Round 17, item 1a: same empty-route wait as yt:info above -
  // the detail page probes the playlist endpoint right after
  // info, so it meets the same too-early failure.
  if (!proxy && tunnel && routeOrder().length === 0 && tunnel.ensureRunning) {
    await waitForTunnelUp(30000);
  }
  opts = await resolveSessionOpts(opts || null);
  // Round 13: same scan-session cookies as yt:info above - a
  // playlist behind a sign-in re-fetches on the logged-in
  // session instead of the wall.
  if (opts && opts.fromScan) {
    if (!opts.cookiesFile) {
      const f = await scanCookiesFile(url).catch(() => null);
      if (f) opts.cookiesFile = f;
    }
    delete opts.fromScan;
  }
  const playlistAttempt = (o) => {
    if (proxy === 'direct-first') return withRouteFallback((p) => yt.playlist(url, p, o), { stopOnBotWall: true }, directFirstAttempts());
    if (proxy) return yt.playlist(url, withProxy(proxy), o);
    return withRouteFallback((p) => yt.playlist(url, p, o), { stopOnBotWall: true });
  };
  return withLinkedInSessionFallback(url, opts, playlistAttempt);
});
// 6.1.41: background title fill for SoundCloud sets (see
// yt.playlistTitles) - same route handling as yt:playlist but
// no tunnel-up wait: the flat fetch already proved the route,
// and this call must never hold the page.
ipcMain.handle('yt:playlist-titles', async (_e, url, proxy, opts) => {
  assertNotBlocked(url);
  await settleRoute(proxy);
  opts = await resolveSessionOpts(opts || null);
  if (opts && opts.fromScan) {
    if (!opts.cookiesFile) {
      const f = await scanCookiesFile(url).catch(() => null);
      if (f) opts.cookiesFile = f;
    }
    delete opts.fromScan;
  }
  if (proxy === 'direct-first') return withRouteFallback((p) => yt.playlistTitles(url, p, opts), { stopOnBotWall: true }, directFirstAttempts());
  if (proxy) return yt.playlistTitles(url, withProxy(proxy), opts);
  return withRouteFallback((p) => yt.playlistTitles(url, p, opts), { stopOnBotWall: true });
});
ipcMain.handle('yt:download', async (_e, job, proxy) => {
  assertNotBlocked(job && job.url);
  // Route is decided HERE, at spawn time, from the tunnel's live state -
  // not from the renderer's snapshot, which is '' until the first tunnel
  // status event and stale after any reconnect. When the renderer did not
  // pin a route, wait for the tunnel attempt to settle first: a download
  // spawned on the wrong route hangs in extraction at 0% with no fallback.
  // The wait is bounded exactly like settleRoute's (v5.0.4, team
  // review): this was the one call site that kept the unbounded
  // form, so a download started during a tunnel rebuild could
  // sit at 0% for the whole four-protocol scan before yt-dlp
  // was even spawned.
  if (!proxy && tunnel) {
    try {
      await Promise.race([
        tunnel.ensure(),
        new Promise((r) => setTimeout(r, 2500)),
      ]);
    } catch (_) { /* proceed on current route */ }
  }
  // Round 23, N17: in 'tunnel' mode with the tunnel still coming
  // up, the 2.5 s settle above is not enough - withProxy throws
  // 'tunnel-unavailable' and the queue fails the row instead of
  // resuming it (the hunt watched exactly that after flipping
  // back to the tunnel; the row resumed only after the auto
  // relaunch). Mirror the yt:info round-17-1a branch: give the
  // in-flight bring-up up to 30 s to settle first. In 'auto'
  // mode the route order already falls back to direct, so this
  // waits only when the tunnel is the only route.
  // 6.2.30: auto mode too - a download spawned while the tunnel
  // was still coming up locked onto the slow direct route for
  // the whole file (TED measured ~320 KiB/s direct vs ~3.6 MiB/s
  // tunnel). waitForTunnelUp returns at once when no bring-up is
  // in flight, so a settled-down tunnel still falls back direct.
  if (!proxy && tunnel && state.get('tunnelMode', 'auto') !== 'direct'
    && tunnel.ensureRunning) {
    await waitForTunnelUp(30000);
  }
  // An in-app login rides the job as a flag; it becomes the
  // derived cookies file here, before the engine (and its
  // bot-wall rotation guard) ever sees the job.
  if (job && job.webLogin) {
    const file = await wlRefreshFile(String(job.webLogin)).catch(() => null);
    if (file && !job.cookiesFile) job.cookiesFile = file;
    delete job.webLogin;
  }
  // A page-scan pick rides the scan session's sign-in: its file
  // downloads travel the session itself (in yt.js), and a pick
  // that must ride yt-dlp (a stream) gets the session's cookies
  // as a file here (v4.10) - without them a course stream behind
  // the academy's login only ever met the sign-in page.
  if (job && job.fromScan && !job.cookiesFile) {
    const f = await scanCookiesFile(job.url).catch(() => null);
    if (f) job.cookiesFile = f;
  }
  // LinkedIn (6.2.16): a queued short link resolves on the
  // signed-in scan session first. The session cookies are NOT
  // attached to the job itself: a public post extracts
  // anonymously and the logged-in page variant breaks yt-dlp's
  // LinkedIn extractor (proven live); the fromScan attach above
  // remains for scan picks.
  if (job && job.url) {
    job.url = await resolveLinkedInShort(job.url);
  }
  // Plain site files (no API headers) ride the web session first,
  // with the plain downloaders as fallback (decided in yt.js).
  // A route pinned direct (the user's own-connection mode) or
  // direct-first (an Iranian host, v6.1.0) is the exception: the
  // session's proxy is global and follows the tunnel, so a
  // session-first download would quietly re-route a pinned job
  // onto the tunnel - and the session's uncapped retry would
  // never hand it to the direct engines (found by the v6.1.0
  // live check: an Iranian-host file sat at 0% on the tunnel
  // while its direct route was wide open). Pinned jobs start on
  // the plain engines; when a direct-first job's direct attempt
  // fails, the queue flips it and the unpinned respawn rides
  // the session as usual. Scan picks are unaffected: fromScan
  // already marks them for the session inside the engine.
  if (job && job.kind === 'file' && !job.headers
    && proxy !== 'direct' && proxy !== 'direct-first') job.viaSession = true;
  // Aparat: the stock extractor is broken against Aparat's current
  // pages ("Unable to extract og:title"), so a download needs the
  // direct-URL ladder from Aparat's own JSON API. The renderer
  // usually attaches it (v6.1.1), but a job that arrives without
  // it - queue restore, a paste-and-go, a headless caller - must
  // not fall back to yt-dlp's broken extractor. Resolve it here,
  // at the IPC boundary, before the engine ever sees the job. A
  // resolver failure falls through: the engine then reports the
  // extractor error exactly as before (v6.1.3 fix, 2026-12-02).
  // Round 25, A2: as in the engine - a map that is merely present
  // is not enough, its signed links live ~5 h, so an expired map
  // resolves again here, at the IPC boundary, before the engine
  // ever sees the job. A resolver failure falls through: the
  // engine then reports the extractor error exactly as before
  // (v6.1.3 fix, 2026-12-02).
  if (job && aparat.isAparatUrl(job.url)
    && (!job.directMap || aparat.aparatDirectMapExpired(job.directMap))) {
    try {
      const info = await yt._aparatInfo(job.url);
      if (info && info.directMap) {
        job.directMap = info.directMap;
        if (!job.title && info.title) job.title = info.title;
        if (!job.duration && info.duration) job.duration = info.duration;
      }
    } catch (_) { /* fall through to the engine's extractor error */ }
  }
  return yt.download(job, withProxy(proxy));
});
// 6.2.31: the copy button writes through the main process.
// The renderer's navigator.clipboard needs a focused document
// and a fresh user gesture; resolving a signed link takes
// seconds, so by write time both could be gone and the copy
// silently failed. Electron's clipboard has neither condition.
ipcMain.handle('clipboard:write', (_e, text) => {
  clipboard.writeText(String(text || ''));
  return true;
});
ipcMain.handle('yt:getUrl', async (_e, url, proxy, opts, formatId, height) => {
  assertNotBlocked(url);
  url = await resolveLinkedInShort(url);
  await settleRoute(proxy);
  // 6.2.31: same tunnel-up wait and scan-session cookies as
  // yt:info - copy used to fail where the card itself worked.
  if (!proxy && tunnel && routeOrder().length === 0 && tunnel.ensureRunning) {
    await waitForTunnelUp(30000);
  }
  opts = await resolveSessionOpts(opts || null);
  if (opts && opts.fromScan) {
    if (!opts.cookiesFile) {
      const f = await scanCookiesFile(url).catch(() => null);
      if (f) opts.cookiesFile = f;
    }
    delete opts.fromScan;
  }
  const urlAttempt = (o) => {
    if (proxy === 'direct-first') return withRouteFallback((p) => yt.directUrl(url, p, o, formatId, height), null, directFirstAttempts());
    if (proxy) return yt.directUrl(url, withProxy(proxy), o, formatId, height);
    return withRouteFallback((p) => yt.directUrl(url, p, o, formatId, height));
  };
  return withLinkedInSessionFallback(url, opts, urlAttempt);
});
ipcMain.handle('yt:extractors', async () => yt.extractors());
ipcMain.handle('yt:cancel', (_e, id) => yt.cancel(id));
// Round 15, item 1: the detail page's cancel ends the in-flight
// info/playlist check in the engine (yt.cancelInfo).
ipcMain.handle('yt:info-cancel', () => yt.cancelInfo());

/**
 * Web-page file scan (v4.6): fetch a page's HTML through the app
 * session (which follows the tunnel proxy rules like the other
 * main-process fetches) and list the downloadable files it carries
 * (src/pagescan.js). A URL that IS a file answers with itself as
 * the single item. Blocked hosts are refused here too - the scan
 * must not become a side door around the built-in filter.
 */
/* Page scan (v4.8 rework, v4.9 routing). The v4.6 scan fetched the
 * page with a plain HTTP request: no JavaScript, and no login on
 * the target site - so a course page (the owner's report: a
 * Moodle section page) answered with its login screen, which names
 * no files, and the scan reported "no downloadable file found".
 * The scan renders the page in a real (hidden) browser window on
 * a persistent scan session: scripts run, redirects settle, and a
 * login done once on the site itself is remembered, exactly like
 * the platform logins. Activity links (a Moodle section links to
 * /mod/resource/view.php, not to the file) are followed one level
 * through the same session.
 * v4.9: the v4.8 scan session ALWAYS used the tunnel while it was
 * up and never fell back - a domestic site that answers badly (or
 * not at all) through the tunnel's foreign exit failed exactly
 * like v4.6 ("same problem as before"). The scan now follows the
 * route argument like every other engine call (routes.js):
 * 'direct' pins the direct route, an explicit proxy pins it, and
 * auto tries the tunnel first, then direct. A scan is read-only,
 * so the second attempt is safe and invisible. The route that
 * produced the answer is remembered for the login window, so a
 * login and the rescan after it travel the same road. Fetches
 * carry timeouts so a dead route fails fast instead of hanging
 * the fallback behind it. */
const SCAN_UA = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml',
};

/** The route mode ('tunnel' | 'direct' | explicit proxy URL) of
 * the scan attempt that produced the current result; the login
 * window reuses it. */
let lastScanMode = '';

/** AbortSignal with a timeout, where the runtime offers one. */
function scanTimeout(ms) {
  try { return AbortSignal.timeout(ms); } catch (_) { return undefined; }
}

/** The in-flight scan's cancel handle and its hidden render
 * window (v5.0). One scan runs at a time: the renderer disables
 * its scan button while one is in flight, the page:scan handler
 * refuses a second, and page:scan-cancel reaches the running
 * scan through these two slots. */
let scanCtl = null;
let scanRenderWin = null;

/** Race a promise against a timeout, resolving `fallback` on a
 * timeout OR a rejection. A wedged page must never hold a scan
 * open: the unbounded executeJavaScript awaits this replaces
 * were the Ravin scan hang - the page never became ready to run
 * script, the call never settled, and the UI sat on "scanning
 * the page…" with no result, no error and no way out. */
function raceTimeout(promise, ms, fallback) {
  return Promise.race([
    Promise.resolve(promise).then((v) => v, () => fallback),
    new Promise((r) => {
      const t = setTimeout(() => r(fallback), Math.max(0, ms));
      if (t && typeof t.unref === 'function') t.unref();
    }),
  ]);
}

/** One AbortSignal that fires when EITHER the scan is cancelled
 * or `ms` passes. Where AbortSignal.any is unavailable the plain
 * timeout signal is used; cancellation is then still honoured
 * at the phase boundaries via throwIfScanAborted. */
function scanSignal(ctl, ms) {
  const t = scanTimeout(ms);
  if (!ctl) return t;
  try { return AbortSignal.any([ctl.signal, t]); } catch (_) { return t; }
}

function throwIfScanAborted(ctl) {
  if (ctl && ctl.signal.aborted) throw new Error('scan-cancelled');
}

async function scanSession(mode) {
  const ses = session.fromPartition('persist:pagescan');
  let rules = '';
  if (mode && mode !== 'direct' && mode !== 'tunnel') {
    rules = String(mode).replace(/^socks5h:/, 'socks5:');
  } else if (mode !== 'direct' && tunnel && tunnel.usingTunnel) {
    rules = `socks5://127.0.0.1:${tunnel.port}`;
  }
  // The proxy change is AWAITED (v5.0.4, team review): the old
  // fire-and-forget call let an attempt - or the sign-in window -
  // start on the PREVIOUS route (a "direct" attempt silently
  // riding the tunnel, or a sign-in page loading over the wrong
  // route on a filtered connection).
  try {
    await ses.setProxy({
      mode: rules ? 'fixed_servers' : 'direct',
      proxyRules: rules,
      proxyBypassRules: '<local>',
    });
  } catch (_) { /* a failed proxy set must not sink the scan */ }
  return ses;
}

/**
 * Download one page-scan file through the scan session (v4.9),
 * handed to the download engine as its fetchViaSession hook. The
 * session is a real Chromium network context: it carries the
 * site's sign-in cookies and any anti-bot clearance the rendered
 * scan earned, so a URL the scan could see answers here with the
 * real file - where the plain downloaders only ever received the
 * shield's HTML challenge page and saved THAT as the file.
 * Streams the body to partPath; onProgress(received, total) fires
 * per chunk. Throws on a non-OK response or a network failure.
 */
async function fetchScanFile(url, partPath, { signal, onProgress } = {}) {
  // Resume, never restart, never give up on a cut (v6.0.0, the
  // owner's 2 GB rule): the v4.10 loop retried ONCE and deleted
  // the partial first, so a cut at 90% bought a fresh download
  // from byte zero - and a second cut ended the job. The loop
  // is pagescan.runResumable now: the partial stays, each new
  // attempt asks only for the missing tail (fetchWebFileOnce
  // sends the Range), network-class failures and transient
  // statuses (408/429/5xx) resume with a growing pause and NO
  // attempt cap, permanent answers (404/410/401, the built-in
  // filter) fail at once, and the user's cancel - this signal -
  // is the only other stop. If the job still ends, the queue's
  // own uncapped retry resumes the same .part, and the record
  // now survives an app restart as well (persistQueue).
  return pagescan.runResumable(
    () => fetchWebFileOnce(url, partPath, { signal, onProgress }),
    { signal });
}

async function fetchWebFileOnce(url, partPath, { signal, onProgress } = {}) {
  const ses = await scanSession(lastScanMode || undefined);
  const ctl = new AbortController();
  const onAbort = () => { try { ctl.abort(); } catch (_) { /* ignore */ } };
  if (signal) {
    if (signal.aborted) ctl.abort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  let watchdog = null;
  const armWatchdog = () => {
    if (watchdog) clearTimeout(watchdog);
    watchdog = setTimeout(onAbort, 30000);
  };
  // Overall progress deadline (v5.0): the stall watchdog re-arms
  // on EVERY chunk, so a connection trickling one small chunk
  // every few seconds would run forever - never finishing, never
  // failing, pinning its queue slot. Two backstops: a rolling
  // byte-rate floor (a full minute that delivers under 8 KB is
  // not a slow download, it is a dead one) and a hard 6 h cap,
  // the same bound the curl engine carries.
  const hardCap = setTimeout(onAbort, 6 * 3600 * 1000);
  let floorWindowAt = Date.now();
  let floorWindowBytes = 0;
  try {
    // Resume from the partial when one is on disk (v6.0.0): ask
    // for the missing tail only. What the answer means is
    // pagescan.webFileResumeAction's call: 206 appends, a plain
    // 200 (range ignored) restarts the part, and a 416 whose
    // total equals the part size means the part already IS the
    // whole file.
    let partSize = 0;
    try { partSize = fs.statSync(partPath).size; } catch (_) { partSize = 0; }
    const headers = partSize > 0
      ? Object.assign({}, SCAN_UA, { Range: `bytes=${partSize}-` })
      : SCAN_UA;
    const res = await ses.fetch(url, { headers, signal: ctl.signal });
    // v6.1.0: the Content-Range is read whole - start, end and
    // total. The v6 code read only the total, so a 206 whose
    // body started at the WRONG offset was appended onto the
    // part and produced a full-size file with shifted bytes:
    // a "complete" download that was corrupt in the middle.
    const cr = pagescan.parseContentRange(res.headers.get('content-range'));
    const rangeTotal = cr ? cr.total : 0;
    const action = pagescan.webFileResumeAction(partSize, res.status, rangeTotal, cr ? cr.start : undefined);
    // 6.2.31: the answer names the file's type - disposition,
    // final address and content type ride back so the engine
    // can land the pick with its real extension.
    const answerMeta = {
      finalUrl: res.url || url,
      contentType: res.headers.get('content-type') || '',
      contentDisposition: res.headers.get('content-disposition') || '',
    };
    if (res.status === 416) {
      if (action === 'done') {
        return { size: partSize, ...answerMeta };
      }
      try { fs.rmSync(partPath, { force: true }); } catch (_) { /* ignore */ }
      throw new Error('range refused');
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    if (!res.body) throw new Error('empty response');
    if (action === 'mismatch') {
      // The tail the server offered does not continue this
      // part. Drop the part and let the resumable loop ask
      // again from byte zero - never append a shifted tail.
      try { fs.rmSync(partPath, { force: true }); } catch (_) { /* ignore */ }
      throw new Error('range mismatch');
    }
    if (action === 'append' && rangeTotal > 0 && partSize > rangeTotal) {
      // The part is LONGER than the file the server now
      // describes: it belongs to an older or different file.
      // Keeping it could only corrupt; start clean.
      try { fs.rmSync(partPath, { force: true }); } catch (_) { /* ignore */ }
      throw new Error('range refused');
    }
    const append = action === 'append';
    // The session fetch follows redirects silently - the host it
    // LANDED on is checked before a single byte is written
    // (v5.0.4, team review): an allowed address that redirects
    // to a blocked host must not download blocked content.
    if (providers.isBlocked(res.url || url)) throw new Error('blocked by the built-in filter');
    const bodyLen = Number(res.headers.get('content-length')) || 0;
    // 6.2.36: a compressed answer's content-length counts the
    // compressed bytes, while Chromium hands over the decoded
    // body - comparing the two left a 1 KB LICENSE.txt stuck
    // at 99% forever (measured live 2026-12-16), the resumable
    // loop re-asking for a tail that could never match. With
    // an encoding on the answer the length names no total.
    const encoded = /gzip|deflate|br/i.test(res.headers.get('content-encoding') || '');
    const total = append ? (rangeTotal || partSize + bodyLen) : (encoded ? 0 : bodyLen);
    // The size the finished part MUST hold (v6.1.0): known
    // whenever the server named a total - a range total, or a
    // plain content length. A body that ends early against a
    // known total is an incomplete download, never a finished
    // one: the v6 loop returned whatever had arrived when the
    // stream closed cleanly, and the job was marked complete
    // at a fraction of the file (the owner's 2 GB report: 200
    // MB on disk, "complete" in the queue). 0 = unknown (a
    // chunked answer names no total; nothing to check against).
    const expected = append
      ? (rangeTotal || (bodyLen ? partSize + bodyLen : 0))
      : (encoded ? 0 : bodyLen);
    const out = fs.createWriteStream(partPath, { flags: append ? 'a' : 'w' });
    // Write errors are captured from the START (v5.0.4, team
    // review): the old loop awaited 'drain' with no 'error'
    // listener attached, so a mid-download disk-full escaped
    // as an uncaught exception in the main process - and a loop
    // parked on the drain promise never settled at all, beyond
    // the reach of the watchdog and the hard cap alike.
    let outErr = null;
    let outErrReject = null;
    const outFailed = new Promise((_, rej) => { outErrReject = rej; });
    outFailed.catch(() => { /* raced in the loop; never unhandled */ });
    out.on('error', (e) => { if (!outErr) { outErr = e; outErrReject(e); } });
    const reader = res.body.getReader();
    let received = append ? partSize : 0;
    // The rate floor judges the BODY, not the wait for headers:
    // its window opens when the body starts flowing - and on a
    // resumed download it judges only the NEW bytes.
    floorWindowAt = Date.now();
    floorWindowBytes = received;
    armWatchdog();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (outErr) throw outErr;
        armWatchdog();
        received += value.length;
        const now = Date.now();
        if (now - floorWindowAt >= 60000) {
          if (received - floorWindowBytes < 8192) {
            throw new Error('download stalled: under 8 KB in a minute');
          }
          floorWindowAt = now;
          floorWindowBytes = received;
        }
        if (!out.write(Buffer.from(value))) {
          await Promise.race([new Promise((r) => out.once('drain', r)), outFailed]);
        }
        if (onProgress) onProgress(received, total);
      }
    } catch (e) {
      try { out.destroy(); } catch (_) { /* ignore */ }
      throw e;
    }
    if (watchdog) clearTimeout(watchdog);
    await new Promise((resolve, reject) => {
      if (outErr) { reject(outErr); return; }
      out.end(() => (outErr ? reject(outErr) : resolve()));
    });
    if (expected > 0 && received < expected) {
      // The bytes on disk are exactly the part's size (the
      // write stream has ended), so the resumable loop's next
      // attempt continues from `received` - this throw is a
      // resume order, not a failure of the job.
      throw new Error(`incomplete download: ${received} of ${expected} bytes arrived`);
    }
    return { size: received, ...answerMeta };
  } finally {
    if (watchdog) clearTimeout(watchdog);
    clearTimeout(hardCap);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

/**
 * The web (page-scan) session's cookies as a Netscape file
 * (v4.10), so a scan pick that must ride yt-dlp (a stream behind
 * the site's sign-in) carries the same login the scan used.
 * Every cookie the session holds counts - the scan may have
 * crossed subdomains - with expired ones dropped. Returns the
 * file path, or null when the session holds no cookies.
 */
function webCookiesText(cookies) {
  const now = Math.floor(Date.now() / 1000);
  const lines = ['# Netscape HTTP Cookie File'];
  for (const c of cookies || []) {
    if (!c || !c.name) continue;
    const exp = Number(c.expirationDate) || 0;
    if (exp > 0 && exp <= now) continue;
    const bare = String(c.domain || '').replace(/^\./, '').toLowerCase();
    if (!bare) continue;
    const hostOnly = !!c.hostOnly;
    const domainField = (c.httpOnly ? '#HttpOnly_' : '') + (hostOnly ? bare : `.${bare}`);
    lines.push([
      domainField, hostOnly ? 'FALSE' : 'TRUE',
      String(c.path || '/').replace(/[\t\r\n]/g, '') || '/',
      c.secure ? 'TRUE' : 'FALSE', String(Math.floor(exp)),
      String(c.name).replace(/[\t\r\n]/g, ''),
      String(c.value == null ? '' : c.value).replace(/[\t\r\n]/g, ''),
    ].join('\t'));
  }
  return lines.length > 1 ? lines.join('\n') + '\n' : '';
}

async function scanCookiesFile(forUrl) {
  let cookies = [];
  // Scoped to the job's own URL (v5.0.4, team review): the old
  // export wrote EVERY cookie of the scan session - every site
  // ever scanned or signed into, session tokens included - into
  // one standing plaintext file. cookies.get({ url }) returns
  // exactly what a request to that address would carry.
  try {
    const ses = session.fromPartition('persist:pagescan');
    cookies = await ses.cookies.get(forUrl ? { url: forUrl } : {});
    // LinkedIn (6.2.15): the sign-in cookies live on
    // linkedin.com, but the job URL may still be the lnkd.in
    // short link - scoped to that URL alone the export carried
    // none of them and yt-dlp met the 403 again after login.
    let host = '';
    try { host = new URL(String(forUrl || '')).hostname.toLowerCase(); } catch (_) { /* no host */ }
    if (host === 'lnkd.in') {
      const li = await ses.cookies.get({ url: 'https://www.linkedin.com/' }).catch(() => []);
      const seen = new Set(cookies.map((c) => [c.domain, c.path, c.name].join('|')));
      for (const c of li || []) {
        const key = [c.domain, c.path, c.name].join('|');
        if (!seen.has(key)) { seen.add(key); cookies.push(c); }
      }
    }
  } catch (_) { return null; }
  const text = webCookiesText(cookies);
  const file = path.join(app.getPath('userData'), 'weblogin-cookies', 'pagescan.txt');
  if (!text) {
    try { fs.rmSync(file, { force: true }); } catch (_) { /* none */ }
    return null;
  }
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    let cur = '';
    try { cur = fs.readFileSync(file, 'utf8'); } catch (_) { /* new */ }
    if (cur !== text) fs.writeFileSync(file, text, 'utf8');
  } catch (_) { return null; }
  return file;
}

async function renderPageForScan(ses, url, ctl, deadline) {
  throwIfScanAborted(ctl);
  const left = () => Math.max(0, deadline - Date.now());
  const w = new BrowserWindow({
    show: false,
    width: 1280,
    height: 900,
    webPreferences: {
      session: ses, sandbox: true, contextIsolation: true,
      backgroundThrottling: false,
    },
  });
  // Registered so page:scan-cancel can destroy the window out
  // from under a wedged load or script call.
  scanRenderWin = w;
  // Track a failed MAIN-FRAME load (v5.0.4, live finding): when
  // the network cannot reach the site at all, Chromium parks its
  // error page in the window under the ORIGINAL address, so
  // neither getURL() nor the page markup betrays the failure -
  // the scan read the error page as "a page with nothing on it".
  // did-fail-load is the truthful signal. A later real
  // navigation (a shield's script moving on to the real page)
  // clears the flag; ERR_ABORTED (-3) is a superseded
  // navigation, not a failure.
  let mainLoadFailed = false;
  try {
    w.webContents.on('did-fail-load', (_e, code, _desc, _validatedUrl, isMainFrame) => {
      if (isMainFrame && code !== -3) mainLoadFailed = true;
    });
    w.webContents.on('did-navigate', () => { mainLoadFailed = false; });
  } catch (_) { /* tracking is best-effort */ }
  // A plain browser UA: some sites serve a stripped or blocked
  // page to the default Electron UA string.
  try { w.webContents.setUserAgent(SCAN_UA['User-Agent']); } catch (_) { /* cosmetic */ }
  try {
    await Promise.race([
      w.loadURL(url).catch(() => {}),
      new Promise((r) => {
        const t = setTimeout(r, Math.min(30000, left()));
        if (t && typeof t.unref === 'function') t.unref();
      }),
    ]);
    throwIfScanAborted(ctl);
    // A short settle for scripts that fill the page after load.
    if (left() > 0) await new Promise((r) => setTimeout(r, Math.min(700, left())));
    // Wait for the real page (v5.0.1): protection shields such
    // as ArvanCloud answer the first load with a "Transferring
    // to the website…" interstitial whose own script navigates
    // on to the real page a moment later. Grabbing outerHTML
    // after the flat settle above scanned THAT shell - no files,
    // no login form - and burned the attempt; this is the
    // owner's Ravin failure. Poll cheaply until the page stops
    // being a transfer page, bounded by the attempt deadline;
    // ~12 s stays reserved for the final grabs below, so a
    // transfer that never completes degrades to the old
    // behaviour (the shell is what gets scanned) inside the
    // same budget instead of hanging or failing outright.
    // isTransferPage travels into the page as source - it is
    // pure and self-contained for exactly this.
    const probeExpr = '({ transfer: (' + pagescan.isTransferPage.toString()
      + ')(document.documentElement ? document.documentElement.outerHTML : ""),'
      + ' ready: document.readyState,'
      + ' hasPassword: !!document.querySelector("input[type=\\"password\\"]") })';
    let knownUrl = '';
    try { knownUrl = w.webContents.getURL(); } catch (_) { /* ignore */ }
    let blindProbes = 0;
    for (;;) {
      throwIfScanAborted(ctl);
      if (left() <= 12000) break;
      let nowUrl = knownUrl;
      try { nowUrl = w.webContents.getURL(); } catch (_) { /* ignore */ }
      if (nowUrl && knownUrl && nowUrl !== knownUrl) {
        // The transfer navigated: judge the new page only once
        // its load has finished. Raced, so a page that finished
        // before this subscription - or one that trickles
        // forever - cannot hold the loop open past the race;
        // the probe below tells the truth either way.
        await raceTimeout(new Promise((resolve) => {
          try { w.webContents.once('did-finish-load', () => resolve()); }
          catch (_) { resolve(); }
        }), Math.min(5000, left()), null);
        throwIfScanAborted(ctl);
      }
      if (nowUrl) knownUrl = nowUrl;
      const probe = await raceTimeout(
        w.webContents.executeJavaScript(probeExpr, true),
        Math.min(5000, left()), null);
      throwIfScanAborted(ctl);
      if (probe && typeof probe === 'object') {
        blindProbes = 0;
        if (!probe.transfer
          && (probe.ready === 'complete' || probe.ready === 'interactive')) break;
      } else if (++blindProbes >= 2) {
        // The page will not answer script at all (a wedged main
        // thread, a context stuck mid-navigation). The final
        // grabs below are raced too and fall back to the probe
        // HTML - waiting longer here buys nothing.
        break;
      }
      if (left() <= 12000) break;
      await new Promise((r) => setTimeout(r, Math.min(1200, Math.max(0, left() - 12000))));
    }
    const finalUrl = w.webContents.getURL();
    // A failed load leaves Chromium's own error page in the
    // window (v5.0.4, live finding): its markup has no password
    // field and no files, so the scan read it as "a page with
    // nothing on it" and reported scanNone for sites the network
    // simply could not reach - an unreachable site is a failed
    // scan, not an empty one. The error page is not a result:
    // dropping it lets the probe HTML (or the honest
    // page-scan-failed, and with it the other route's turn)
    // speak instead.
    if (/^chrome-error:\/\//i.test(finalUrl) || mainLoadFailed) return null;
    // Both script calls are raced against ~10 s (and whatever is
    // left of the attempt budget): if the page's main thread
    // never frees up to run them, the scan falls back to the
    // probe HTML instead of waiting forever (v5.0, P0).
    const html = await raceTimeout(
      w.webContents.executeJavaScript(
        'document.documentElement ? document.documentElement.outerHTML : ""', true),
      Math.min(10000, left()), '');
    const hasPassword = await raceTimeout(
      w.webContents.executeJavaScript(
        '!!document.querySelector("input[type=\\"password\\"]")', true),
      Math.min(10000, left()), false);
    throwIfScanAborted(ctl);
    return { html: String(html || ''), finalUrl, hasPassword: !!hasPassword };
  } finally {
    if (scanRenderWin === w) scanRenderWin = null;
    if (!w.isDestroyed()) w.destroy();
  }
}

/** One scan attempt on one route. Throws 'page-scan-failed' when
 * the route cannot produce a readable page at all; the handler
 * decides whether another route gets a turn. Throws
 * 'scan-cancelled' the moment the user cancels.
 *
 * One deadline covers the whole attempt: the caller hands in
 * the attempt's deadline (~60 s for an attempt that has a
 * sibling coming, the scan's whole remaining budget for the
 * last one, v6.1.0) - probe, render and follow fetches each
 * get at most what is left of it. The unbounded version could
 * hold one attempt open for minutes - and auto mode runs two
 * attempts - behind a single static "scanning…" line. */
async function attemptScan(url, mode, ctl, attemptDeadline) {
  const ses = await scanSession(mode);
  const deadline = attemptDeadline || Infinity;
  const left = () => Math.max(0, deadline - Date.now());
  throwIfScanAborted(ctl);
  // Probe on the scan session first: a non-page response is itself
  // the file to grab (the v4.6 behaviour); an HTML response warms
  // the session's cookies for the render below.
  let probeHtml = '';
  let probeUrl = url;
  try {
    const res = await ses.fetch(url, { headers: SCAN_UA, signal: scanSignal(ctl, Math.min(15000, left())) });
    probeUrl = pagescan.scanResolve(res.url || url, url) || url;
    const ctype = String(res.headers.get('content-type') || '');
    if (/^(video|audio)\//i.test(ctype) || /^application\/octet-stream/i.test(ctype) || /^application\/pdf/i.test(ctype)) {
      return { title: '', items: [{ url: probeUrl, name: pagescan.scanNameOf(probeUrl), kind: 'file', ext: pagescan.scanExtOf(probeUrl) }] };
    }
    if (res.ok && /text\/html|xhtml/i.test(ctype)) {
      probeHtml = (await res.text()).slice(0, 8 * 1024 * 1024);
    }
    // Anything else - an HTTP error status (401/403/503 from a
    // shield or an auth layer), a missing or odd content type -
    // is NOT a scan failure (v5.0.4, team review): the hidden
    // render below exists precisely for those pages - it runs
    // the shield's JavaScript and earns the clearance cookie.
    // The old gate threw page-scan-failed here and the render
    // never ran, so shielded and login pages failed outright.
  } catch (e) {
    if (e && e.message === 'page-scan-failed') throw e;
    throwIfScanAborted(ctl);
    /* a failed probe still leaves the render its chance */
  }
  throwIfScanAborted(ctl);
  let rendered = null;
  if (left() > 0) {
    try { rendered = await renderPageForScan(ses, url, ctl, deadline); }
    catch (e) {
      if (e && e.message === 'scan-cancelled') throw e;
      rendered = null;
    }
  }
  throwIfScanAborted(ctl);
  const html = (rendered && rendered.html) || probeHtml;
  const finalUrl = (rendered && rendered.finalUrl) || probeUrl;
  // A redirect may not smuggle the scan onto a blocked host
  // (v5.0.4, team review): the entry check saw only the address
  // as typed - the page actually reached is checked again here,
  // before its files are listed.
  if (providers.isBlocked(finalUrl)) throw new Error('blocked-by-user-list');
  if (!html) throw new Error('page-scan-failed');
  let parsed = pagescan.parsePageFiles(html, finalUrl);
  // LinkedIn (6.2.21): the rendered signed-in page is an app
  // shell that may carry no og tags naming this post's media,
  // while the anonymous probe HTML does. Parse both and put
  // the probe's forced media items first, de-duplicated.
  if (/linkedin\.com/i.test(finalUrl || '') && probeHtml && probeHtml !== html) {
    const probeParsed = pagescan.parsePageFiles(probeHtml, finalUrl);
    const seenUrls = new Set(probeParsed.items.map((i) => i.url));
    parsed = {
      title: parsed.title || probeParsed.title,
      items: [...probeParsed.items, ...parsed.items.filter((i) => !seenUrls.has(i.url))],
    };
  }
  // Follow activity links one level: the activity page names the
  // file, or itself redirects to it (the fetch follows redirects,
  // so res.url is the real file address then). The loop stops
  // when the attempt budget is nearly spent. An item the follow
  // yields whose address names nothing - the file served AT the
  // view.php address was six identical "view.php" rows in the
  // owner's Ravin list - takes the activity link's anchor text
  // as its name (v5.0.1): "Lab 8" is a label, "view.php" is not.
  // But the follow serves LISTING pages: when the scan landed
  // on an activity page itself, that page is a destination, not
  // a listing, and its sibling-activity links (Moodle's jump-to
  // menu) would drag the whole course into one leaf's scan -
  // so a leaf landing skips the follow and keeps only its own
  // items (v5.0.1, pagescan.isLeafActivityPage).
  // v6.0.0: the follow list is no longer sliced to 8 here - that
  // slice, under parseFollowLinks' own cap of 12, was the whole
  // result on a full section: 22 downloadable files, 8 shown.
  // The merge itself lives in pagescan.mergeFollowItems so the
  // composition is unit-tested; this loop only fetches.
  const followLinks = pagescan.isLeafActivityPage(finalUrl)
    ? []
    : pagescan.parseFollowLinks(html, finalUrl);
  // The follows run four at a time (v6.1.0): strictly sequential
  // fetches over a slow route spent the whole attempt budget on
  // the first activities of a long course page, and every
  // activity past the budget line silently contributed nothing
  // - files the page really carried never reached the list.
  // Order is preserved (Promise.all keeps it), the budget break
  // still applies between batches, and each result carries its
  // link address: the merge's resource fallback needs it.
  const followResults = [];
  for (let b = 0; b < followLinks.length; b += 4) {
    if (left() <= 2000) break;
    throwIfScanAborted(ctl);
    const batch = followLinks.slice(b, b + 4);
    const settled = await Promise.all(batch.map(async (link) => {
      // Follow links may cross hosts since v6.1.0 - the filter
      // check therefore happens per link, before the fetch.
      if (providers.isBlocked(link.url)) return null;
      try {
        const r = await ses.fetch(link.url, { headers: SCAN_UA, signal: scanSignal(ctl, Math.min(12000, left())) });
        if (!r.ok) return null;
        const ct = String(r.headers.get('content-type') || '');
        const furl = r.url || link.url;
        if (providers.isBlocked(furl)) return null; // redirect to a blocked host (v5.0.4)
        if (/text\/html|xhtml/i.test(ct)) {
          const fh = (await r.text()).slice(0, 8 * 1024 * 1024);
          return { finalUrl: furl, isHtml: true, html: fh, linkText: link.text, linkUrl: link.url };
        }
        return { finalUrl: furl, isHtml: false, html: '', linkText: link.text, linkUrl: link.url };
      } catch (_) { return null; /* one dead activity must not sink the scan */ }
    }));
    for (const r of settled) if (r) followResults.push(r);
  }
  const items = pagescan.mergeFollowItems(parsed.items, followResults);
  let loginPath = false;
  // Round 13: /log_in joins the set (Vimeo's sign-in path), same
  // as hasLoginLink in src/pagescan.js.
  try { loginPath = /\/(login|log_in|signin|auth)\b/i.test(new URL(finalUrl).pathname); } catch (_) { /* keep false */ }
  // A page that merely LINKS to its login page counts too (v5.0):
  // an academy front page with no form and no files of its own
  // used to earn a plain "no downloadable files here", sending
  // the user nowhere, when the login offer was the answer. And a
  // login page whose only "items" are its own chrome images is
  // still a login page (v5.0.1): pagescan.scanOutcome drops the
  // decoration so the login offer can fire - the Ravin login
  // page's logo used to pose as the scan's one result.
  const outcome = pagescan.scanOutcome({
    items,
    loginPath,
    hasPassword: !!(rendered && rendered.hasPassword),
    htmlHasPassword: /type\s*=\s*["']password["']/i.test(html),
    hasLoginLink: pagescan.hasLoginLink(html, finalUrl),
  });
  // LinkedIn (6.2.17): a scan that lands on a sign-in-shaped
  // page while the session already holds the auth cookie must
  // not ask the user to sign in again - the plain empty
  // answer stands instead.
  let needsLogin = outcome.needsLogin;
  if (needsLogin && pagescan.isLinkedInHost((() => {
    try { return new URL(finalUrl).hostname; } catch (_) { return ''; }
  })()) && (await linkedinSignedIn())) needsLogin = false;
  return { title: parsed.title, items: outcome.items, needsLogin };
}

ipcMain.handle('page:scan', async (_e, url, proxy) => {
  assertNotBlocked(url);
  // Only web pages are scannable (v5.0.4, team review): every
  // other URL entry point in this file already requires http(s);
  // without the check a file:// address reached loadURL in the
  // session-carrying scan window and turned the scanner into a
  // local-file reader.
  if (!/^https?:\/\//i.test(String(url || ''))) throw new Error('invalid-url');
  // One scan at a time (v5.0): a second concurrent scan raced
  // the first one's remembered route and doubled the hidden
  // render windows. The renderer disables its button while a
  // scan runs; this guard is authoritative behind it.
  if (scanCtl) throw new Error('scan-busy');
  const ctl = new AbortController();
  scanCtl = ctl;
  try {
    await settleRoute(proxy);
    // One overall budget for the whole scan (v5.0.1): 120 s
    // from here, shared by every route attempt. Each attempt
    // caps its own ~60 s deadline at what is left of this, and
    // once it is spent no further mode is started - without the
    // shared cap, two bounded attempts plus the render waits
    // inside them could still stack up into minutes of spinner
    // on a shielded site.
    const overallDeadline = Date.now() + 120000;
    const directKind = pagescan.scanKindOf(url);
    if (directKind) {
      // The shortcut returns the address as given - strip any
      // embedded credentials first (v5.0.4, team review): this
      // path never passed through scanResolve, so a pasted
      // user:password@host link leaked the pair into the result
      // list, the download job and the history.
      const cleanUrl = pagescan.scanResolve(url, url) || url;
      return { title: '', items: [{ url: cleanUrl, name: pagescan.scanNameOf(cleanUrl), kind: directKind, ext: pagescan.scanExtOf(cleanUrl) }] };
    }
    // Route modes for this scan (routes.js semantics): 'direct'
    // pins the direct route, an explicit proxy pins it, auto ('')
    // tries the tunnel first and direct second. The connection
    // mode wins over the per-link route (v6.0.0): 'direct' scans
    // only on the user's own connection, 'tunnel' only on the
    // app's separate one - the scan, the sign-in window and the
    // session downloads all share this session, so this one
    // list routes every one of them.
    const connMode = state.get('tunnelMode', 'auto');
    let modes;
    // A direct-first address (an Iranian host, v6.1.0) outranks
    // the connection mode: direct first in every mode, the
    // app's separate connection second when it is up.
    if (proxy === 'direct-first') modes = (tunnel && tunnel.usingTunnel) ? ['direct', 'tunnel'] : ['direct'];
    else if (connMode === 'direct') modes = ['direct'];
    else if (connMode === 'tunnel') modes = ['tunnel'];
    else if (proxy === 'direct') modes = ['direct'];
    else if (proxy) modes = [String(proxy)];
    else modes = (tunnel && tunnel.usingTunnel) ? ['tunnel', 'direct'] : ['direct'];
    let lastErr = null;
    let lastResult = null;
    let lastResultMode = '';
    for (let i = 0; i < modes.length; i++) {
      const mode = modes[i];
      // In the app's-own-connection mode a scan must never fall
      // back to the user's connection: scanSession('tunnel')
      // with the tunnel down would silently ride direct.
      if (mode === 'tunnel' && connMode === 'tunnel' && !(tunnel && tunnel.usingTunnel)) {
        lastErr = new Error('tunnel-unavailable');
        break;
      }
      // The shared budget is spent (v5.0.1): do not start
      // another attempt - the best answer already produced
      // stands, instead of a fresh attempt born with no time.
      if (lastResult && Date.now() >= overallDeadline) break;
      try {
        // The last attempt may spend everything that is left
        // of the shared budget (v6.1.0): the flat ~60 s cap per
        // attempt starved the follow phase of a single-mode
        // scan - a slow page render plus dozens of sequential
        // activity fetches ran out of time before the later
        // activities were ever asked, and their files silently
        // never joined the list.
        const attemptDeadline = (i === modes.length - 1)
          ? overallDeadline
          : Math.min(Date.now() + 60000, overallDeadline);
        const r = await attemptScan(url, mode, ctl, attemptDeadline);
        lastResult = r;
        lastResultMode = mode;
        if (r.items.length || r.needsLogin || i === modes.length - 1) {
          lastScanMode = mode;
          return r;
        }
        // Empty and silent on this route: the other route gets its
        // turn before the scan admits defeat.
      } catch (e) {
        if (e && (e.message === 'blocked-by-user-list' || e.message === 'scan-cancelled')) throw e;
        lastErr = e;
      }
    }
    throwIfScanAborted(ctl);
    if (lastResult) {
      lastScanMode = lastResultMode;
      return lastResult;
    }
    throw lastErr || new Error('page-scan-failed');
  } finally {
    if (scanCtl === ctl) scanCtl = null;
  }
});

/** Cancel the in-flight scan (v5.0): abort its controller (the
 * phase boundaries and combined fetch signals honour it) and
 * destroy its hidden render window, which also unblocks any
 * script call still waiting on that page. The scan's promise
 * then rejects with 'scan-cancelled'. */
ipcMain.handle('page:scan-cancel', async () => {
  if (scanCtl) { try { scanCtl.abort(); } catch (_) { /* ignore */ } }
  if (scanRenderWin && !scanRenderWin.isDestroyed()) scanRenderWin.destroy();
  return true;
});

/** Dev-only scan-login trace (temporary diagnostics): the login
 * window on the owner's machine died seconds after the sign-in
 * form loaded, from no cause the code paths above explain, so
 * the window's lifecycle is written to scanlogin.log in the app
 * data folder for one live run to read instead of guessing.
 * Active only under KAMANTUBE_DEV; with the flag absent the
 * logger is a no-op and nothing is written. */
const SCANLOGIN_DEBUG = !!process.env.KAMANTUBE_DEV;
function slog(msg) {
  if (!SCANLOGIN_DEBUG) return;
  try {
    fs.appendFileSync(
      path.join(app.getPath('userData'), 'scanlogin.log'),
      new Date().toISOString() + ' ' + String(msg) + '\n');
  } catch (_) { /* diagnostics must never break the flow */ }
}

let scanLoginWin = null;

/** Login-watch cadence (v5.0.1): a short grace while the first
 * page settles, then a light probe every couple of seconds;
 * two consecutive "logged in" probes close the window. The
 * grace stays SHORT (v5.0.4, live finding): at 10 s a fast
 * sign-in - password manager, few fields, instant local site -
 * could finish before the first probe ever ran, and a watcher
 * that never saw the form learns no form host, captures no
 * pair and never closes the window. Verdicts are separately
 * gated on having seen the form at all, so an early probe can
 * observe but never misjudge the landing page. */
const LOGIN_WATCH_GRACE_MS = 3000;
const LOGIN_WATCH_POLL_MS = 2000;
const LOGIN_WATCH_PROBE_MS = 3000;

/* Remembered scan sign-ins (v5.0.1, the owner's order): the
 * learned route alone still left him typing the account on
 * every scan, so a completed sign-in also files the pair the
 * form showed, keyed by the form's host in the settings store
 * as scanLoginCreds: { [host]: { u, p } }. The password is
 * encrypted with the OS-backed safeStorage and stored as
 * base64 ciphertext - when encryption is unavailable nothing
 * is remembered at all, and a plaintext password is never
 * written to disk or to any log. */
function scanCredsAll() {
  const c = state.get('scanLoginCreds', null);
  return c && typeof c === 'object' ? c : {};
}
function saveScanCreds(host, user, pass) {
  if (!host || !user || !pass) return;
  if (!safeStorage || !safeStorage.isEncryptionAvailable()) return;
  try {
    const all = scanCredsAll();
    all[host] = { u: String(user), p: safeStorage.encryptString(String(pass)).toString('base64') };
    state.set('scanLoginCreds', all);
  } catch (_) { /* a failed save only costs a retype next time */ }
}
function loadScanCreds(host) {
  const entry = host ? scanCredsAll()[host] : null;
  if (!entry || !entry.u || !entry.p) return null;
  if (!safeStorage || !safeStorage.isEncryptionAvailable()) return null;
  try {
    return { user: String(entry.u), pass: safeStorage.decryptString(Buffer.from(String(entry.p), 'base64')) };
  } catch (_) { return null; }
}

/* The renderer's value-free view of the remembered pairs
 * (v5.0.4, team review): which hosts have one on file, and
 * forgetting one. The pairs themselves never cross IPC - the
 * generic settings channel refuses this key outright. */
ipcMain.handle('page:scan-creds', () => Object.keys(scanCredsAll()));
ipcMain.handle('page:scan-creds-forget', (_e, host) => {
  if (!host || typeof host !== 'string') return false;
  const all = scanCredsAll();
  if (!(host in all)) return false;
  delete all[host];
  state.set('scanLoginCreds', all);
  return true;
});

/**
 * Watch the scan login window for a completed sign-in and close
 * it once the user is in (v5.0.1). The rescan only ever ran when
 * the user closed the window by hand, and nothing said so: the
 * owner logged in, kept browsing his course in that window, and
 * the app sat on "login needed" behind him. A page counts as
 * logged in when it carries no password field and its path is
 * not a login path; two consecutive such checks (a lone one
 * could be a mid-redirect frame) close the window, and the
 * ordinary 'closed' path resolves the handler and rescans.
 * A page still loading has not presented its final form, so it
 * resets the streak rather than counting either way; a failed
 * probe is ignored outright. Manual close works exactly as
 * before - the watcher simply stops with the window.
 *
 * The verdict is gated on the form having been SEEN first
 * (v5.0.1 fix): before any password field has appeared, no page
 * can count as logged in. A protection transfer shell - path
 * "/", no password field, sitting out its script countdown -
 * otherwise passes every test above and closes the window
 * before the real form ever renders, which is exactly what the
 * owner hit: he opened the sign-in and the app still ended up
 * saying login was needed. Transfer pages stay excluded even
 * after the form was seen, in case a later navigation crosses
 * another shield.
 *
 * Cross-host sign-in (v5.0.1): some sites keep the account on a
 * sibling site - the scanned page's own form rejects it, the
 * sibling's form takes it and hands the user back. The watch
 * therefore records formHost, the host the form was FIRST seen
 * on, and pagescan.loginVerdict only counts a page once the
 * window is back on the scanned (target) host: the sibling's
 * signed-in dashboard must not close the window before the
 * handoff lands the scanned site's session cookie. When the
 * form sat on the target host itself, the gate is off and the
 * historical rule above decides alone.
 *
 * Remembered sign-ins (v5.0.1): every probe also reads the
 * pair the form currently shows (pagescan.probeSignInForm),
 * folded into a buffer the handler files away when the
 * sign-in completes. And when the form's host HAS a saved
 * pair, the watch completes the sign-in itself: the form is
 * filled once per window and submitted - in the same script
 * when nothing blocks it, or by a later poll's script once
 * the blocker clears. The one blocker is a human-verification
 * challenge: while one is displayed the form may be filled
 * but NEVER submitted, and no page counts as signed in - the
 * challenge is the user's step alone. Once it is gone and
 * the form is still up, the deferred submit fires and the
 * app finishes the sign-in by itself.
 *
 * Returns the live state the handler reports at close:
 * { formHost, verdict, creds } - verdict is "a probe counted
 * the user signed in since the form was last on screen", and
 * creds is the pair the form showed, for the handler to file.
 */
function watchScanLogin(win, targetUrl) {
  slog('watch: start');
  let streak = 0;
  let sawPassword = false;
  let stopped = false;
  let pollTimer = null;
  let formPresent = false;
  const state = { formHost: null, verdict: false };
  // The pair the form shows, folded poll by poll; the handler
  // files it under the form host when the sign-in completes.
  const credBox = { user: '', pass: '' };
  state.creds = credBox;
  // Auto sign-in bookkeeping: one fill and one submit per
  // window (a reappearing form is the user's to drive - a
  // manual success then overwrites the saved pair), and the
  // challenge sightings the dev trace names as they come and
  // go.
  let fillAttempted = false;
  let submitAttempted = false;
  let challengeSeen = false;
  let targetHost = '';
  try { targetHost = new URL(String(targetUrl || '')).hostname; } catch (_) { /* no target: the arrival gate stays off */ }
  const stop = () => {
    slog('watch: stopped');
    stopped = true;
    clearTimeout(grace);
    if (pollTimer) clearTimeout(pollTimer);
  };
  // One probe per tick: the password verdict plus the transfer
  // test. isTransferPage travels into the page as source - it is
  // self-contained (see src/pagescan.js), so the probe can run
  // it against the live document, like the scan render does.
  // probeSignInForm rides the same way and adds the form read:
  // the pair the form shows and whether a human-verification
  // challenge is displayed alongside it.
  const probeExpr = 'Object.assign({ transfer: (' + pagescan.isTransferPage.toString()
    + ')(document.documentElement ? document.documentElement.outerHTML : ""),'
    + ' hasPassword: !!document.querySelector("input[type=\\"password\\"]") },'
    + ' (' + pagescan.probeSignInForm.toString() + ')())';
  const runPageScript = (src) => {
    if (stopped || win.isDestroyed()) return Promise.resolve(null);
    try {
      return raceTimeout(win.webContents.executeJavaScript(src, true), LOGIN_WATCH_PROBE_MS, null);
    } catch (_) { /* the page may have navigated away mid-fill */ return Promise.resolve(null); }
  };
  /* A poll that found the sign-in form: fold the pair it shows
   * into the buffer, trace the challenge as it comes and goes,
   * and - when this host has a saved pair - complete the
   * sign-in by itself. Only the form host's own form is ever
   * captured or filled: a second site's form later in the same
   * window is that site's business. The fill runs once; the
   * submit rides the fill script when no challenge is shown,
   * and otherwise waits for the poll that finds the challenge
   * gone - shouldAutoSubmit is the one rule for both. */
  const noteSignInForm = (probe, currentHost) => {
    if (state.formHost && currentHost !== state.formHost) return;
    const folded = pagescan.updateCredBuffer(credBox, probe);
    credBox.user = folded.user;
    credBox.pass = folded.pass;
    if (probe.hasChallenge && !challengeSeen) {
      challengeSeen = true;
      slog('watch: challenge present host=' + currentHost);
    } else if (!probe.hasChallenge && challengeSeen) {
      challengeSeen = false;
      slog('watch: challenge cleared');
    }
    if (fillAttempted && submitAttempted) return;
    const saved = loadScanCreds(state.formHost || currentHost);
    if (!saved) return;
    if (!fillAttempted) {
      fillAttempted = true;
      // Never fight the user for the form (v5.0.4, team review):
      // if the fields already hold a DIFFERENT pair, the user is
      // signing in themselves - another account, a new password -
      // and overwriting their typing with the stale saved pair
      // would cost a failed attempt on strict sites. Their own
      // success still overwrites the saved pair via credBox.
      const userDriving = (probe.pass && probe.pass !== saved.pass)
        || (probe.user && saved.user && probe.user !== saved.user);
      if (userDriving) {
        slog('watch: form holds a different pair - user is driving, no autofill');
        return;
      }
      const submitNow = pagescan.shouldAutoSubmit({
        hasPassword: true, hasChallenge: !!probe.hasChallenge,
        attempted: submitAttempted, hasCreds: true,
      });
      if (submitNow) submitAttempted = true;
      slog('watch: autofill attempted host=' + currentHost);
      runPageScript(pagescan.buildAutoFillScript(saved.user, saved.pass, submitNow));
      return;
    }
    // Filled on an earlier poll, with a challenge holding the
    // submit back: the form is still here and the challenge is
    // gone - finish the sign-in the user started. The form must
    // still show the SAVED pair (v5.0.4): if the earlier fill
    // never landed (the page navigated mid-script), submitting
    // whatever the form happens to hold would send the wrong
    // thing - the user's own submit is the fallback there.
    if (pagescan.shouldAutoSubmit({
      hasPassword: true, hasChallenge: !!probe.hasChallenge,
      attempted: submitAttempted, hasCreds: true,
    }) && probe.user === saved.user && probe.pass === saved.pass) {
      submitAttempted = true;
      slog('watch: autosubmit after challenge host=' + currentHost);
      runPageScript(pagescan.buildAutoSubmitScript());
    }
  };
  const check = async () => {
    if (stopped || win.isDestroyed()) { stop(); return; }
    let path = '';
    let curUrl = '';
    let currentHost = '';
    try {
      curUrl = win.webContents.getURL();
      const parsed = new URL(curUrl);
      path = parsed.pathname;
      currentHost = parsed.hostname;
    } catch (_) { /* unparseable: not a verdict */ }
    if (!path) { slog('watch poll: no path yet url=' + curUrl); streak = 0; return; }
    const probe = await raceTimeout(
      win.webContents.executeJavaScript(probeExpr, true),
      LOGIN_WATCH_PROBE_MS, null);
    if (stopped || win.isDestroyed()) return;
    slog('watch poll: path=' + path
      + ' host=' + currentHost
      + ' formHost=' + state.formHost
      + ' transfer=' + (probe && probe.transfer)
      + ' hasPassword=' + (probe && probe.hasPassword)
      + ' challenge=' + (probe && probe.hasChallenge)
      + ' sawPassword=' + sawPassword
      + ' streak=' + streak
      + ' isLoading=' + win.webContents.isLoading());
    if (!probe || typeof probe !== 'object') return; /* probe failed: ignore this tick */
    formPresent = !!probe.hasPassword;
    // The FIRST host a password form appears on is where the
    // account lives; a later form (the scanned site's own,
    // after a handoff that did not take) does not rewrite it.
    if (probe.hasPassword && !state.formHost) state.formHost = currentHost;
    if (probe.hasPassword) noteSignInForm(probe, currentHost);
    if (probe.hasPassword) { sawPassword = true; state.verdict = false; streak = 0; return; }
    // LinkedIn (6.2.16): the auth cookie in the window's own
    // session is definitive proof of sign-in, where the page
    // shape below only approximates it - the owner's landing
    // page never counted, so the window never closed as logged
    // in and no re-fetch ever ran. Two consecutive polls with
    // the cookie present (and no form on screen, checked above)
    // close the window as signed in, form seen or not: an
    // already-signed-in session opening the login page lands on
    // the feed and should finish the same way.
    if (pagescan.isLinkedInHost(targetHost) && pagescan.isLinkedInHost(currentHost)
      && !/\/login|\/signin|\/auth\b/i.test(path)) {
      try {
        const cookies = await win.webContents.session.cookies.get({ url: 'https://www.linkedin.com/' });
        const nowSec = Date.now() / 1000;
        const names = (cookies || [])
          .filter((c) => c && (!c.expirationDate || c.expirationDate > nowSec))
          .map((c) => c.name);
        if (pagescan.hasLinkedInAuthCookie(names)) {
          streak += 1;
          state.verdict = true;
          slog('watch poll: linkedin auth cookie present, streak=' + streak);
          if (streak >= 2) {
            stop();
            try { win.close(); } catch (_) { /* already gone */ }
            slog('watcher closing window (linkedin session)');
          }
          return;
        }
      } catch (_) { /* cookie read failed: the page-shape rule below still decides */ }
    }
    // No form on screen: until one has been seen, this page -
    // a transfer shell, a landing redirect - proves nothing,
    // and the window simply stays open for the user.
    if (!sawPassword) return;
    if (win.webContents.isLoading()) { streak = 0; return; }
    // The verdict itself - the login path, the transfer shell
    // and the cross-host arrival gate - is the pure rule's.
    if (!pagescan.loginVerdict({
      currentHost, targetHost, formHost: state.formHost,
      hasPassword: probe.hasPassword,
      isLoginPath: /\/login|\/signin|\/auth\b/i.test(path),
      isTransfer: !!probe.transfer,
      isChallenge: !!probe.hasChallenge,
    })) { streak = 0; return; }
    streak += 1;
    state.verdict = true;
    slog('watch poll: counted, streak=' + streak);
    if (streak >= 2) {
      stop();
      try { win.close(); } catch (_) { /* already gone */ }
      slog('watcher closing window');
    }
  };
  const grace = setTimeout(() => {
    if (stopped) return;
    // A self-scheduling loop, not setInterval (v5.0.4, team
    // review): a slow probe (up to the 3 s race) can no longer
    // overlap the next tick and double-count the verdict streak,
    // and while the sign-in form is on screen the loop polls at
    // typing speed (700 ms) - at the old flat 2 s, a fast
    // sign-in could file a TRUNCATED password as the remembered
    // pair, because the buffer only ever holds the last poll's
    // reading of the form.
    const loop = async () => {
      if (stopped) return;
      await check();
      if (stopped) return;
      pollTimer = setTimeout(loop, formPresent ? 700 : LOGIN_WATCH_POLL_MS);
      if (pollTimer && typeof pollTimer.unref === 'function') pollTimer.unref();
    };
    loop();
  }, LOGIN_WATCH_GRACE_MS);
  if (grace && typeof grace.unref === 'function') grace.unref();
  win.on('closed', stop);
  return state;
}

ipcMain.handle('page:scan-login', async (_e, payload) => {
  // The renderer sends { openUrl, targetUrl } (v5.0.1): the
  // window OPENS openUrl - the scanned address, a learned
  // sign-in host, or a host the user named as the place sign-in
  // happens - while targetUrl stays the scanned address: its
  // host drives the watcher's arrival gate and keys the
  // renderer's learned-host map. A bare string payload remains
  // the scanned address doing both jobs.
  const openUrl = typeof payload === 'string' ? payload : (payload && payload.openUrl) || '';
  const targetUrl = typeof payload === 'string' ? payload : (payload && payload.targetUrl) || openUrl;
  slog('scan-login invoked url=' + openUrl + ' target=' + targetUrl);
  assertNotBlocked(openUrl);
  assertNotBlocked(targetUrl);
  // http(s) only, like page:scan (v5.0.4, team review): a
  // file:// or other local scheme must never load in the
  // session-carrying sign-in window.
  if (!/^https?:\/\//i.test(String(openUrl || ''))) throw new Error('invalid-url');
  if (scanLoginWin && !scanLoginWin.isDestroyed()) {
    slog('scan-login: existing window focused, no new window');
    scanLoginWin.focus();
    return { loggedIn: false, formHost: null };
  }
  let host = 'Kamand';
  try { host = new URL(openUrl).host || host; } catch (_) { /* keep default */ }
  const scanSes = await scanSession(lastScanMode || undefined);
  scanLoginWin = new BrowserWindow({
    width: 1020,
    height: 780,
    title: host,
    autoHideMenuBar: true,
    webPreferences: { session: scanSes, sandbox: true, contextIsolation: true },
  });
  const win = scanLoginWin;
  slog('scan-login: window created');
  if (SCANLOGIN_DEBUG) {
    const wc = win.webContents;
    wc.on('did-navigate', (_e, u) => slog('did-navigate ' + u));
    wc.on('did-navigate-in-page', (_e, u) => slog('did-navigate-in-page ' + u));
    wc.on('did-fail-load', (_e, code, desc, u) => slog('did-fail-load code=' + code + ' desc=' + desc + ' url=' + u));
    wc.on('render-process-gone', (_e, details) => slog('render-process-gone reason=' + (details && details.reason) + ' exitCode=' + (details && details.exitCode)));
    wc.on('unresponsive', () => slog('unresponsive'));
    wc.on('responsive', () => slog('responsive'));
    win.on('close', () => slog('window close event'));
  }
  hookLoginWindow(win, scanSes);
  const watch = watchScanLogin(win, targetUrl);
  // The promise resolves when the window closes, reporting
  // what the watcher learned: { loggedIn, formHost }. The
  // renderer rescans when loggedIn is set - the same answer
  // the bare `true` here used to give - and files a foreign
  // formHost away so the next scan of this page opens the
  // sign-in host directly. A form was seen but the sign-in
  // never landed: loggedIn stays false and nothing rescans.
  // No form was ever seen (an already-signed-in session, a
  // page that never asked): the close keeps the historical
  // rescan answer. The window closes by the user's hand or,
  // once the sign-in is detected, by the watcher above -
  // either way this path is the same.
  const closed = new Promise((resolve) => {
    win.on('closed', () => {
      slog('window closed');
      if (scanLoginWin === win) scanLoginWin = null;
      const loggedIn = watch.verdict || !watch.formHost;
      // A completed sign-in files the pair the form showed
      // (v5.0.1), so the next scan of this page signs in by
      // itself; a re-login with fresh values overwrites the
      // old pair the same way. saveScanCreds itself refuses
      // when OS-backed encryption is unavailable.
      if (loggedIn) saveScanCreds(watch.formHost, watch.creds && watch.creds.user, watch.creds && watch.creds.pass);
      slog('scan-login promise resolved loggedIn=' + loggedIn + ' formHost=' + watch.formHost);
      resolve({ loggedIn, formHost: watch.formHost });
    });
  });
  win.loadURL(openUrl).catch(() => {});
  return closed;
});

// Bundled site icons (v4.3): scripts/harvest-icons.js collects a
// real icon per directory site at packaging time into
// renderer/assets/site-icons/ with a manifest.json keyed by
// domain. The renderer reads it through this handler (the page is
// served from file://, where fetch() of a sibling file is not
// reliable) and tries the bundled file before any live fetch.
// A missing bundle is not an error: the live chain carries on.
let siteIconsCache = null;
ipcMain.handle('icons:manifest', async () => {
  if (siteIconsCache) return siteIconsCache;
  try {
    const raw = fs.readFileSync(
      path.join(__dirname, 'renderer', 'assets', 'site-icons', 'manifest.json'), 'utf8');
    const parsed = JSON.parse(raw);
    siteIconsCache = { icons: (parsed && parsed.icons) || {} };
  } catch (_) {
    siteIconsCache = { icons: {} };
  }
  return siteIconsCache;
});

// Paths
/* Default downloads folder (v6.1.37): E:\kamand downloads - a
 * fixed internal drive with the most free space, outside
 * OneDrive. app.getPath('videos') resolves into OneDrive on
 * this machine, which the owner rejected. When the folder
 * cannot be created (no E: drive), fall back to the OS
 * videos folder exactly as before. */
const DEFAULT_DOWNLOADS_DIR = 'E:\\kamand downloads';
function defaultDownloadsDir() {
  try {
    fs.mkdirSync(DEFAULT_DOWNLOADS_DIR, { recursive: true });
    return DEFAULT_DOWNLOADS_DIR;
  } catch (_) { return app.getPath('videos'); }
}
ipcMain.handle('paths:downloads', async () => {
  const saved = state.get('downloadDir');
  if (saved && fs.existsSync(saved)) return saved;
  return defaultDownloadsDir();
});
async function pickDirectory() {
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'] });
  if (r.canceled) return null;
  return r.filePaths[0];
}
/* The plain picker only returns the chosen folder (v6.1.46).
 * It used to also save the pick as the app-wide downloadDir,
 * but the per-platform folder row shares this dialog - so
 * choosing an Instagram folder silently moved the global
 * default, resetting the platform folder never moved it back,
 * and "Open download folder" then refused the real folder as
 * outside the downloads tree. Only the Settings picker below
 * may write the global folder. */
ipcMain.handle('paths:pick', async () => pickDirectory());
ipcMain.handle('paths:pickDownloads', async () => {
  const d = await pickDirectory();
  if (!d) return null;
  state.set('downloadDir', d);
  return d;
});
ipcMain.handle('paths:pickFile', async () => {
  const r = await dialog.showOpenDialog(win, {
    properties: ['openFile'],
    filters: [{ name: 'Cookies', extensions: ['txt'] }, { name: 'All files', extensions: ['*'] }],
  });
  if (r.canceled) return null;
  return r.filePaths[0];
});
/* Downloads-tree confinement for the path handlers (v5.0.4,
 * team review). The old delete guard was a raw startsWith on
 * resolved strings: a sibling folder sharing the name prefix
 * (Videos-backup next to Videos) passed it, while a differently
 * cased drive letter failed it the other way. path.relative is
 * boundary-correct: inside means the root itself or a relative
 * path with no '..' hop out of it. */
function downloadsRoot() {
  const saved = state.get('downloadDir');
  return path.resolve(saved && fs.existsSync(saved) ? saved : defaultDownloadsDir());
}
/* Every folder downloads may land in: the global folder plus
 * each per-platform folder (v6.1.46). Confinement checks must
 * accept all of them, or a job saved to a platform folder
 * outside the global tree could not be opened, thumbnailed
 * or deleted from inside the app. */
function downloadsRoots() {
  const roots = [downloadsRoot()];
  const pf = state.get('platformDirs');
  if (pf && typeof pf === 'object') {
    for (const v of Object.values(pf)) {
      if (typeof v === 'string' && v) roots.push(path.resolve(v));
    }
  }
  return roots;
}
function insideDownloads(p) {
  if (!p || typeof p !== 'string') return false;
  const target = path.resolve(p);
  for (const root of downloadsRoots()) {
    let rel;
    try { rel = path.relative(root, target); } catch (_) { continue; }
    if (rel === '') return true;
    if (path.isAbsolute(rel)) continue;
    const norm = process.platform === 'win32' ? rel.toLowerCase() : rel;
    if (norm !== '..' && !norm.startsWith('..' + path.sep)) return true;
  }
  return false;
}
const EXECUTABLE_EXTS = new Set(['.exe', '.bat', '.cmd', '.lnk', '.msi', '.com', '.scr',
  '.ps1', '.vbs', '.js', '.jse', '.wsf', '.wsh', '.msc', '.reg', '.hta', '.cpl']);
/**
 * A content folder whose stored path no longer exists under that
 * name (r7c, #4): a Persian title garbled at download time leaves
 * a history/queue record pointing at a folder that was later
 * written under its real title - the "[<id>]" tail survives, so
 * the folder on disk today is findable by it. Returns the repaired
 * absolute path, or '' when there is no unique match.
 */
function findFolderByBracketId(p) {
  try {
    const parent = path.dirname(p);
    if (insideDownloads(parent) && fs.existsSync(parent)) {
      const names = fs.readdirSync(parent, { withFileTypes: true })
        .filter((e) => e.isDirectory()).map((e) => e.name);
      const hit = files.matchFolderById(names, path.basename(p));
      if (hit) return path.join(parent, hit);
    }
    // A stored path can lose a whole non-ASCII segment when it was
    // parsed from yt-dlp's console output (6.1.47: a TikTok job in
    // E:\OneDrive\<Persian>\test was recorded as
    // E:\OneDrive\\test\...), so its parent is outside every
    // download root and the repair above cannot even start. Search
    // the confined roots themselves for the same content folder:
    // exact basename first, then the "[<id>]" tail. Only a unique
    // hit is opened - a guess between two folders is worse than
    // doing nothing.
    const wanted = path.basename(p);
    const exact = [];
    const byId = [];
    let visited = 0;
    for (const root of downloadsRoots()) {
      if (!fs.existsSync(root)) continue;
      const stack = [{ dir: root, depth: 0 }];
      while (stack.length && visited < 20000) {
        const { dir, depth } = stack.pop();
        let entries = [];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { continue; }
        const dirNames = [];
        for (const e of entries) {
          if (!e.isDirectory()) continue;
          visited += 1;
          dirNames.push(e.name);
          const full = path.join(dir, e.name);
          if (e.name === wanted) exact.push(full);
          if (depth < 4) stack.push({ dir: full, depth: depth + 1 });
        }
        const hit = files.matchFolderById(dirNames, wanted);
        if (hit) byId.push(path.join(dir, hit));
      }
    }
    const unique = [...new Set(exact.length ? exact : byId)];
    return unique.length === 1 ? unique[0] : '';
  } catch (_) { return ''; }
}
ipcMain.handle('paths:open', async (_e, p) => {
  if (!p || typeof p !== 'string') return false;
  // Confined to the downloads tree, and never an executable
  // (v5.0.4, team review): shell.openPath LAUNCHES .exe/.bat/
  // .lnk targets, and this handler used to accept any path on
  // the disk. Downloads and their folders are all it is for.
  if (EXECUTABLE_EXTS.has(path.extname(p).toLowerCase())) return false;
  try {
    // The Settings "app data folder" button opens exactly the
    // userData folder (6.1.47): it sits outside the downloads
    // tree, so confinement refused it and the button did nothing.
    // Only that exact folder is allowed, never a path inside it.
    if (path.resolve(p) === path.resolve(app.getPath('userData')) && fs.existsSync(p)) {
      shell.openPath(p); return true;
    }
    if (insideDownloads(p) && fs.existsSync(p)) { shell.openPath(p); return true; }
    // A stored content-folder path that no longer exists under that
    // name (r7c, #4): open the same "[<id>]" folder under its real
    // title instead of falling back to the whole platform folder.
    const repaired = findFolderByBracketId(p);
    if (repaired) { shell.openPath(repaired); return true; }
    const dir = path.dirname(p);
    if (insideDownloads(dir) && fs.existsSync(dir)) { shell.openPath(dir); return true; }
  } catch (_) { /* ignore */ }
  return false;
});

// Versions / dependency health (Diagnostics + Settings)
ipcMain.handle('app:versions', async () => {
  const aetherExe = path.join(
    process.env.KAMANTUBE_DEV ? path.join(__dirname, 'vendor') : path.join(process.resourcesPath || '', 'vendor'),
    'aether', 'aether.exe');
  return {
    app: app.getVersion(),
    electron: process.versions.electron,
    ytDlp: yt ? await yt.version() : null,
    ffmpeg: yt ? yt.hasFfmpeg() : false,
    aria2: yt ? yt.hasAria2() : false,
    aether: fs.existsSync(aetherExe),
  };
});

// Core updater (6.1.43): in-app engine updates, manual only. The
// disruption dialog is the owner's order: if an update disrupts the
// program, the user is told plainly to download and install the
// latest version of the program (the updater already restored the
// backup when it could; `restored` says whether that worked).
function showUpdaterDisruptionDialog(engineName, restored) {
  const T = getI18n(state.get('language', 'fa'));
  const detail = restored ? (T.updRestoreOk || '') : (T.updRestoreFailed || '');
  const message = (T.updFailedDialog || '').replace('{engine}', engineName).replace('{detail}', detail);
  const opts = { type: 'warning', title: T.updFailedTitle || '', message, buttons: ['OK'] };
  try {
    if (win && !win.isDestroyed()) return dialog.showMessageBox(win, opts).catch(() => {});
    return dialog.showMessageBox(opts).catch(() => {});
  } catch (_) { return Promise.resolve(); }
}
ipcMain.handle('updater:status', async () => {
  if (!updater) return { engines: [], lastCheck: null, lastFailure: null };
  const engines = await updater.currentVersions().catch(() => []);
  return { engines, ...updater.getStatus() };
});
ipcMain.handle('updater:check', async () => {
  if (!updater) throw new Error('updater-not-ready');
  return updater.checkLatest();
});
ipcMain.handle('updater:update', async (_e, id, opts) => {
  if (!updater) throw new Error('updater-not-ready');
  return updater.update(id, opts || {});
});
ipcMain.handle('updater:dismiss-failure', () => {
  if (updater) updater.dismissFailure();
  return null;
});

// Media library: real files inside the downloads folder, down to the
// content folder (r7c, #37): root/Platform/Content/file is two levels
// down and root/Platform/Playlist/Item/file is three - the old walk
// stopped after one level, so every download in the per-platform /
// per-content folders was invisible and the section reported no
// files at all. Legacy flat files (root, or directly in a platform
// folder) are still found on the way down. Capped at 5000 entries
// so an unrelated huge tree under the downloads folder cannot hang
// the section.
const MEDIA_EXTS = {
  video: ['.mp4', '.mkv', '.webm', '.mov', '.avi', '.m4v'],
  audio: ['.mp3', '.m4a', '.opus', '.ogg', '.wav', '.flac'],
  image: ['.jpg', '.jpeg', '.png', '.webp', '.gif'],
  // Direct-download files (v4): they land in the downloads dir like
  // everything else, so they belong in the library too.
  file: ['.zip', '.rar', '.7z', '.tar', '.gz', '.tgz', '.bz2', '.xz',
    '.pdf', '.epub', '.mobi', '.apk', '.exe', '.msi', '.dmg', '.pkg',
    '.iso', '.img', '.torrent'],
};
function mediaKind(ext) {
  for (const [k, list] of Object.entries(MEDIA_EXTS)) if (list.includes(ext)) return k;
  return null;
}
ipcMain.handle('library:list', async () => {
  const dir = downloadsRoot();
  const out = [];
  const walk = (d, depth) => {
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch (_) { return; }
    const names = entries.map((e) => e.name);
    for (const e of entries) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) { if (depth < 3 && out.length < 5000) walk(full, depth + 1); continue; }
      if (files.isLibraryIntermediate(e.name)) continue;
      const kind = mediaKind(path.extname(e.name).toLowerCase());
      if (!kind) continue;
      try {
        const st = fs.statSync(full);
        // Thumbnail: the same-stem image --write-thumbnail left next
        // to the file (an image file thumbs itself). Before v4 the
        // library rendered no thumbnails at all.
        let thumb = '';
        if (kind === 'image') thumb = media.fileUrl(full);
        else {
          const t = media.pickThumbName(names, e.name);
          if (t) thumb = media.fileUrl(path.join(d, t));
        }
        out.push({ name: e.name, path: full, kind, size: st.size, mtime: st.mtimeMs, thumb });
      } catch (_) { /* ignore */ }
    }
  };
  walk(dir, 0);
  out.sort((a, b) => b.mtime - a.mtime);
  // Frame thumbnails (v4.4): a video with no sidecar image gets a
  // frame grabbed from the video itself (bundled ffmpeg), cached
  // under userData/thumbs by path+size+mtime. Library visuals no
  // longer depend on any download-time thumbnail choice.
  // Round 25, Q25-5: the grab used to run HERE, awaited, for
  // every missing video with no cap and no memory of failures -
  // up to 60 s per file, so a library with dozens of thumb-less
  // videos froze the Library tab for minutes on every open, and
  // the "consolidate folders" click waited on the same listing
  // even though its plan needs no thumbnails. The listing now
  // returns immediately; the renderer asks for frame thumbs
  // afterwards through `library:frameThumbs` (capped batch,
  // negative cache, start budget - see src/library-thumbs.js)
  // and patches them into the rows it already rendered.
  return { dir, files: out };
});
ipcMain.handle('library:frameThumbs', async (_e, files) => {
  try {
    if (!yt || !yt.frameThumb) return {};
    const cacheDir = path.join(app.getPath('userData'), 'thumbs');
    return await libraryThumbs.fillFrameThumbs({
      cacheDir,
      files: Array.isArray(files) ? files : [],
      frameThumb: (p, o) => yt.frameThumb(p, o),
      fileUrl: (p) => media.fileUrl(p),
    });
  } catch (_) { return {}; }
});
ipcMain.handle('library:delete', async (_e, p) => {
  if (!p || typeof p !== 'string') return false;
  const resolved = path.resolve(p);
  // Only ever delete inside the downloads folder tree - with a
  // real boundary check, not a string prefix (v5.0.4).
  if (!insideDownloads(resolved)) return false;
  try { fs.rmSync(resolved, { force: true }); return true; } catch (_) { return false; }
});
// Round 22, N21: stale .part cleanup. The renderer passes the
// video ids of its resumable rows (queued / downloading /
// merging / paused / canceled / failed - a failed row retries
// from its .part too); the scan lists the orphaned .part files
// and the delete removes only those, never a complete file and
// never a .part a live row owns. Two calls so the confirm dialog
// can show the count and size before anything is deleted.
// Round 23, N21: retention is by the resumable row's exact
// .part path now, not by video id. The renderer passes either
// the legacy keepIds array or { keepIds, keepPaths }; both are
// accepted so older renderers keep working.
function splitKeepArg(arg) {
  if (arg && typeof arg === 'object' && !Array.isArray(arg)) {
    return { keepIds: arg.keepIds || [], keepPaths: arg.keepPaths || [] };
  }
  return { keepIds: arg || [], keepPaths: [] };
}
ipcMain.handle('library:scanParts', async (_e, keep) => {
  try {
    const { keepIds, keepPaths } = splitKeepArg(keep);
    return files.findOrphanParts(downloadsRoot(), keepIds, keepPaths);
  } catch (_) { return []; }
});
ipcMain.handle('library:cleanParts', async (_e, keep) => {
  try {
    const { keepIds, keepPaths } = splitKeepArg(keep);
    return files.deleteOrphanParts(downloadsRoot(), keepIds, keepPaths);
  } catch (_) { return { deleted: [], bytes: 0 }; }
});
// Round 23, N7: plan (and then perform) a consolidation of
// split download folders - one video's files spread over
// several folders. The plan is computed from the library's own
// listing (the renderer passes [{ dir, name, size }]); the
// perform step only renames what the plan named as moves, only
// inside the downloads root, never overwriting.
ipcMain.handle('library:planConsolidation', async (_e, listing) => {
  try {
    // The renderer passes the library listing ({ files: [{ path,
    // name, size }] }) - dir is derived here, so the renderer
    // never needs path handling of its own.
    const files0 = Array.isArray(listing) ? listing : (listing && listing.files) || [];
    const norm = files0.map((f) => ({
      dir: f.dir || path.dirname(f.path || ''), path: f.path || '', name: f.name || '', size: f.size || 0,
    }));
    return files.planFolderConsolidation(norm);
  } catch (_) { return { moves: [], duplicates: [], conflicts: [], contentDuplicates: [], deleteGroups: [], groups: 0 }; }
});
ipcMain.handle('library:consolidateFolders', async (_e, plan) => {
  try {
    const moved = files.consolidateFolders(downloadsRoot(), plan || { moves: [] });
    // Round 24, N7: the plan's duplicate groups delete only after
    // the user's confirm AND a hash check (see deleteDuplicateFiles)
    // - the kept copy is never touched, a hash mismatch skips.
    const deleted = await files.deleteDuplicateFiles(downloadsRoot(), (plan && plan.deleteGroups) || []).catch(() => ({ deleted: [], skipped: [], bytes: 0 }));
    return { ...moved, deleted: deleted.deleted || [], deleteSkipped: deleted.skipped || [], deletedBytes: deleted.bytes || 0 };
  } catch (_) { return { moved: [], skipped: [], bytes: 0, deleted: [], deleteSkipped: [], deletedBytes: 0 }; }
});
// Local thumbnail inside a completed download's own folder (history
// rows prefer it over the stored remote URL, whose signed CDN links
// expire and whose hosts may be unreachable without the tunnel).
// v4.4: the loose picker (an image matching any media stem in the
// folder, or the folder's only image) - yt-dlp truncates file stems,
// so the exact folder-name match alone missed real thumbnails. If
// the folder holds a video but no image at all, fall back to a
// grabbed frame of that video (shared cache with the Library).
ipcMain.handle('paths:thumbInDir', async (_e, dir) => {
  if (!dir || typeof dir !== 'string') return '';
  // Download folders only (v5.0.4, team review): this handler
  // lists a directory and frame-grabs from it, and used to do
  // so for any path on the disk.
  if (!insideDownloads(dir)) return '';
  try {
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return '';
    const names = fs.readdirSync(dir);
    const hit = media.pickFolderThumbLoose(names, path.basename(dir));
    if (hit) return media.fileUrl(path.join(dir, hit));
    const video = names.find((n) => ['.mp4', '.mkv', '.webm', '.mov', '.avi', '.m4v']
      .includes(path.extname(n).toLowerCase()));
    if (video && yt && yt.frameThumb) {
      const full = path.join(dir, video);
      const st = fs.statSync(full);
      const cacheDir = path.join(app.getPath('userData'), 'thumbs');
      fs.mkdirSync(cacheDir, { recursive: true });
      const key = crypto.createHash('sha1')
        .update(`${full}|${st.size}|${Math.round(st.mtimeMs)}`).digest('hex');
      const cached = path.join(cacheDir, key + '.jpg');
      if (!fs.existsSync(cached)) await yt.frameThumb(full, cached);
      if (fs.existsSync(cached)) return media.fileUrl(cached);
    }
    return '';
  } catch (_) { return ''; }
});

// GIF conversion of a downloaded video (bundled ffmpeg).
ipcMain.handle('media:toGif', async (_e, p) => {
  if (!p || typeof p !== 'string' || !fs.existsSync(p) || !insideDownloads(p)) {
    return { ok: false, error: 'file not found' };
  }
  return yt.toGif(p);
});

ipcMain.handle('shell:show', async (_e, p) => {
  if (!p || typeof p !== 'string' || !fs.existsSync(p)) return false;
  shell.showItemInFolder(p);
  return true;
});

/**
 * Close every auxiliary login window (Instagram + the yt-dlp
 * platforms) and stop their poll timers. Called when the main
 * window closes and again on quit.
 */
function closeLoginWindows() {
  if (igLoginWin && !igLoginWin.isDestroyed()) igLoginWin.close();
  if (igLoginTimer) { clearInterval(igLoginTimer); igLoginTimer = null; }
  for (const w of wlWins.values()) {
    if (w && !w.isDestroyed()) w.close();
  }
  for (const t of wlTimers.values()) clearInterval(t);
  wlTimers.clear();
  // The scan sign-in window and an in-flight scan belong to the
  // main window too (v5.0.4, team review): until now neither was
  // torn down here, so closing the main window with the scan
  // sign-in open left the whole app - tunnel, download children,
  // timers - running with no UI anywhere, the v4.7 ghost in a
  // newer coat. Closing the sign-in window resolves its pending
  // handler as a manual close, exactly as if the user had shut
  // it themselves.
  if (scanLoginWin && !scanLoginWin.isDestroyed()) scanLoginWin.close();
  scanLoginWin = null;
  if (scanCtl) { try { scanCtl.abort(); } catch (_) { /* ignore */ } }
  if (scanRenderWin && !scanRenderWin.isDestroyed()) scanRenderWin.destroy();
}

/**
 * Full shutdown (v4.7): quitting must leave nothing behind.
 * Before this existed, quitting only stopped the tunnel: yt-dlp /
 * aria2 / curl children kept running as orphans (holding output
 * files and the data folder), and the watchdog / retry / monitor
 * intervals were never cleared. The next launch then collided
 * with the leftovers, which is the close-then-reopen hang the
 * owner reported. (v5.0: a stale reference to the removed
 * clipboard watcher's timer made this handler throw before any
 * of the cleanup below ran; a stubbed-Electron test now loads
 * this file and fires the handler, so a dead identifier here
 * fails the suite instead of the quit.)
 */
let shuttingDown = false;
app.on('before-quit', () => {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const t of [watchdogTimer, retryTimer, monitorTimer]) {
    if (t) clearInterval(t);
  }
  watchdogTimer = retryTimer = monitorTimer = null;
  closeLoginWindows();
  // The scan session's exported cookies are per-job working
  // material (v5.0.4): they are re-exported, scoped to the job's
  // own address, whenever a scan download needs them - they do
  // not get to sit on disk between runs.
  try {
    fs.unlinkSync(path.join(app.getPath('userData'), 'weblogin-cookies', 'pagescan.txt'));
  } catch (_) { /* none */ }
  if (yt && typeof yt.killAll === 'function') yt.killAll();
  if (tunnel) tunnel.stop();
});

app.on('window-all-closed', () => {
  app.quit();
});

'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('kaman', {
  // i18n
  langGet: () => ipcRenderer.invoke('lang:get'),
  langSet: (l) => ipcRenderer.invoke('lang:set', l),
  onLang: (cb) => ipcRenderer.on('lang:updated', (_e, s) => cb(s)),

  // tunnel / network
  tunnelGet: () => ipcRenderer.invoke('tunnel:get'),
  tunnelRecheck: () => ipcRenderer.invoke('tunnel:recheck'),
  systemProxyFor: (url) => ipcRenderer.invoke('net:systemProxy', url),
  onTunnelStatus: (cb) => ipcRenderer.on('tunnel:status', (_e, s) => cb(s)),
  onTunnelLog: (cb) => ipcRenderer.on('tunnel:log', (_e, m) => cb(m)),

  // yt-dlp
  search: (q, proxy, opts) => ipcRenderer.invoke('yt:search', q, proxy, opts),
  info: (url, proxy, opts) => ipcRenderer.invoke('yt:info', url, proxy, opts),
  playlist: (url, proxy, opts) => ipcRenderer.invoke('yt:playlist', url, proxy, opts),
  // 6.1.41: background title fill for SoundCloud sets.
  playlistTitles: (url, proxy, opts) => ipcRenderer.invoke('yt:playlist-titles', url, proxy, opts),
  getStreamUrl: (url, proxy, opts, formatId, height) => ipcRenderer.invoke('yt:getUrl', url, proxy, opts, formatId, height),
  copyText: (text) => ipcRenderer.invoke('clipboard:write', text),
  extractors: () => ipcRenderer.invoke('yt:extractors'),
  scanPage: (url, proxy) => ipcRenderer.invoke('page:scan', url, proxy),
  scanCancel: () => ipcRenderer.invoke('page:scan-cancel'),
  scanLogin: (openUrl, targetUrl) => ipcRenderer.invoke('page:scan-login', { openUrl, targetUrl }),
  scanCredsHosts: () => ipcRenderer.invoke('page:scan-creds'),
  scanCredsForget: (host) => ipcRenderer.invoke('page:scan-creds-forget', host),
  siteIcons: () => ipcRenderer.invoke('icons:manifest'),
  download: (job, proxy) => ipcRenderer.invoke('yt:download', job, proxy),
  cancel: (id) => ipcRenderer.invoke('yt:cancel', id),
  // Round 15, item 1: stop the in-flight info/playlist check.
  infoCancel: () => ipcRenderer.invoke('yt:info-cancel'),
  onYtEvent: (cb) => ipcRenderer.on('yt:event', (_e, e) => cb(e)),

  // versions / library
  versions: () => ipcRenderer.invoke('app:versions'),
  libraryList: () => ipcRenderer.invoke('library:list'),
  // Round 25, Q25-5: frame thumbs fill in after the list renders
  // (library:list returns immediately now); the renderer passes
  // the thumb-less videos and gets back { [path]: thumbUrl }.
  libraryFrameThumbs: (files) => ipcRenderer.invoke('library:frameThumbs', files),
  libraryDelete: (p) => ipcRenderer.invoke('library:delete', p),
  libraryScanParts: (keep) => ipcRenderer.invoke('library:scanParts', keep),
  libraryCleanParts: (keep) => ipcRenderer.invoke('library:cleanParts', keep),
  // Round 23, N7: plan / perform a consolidation of split
  // download folders. The scan/clean pass-throughs above take
  // either the legacy keepIds array or { keepIds, keepPaths }
  // (round 23, N21) - the argument is forwarded unchanged.
  libraryPlanConsolidation: (listing) => ipcRenderer.invoke('library:planConsolidation', listing),
  libraryConsolidateFolders: (plan) => ipcRenderer.invoke('library:consolidateFolders', plan),
  showInFolder: (p) => ipcRenderer.invoke('shell:show', p),
  thumbInDir: (dir) => ipcRenderer.invoke('paths:thumbInDir', dir),
  // Instagram in-app login (v4.2): the main process owns the login
  // window and its session; the renderer only drives the card.
  igLogin: () => ipcRenderer.invoke('ig:login'),
  igLogout: () => ipcRenderer.invoke('ig:logout'),
  igSessionGet: () => ipcRenderer.invoke('ig:sessionGet'),
  onIgSession: (cb) => ipcRenderer.on('ig:session', (_e, s) => cb(s)),
  // In-app login for the yt-dlp platforms (v4.2 generalization):
  // same model as Instagram's - the main process owns the login
  // window and its session; the renderer only drives the card.
  wlLogin: (id) => ipcRenderer.invoke('wl:login', id),
  wlLogout: (id) => ipcRenderer.invoke('wl:logout', id),
  wlSessionGet: (id) => ipcRenderer.invoke('wl:sessionGet', id),
  onWlSession: (cb) => ipcRenderer.on('wl:session', (_e, s) => cb(s)),
  toGif: (p) => ipcRenderer.invoke('media:toGif', p),

  // paths
  getDownloads: () => ipcRenderer.invoke('paths:downloads'),
  pickDir: () => ipcRenderer.invoke('paths:pick'),
  pickDownloadsDir: () => ipcRenderer.invoke('paths:pickDownloads'),
  pickCookiesFile: () => ipcRenderer.invoke('paths:pickFile'),
  openFolder: (p) => ipcRenderer.invoke('paths:open', p),

  // settings
  settingGet: (k) => ipcRenderer.invoke('settings:get', k),
  settingSet: (k, v) => ipcRenderer.invoke('settings:set', k, v),
  resetConfig: () => ipcRenderer.invoke('settings:reset'),

  // history (v4.5): dedicated store, separate from settings
  historyGet: () => ipcRenderer.invoke('history:get'),
  historySet: (items) => ipcRenderer.invoke('history:set', items),

  // app info (v4.5)
  dataDir: () => ipcRenderer.invoke('app:dataDir'),
  // Loading-window handover (v6.1.3): the renderer sends this once
  // its boot finishes, and only then may the main window appear.
  rendererReady: () => ipcRenderer.send('renderer-ready'),
  // Hang watchdog heartbeat (6.2.0): the renderer pings every
  // 2 s; the main process logs it going quiet while visible.
  hangPing: (payload) => ipcRenderer.send('hang:ping', payload || {}),
  // Queue decision log (6.2.3): one line per pump decision that
  // starts or holds a job, appended to queue.log by the main
  // process. Fire-and-forget; the log is best-effort.
  queueLog: (line) => ipcRenderer.send('queue:log', line),
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),
  themeGet: () => ipcRenderer.invoke('theme:get'),
  themeSet: (t) => ipcRenderer.invoke('theme:set', t),
  tunnelModeGet: () => ipcRenderer.invoke('tunnelMode:get'),
  tunnelModeSet: (m) => ipcRenderer.invoke('tunnelMode:set', m),

  // Core updater (6.1.43): manual in-app engine updates.
  updaterStatus: () => ipcRenderer.invoke('updater:status'),
  updaterCheck: () => ipcRenderer.invoke('updater:check'),
  updaterUpdate: (id, opts) => ipcRenderer.invoke('updater:update', id, opts || {}),
  updaterDismissFailure: () => ipcRenderer.invoke('updater:dismiss-failure'),
  onUpdaterProgress: (cb) => ipcRenderer.on('updater:progress', (_e, ev) => cb(ev)),
});

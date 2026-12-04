'use strict';
/**
 * KamanTube - TunnelManager
 *
 * Automatic censorship-circumvention orchestration around the Aether core
 * (https://github.com/CluvexStudio/Aether). Everything happens silently in
 * the background - the user never configures anything.
 *
 * Behaviour contract:
 *  1. Detect the user's public IP / country (shown in the UI).
 *  2. The tunnel is only brought up when the IP is from a blocked country
 *     (default: Iran). Otherwise traffic goes direct.
 *  3. First connection tries MASQUE over HTTP/2 (--h2) first, then HTTP/3,
 *     then WireGuard, then gool. Every attempt is verified end-to-end
 *     through the SOCKS5 proxy, not just by port availability.
 *  4. The WARP identity (key) is obtained automatically by Aether on first
 *     registration and kept in the app data folder. It is NEVER deleted
 *     while it works.
 *  5. The last working recipe (protocol + endpoint) is cached. Next run
 *     reuses it directly (--quick-reconnect). A fresh key + full scan
 *     happens only when the cached recipe stops working, or when
 *     Cloudflare refuses the stored identity.
 */
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn, execFile } = require('child_process');
const { EventEmitter } = require('events');
const net = require('net');

const state = require('./state');

const BLOCKED_COUNTRIES = state.get('blockedCountries', ['IR']);
const PORT_BASE = 1819;

// How long one end-to-end proxy verification may take, and how
// many failed verifications an attempt gets before the next
// protocol is tried (v6.1.4, tunnel cold-start tuning).
// Measured (2026-12-04, owner's PC): a working route verifies on
// its FIRST try in ~1-4 s (MASQUE-H3: 3.6 s), while a broken route
// (MASQUE-H2 on this network: the port opens but passes no
// traffic) burns the whole budget on every try - 5 x 25 s = ~136 s
// before the fallback. 15 s is still 4-15x a working verify, so a
// genuinely slow-but-working route keeps its margin, and the try
// count stays at 5: MASQUE-H3 once needed ~5 verifies before it
// started passing traffic, so the patience lives in the count,
// not in the per-verify budget. Broken-H2 cost: ~136 s -> ~78 s.
const VERIFY_TIMEOUT_MS = 15000;
const MAX_SLOW_TRIES = 5;

/* Protocol attempts, in required order: MASQUE h2 first, then the rest. */
const ATTEMPTS = [
  { id: 'masque-h2', args: ['--masque', '--h2'], label: 'MASQUE · HTTP/2' },
  { id: 'masque-h3', args: ['--masque'], label: 'MASQUE · HTTP/3' },
  { id: 'wg', args: ['--wg'], label: 'WireGuard' },
  { id: 'gool', args: ['--gool'], label: 'WireGuard over MASQUE' },
];

function curlExe() {
  return 'curl.exe';
}

function runCurl(args, timeoutMs) {
  return new Promise((resolve) => {
    execFile(curlExe(), args, { windowsHide: true, timeout: timeoutMs },
      (err, stdout) => resolve(err ? null : String(stdout || '').trim()));
  });
}

/** Simple HTTP-GET that returns the body text or null. */
async function httpGet(url, timeoutMs, proxy) {
  const args = ['-s', '-L', '--max-time', String(Math.ceil(timeoutMs / 1000))];
  if (proxy) args.push('-x', proxy);
  args.push(url);
  const out = (await runCurl(args, timeoutMs + 2000)) || '';
  return out.startsWith('{') || out.includes('\n') || out.length > 0 ? out : null;
}

class TunnelManager extends EventEmitter {
  constructor(vendorDir) {
    super();
    this.vendorDir = vendorDir;
    this.binPath = null;
    this.proc = null;
    this.port = 0;
    this.usingTunnel = false;
    this.isActive = false;
    this.lastIp = null;
    this.lastCountry = null;
    this.exitIp = null;
    this.exitCountry = null;
    this.protocolLabel = null;
    this.recipeKey = null;
    this.ensureRunning = false;
    this._ensurePromise = null;
    this._refreshing = false;
    this._refreshPromise = null;
    this._rejecting = false;
    this._lastconnNames = null;
  }

  dataDir() {
    const d = path.join(app_data_dir(), 'aether');
    fs.mkdirSync(d, { recursive: true });
    return d;
  }

  findBinary() {
    if (this.binPath && fs.existsSync(this.binPath)) return this.binPath;
    const candidates = [
      path.join(this.vendorDir, 'aether', 'aether.exe'),
      path.join(this.vendorDir, 'aether.exe'),
    ];
    for (const c of candidates) {
      if (fs.existsSync(c)) { this.binPath = c; return c; }
    }
    return null;
  }

  /* --------------------------------------------------------- IP detection */

  async detectIp() {
    // A short success cache (v4.8): the 45 s monitor, the watchdog
    // and ensure() all detect, and three sequential 8 s probes used
    // to stack up whenever the direct network was slow, stalling
    // the very checks that were supposed to keep the app responsive.
    if (this._ipCache && Date.now() - this._ipCache.at < 15000) {
      return this._ipCache.info;
    }
    const info = await this._detectIpRun();
    if (info) this._ipCache = { at: Date.now(), info };
    return info;
  }

  async _detectIpRun() {
    let trace = await httpGet('https://cloudflare.com/cdn-cgi/trace', 5000);
    if (trace) {
      const info = this._parseTrace(trace);
      if (info.ip) return info;
    }
    const j = await httpGet('https://ipapi.co/json/', 5000);
    if (j) {
      try {
        const o = JSON.parse(j);
        if (o.ip) return { ip: o.ip, country: (o.country_code || '').toUpperCase(), city: o.city || '' };
      } catch (_) { /* fallthrough */ }
    }
    const ip = await httpGet('https://api.ipify.org?format=json', 5000);
    if (ip) {
      try { return { ip: JSON.parse(ip).ip, country: null }; } catch (_) { /* none */ }
    }
    return null;
  }

  _parseTrace(t) {
    const kv = {};
    for (const line of t.split('\n')) {
      const i = line.indexOf('=');
      if (i > 0) kv[line.slice(0, i)] = line.slice(i + 1);
    }
    return { ip: kv.ip || null, country: (kv.loc || '').toUpperCase(), city: kv.city || kv.colocode || '' };
  }

  /* ------------------------------------------------------------- lifecycle */

  emitStatus(extra) {
    const s = {
      state: this.isActive
        ? (this.usingTunnel ? 'tunnel' : 'direct')
        : 'checking',
      ip: this.lastIp,
      country: this.lastCountry,
      exitIp: this.exitIp,
      exitCountry: this.exitCountry,
      usingTunnel: this.usingTunnel,
      protocol: this.protocolLabel,
      recipe: this.recipeKey,
      port: this.port,
      ...extra,
    };
    this.emit('status', s);
  }

  proxyUrl() {
    return this.usingTunnel && this.port ? `socks5h://127.0.0.1:${this.port}` : '';
  }

  stop() {
    this._killProc();
    this._forced = false;
    this.isActive = false;
    this.usingTunnel = false;
    this.emitStatus();
  }

  _killProc() {
    const p = this.proc;
    if (!p || p.exitCode !== null) { this.proc = null; return; }
    try {
      if (os.platform() === 'win32') {
        spawn('taskkill', ['/PID', String(p.pid), '/T', '/F'], { windowsHide: true });
      } else {
        p.kill('SIGTERM');
      }
    } catch (_) { /* ignore */ }
    this.proc = null;
  }

  async freePort() {
    for (let port = PORT_BASE; port <= PORT_BASE + 12; port++) {
      // _portInUse is async: without the await the Promise object itself
      // was tested (always truthy), so no port ever qualified and every
      // attempt fell through to PORT_BASE even when it was taken.
      if (!(await this._portInUse(port))) return port;
    }
    return PORT_BASE;
  }

  /** True when something already listens on the port (connect probe). */
  _portInUse(port) {
    return new Promise((resolve) => {
      const s = net.connect(port, '127.0.0.1');
      const done = (v) => { s.destroy(); resolve(v); };
      s.once('connect', () => done(true));
      s.once('error', () => done(false));
      setTimeout(() => done(false), 1200);
    });
  }

  /**
   * Adopt an already-running Aether (e.g. from a previous app instance or a
   * user-started copy) instead of spawning a competing one.
   */
  async adoptExisting() {
    for (let port = PORT_BASE; port <= PORT_BASE + 12; port++) {
      if (await this._portInUse(port)) {
        const proxy = `socks5h://127.0.0.1:${port}`;
        if (await this.verifyProxy(proxy, 30000)) {
          this.port = port;
          this.proc = null; // not ours to manage
          this.usingTunnel = true;
          this.recipeKey = state.get('tunnelRecipe') || 'adopted';
          this.protocolLabel = 'existing tunnel';
          return true;
        }
      }
    }
    return false;
  }

  /* -------------------------------------------------------- E2E liveness */

  /**
   * Verify traffic actually flows through the SOCKS5 proxy
   * (v4.8 rework). The v4.7 check had three defects the owner kept
   * hitting: it trusted ONE target (a YouTube-blocked exit read as
   * a dead tunnel and triggered a pointless rebuild, and the
   * reverse case passed a useless exit as healthy); each attempt
   * could block 15-20 s, LONGER than the caller's own deadline, so
   * a "12-second health check" froze the machinery for far longer;
   * and the watchdog and the monitor could rebuild at the same
   * time. Now: several real targets, any success means the road is
   * alive, every attempt is bounded by the remaining budget.
   */
  async verifyProxy(proxy, timeoutMs = 30000) {
    const targets = [
      'https://www.youtube.com/generate_204',
      'https://www.google.com/generate_204',
      'https://cloudflare.com/cdn-cgi/trace',
    ];
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      for (const url of targets) {
        const remainS = Math.max(1, Math.ceil((deadline - Date.now()) / 1000));
        const perS = Math.min(8, remainS);
        const code = (await runCurl(
          ['-s', '-o', 'NUL', '-w', '%{http_code}', '-x', proxy,
            '--max-time', String(perS), url],
          (perS + 3) * 1000
        )) || '';
        const c = code.trim();
        if (c === '204' || c === '200') return true;
        if (Date.now() >= deadline) break;
      }
      if (Date.now() < deadline) await sleep(1500);
    }
    return false;
  }

  /**
   * Tear the tunnel down and rebuild it, under one guard (v4.8):
   * the 15 s watchdog and the 45 s monitor both used to run their
   * own stop()+ensure() and could rebuild twice over each other.
   * Overlapping callers share the in-flight rebuild.
   */
  async rebuild() {
    if (this._rebuilding) return this._rebuildPromise || Promise.resolve();
    this._rebuilding = true;
    this._rebuildPromise = (async () => {
      try {
        this.stop();
        await this.ensure();
      } finally {
        this._rebuilding = false;
      }
    })();
    return this._rebuildPromise;
  }

  /** quick TCP probe - only used to know the local listener is up. */
  _portOpen(port) {
    return new Promise((resolve) => {
      const s = net.connect(port, '127.0.0.1');
      s.once('connect', () => { s.destroy(); resolve(true); });
      s.once('error', () => resolve(false));
      setTimeout(() => { s.destroy(); resolve(false); }, 1500);
    });
  }

  /* ------------------------------------------------------------ scanning */

  buildArgs(attempt, extra) {
    return [
      ...attempt.args,
      '--noize', 'firewall',
      '--scan', 'balanced',
      '--quick-reconnect',
      '--bind', `127.0.0.1:${this.port}`,
      '--masque-config', path.join(this.dataDir(), 'aether-masque.toml'),
      '--wg-config', path.join(this.dataDir(), 'aether.toml'),
      ...(extra || []),
    ];
  }

  _spawnAttempt(attempt, extra) {
    fs.mkdirSync(this.dataDir(), { recursive: true });
    const args = this.buildArgs(attempt, extra);
    const cwd = this.dataDir();
    this._rejecting = false;
    const proc = spawn(this.binPath, args, { cwd, windowsHide: true });
    // A spawn failure (binary present but unexecutable) emits an
    // 'error' event; unhandled, it surfaced only as a global
    // uncaught-exception log line (v5.0.4, team review). The
    // attempt still fails on its own via the exit-code poll.
    proc.on('error', (e) => this.emit('log', `connection helper failed to start: ${(e && e.message) || e}`));
    proc.stdout.on('data', (d) => this._ingestOutput(d));
    proc.stderr.on('data', (d) => this._ingestOutput(d));
    return proc;
  }

  /** Watch Aether output for the "identity rejected" message. */
  _ingestOutput(d) {
    const text = d.toString();
    if (text.includes('no longer accepts the saved identity')) {
      this._rejecting = true;
      this.emit('log', 'Cloudflare refused the stored WARP key - getting a fresh one…');
    }
  }

  /** Archive (not delete) identity files so a replacement is generated. */
  _archiveIdentity() {
    const dir = this.dataDir();
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const dead = path.join(dir, `.dead-${stamp}`);
    fs.mkdirSync(dead, { recursive: true });
    for (const f of fs.readdirSync(dir)) {
      if (/^aether.*\.toml$/.test(f)) {
        try { fs.renameSync(path.join(dir, f), path.join(dead, f)); } catch (_) { /* best effort */ }
      }
    }
    // Prune old archives (v5.0.4, team review): one folder per
    // rejected identity accumulated forever; the newest three
    // are plenty for any post-mortem.
    try {
      const archives = fs.readdirSync(dir)
        .filter((f) => f.startsWith('.dead-'))
        .sort();
      for (const old of archives.slice(0, Math.max(0, archives.length - 3))) {
        try { fs.rmSync(path.join(dir, old), { recursive: true, force: true }); } catch (_) { /* best effort */ }
      }
    } catch (_) { /* best effort */ }
  }

  async runAttempt(attempt, timeoutMs) {
    this.port = await this.freePort();
    const proc = this._spawnAttempt(attempt);
    this.proc = proc;
    // The process this attempt is currently waiting on: the
    // identity-retry below REPLACES it, and the exit check must
    // read the replacement - reading the killed original made
    // the loop return early while the replacement kept running
    // unmanaged, an orphan no stop() could ever kill (v5.0.4,
    // team review).
    let current = proc;
    let sawPort = false;
    const deadline = Date.now() + timeoutMs;
    let slowTries = 0;
    while (Date.now() < deadline) {
      await sleep(1500);
      if (!sawPort) {
        sawPort = await this._portOpen(this.port);
        if (sawPort) {
          const proxy = `socks5h://127.0.0.1:${this.port}`;
          if (await this.verifyProxy(proxy, VERIFY_TIMEOUT_MS)) {
            this.usingTunnel = true;
            this.protocolLabel = attempt.label;
            this.recipeKey = attempt.id;
            return { ok: true, proc, attempt };
          }
          sawPort = false; // port up but no traffic yet; keep polling
          slowTries++;
          if (slowTries >= MAX_SLOW_TRIES) {
            this.emit('log', `${attempt.label}: route slow, trying next option...`);
            break;
          }
        }
      }
      if (this._rejecting) {
        this._killProc();
        this._archiveIdentity();
        this._rejecting = false;
        // give the identity check a pass: try this same attempt again with a
        // brand-new key (registers automatically because files are gone)
        this.emit('log', `Retrying ${attempt.label} with a fresh WARP key…`);
        const proc2 = this._spawnAttempt(attempt);
        this.proc = proc2;
        current = proc2;
        sawPort = false;
      } else if (current.exitCode !== null) {
        this._killProc();
        return { ok: false, error: 'process exited' };
      }
    }
    this._killProc();
    return { ok: false, error: 'timeout' };
  }

  /* --------------------------------------------------------------- ensure */

  /**
   * Start a routing attempt if none is running, and return its
   * promise. While a run is in flight this hands back that same
   * run's promise instead of returning at once, so a caller that
   * awaits ensure() (route resolution in main) only continues
   * once the attempt has settled and usingTunnel is final.
   */
  ensure(force) {
    if (this.ensureRunning) return this._ensurePromise || Promise.resolve();
    this.ensureRunning = true;
    this._ensurePromise = this._ensureRun(!!force);
    return this._ensurePromise;
  }

  /**
   * Bring the tunnel up even when the network does not need it by
   * country or mode (v6.1.3, YouTube bot-wall fallback): the direct
   * route is walled for this IP while the tunnel's egress is not,
   * so a walled YouTube call brings the tunnel up once and retries
   * there. Never touches the persisted tunnelMode; 'direct' mode
   * still refuses outright (the user explicitly chose their own
   * connection). Once up, the tunnel stays up like any other
   * start - the refresh monitor keeps it alive (see _forced) -
   * so later calls ride it without paying the start cost again.
   * Resolves true when the tunnel is up afterwards, false when
   * it could not be brought up (and clears the forced flag so a
   * dead forced start does not retry forever).
   */
  async ensureForced() {
    if (state.get('tunnelMode', 'auto') === 'direct') return false;
    if (this.usingTunnel && this.port) return true;
    this._forced = true;
    await this.ensure(true);
    const up = !!(this.usingTunnel && this.port);
    if (!up) this._forced = false;
    return up;
  }

  async _ensureRun(force) {
    try {
      this.emitStatus({ state: 'checking' });

      // 1) who am I / where am I?
      const info = await this.detectIp();
      if (!info) {
        this.isActive = false;
        this.emitStatus({ state: 'offline' });
        return;
      }
      this.lastIp = info.ip;
      this.lastCountry = info.country;
      this.isActive = true;

      // 2) does the network even need help?
      const tunnelMode = state.get('tunnelMode', 'auto');
      if (tunnelMode === 'direct') {
        this.usingTunnel = false;
        this.protocolLabel = null;
        this.emitStatus(); // state: 'direct'
        this.emit('log', 'Tunnel disabled by user (direct mode)');
        return;
      }
      const needsTunnel = force
        || BLOCKED_COUNTRIES.includes(this.lastCountry)
        || tunnelMode === 'tunnel';
      if (!needsTunnel) {
        this.usingTunnel = false;
        this.protocolLabel = null;
        this.emitStatus(); // state: 'direct'
        return;
      }

      // 3) tunnel needed - but if a healthy Aether already runs, adopt it
      this.binPath = this.findBinary();
      if (!this.binPath) {
        this.emit('log', 'Aether core missing - cannot open alternate route.');
        this.emitStatus({ state: 'error' });
        return;
      }

      if (await this.adoptExisting()) {
        this.exitIp = this.exitIp || this.lastIp;
        await this._fetchExitIp();
        this.emitStatus(); // state: 'tunnel'
        this.emit('log', 'Adopted an already-running tunnel');
        return;
      }

      const cached = state.get('tunnelRecipe');
      // User requirement: ALWAYS try MASQUE h2 first, then the others.
      // The cached recipe is only a hint for --quick-reconnect (already in
      // buildArgs); it must NOT reorder attempts, otherwise a dead cached
      // protocol (e.g. WireGuard endpoints) stalls every launch.
      void cached;

      this.usingTunnel = false;
      this.emitStatus({ state: 'checking' }); // still direct while trying

      for (const attempt of ATTEMPTS) {
        this.emit('log', `Trying ${attempt.label}…`);
        const r = await this.runAttempt(attempt, 120000);
        if (r.ok) {
          state.set('tunnelRecipe', attempt.id);
          await this._fetchExitIp();
          this.emitStatus(); // state: 'tunnel'
          this.emit('log', `Connected via ${attempt.label}`);
          return;
        }
        this.emit('log', `${attempt.label} did not work`);
      }

      this.emitStatus({ state: 'error' });
    } finally {
      this.ensureRunning = false;
    }
  }

  /* -------------------------------------------------- live monitoring */

  /**
   * Continuous connection monitoring (v4.7): until now the egress
   * was detected once at startup, so a VPN dropping or a network
   * change afterwards went unnoticed until a restart. refresh()
   * re-detects the egress and re-evaluates the route:
   *  - detection fails        -> the app reports offline;
   *  - tunnel no longer needed (the user's VPN came up, or they
   *    left the blocked network) -> our tunnel is taken down (an
   *    adopted one is only un-used, never killed) and traffic
   *    goes direct;
   *  - tunnel newly needed (the VPN dropped) -> ensure() brings
   *    it up, no restart;
   *  - tunnel up but the road underneath changed -> the route is
   *    verified end to end; a dead route is rebuilt, a live one
   *    just refreshes the exit identity the UI shows.
   * Every transition emits a status event, which is what updates
   * the connection cards and the renderer's route snapshot.
   * Overlapping calls share one run, like ensure().
   */
  refresh() {
    if (this.ensureRunning) return this._ensurePromise || Promise.resolve();
    if (this._refreshing) return this._refreshPromise || Promise.resolve();
    this._refreshing = true;
    this._refreshPromise = this._refreshRun();
    return this._refreshPromise;
  }

  async _refreshRun() {
    try {
      const info = await this.detectIp();
      if (!info) {
        if (this.isActive) {
          this.isActive = false;
          this.emitStatus({ state: 'offline' });
        }
        return;
      }
      const changed = info.ip !== this.lastIp
        || (info.country || null) !== (this.lastCountry || null);
      const wasActive = this.isActive;
      this.lastIp = info.ip;
      this.lastCountry = info.country;
      this.isActive = true;

      const tunnelMode = state.get('tunnelMode', 'auto');
      // A forced tunnel (brought up for a walled YouTube call) counts
      // as needed, or the 45 s refresh would kill it on the next run
      // and every YouTube call would pay the start cost again.
      const needsTunnel = tunnelMode !== 'direct'
        && (BLOCKED_COUNTRIES.includes(this.lastCountry) || tunnelMode === 'tunnel' || this._forced);

      if (!needsTunnel) {
        if (this.proc) this._killProc();
        if (this.usingTunnel || changed || !wasActive) {
          this.usingTunnel = false;
          this.protocolLabel = null;
          this.exitIp = null;
          this.exitCountry = null;
          if (!this.proc) this.port = 0;
          this.emitStatus(); // state: 'direct'
        }
        return;
      }
      if (!this.usingTunnel) {
        await this.ensure();
        return;
      }
      if (changed) {
        const ok = this.port ? await this.verifyProxy(this.proxyUrl(), 12000) : false;
        if (!ok) {
          await this.rebuild();
          return;
        }
        await this._fetchExitIp();
        this.emitStatus();
      }
    } finally {
      this._refreshing = false;
    }
  }

  async _fetchExitIp() {
    if (!this.port) return;
    const trace = await httpGet('https://cloudflare.com/cdn-cgi/trace', 12000, this.proxyUrl());
    if (trace) {
      const info = this._parseTrace(trace);
      this.exitIp = info.ip || null;
      this.exitCountry = info.country || null;
    }
  }
}

/* app.getPath('userData') lazily - electron must be ready */
function app_data_dir() {
  try {
    const { app } = require('electron');
    if (app && app.getPath) {
      const d = app.getPath('userData');
      fs.mkdirSync(d, { recursive: true });
      return d;
    }
  } catch (_) { /* not in electron */ }
  const base = path.join(os.homedir(), 'AppData', 'Roaming', 'KamanTube');
  fs.mkdirSync(base, { recursive: true });
  return base;
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

module.exports = TunnelManager;

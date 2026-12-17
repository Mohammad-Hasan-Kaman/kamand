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
 *  3. First connection tries MASQUE over HTTP/3 (--h3) first, then gool
 *     (WireGuard over MASQUE), then WireGuard, and MASQUE over HTTP/2
 *     (--h2) last as a fallback (see _orderedAttempts). Every attempt is verified end-to-end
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
const psiphonServers = require('./psiphon-servers');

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
const MAX_SLOW_TRIES = 3;

/* Protocol attempts; _orderedAttempts() sets the try order: h3, gool, wg, h2 last. */
const ATTEMPTS = [
  { id: 'masque-h2', args: ['--masque', '--h2', '-4'], label: 'MASQUE · HTTP/2', masque: true },
  { id: 'masque-h3', args: ['--masque', '--h3', '-4'], label: 'MASQUE · HTTP/3', masque: true },
  { id: 'wg', args: ['--wg', '-4'], label: 'WireGuard' },
  { id: 'gool', args: ['--gool', '-4'], label: 'WireGuard over MASQUE', masque: true },
];

/* Alternate-egress attempts (round 25, Psiphon fallback): a second
 * Aether process that chains Psiphon inside its own WARP tunnel
 * (--psiphon: egress = the Psiphon server IP; --psiphon-only:
 * pure Psiphon). The chain is built into Aether core since v2.3.0
 * and needs vendor/aether/pt/psiphon-tunnel-core.exe next to the
 * binary (scripts/fetch-binaries.js brings it from the official
 * release zip). --psiphon-reverse is deliberately NOT here: its
 * egress is WARP, so it cannot help a platform that refuses the
 * WARP egress (the translator's tunnel.py, same ladder).
 * These attempts are NOT part of the startup ladder: the Psiphon
 * chain is a fallback, never a default - it is spawned lazily,
 * only when a platform rejects the normal WARP egress (TikTok
 * 451, Reddit 403), and only that platform's fetch rides it.
 * Healthy platforms never spawn it and never leave WARP. */
const PSIPHON_ATTEMPTS = [
  { id: 'psiphon', args: ['--psiphon', '-4'], label: 'Psiphon in tunnel' },
  { id: 'psiphon-only', args: ['--psiphon-only', '-4'], label: 'Psiphon' },
];

/* Country-exit attempts (6.2.0, owner's ladder order): when the
 * normal routes are refused by a platform, one country-exit step
 * runs BEFORE the Psiphon chain - Aether 2.5.0 can put the WARP
 * exit in a chosen country, at full tunnel speed, where the
 * Psiphon chain is slower. Measured on the owner's PC
 * (2026-12-12, Aether v2.5.0 evaluation): gool with --nat64 GB
 * exited in GB after a 41 s cold start; MASQUE h3 with
 * --handshake-via DE exited in DE after 147 s; both served X
 * metadata the IR exit 403s, and neither moved TikTok's IP-class
 * block. So gool-GB goes first and h3-DE second, each only on
 * demand (egress rejection / egress-block timeout), never as a
 * default and never always-on. Like the Psiphon chain this is a
 * standalone Aether process beside the WARP tunnel; the main
 * tunnel, its identity files and the user's own connection are
 * never touched. */
const COUNTRY_ATTEMPTS = [
  { id: 'gool-gb', args: ['--gool', '--nat64', 'GB', '-4'], label: 'Country exit GB', country: 'GB', masque: true },
  { id: 'h3-de', args: ['--masque', '--h3', '--handshake-via', 'DE', '-4'], label: 'Country exit DE', country: 'DE', masque: true },
];

/* MASQUE server names (v6.1.11, round 11): the Aether default
 * (www.cloudflare.com) is now blocked for MASQUE handshakes on
 * IPv4, so on an IPv4 network the first name tried is chatgpt.com,
 * then the other names that still pass, in order. On IPv6 any name
 * works, so the Aether default is left alone (no flag is passed).
 * Aether 2.4.0: --masque-sni sets the server name in the
 * ClientHello of every MASQUE handshake, and only the TLS name
 * changes, the HTTP host stays cloudflareaccess.com. */
const MASQUE_SNI_V4 = [
  'chatgpt.com',
  // 6.2.9: chatgpt.com is filtered on the owner's ISP (2026-12-14)
  // and grok.com passes there (measured live: connected in 4.2 s),
  // while scopus.com is dead and burned ~80 s per try. grok.com
  // sits second so a filtered first name falls to a name that
  // answers, not to the dead one.
  'grok.com',
  'scopus.com',
  'sourceforge.net',
  'speedtest.net',
  'npmjs.com',
  'tandfonline.com',
  'speedtest.org',
  'qaraati.ir',
  'iranva.ir',
  'yahoo.com',
];
/* Names tried per protocol attempt: the first name plus two
 * fallbacks. A dead name costs up to one full attempt budget, so
 * the list is capped instead of walking all ten names on every
 * protocol. Raise this to walk further down the list. */
const MASQUE_SNI_TRIES = 3;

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
  constructor(vendorDir, opts = {}) {
    super();
    this.vendorDir = vendorDir;
    // v6.1.40: separation is derived from the connection mode,
    // not a setting (the setting is gone). `separated` is true
    // exactly while the app's own tunnel is in use - see
    // refreshSeparation().
    this.separated = false;
    this.separationReason = 'direct';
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
    // Alternate egress (round 25): the Psiphon chain's own
    // process and port. It lives beside the WARP tunnel, never
    // instead of it: healthy platforms keep riding WARP.
    this.psiphonProc = null;
    this.psiphonPort = 0;
    // Round 27: the --psiphon chain's inner WARP leg listens on its
    // own --bind port (the psiphon egress is on --psiphon-bind).
    // Recorded so adoptExisting never mistakes it for the tunnel.
    this.psiphonWarpPort = 0;
    this.psiphonExitIp = null;
    this.psiphonExitCountry = null;
    this.psiphonLabel = null;
    this._psiphonReady = false;
    this._psiphonPromise = null;
    // Country exit (6.2.0): its own process and port beside the
    // WARP tunnel and the Psiphon chain, spawned only when the
    // ladder earns it (see COUNTRY_ATTEMPTS).
    this.countryProc = null;
    this.countryPort = 0;
    this.countryExitIp = null;
    this.countryExitCountry = null;
    this.countryLabel = null;
    this._countryReady = false;
    this._countryPromise = null;
    this.ensureRunning = false;
    this._ensurePromise = null;
    this._refreshing = false;
    this._refreshPromise = null;
    this._rejecting = false;
    this._lastconnNames = null;
  }

  /** The full MASQUE server-name list (v6.1.11), in try order. */
  static masqueSniList() {
    return [...MASQUE_SNI_V4];
  }

  /** The country-exit attempts (6.2.0), in ladder order. */
  static countryAttempts() {
    return COUNTRY_ATTEMPTS.map((a) => ({ ...a, args: [...a.args] }));
  }

  /**
   * Server names to try for MASQUE handshakes on this network
   * (v6.1.11). An IPv6 address means any name works, so the list
   * holds a single null and the Aether default is used untouched.
   * Anything else (IPv4, or unknown) gets the first
   * MASQUE_SNI_TRIES names of the IPv4 list.
   */
  static masqueSnisFor(ip) {
    if (typeof ip === 'string' && ip.includes(':')) return [null];
    return MASQUE_SNI_V4.slice(0, MASQUE_SNI_TRIES);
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
    // v6.1.40: every observation reports separation as it is
    // right now - the flag is derived from the connection mode
    // and whether the tunnel is up, so re-derive before
    // reporting it.
    this.refreshSeparation();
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
      // v6.1.40: whether the app's own connection stands apart
      // from the system connection right now - derived from the
      // connection mode, see refreshSeparation().
      separated: this.separated,
      separationReason: this.separationReason,
      psiphonUp: this._psiphonReady && !!this.psiphonPort,
      psiphonPort: this.psiphonPort,
      psiphonExitIp: this.psiphonExitIp,
      countryUp: this._countryReady && !!this.countryPort,
      countryPort: this.countryPort,
      countryExitIp: this.countryExitIp,
      countryExitCountry: this.countryExitCountry,
      ...extra,
    };
    this.emit('status', s);
  }

  proxyUrl() {
    return this.usingTunnel && this.port ? `socks5h://127.0.0.1:${this.port}` : '';
  }

  /**
   * v6.1.40: separation is derived from the connection mode -
   * the separate "VPN separation" setting is gone (the owner
   * found the two sections confusing). The app's own connection
   * stands apart exactly while its tunnel is actually in use:
   * 'tunnel' mode always, 'direct' never, and 'auto' while the
   * tunnel is up. A stored `vpnSeparation` value is ignored
   * from here on. Callers: _ensureRun and the refresh monitor
   * re-evaluate before deciding whether the tunnel is needed;
   * main.js asks isSeparated() for the ladder fallbacks.
   */
  refreshSeparation() {
    const mode = state.get('tunnelMode', 'auto');
    const separated = mode === 'tunnel' || (mode === 'auto' && !!this.usingTunnel);
    const reason = mode === 'tunnel' ? 'tunnel-mode' : (separated ? 'tunnel-in-use' : 'direct');
    const changed = separated !== this.separated;
    this.separated = separated;
    this.separationReason = reason;
    return changed;
  }

  isSeparated() {
    return !!this.separated;
  }

  /** The alternate egress's SOCKS5 URL, or '' when it is not up. */
  psiphonProxyUrl() {
    return this._psiphonReady && this.psiphonPort ? `socks5h://127.0.0.1:${this.psiphonPort}` : '';
  }

  /** True when the Psiphon core ships beside the Aether binary. */
  psiphonAvailable() {
    if (!this.binPath) return false;
    return fs.existsSync(path.join(path.dirname(this.binPath), 'pt', 'psiphon-tunnel-core.exe'));
  }

  stop() {
    this._killProc();
    this._killPsiphonProc();
    this._killCountryProc();
    this._forced = false;
    this.isActive = false;
    this.usingTunnel = false;
    this.emitStatus();
  }

  /** Kill only the Psiphon-chain process this manager spawned. */
  _killPsiphonProc() {
    const p = this.psiphonProc;
    this.psiphonProc = null;
    this.psiphonPort = 0;
    this.psiphonWarpPort = 0;
    this._psiphonReady = false;
    this.psiphonExitIp = null;
    this.psiphonExitCountry = null;
    this.psiphonLabel = null;
    if (!p || p.exitCode !== null) return;
    try {
      if (os.platform() === 'win32') {
        spawn('taskkill', ['/PID', String(p.pid), '/T', '/F'], { windowsHide: true });
      } else {
        p.kill('SIGTERM');
      }
    } catch (_) { /* ignore */ }
  }

  /** The country exit's SOCKS5 URL, or '' when it is not up. */
  countryProxyUrl() {
    return this._countryReady && this.countryPort ? `socks5h://127.0.0.1:${this.countryPort}` : '';
  }

  /** Kill only the country-exit process this manager spawned. */
  _killCountryProc() {
    const p = this.countryProc;
    this.countryProc = null;
    this.countryPort = 0;
    this._countryReady = false;
    this.countryExitIp = null;
    this.countryExitCountry = null;
    this.countryLabel = null;
    if (!p || p.exitCode !== null) return;
    try {
      if (os.platform() === 'win32') {
        spawn('taskkill', ['/PID', String(p.pid), '/T', '/F'], { windowsHide: true });
      } else {
        p.kill('SIGTERM');
      }
    } catch (_) { /* ignore */ }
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

  async freePort(exclude = []) {
    // Round 28: the caller may already own a port that is still free
    // on the wire (allocated but not yet bound) - exclude it, or the
    // next allocation returns the same port. That is exactly what
    // killed the Psiphon chain: runPsiphonAttempt allocated the
    // egress port, then _spawnPsiphonAttempt allocated the inner
    // WARP port from the same scan, got the same number, and Aether
    // exited at once (os error 10048, --bind colliding with
    // --psiphon-bind) while the attempt burned 5 slow tries on the
    // psiphon-only fallback instead. The fallback still returns a
    // port outside the exclusion when every port in range is busy.
    const banned = new Set(Array.isArray(exclude) ? exclude : [exclude]);
    for (let port = PORT_BASE; port <= PORT_BASE + 12; port++) {
      if (banned.has(port)) continue;
      // _portInUse is async: without the await the Promise object itself
      // was tested (always truthy), so no port ever qualified and every
      // attempt fell through to PORT_BASE even when it was taken.
      if (!(await this._portInUse(port))) return port;
    }
    for (let port = PORT_BASE; port <= PORT_BASE + 12; port++) {
      if (!banned.has(port)) return port;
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
   *
   * Round 18, item 3: the adopt scan used to verify each listening
   * port with the full 30 s proxy budget, port after port - a
   * stale listener (an Aether left running by a toggle to direct,
   * whose WARP session died while it was unused: the port still
   * answers TCP but passes no traffic) burned 30 s before any
   * fresh attempt even started, which is how a direct -> tunnel
   * toggle once sat in 'checking' for over 34 s while the search
   * waiter gave up at 30 s. The scan now has one total budget
   * (default 15 s) and each port gets at most 10 s of it: a
   * healthy route verifies on its first try in ~1-4 s (v6.1.4
   * measurement), so 10 s still leaves 2.5-10x margin, and a
   * dead listener costs at most the remaining budget instead of
   * 30 s per port. A failed port logs its elapsed time, so the
   * next stall leaves a trace instead of a silent 'checking'.
   * The budget is a parameter so tests can shrink it.
   */
  async adoptExisting(budgetMs = 15000) {
    const deadline = Date.now() + budgetMs;
    for (let port = PORT_BASE; port <= PORT_BASE + 12; port++) {
      if (Date.now() >= deadline) break;
      // Round 25: our own alternate egress listens here -
      // adopting it as 'the tunnel' would hand Psiphon to
      // every platform and lose the WARP handle.
      if (port === this.psiphonPort || port === this.psiphonWarpPort) continue;
      if (port === this.countryPort) continue;
      if (await this._portInUse(port)) {
        const startedAt = Date.now();
        const proxy = `socks5h://127.0.0.1:${port}`;
        const verifyMs = Math.max(1000, Math.min(10000, deadline - Date.now()));
        if (await this.verifyProxy(proxy, verifyMs)) {
          this.port = port;
          this.proc = null; // not ours to manage
          this.usingTunnel = true;
          this.recipeKey = state.get('tunnelRecipe') || 'adopted';
          this.protocolLabel = 'existing tunnel';
          return true;
        }
        this.emit('log', `Port ${port} answers but passes no traffic (${Date.now() - startedAt} ms) - not adopting it`);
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
  async verifyProxy(proxy, timeoutMs = 30000, minSuccess = 1) {
    const targets = [
      'https://www.youtube.com/generate_204',
      'https://www.google.com/generate_204',
      'https://cloudflare.com/cdn-cgi/trace',
    ];
    const deadline = Date.now() + timeoutMs;
    const passed = new Set();
    while (Date.now() < deadline) {
      for (const url of targets) {
        if (passed.has(url)) continue;
        const remainS = Math.max(1, Math.ceil((deadline - Date.now()) / 1000));
        const perS = Math.min(8, remainS);
        const code = (await runCurl(
          ['-s', '-o', 'NUL', '-w', '%{http_code}', '-x', proxy,
            '--max-time', String(perS), url],
          (perS + 3) * 1000
        )) || '';
        const c = code.trim();
        if (c === '204' || c === '200') { passed.add(url); if (passed.size >= minSuccess) return true; }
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
  /** WARP-only teardown (round 29, 6.1.42): a rebuild restarts the
   * WARP tunnel, and the old rebuild killed the Psiphon chain with
   * it - every WARP flap (15 s watchdog verify, 45 s monitor
   * changed-IP verify) took down any Psiphon download in flight
   * (verified live 2026-12-11: the Streamable job kept failing
   * while its chain died mid-run, though the engine path with a
   * fresh chain downloads it fine). The chain is an independent
   * egress with its own liveness-managed lifecycle, so a WARP
   * rebuild leaves it alone; stop() (quit / mode change / the
   * monitor's no-tunnel-needed branch) still takes it down. */
  _stopWarpOnly() {
    this._killProc();
    this._forced = false;
    this.isActive = false;
    this.usingTunnel = false;
    this.emitStatus();
  }

  async rebuild() {
    if (this._rebuilding) return this._rebuildPromise || Promise.resolve();
    this._rebuilding = true;
    // 6.2.6: skip the route that just failed its health check
    // once - rebuilding straight back onto the same degraded
    // gateway looped forever while the next protocol answered
    // in half a second.
    this._skipRecipeOnce = this.recipeKey || null;
    this._rebuildPromise = (async () => {
      try {
        this._stopWarpOnly();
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

  /**
   * 6.2.7: attempt order. MASQUE h2's data plane is broken on this
   * network (aether validates it, real traffic dies, keepalive
   * broken pipe ~22 s, measured 2026-12-13) while h3 connects in
   * ~8 s, so h2-first burned over a minute before every connect
   * and the app looked slow and direct. The last working recipe
   * goes first, then h3/gool/wg, h2 last as a fallback. Aether
   * 2.5.0 and all its features stay; only the order changes.
   */
  _orderedAttempts() {
    // Cached recipe must not lead: a once-lucky gool recipe made
    // every start burn ~40 s in failing inner-WireGuard NAT64
    // tries before h3 (measured 2026-12-13). h3 first always.
    const pref = ['masque-h3', 'gool', 'wg', 'masque-h2'];
    const byId = new Map(ATTEMPTS.map((a) => [a.id, a]));
    const order = [...pref];
    return order.map((id) => byId.get(id));
  }

  /**
   * 6.2.7: config path that the app can actually open. Renaming an
   * Administrators-owned identity aside can itself be denied, so
   * when the primary file is unreadable the app simply points
   * Aether at a fresh sibling file (aether-masque-v2.toml, then
   * -v3, ...) which Aether provisions user-owned. Readable primary
   * files keep their exact old path.
   */
  _configPath(name) {
    const dir = this.dataDir();
    const readable = (p) => {
      if (!fs.existsSync(p)) return true;
      let fd = null;
      try { fd = fs.openSync(p, 'r+'); return true; }
      catch (_) { return false; }
      finally { if (fd !== null) { try { fs.closeSync(fd); } catch (_) { /* ignore */ } } }
    };
    const primary = path.join(dir, name);
    if (readable(primary)) return primary;
    const base = name.replace(/\.toml$/, '');
    for (let i = 2; i <= 9; i++) {
      const alt = path.join(dir, base + '-v' + i + '.toml');
      if (readable(alt)) return alt;
    }
    return primary;
  }

  /* ------------------------------------------------------------ scanning */

  buildArgs(attempt, extra, sni) {
    return [
      ...attempt.args,
      ...(sni && attempt.masque ? ['--masque-sni', sni] : []),
      '--noize', 'firewall',
      '--scan', 'ironclad',
      '--no-quick-reconnect',
      '--bind', `127.0.0.1:${this.port}`,
      '--masque-config', this._configPath('aether-masque.toml'),
      '--wg-config', this._configPath('aether.toml'),
      ...(extra || []),
    ];
  }

  /** The guardian binary that binds Aether's tree to this process. */
  guardianPath() {
    return path.join(this.vendorDir, 'guardian', 'kamand-guardian.exe');
  }

  /**
   * 6.2.20: every Aether core (main, Psiphon chain, country exit)
   * starts through the guardian, never directly. Measured on the
   * owner's PC (2026-12-15): Aether itself exits ~0.5 s after its
   * parent dies, but its own children do not - killing Kamand left
   * psiphon-tunnel-core.exe orphaned, holding its port. The
   * guardian (native/kamand-guardian.cs) puts the core in a Job
   * Object with JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE before it runs,
   * so normal quit, crash, and kill all end the whole tree. The
   * returned process is the guardian: it forwards the core's
   * stdout/stderr and exit code, and taskkill /T on it ends the
   * tree the same way. A missing guardian (dev run before
   * predist) falls back to a direct spawn rather than no tunnel.
   */
  _spawnAether(args, cwd) {
    const guardian = os.platform() === 'win32' ? this.guardianPath() : null;
    if (guardian && fs.existsSync(guardian)) {
      return spawn(guardian,
        ['--parent', String(process.pid), '--cwd', cwd, '--', this.binPath, ...args],
        { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    }
    if (guardian) this.emit('log', 'connection guardian missing - core runs unguarded');
    return spawn(this.binPath, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  }

  _spawnAttempt(attempt, extra, sni) {
    fs.mkdirSync(this.dataDir(), { recursive: true });
    const args = this.buildArgs(attempt, extra, sni);
    const cwd = this.dataDir();
    this._rejecting = false;
    const proc = this._spawnAether(args, cwd);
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
    if (text.includes('Access is denied') || text.includes('os error 5')) {
      this._rejecting = true;
      this.emit('log', 'Stored tunnel identity is not readable - getting a fresh one\u2026');
    }
    if (text.includes('no longer accepts the saved identity')) {
      this._rejecting = true;
      this.emit('log', 'Cloudflare refused the stored WARP key - getting a fresh one…');
    }
  }

  /**
   * 6.2.7: an identity file created by an elevated run is owned by
   * Administrators with an ACL only OWNER RIGHTS/SYSTEM/Admins can
   * open, so the normal app's Aether dies with Access is denied
   * (os error 5) on every MASQUE attempt and the tunnel never comes
   * up while the badge says direct (measured live 2026-12-13, same
   * root cause as translator 3.5.8). Set such a file aside so
   * Aether provisions a fresh user-owned identity. Readable files
   * are never touched.
   */
  _archiveUnreadableIdentity() {
    const dir = this.dataDir();
    for (const f of ['aether-masque.toml', 'aether.toml', 'aether-lastconn.toml', 'aether-masque-lastconn.toml']) {
      const p = path.join(dir, f);
      if (!fs.existsSync(p)) continue;
      let fd = null;
      try { fd = fs.openSync(p, 'r+'); }
      catch (e) {
        if (e && (e.code === 'EPERM' || e.code === 'EACCES')) {
          const stamp = new Date().toISOString().replace(/[:.]/g, '-');
          try {
            fs.renameSync(p, path.join(dir, f + '.unreadable-' + stamp));
            this.emit('log', 'Stored tunnel identity was not readable by the app - set aside, a fresh one will be created');
          } catch (_) { /* best effort */ }
        }
        continue;
      }
      if (fd !== null) { try { fs.closeSync(fd); } catch (_) { /* ignore */ } }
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

  async runAttempt(attempt, timeoutMs, sni) {
    this.port = await this.freePort();
    const proc = this._spawnAttempt(attempt, undefined, sni);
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
          if (await this.verifyProxy(proxy, VERIFY_TIMEOUT_MS, 2)) {
            this.usingTunnel = true;
            this.protocolLabel = attempt.label;
            this.recipeKey = attempt.id;
            return { ok: true, proc, attempt };
          }
          sawPort = false; // port up but no traffic yet; keep polling
          slowTries++;
          if (slowTries >= MAX_SLOW_TRIES) {
            this.emit('log', `${attempt.label}: route slow, trying next option...`);
            this._killProc();
            return { ok: false, error: 'slow' };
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
        const proc2 = this._spawnAttempt(attempt, undefined, sni);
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

  /* --------------------------------------------------- alternate egress */

  /**
   * The alternate egress (round 25, Psiphon fallback): bring up
   * the Psiphon chain and return its SOCKS5 URL, or '' when it
   * cannot be brought up. Lazy and coalesced: concurrent callers
   * share one spawn, and a live chain is reused, never respawned.
   * A chain whose process died is cleared and respawned on the
   * next need - the ladder's own attempt still fails honestly if
   * the egress dies mid-call. Round 29 (6.1.42): a chain whose
   * process is alive but whose data path died is respawned too -
   * the listener alone proves nothing (verified live 2026-12-11:
   * the core stayed up while every CONNECT through it was refused
   * at once, and the ladder burned attempts on the dead port) -
   * so the cached chain is verified end to end before it is
   * handed out again. Never spawns when the Psiphon core
   * is not shipped (vendor/aether/pt), and never touches any
   * process this manager did not spawn: the user's own VPN and
   * any other app's tunnel (PattN included) are left alone.
   * The chain is a standalone Aether process - the same spawn
   * shape as the WARP tunnel (local bind, no OS proxy setting
   * read or changed) - so it neither depends on the user's VPN
   * nor disturbs it: with the VPN on, the ladder still tries
   * the user's own connection first (the system-proxy leg) and
   * only then this chain; with it off that leg is a no-op.
   */
  async ensurePsiphon() {
    if (this.psiphonProc && this.psiphonProc.exitCode !== null) {
      this.psiphonProc = null;
      this.psiphonPort = 0;
      this._psiphonReady = false;
      this.psiphonExitIp = null;
      this.psiphonExitCountry = null;
      this.psiphonLabel = null;
    }
    if (this._psiphonReady && this.psiphonPort) {
      // Round 29 (6.1.42): the cached chain is verified end to
      // end before it is handed out again (see the header note).
      // verifyProxy tries three real targets; a healthy chain
      // answers in ~1-2 s and a dead one fails fast, so the
      // check costs about one quick request per ladder use.
      const cached = this.psiphonProxyUrl();
      if (cached && await this.verifyProxy(cached, 8000)) return cached;
      this.emit('log', 'Alternate egress died while its process stayed up - respawning the chain');
      this._killPsiphonProc();
    }
    if (this._psiphonPromise) return this._psiphonPromise;
    this._psiphonPromise = this._ensurePsiphonRun()
      .catch(() => '')
      .finally(() => { this._psiphonPromise = null; });
    return this._psiphonPromise;
  }

  async _ensurePsiphonRun() {
    this.binPath = this.findBinary();
    if (!this.binPath || !this.psiphonAvailable()) {
      this.emit('log', 'Psiphon core missing (vendor/aether/pt) - alternate egress unavailable.');
      return '';
    }
    for (const attempt of PSIPHON_ATTEMPTS) {
      // 6.2.9: rotate server names here too - only the first name
      // was tried, so a filtered chatgpt.com killed the chain
      // even though the main ladder would have rotated past it.
      const snis = attempt.id === 'psiphon'
        ? TunnelManager.masqueSnisFor(this.lastIp).slice(0, 2)
        : [null];
      let r = { ok: false };
      for (const sni of snis) {
        r = await this.runPsiphonAttempt(attempt, 120000, sni);
        if (r.ok) break;
      }
      if (r.ok) {
        this._psiphonReady = true;
        this.psiphonLabel = attempt.label;
        await this._fetchPsiphonExitIp();
        this.emitStatus();
        this.emit('log', `Alternate egress up via ${attempt.label}`);
        return this.psiphonProxyUrl();
      }
      this.emit('log', `${attempt.label} did not work`);
    }
    return '';
  }

  /**
   * One Psiphon-chain attempt on its own port and process (the
   * WARP tunnel's proc/port/recipe are never touched: the two
   * egresses live side by side). Same shape as runAttempt -
   * port-open poll, then end-to-end verification through the
   * proxy - but the identity lifecycle is NOT shared: the WARP
   * identity files in the data dir belong to the live WARP
   * tunnel, so a rejected identity here only fails this attempt
   * (logged) instead of archiving files out from under it.
   */
  async runPsiphonAttempt(attempt, timeoutMs, sni) {
    const port = await this.freePort();
    const proc = await this._spawnPsiphonAttempt(attempt, port, sni);
    this.psiphonProc = proc;
    this.psiphonPort = port;
    let sawPort = false;
    let portOpenAt = 0;
    let rejected = false;
    let psiphonReady = false;
    const watchIdentity = (d) => {
      const line = String(d);
      if (line.includes('no longer accepts the saved identity')) rejected = true;
      if (line.includes('psiphon is ready')) psiphonReady = true;
    };
    proc.stdout.on('data', watchIdentity);
    proc.stderr.on('data', watchIdentity);
    const deadline = Date.now() + timeoutMs;
    let slowTries = 0;
    while (Date.now() < deadline) {
      await sleep(1500);
      if (rejected) {
        this.emit('log', `${attempt.label}: Cloudflare refused the stored WARP key - the live tunnel owns the identity, so this attempt ends here`);
        this._killPsiphonProc();
        return { ok: false, error: 'identity-rejected' };
      }
      if (proc.exitCode !== null) {
        this._killPsiphonProc();
        return { ok: false, error: 'process exited' };
      }
      if (!sawPort) {
        sawPort = await this._portOpen(port);
        if (sawPort && !portOpenAt) portOpenAt = Date.now();
        else continue;
      }
      // Round 28: the psiphon-bind listener binds before Psiphon
      // is ready, so a verify the moment the port opens burns its
      // whole 15 s on a chain that cannot answer yet - the watch
      // run saw the chain take 52 s to become ready and the attempt
      // nearly died on slow tries first (5 x 15 s = 75 s). Wait for
      // aether's own "psiphon is ready" line (chain only) before
      // the first verify, with a 30 s grace so a missing line never
      // blocks the verify outright. Slow tries are only spent on a
      // chain that claims to be ready.
      if (attempt.id === 'psiphon' && !psiphonReady && Date.now() - portOpenAt < 30000) continue;
      const proxy = `socks5h://127.0.0.1:${port}`;
      if (await this.verifyProxy(proxy, VERIFY_TIMEOUT_MS)) {
        return { ok: true, proc, attempt };
      }
      sawPort = false;
      slowTries++;
      if (slowTries >= MAX_SLOW_TRIES) {
        this.emit('log', `${attempt.label}: route slow, trying next option...`);
        break;
      }
    }
    this._killPsiphonProc();
    return { ok: false, error: 'timeout' };
  }

  /**
   * Round 27, Psiphon fix (measured 2026-12-10, owner's PC):
   * the --psiphon spawn passed NO protocol flag, so Aether 2.4.0
   * stopped at its interactive "Choose [1-9]" protocol prompt and
   * waited on stdin forever - the --bind port listened but served
   * no traffic, the attempt timed out after 120 s, and TikTok kept
   * 451ing. The WARP attempts all carry their protocol flag, which
   * is why the tunnel itself always worked. Fix: the chain's inner
   * tunnel is MASQUE over HTTP/2 with the same server-name
   * rotation as the WARP ladder (first name: chatgpt.com - the
   * Aether default is blocked for MASQUE on IPv4 here).
   *
   * Second half of the same fix: with --psiphon the chained
   * egress is served on --psiphon-bind, NOT on --bind (which
   * serves the inner WARP leg). The old code polled and verified
   * --bind, so even a working chain would have been verified as
   * WARP. The passed port is now the --psiphon-bind port (the
   * egress psiphonPort/psiphonProxyUrl point at), and --bind gets
   * a second, separately allocated port. For --psiphon-only the
   * proxy on --bind IS plain psiphon, so no second port.
   *
   * Belt and braces: stdin is closed ('ignore'), so if Aether
   * ever prompts for anything else it reads EOF and takes its
   * default instead of hanging the attempt forever - the same
   * reason the translator's Psiphon (inherited/closed stdin)
   * always worked while Kamand's (open pipe) did not.
   */
  async _spawnPsiphonAttempt(attempt, port, sni) {
    fs.mkdirSync(this.dataDir(), { recursive: true });
    const isChain = attempt.id === 'psiphon';
    let warpPort = 0;
    const args = [...attempt.args];
    if (isChain) {
      // Round 28: exclude the egress port - freePort() scans the same
      // range and the egress port is still unbound at this point, so
      // without the exclusion both allocations return the same port
      // and Aether exits at once (os error 10048). See freePort().
      warpPort = await this.freePort([port]);
      this.psiphonWarpPort = warpPort;
      args.push('--masque', '--h2');
      if (sni) args.push('--masque-sni', sni);
    }
    args.push(
      '--noize', 'firewall',
      '--scan', 'ironclad',
      '--no-quick-reconnect',
      '--bind', `127.0.0.1:${isChain ? warpPort : port}`,
    );
    if (isChain) args.push('--psiphon-bind', `127.0.0.1:${port}`);
    args.push(
      '--masque-config', this._configPath('aether-masque.toml'),
      '--wg-config', this._configPath('aether.toml'),
    );
    // 6.1.45: hand Psiphon the bundled signed server list
    // (psiphon_servers) so the first connection does not depend on
    // downloading that list. ensureEntries installs the bundled
    // list over the active one when it was published later, and
    // only ever returns a signature-verified entries file; with
    // no usable list the flag is omitted and the Psiphon client
    // fetches a list itself, as before.
    try {
      const entries = psiphonServers.ensureEntries(this.vendorDir, this.dataDir());
      if (entries) {
        args.push('--psiphon-server-entries', entries);
        this.emit('log', 'Psiphon starts with the bundled server list');
      }
    } catch (_) { /* a list problem must never block the chain */ }
    const cwd = this.dataDir();
    const proc = this._spawnAether(args, cwd);
    proc.on('error', (e) => this.emit('log', `alternate egress failed to start: ${(e && e.message) || e}`));
    return proc;
  }

  async _fetchPsiphonExitIp() {
    if (!this.psiphonPort) return;
    const trace = await httpGet('https://cloudflare.com/cdn-cgi/trace', 12000, this.psiphonProxyUrl());
    if (trace) {
      const info = this._parseTrace(trace);
      this.psiphonExitIp = info.ip || null;
      this.psiphonExitCountry = info.country || null;
    }
  }

  /* --------------------------------------------------- country exit */

  /**
   * The country exit (6.2.0): bring up a country-exit Aether
   * (gool GB first, then h3 DE - see COUNTRY_ATTEMPTS) and
   * return its SOCKS5 URL, or '' when neither can be brought
   * up. Same lifecycle contract as ensurePsiphon: lazy,
   * coalesced, a live exit is verified end to end before it is
   * handed out again, a dead one is respawned on the next need.
   * The ladder asks for it only after a platform refused the
   * normal egress, before the Psiphon chain - it is a fallback
   * step, never the default route.
   */
  async ensureCountryExit() {
    if (this.countryProc && this.countryProc.exitCode !== null) {
      this.countryProc = null;
      this.countryPort = 0;
      this._countryReady = false;
      this.countryExitIp = null;
      this.countryExitCountry = null;
      this.countryLabel = null;
    }
    if (this._countryReady && this.countryPort) {
      const cached = this.countryProxyUrl();
      if (cached && await this.verifyProxy(cached, 8000)) return cached;
      this.emit('log', 'Country exit died while its process stayed up - respawning it');
      this._killCountryProc();
    }
    if (this._countryPromise) return this._countryPromise;
    this._countryPromise = this._ensureCountryRun()
      .catch(() => '')
      .finally(() => { this._countryPromise = null; });
    return this._countryPromise;
  }

  async _ensureCountryRun() {
    this.binPath = this.findBinary();
    if (!this.binPath) {
      this.emit('log', 'Aether binary missing - country exit unavailable.');
      return '';
    }
    for (const attempt of COUNTRY_ATTEMPTS) {
      // 6.2.9: rotate the first two server names - only the first
      // was tried, so a filtered chatgpt.com killed this leg.
      // Cold starts measured 41 s (gool GB) and 147 s (h3 DE);
      // the attempt budget covers the slower one. The caller's
      // own deadline still races the hook, so a slow bring-up
      // keeps warming in the background for the next call.
      let r = { ok: false };
      for (const sni of TunnelManager.masqueSnisFor(this.lastIp).slice(0, 2)) {
        r = await this.runCountryAttempt(attempt, 180000, sni);
        if (r.ok) break;
      }
      if (!r.ok) {
        this.emit('log', `${attempt.label} did not work`);
        continue;
      }
      await this._fetchCountryExitIp();
      // The whole point is the exit country: a verified proxy
      // that still exits in the refused country is not this
      // step succeeding. An unreadable trace is not a refusal -
      // the proxy already verified end to end.
      if (this.countryExitCountry && this.countryExitCountry !== attempt.country) {
        this.emit('log', `${attempt.label} exited in ${this.countryExitCountry}, not ${attempt.country} - trying the next country step`);
        this._killCountryProc();
        continue;
      }
      this._countryReady = true;
      this.countryLabel = attempt.label;
      this.emitStatus();
      this.emit('log', `Country exit up via ${attempt.label}`
        + (this.countryExitCountry ? ` (exit ${this.countryExitCountry})` : ''));
      return this.countryProxyUrl();
    }
    return '';
  }

  /**
   * One country-exit attempt on its own port and process. Same
   * shape as runPsiphonAttempt - port-open poll, then end-to-end
   * verification - and the identity lifecycle is not shared: a
   * refused stored key fails this attempt instead of archiving
   * identity files out from under the live tunnel.
   */
  async runCountryAttempt(attempt, timeoutMs, sni) {
    const port = await this.freePort();
    const proc = this._spawnCountryAttempt(attempt, port, sni);
    this.countryProc = proc;
    this.countryPort = port;
    let sawPort = false;
    let rejected = false;
    const watchIdentity = (d) => {
      if (String(d).includes('no longer accepts the saved identity')) rejected = true;
    };
    proc.stdout.on('data', watchIdentity);
    proc.stderr.on('data', watchIdentity);
    const deadline = Date.now() + timeoutMs;
    let slowTries = 0;
    while (Date.now() < deadline) {
      await sleep(1500);
      if (rejected) {
        this.emit('log', `${attempt.label}: Cloudflare refused the stored WARP key - the live tunnel owns the identity, so this attempt ends here`);
        this._killCountryProc();
        return { ok: false, error: 'identity-rejected' };
      }
      if (proc.exitCode !== null) {
        this._killCountryProc();
        return { ok: false, error: 'process exited' };
      }
      if (!sawPort) {
        sawPort = await this._portOpen(port);
        if (!sawPort) continue;
      }
      const proxy = `socks5h://127.0.0.1:${port}`;
      if (await this.verifyProxy(proxy, VERIFY_TIMEOUT_MS)) {
        return { ok: true, proc, attempt };
      }
      sawPort = false;
      slowTries++;
      if (slowTries >= MAX_SLOW_TRIES) {
        this.emit('log', `${attempt.label}: route slow, trying next option...`);
        break;
      }
    }
    this._killCountryProc();
    return { ok: false, error: 'timeout' };
  }

  _spawnCountryAttempt(attempt, port, sni) {
    fs.mkdirSync(this.dataDir(), { recursive: true });
    const args = [
      ...attempt.args,
      ...(sni && attempt.masque ? ['--masque-sni', sni] : []),
      '--noize', 'firewall',
      '--scan', 'ironclad',
      '--no-quick-reconnect',
      '--bind', `127.0.0.1:${port}`,
      '--masque-config', this._configPath('aether-masque.toml'),
      '--wg-config', this._configPath('aether.toml'),
    ];
    const cwd = this.dataDir();
    const proc = this._spawnAether(args, cwd);
    proc.on('error', (e) => this.emit('log', `country exit failed to start: ${(e && e.message) || e}`));
    return proc;
  }

  async _fetchCountryExitIp() {
    if (!this.countryPort) return;
    for (let i = 0; i < 2; i++) {
      const trace = await httpGet('https://cloudflare.com/cdn-cgi/trace', 12000,
        `socks5h://127.0.0.1:${this.countryPort}`);
      if (trace) {
        const info = this._parseTrace(trace);
        this.countryExitIp = info.ip || null;
        this.countryExitCountry = info.country || null;
        if (this.countryExitCountry) return;
      }
    }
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
      // v6.1.40: re-derive separation from the connection mode
      // before deciding - see refreshSeparation().
      this.refreshSeparation();

      const needsTunnel = force
        || BLOCKED_COUNTRIES.includes(this.lastCountry)
        || tunnelMode === 'tunnel'
        // v6.1.40: while the own tunnel is in use (separated),
        // it stays up - the app's own connection stands apart
        // from the system connection, and a system VPN coming
        // up must not stand it down.
        || this.separated;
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
      // Attempt order is _orderedAttempts(): MASQUE h3 first, h2 last.
      // The cached recipe is only a hint for --quick-reconnect (already in
      // buildArgs); it must NOT reorder attempts, otherwise a dead cached
      // protocol (e.g. WireGuard endpoints) stalls every launch.
      void cached;

      this.usingTunnel = false;
      this.emitStatus({ state: 'checking' }); // still direct while trying
      this._archiveUnreadableIdentity();

      for (const attempt of this._orderedAttempts()) {
        if (this._skipRecipeOnce && attempt.id === this._skipRecipeOnce) {
          this.emit('log', `${attempt.label} just failed its health check - trying the next route first`);
          this._skipRecipeOnce = null;
          continue;
        }
        // MASQUE attempts rotate server names on an IPv4 network
        // (v6.1.11): the first name is chatgpt.com, then the next
        // healthy names if the first handshake is blocked. A
        // non-MASQUE attempt, and any network on IPv6, tries once
        // with the Aether default and no name flag.
        const snis = attempt.masque
          ? TunnelManager.masqueSnisFor(this.lastIp)
          : [null];
        let connected = false;
        for (const sni of snis) {
          const tag = sni ? ` (${sni})` : '';
          this.emit('log', `Trying ${attempt.label}${tag}…`);
          const r = await this.runAttempt(attempt, 120000, sni);
          if (r.ok) {
            state.set('tunnelRecipe', attempt.id);
            await this._fetchExitIp();
            this.emitStatus(); // state: 'tunnel'
            this.emit('log', `Connected via ${attempt.label}`);
            connected = true;
            break;
          }
          this.emit('log', `${attempt.label}${tag} did not work`);
          // 6.2.6: the handshake worked but the data plane is
          // degraded - another server name will not fix that,
          // so move to the next protocol instead of burning a
          // full attempt budget per name.
          if (r.error === 'slow') break;
        }
        if (connected) return;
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
      // v6.1.40: re-derive separation from the connection mode
      // before re-evaluating - see refreshSeparation().
      this.refreshSeparation();

      const needsTunnel = tunnelMode !== 'direct'
        && (BLOCKED_COUNTRIES.includes(this.lastCountry) || tunnelMode === 'tunnel' || this._forced || this.separated);

      if (!needsTunnel) {
        if (this.proc) this._killProc();
        // Round 25: the alternate egress belongs to the tunnel
        // machinery - when no tunnel is needed it goes down
        // too instead of idling with a live egress nobody
        // may use. (A forced tunnel keeps it: that branch is
        // below, and needsTunnel is true there.)
        if (this.psiphonProc) this._killPsiphonProc();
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

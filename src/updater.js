'use strict';
/**
 * Kamand core updater (6.1.43): in-app update of the bundled engines
 * (yt-dlp, Aether core, FFmpeg, aria2) and, since 6.1.45, of the
 * bundled Psiphon server list (psiphon_servers).
 *
 * Manual only: nothing is checked or downloaded until the user presses
 * the button in Settings. No background checks, no auto-update.
 *
 * Safety, in order:
 *   1. The new release is fetched from the engine's own GitHub repo
 *      (api.github.com + releases/download). yt-dlp and Aether are
 *      verified against the SHA-256 file their own release publishes
 *      (same rule as scripts/fetch-binaries.js); FFmpeg and aria2
 *      publish no checksum file, so a new archive is verified by
 *      extracting it and running every binary inside it (the
 *      `verification` field in the result says which one applied).
 *      A download that fails verification never reaches vendor/.
 *   2. The current files are copied to a backup under userData
 *      (vendor-backup/<engine>-<old-tag>-<timestamp>/) before any
 *      swap, so a bad update can be undone.
 *   3. After the swap each engine is health-tested (its --version
 *      plus a real smoke run: yt-dlp downloads a tiny file, ffmpeg
 *      transcodes 0.2 s of silence, Aether brings the tunnel up).
 *   4. If the health test fails, the backup is restored and the
 *      disruption dialog is shown (the owner's order): a clear
 *      message telling the user to download and install the latest
 *      version of the program. The failure is also stored, so the
 *      Settings card keeps showing it until dismissed.
 *
 * Electron-free: the main process injects the tunnel / dialog /
 * store / window hooks through the constructor; the VM test suite
 * injects fakes. The only requires are node builtins + src/github
 * (its curl arg builder and response parser, shared with the
 * release-page flow in main.js).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const github = require('./github');
const psiphonServers = require('./psiphon-servers');

// Parse a checksum file line for `filename`: accepts "hash  filename",
// "hash *filename" (binary mode), a bare hash (single-file .sha256,
// e.g. Aether's), CRLF or LF. Twin of the same function in
// scripts/fetch-binaries.js (that file is not shipped in the installer,
// so this copy lives here for the in-app path).
function parseChecksumFile(text, filename) {
  const lines = String(text || '').split(/\r?\n/);
  if (filename) {
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) continue;
      const parts = line.split(/\s+/);
      if (parts.length >= 2 && parts.slice(1).join(' ').replace(/^\*/, '') === filename) {
        return parts[0].toLowerCase();
      }
    }
    return null;
  }
  for (const raw of lines) {
    const line = raw.trim();
    if (/^[0-9a-f]{64}$/i.test(line)) return line.toLowerCase();
  }
  return null;
}

/* Streamed, never read whole (6.2.0): the sync read+hash of a
 * ~119 MB FFmpeg asset ran on the main thread during a core
 * update and could freeze the window for seconds - the same
 * shape as the owner's momentary-hang report. */
function sha256Of(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const rs = fs.createReadStream(file);
    rs.on('data', (chunk) => hash.update(chunk));
    rs.on('error', reject);
    rs.on('end', () => resolve(hash.digest('hex')));
  });
}

function isZip(name) { return /\.zip$/i.test(String(name || '')); }

// The bundled engines. `files` maps archive layout -> installed layout:
// archivePath is the path inside the downloaded asset (after unzip;
// `innerDir` means the zip has one top-level folder holding the files,
// as the FFmpeg and aria2 releases do), dest is relative to vendor/.
const ENGINES = [
  {
    id: 'yt-dlp',
    name: 'yt-dlp',
    repo: 'yt-dlp/yt-dlp',
    assetName: 'yt-dlp.exe',
    checksumAsset: 'SHA2-256SUMS',
    files: [{ archivePath: 'yt-dlp.exe', dest: 'yt-dlp/yt-dlp.exe' }],
    versionArgs: ['--version'],
    versionRe: /^(\d{4}\.\d{2}\.\d{2})/,
    tagFromVersion: (v) => v,
    health: 'ytdlp',
  },
  {
    id: 'aether',
    name: 'Aether',
    repo: 'CluvexStudio/Aether',
    assetName: 'aether-windows-x86_64.zip',
    checksumAsset: 'aether-windows-x86_64.zip.sha256',
    files: [
      { archivePath: 'aether.exe', dest: 'aether/aether.exe' },
      { archivePath: 'pt/psiphon-tunnel-core.exe', dest: 'aether/pt/psiphon-tunnel-core.exe' },
      { archivePath: 'LICENSES/aether-LICENSE.txt', dest: 'aether/LICENSES/aether-LICENSE.txt' },
      { archivePath: 'LICENSES/psiphon-tunnel-core-LICENSE.txt', dest: 'aether/LICENSES/psiphon-tunnel-core-LICENSE.txt' },
      { archivePath: 'LICENSES/psiphon-tunnel-core-THIRD-PARTY-NOTICES.txt', dest: 'aether/LICENSES/psiphon-tunnel-core-THIRD-PARTY-NOTICES.txt' },
      { archivePath: 'LICENSES/THIRD-PARTY-NOTICES.txt', dest: 'aether/LICENSES/THIRD-PARTY-NOTICES.txt' },
    ],
    versionArgs: ['--version'],
    versionRe: /^aether\s+(\d+\.\d+\.\d+)/i,
    tagFromVersion: (v) => 'v' + v,
    health: 'aether',
  },
  {
    id: 'ffmpeg',
    name: 'FFmpeg',
    repo: 'GyanD/codexffmpeg',
    assetPattern: /^ffmpeg-.*-essentials_build\.zip$/,
    checksumAsset: null, // GyanD publishes no checksum file.
    files: [
      { archivePath: 'bin/ffmpeg.exe', dest: 'ffmpeg/ffmpeg.exe', innerDir: true },
      { archivePath: 'bin/ffprobe.exe', dest: 'ffmpeg/ffprobe.exe', innerDir: true },
    ],
    versionArgs: ['-version'],
    versionRe: /^ffmpeg version (\d+\.\d+)/i,
    tagFromVersion: (v) => v,
    health: 'ffmpeg',
  },
  {
    id: 'aria2',
    name: 'aria2',
    repo: 'aria2/aria2',
    assetPattern: /^aria2-.*-win-64bit-build1\.zip$/,
    checksumAsset: null, // aria2 publishes no checksum file.
    files: [
      { archivePath: 'aria2c.exe', dest: 'aria2/aria2c.exe', innerDir: true },
    ],
    versionArgs: ['--version'],
    versionRe: /^aria2 version (\d+\.\d+\.\d+)/i,
    tagFromVersion: (v) => 'release-' + v,
    health: 'aria2',
  },
];

function engineById(id) {
  return ENGINES.find((e) => e.id === id) || null;
}

// Numeric dotted-version compare after stripping a leading 'v' or
// 'release-' tag prefix: 2026.12.06 > 2026.11.23, 1.37.0 > 1.36.0.
function compareVersions(a, b) {
  const norm = (s) => String(s || '').replace(/^(v|release-)/, '').split('.').map((p) => {
    const n = parseInt(p.replace(/[^0-9].*$/, ''), 10);
    return Number.isFinite(n) ? n : 0;
  });
  const pa = norm(a);
  const pb = norm(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  return 0;
}

// First line of a --version/-version output -> version string, or null.
function parseVersionOutput(engine, stdout) {
  const first = String(stdout || '').split(/\r?\n/)[0] || '';
  const m = engine.versionRe.exec(first.trim());
  return m ? m[1] : null;
}

// Pick the downloadable asset for an engine out of a GitHub latest
// release object ({ tag_name, assets: [{ name, size,
// browser_download_url }] }): exact name, or the name pattern for
// versioned assets (FFmpeg / aria2). Returns null when absent.
function pickAsset(release, engine) {
  const assets = (release && Array.isArray(release.assets)) ? release.assets : [];
  for (const a of assets) {
    if (!a || !a.name || !a.browser_download_url) continue;
    if (engine.assetName && a.name === engine.assetName) {
      return { name: a.name, size: Number(a.size) || 0, url: a.browser_download_url };
    }
    if (engine.assetPattern && engine.assetPattern.test(a.name)) {
      return { name: a.name, size: Number(a.size) || 0, url: a.browser_download_url };
    }
  }
  return null;
}

function defaultRun(cmd, args, opts) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, {
      windowsHide: true,
      timeout: (opts && opts.timeout) || 60000,
      maxBuffer: 16 * 1024 * 1024,
      env: (opts && opts.env) || process.env,
    }, (err, stdout, stderr) => {
      if (err && (err.code === 'ENOENT' || err.code === 'ETIMEDOUT')) { reject(err); return; }
      resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

function tsStamp(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

const PSIPHON_SERVERS_ID = 'psiphon_servers';

// Parse a curl -D header dump: the LAST HTTP block wins (redirects
// and proxy CONNECT blocks precede it). Returns { status,
// lastModifiedMs } with nulls for whatever is absent.
function parseHttpHeaders(text) {
  let status = null;
  let lastModifiedMs = null;
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    const sm = /^HTTP\/[0-9.]+\s+(\d{3})/.exec(line);
    if (sm) { status = Number(sm[1]); lastModifiedMs = null; continue; }
    const lm = /^last-modified:\s*(.+)$/i.exec(line);
    if (lm) {
      const t = Date.parse(lm[1]);
      lastModifiedMs = Number.isFinite(t) ? t : null;
    }
  }
  return { status, lastModifiedMs };
}

function isoDay(ms) {
  return ms ? new Date(ms).toISOString().slice(0, 10) : null;
}

class CoreUpdater {
  constructor(opts) {
    this.vendorDir = opts.vendorDir;
    this.userDataDir = opts.userDataDir;
    this.run = opts.run || defaultRun;
    // Tunnel / system route hooks (main process injects the real ones).
    this.getTunnelProxy = opts.getTunnelProxy || (() => '');
    this.getSystemProxy = opts.getSystemProxy || (async () => '');
    this.stopTunnel = opts.stopTunnel || (() => {});
    this.ensureTunnel = opts.ensureTunnel || (async () => { throw new Error('no-tunnel'); });
    this.tunnelUp = opts.tunnelUp || (() => false);
    this.showDisruptionDialog = opts.showDisruptionDialog || (async () => {});
    this.store = opts.store || { get: () => null, set: () => {} };
    this.onProgress = opts.onProgress || (() => {});
    this._busy = null;
  }

  _progress(engine, phase, detail) {
    try { this.onProgress({ engine, phase, detail: detail || '' }); } catch (_) { /* never break the flow */ }
  }

  _curlExe() { return process.platform === 'win32' ? 'curl.exe' : 'curl'; }

  // GitHub API call through the app's route ladder (same order as
  // githubInfo in main.js: tunnel, direct, system proxy). Returns
  // the parsed JSON on the first 200, or throws.
  async _githubApiJson(apiUrl) {
    const proxies = [];
    const t = this.getTunnelProxy();
    if (t) proxies.push(t);
    proxies.push('');
    const sp = await this.getSystemProxy(apiUrl).catch(() => '');
    if (sp && !proxies.includes(sp)) proxies.push(sp);
    let lastErr = null;
    for (const proxy of proxies) {
      const r = await this.run(this._curlExe(), github.curlArgsFor(apiUrl, proxy), { timeout: 35000 }).catch((e) => ({ code: -1, stdout: '', stderr: String((e && e.message) || e) }));
      const got = github.parseCurlOutput(r.stdout || '');
      if (got.status === 200 && got.json) return got.json;
      lastErr = new Error(`github-api-${got.status || 'failed'}`);
    }
    throw lastErr || new Error('github-api-failed');
  }

  // Asset download through the ladder (direct first: release bytes
  // are not API-rate-limited, and direct is fastest when it works).
  async _download(url, dest) {
    const proxies = [''];
    const t = this.getTunnelProxy();
    if (t) proxies.push(t);
    const sp = await this.getSystemProxy(url).catch(() => '');
    if (sp && !proxies.includes(sp)) proxies.push(sp);
    let lastErr = null;
    for (const proxy of proxies) {
      const args = ['-fL', '--retry', '5', '--retry-all-errors', '--max-time', '900', '-C', '-'];
      if (proxy) args.push('-x', proxy);
      args.push('-o', dest, url);
      const r = await this.run(this._curlExe(), args, { timeout: 920000 }).catch((e) => ({ code: -1, stdout: '', stderr: String((e && e.message) || e) }));
      if (r.code === 0) {
        try { if (fs.statSync(dest).size > 0) return; } catch (_) { /* fall through */ }
      }
      lastErr = new Error(`download-failed${proxy ? '-via-proxy' : '-direct'}`);
    }
    throw lastErr || new Error('download-failed');
  }

  readManifest() {
    try {
      return JSON.parse(fs.readFileSync(path.join(this.vendorDir, 'vendor-manifest.json'), 'utf8'));
    } catch (_) { return null; }
  }

  _manifestTag(manifest, engine) {
    if (!manifest || !Array.isArray(manifest.engines)) return null;
    const e = manifest.engines.find((x) => x && x.name === engine.id);
    return (e && e.tag) || null;
  }

  // Current state from the binaries themselves (the ground truth the
  // UI shows), plus the manifest tag for comparison.
  async currentVersions() {
    const manifest = this.readManifest();
    const out = [];
    for (const engine of ENGINES) {
      const bin = this._binaryPath(engine);
      let version = null;
      if (bin) {
        const r = await this.run(bin, engine.versionArgs, { timeout: 15000 }).catch(() => null);
        if (r && r.code === 0) version = parseVersionOutput(engine, r.stdout);
      }
      out.push({
        id: engine.id,
        name: engine.name,
        present: !!bin,
        version,
        tag: version ? engine.tagFromVersion(version) : null,
        manifestTag: this._manifestTag(manifest, engine),
      });
    }
    // 6.1.45: the bundled Psiphon server list is an attached file
    // like the cores; its "version" is its publication date.
    const ps = psiphonServers.listState(this.vendorDir, this._psiphonActiveDir(), this._psiphonSigningKey);
    out.push({
      id: PSIPHON_SERVERS_ID,
      name: PSIPHON_SERVERS_ID,
      present: ps.present,
      version: isoDay(ps.publishedAtMs),
      tag: isoDay(ps.publishedAtMs),
      manifestTag: this._manifestTag(manifest, { id: PSIPHON_SERVERS_ID }),
      entries: ps.entries,
      publishedAt: ps.publishedAt,
    });
    return out;
  }

  _psiphonActiveDir() {
    return path.join(this.userDataDir, 'aether');
  }

  // Route ladder for the Psiphon list: the app's own tunnel first
  // when it is up (the list host can be blocked on the direct
  // route - that is the whole point of bundling it), then direct,
  // then the system proxy.
  async _psiphonProxies() {
    const proxies = [];
    const t = this.getTunnelProxy();
    if (t) proxies.push(t);
    proxies.push('');
    const sp = await this.getSystemProxy(psiphonServers.LIST_URL).catch(() => '');
    if (sp && !proxies.includes(sp)) proxies.push(sp);
    return proxies;
  }

  // HEAD the official list URL; resolves { status, lastModifiedMs }
  // from the first route that answers, throws when none does.
  async _psiphonHead() {
    let lastErr = null;
    for (const proxy of await this._psiphonProxies()) {
      const args = ['-sI', '--max-time', '60'];
      if (proxy) args.push('-x', proxy);
      args.push(psiphonServers.LIST_URL);
      const r = await this.run(this._curlExe(), args, { timeout: 70000 })
        .catch((e) => ({ code: -1, stdout: '', stderr: String((e && e.message) || e) }));
      const got = parseHttpHeaders(r.stdout || '');
      if (got.status === 200) return got;
      lastErr = new Error(`psiphon-list-head-${got.status || 'failed'}`);
    }
    throw lastErr || new Error('psiphon-list-head-failed');
  }

  // Download the list to `dest`, asking for nothing older than
  // `sinceMs` (If-Modified-Since) unless null. Resolves
  // { notModified, lastModifiedMs }; a 304 is a success answer,
  // not an error. 3-minute limit, as PattN's fetch uses.
  async _downloadPsiphonList(dest, sinceMs) {
    let lastErr = null;
    for (const proxy of await this._psiphonProxies()) {
      const headersPath = `${dest}.headers`;
      const args = ['-sL', '--retry', '3', '--retry-all-errors', '--max-time', '180',
        '-D', headersPath, '-o', dest];
      if (sinceMs) args.push('-H', `If-Modified-Since: ${new Date(sinceMs).toUTCString()}`);
      if (proxy) args.push('-x', proxy);
      args.push(psiphonServers.LIST_URL);
      const r = await this.run(this._curlExe(), args, { timeout: 200000 })
        .catch((e) => ({ code: -1, stdout: '', stderr: String((e && e.message) || e) }));
      let got = { status: null, lastModifiedMs: null };
      try { got = parseHttpHeaders(fs.readFileSync(headersPath, 'utf8')); } catch (_) { /* no dump */ }
      try { fs.rmSync(headersPath, { force: true }); } catch (_) { /* ignore */ }
      if (got.status === 304) return { notModified: true, lastModifiedMs: sinceMs || null };
      if (r.code === 0 && got.status === 200) {
        try {
          if (fs.statSync(dest).size > 0) return { notModified: false, lastModifiedMs: got.lastModifiedMs };
        } catch (_) { /* fall through to the next route */ }
      }
      lastErr = new Error(`psiphon-list-download-${got.status || 'failed'}${proxy ? '-via-proxy' : '-direct'}`);
    }
    throw lastErr || new Error('psiphon-list-download-failed');
  }

  _binaryPath(engine) {
    const first = engine.files[0];
    if (!first) return null;
    // The version binary is the first listed file for yt-dlp/aether;
    // FFmpeg's first file is ffmpeg.exe, aria2's is aria2c.exe.
    const full = path.join(this.vendorDir, first.dest);
    return fs.existsSync(full) ? full : null;
  }

  _engineBinPath(engine, destRel) {
    return path.join(this.vendorDir, destRel);
  }

  async checkLatest() {
    const current = await this.currentVersions();
    const out = [];
    for (const engine of ENGINES) {
      const cur = current.find((c) => c.id === engine.id) || {};
      const row = {
        id: engine.id, name: engine.name,
        currentTag: cur.tag || cur.manifestTag || null,
        currentVersion: cur.version || null,
        latestTag: null, latestAsset: null, updateAvailable: false,
        error: null, checkedAt: new Date().toISOString(),
      };
      try {
        const apiUrl = `https://api.github.com/repos/${engine.repo}/releases/latest`;
        const release = await this._githubApiJson(apiUrl);
        row.latestTag = release.tag_name || null;
        row.latestAsset = pickAsset(release, engine);
        if (!row.latestAsset) row.error = 'asset-not-found';
        else if (row.currentTag && row.latestTag) {
          row.updateAvailable = compareVersions(row.latestTag, row.currentTag) > 0;
        } else if (row.latestTag) {
          row.updateAvailable = true; // current unknown: offer the latest.
        }
      } catch (e) {
        row.error = String((e && e.message) || e);
      }
      out.push(row);
    }
    // 6.1.45: psiphon_servers freshness is its Last-Modified time
    // at the official URL, compared with the list in use.
    {
      const cur = current.find((c) => c.id === PSIPHON_SERVERS_ID) || {};
      const row = {
        id: PSIPHON_SERVERS_ID, name: PSIPHON_SERVERS_ID,
        currentTag: cur.tag || cur.manifestTag || null,
        currentVersion: cur.version || null,
        latestTag: null, latestAsset: null, updateAvailable: false,
        error: null, checkedAt: new Date().toISOString(),
      };
      try {
        const head = await this._psiphonHead();
        row.latestTag = isoDay(head.lastModifiedMs);
        row.latestAsset = { name: psiphonServers.LIST_FILE, size: 0, url: psiphonServers.LIST_URL };
        const curMs = cur.publishedAt ? Date.parse(cur.publishedAt) : null;
        row.updateAvailable = !curMs || (head.lastModifiedMs !== null && head.lastModifiedMs > curMs);
      } catch (e) {
        row.error = String((e && e.message) || e);
      }
      out.push(row);
    }
    try { this.store.set('updaterLastCheck', JSON.stringify({ at: new Date().toISOString(), engines: out })); } catch (_) { /* non-fatal */ }
    return out;
  }

  getStatus() {
    let lastCheck = null;
    let lastFailure = null;
    try { lastCheck = JSON.parse(this.store.get('updaterLastCheck') || 'null'); } catch (_) { /* ignore */ }
    try { lastFailure = JSON.parse(this.store.get('updaterLastFailure') || 'null'); } catch (_) { /* ignore */ }
    return { lastCheck, lastFailure };
  }

  // 6.2.5: mark one engine up-to-date in the stored check, so the
  // Settings card shows the fresh state the moment an install ends
  // instead of offering the same update again until a manual check.
  _markUpToDate(engineId, tag) {
    try {
      const last = JSON.parse(this.store.get('updaterLastCheck') || 'null');
      if (!last || !Array.isArray(last.engines)) return;
      const row = last.engines.find((r) => r && r.id === engineId);
      if (!row) return;
      row.updateAvailable = false;
      if (tag) { row.currentTag = tag; row.latestTag = tag; }
      row.error = null;
      this.store.set('updaterLastCheck', JSON.stringify(last));
    } catch (_) { /* advisory: a manual check still refreshes it */ }
  }

  dismissFailure() {
    try { this.store.set('updaterLastFailure', ''); } catch (_) { /* ignore */ }
  }

  // Extract a downloaded zip with PowerShell (same tool
  // scripts/fetch-binaries.js uses). Overridable for tests.
  async extractZip(zipPath, destDir) {
    fs.mkdirSync(destDir, { recursive: true });
    await this.run('powershell.exe', ['-NoProfile', '-Command',
      `Expand-Archive -LiteralPath "${zipPath}" -DestinationPath "${destDir}" -Force`],
    { timeout: 300000 });
  }

  // Verify an extracted archive: every expected file present, a real
  // Windows executable where a .exe is expected (MZ header), and
  // non-trivial size. Used for engines with no published checksum
  // file (FFmpeg, aria2). Returns 'contents'.
  _verifyExtracted(engine, extractRoot) {
    let inner = extractRoot;
    if (engine.files.some((f) => f.innerDir)) {
      const dirs = fs.readdirSync(extractRoot).filter((d) => fs.statSync(path.join(extractRoot, d)).isDirectory());
      if (dirs.length !== 1) throw new Error('archive-layout-unexpected');
      inner = path.join(extractRoot, dirs[0]);
    }
    for (const f of engine.files) {
      const full = path.join(inner, f.archivePath);
      let st = null;
      try { st = fs.statSync(full); } catch (_) { /* missing */ }
      if (!st || !st.isFile()) throw new Error(`archive-missing-${f.archivePath}`);
      if (st.size < 1000) throw new Error(`archive-too-small-${f.archivePath}`);
      if (/\.exe$/i.test(f.archivePath)) {
        const fd = fs.openSync(full, 'r');
        const buf = Buffer.alloc(2);
        fs.readSync(fd, buf, 0, 2, 0);
        fs.closeSync(fd);
        if (buf[0] !== 0x4d || buf[1] !== 0x5a) throw new Error(`archive-not-exe-${f.archivePath}`);
      }
    }
    return inner;
  }

  // Per-engine health test on the NEW binaries (after swap).
  // Overridable for tests. Returns true, or throws with the reason.
  async healthCheck(engine, version) {
    const bin = (destRel) => path.join(this.vendorDir, destRel);
    if (engine.health === 'ytdlp') {
      const exe = bin(engine.files[0].dest);
      const v = await this.run(exe, ['--version'], { timeout: 15000 });
      if (v.code !== 0 || parseVersionOutput(engine, v.stdout) !== version) throw new Error('health-version-mismatch');
      // Tiny real download (direct first, tunnel second).
      const tmp = path.join(this.userDataDir, 'updater-tmp', `canary-${Date.now()}`);
      fs.mkdirSync(tmp, { recursive: true });
      const out = path.join(tmp, 'valid-xhtml10.png');
      const url = 'https://www.w3.org/Icons/valid-xhtml10.png';
      let ok = false;
      const attempts = [
        { args: ['--no-progress', '--no-warnings', '-o', out, url], env: { ...process.env, NO_PROXY: '*' } },
        ...(this.getTunnelProxy() ? [{ args: ['--no-progress', '--no-warnings', '--proxy', this.getTunnelProxy(), '-o', out, url], env: process.env }] : []),
      ];
      for (const a of attempts) {
        const r = await this.run(exe, a.args, { timeout: 90000, env: a.env }).catch(() => null);
        try { if (r && r.code === 0 && fs.statSync(out).size >= 1000) { ok = true; break; } } catch (_) { /* retry */ }
      }
      fs.rmSync(tmp, { recursive: true, force: true });
      if (!ok) throw new Error('health-canary-failed');
      return true;
    }
    if (engine.health === 'ffmpeg') {
      const exe = bin(engine.files[0].dest);
      const probe = bin(engine.files[1].dest);
      const v = await this.run(exe, ['-version'], { timeout: 15000 });
      if (v.code !== 0 || parseVersionOutput(engine, v.stdout) !== version) throw new Error('health-version-mismatch');
      const tmp = path.join(this.userDataDir, 'updater-tmp', `ffsmoke-${Date.now()}`);
      fs.mkdirSync(tmp, { recursive: true });
      const outFile = path.join(tmp, 'smoke.m4a');
      const tr = await this.run(exe, ['-y', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo', '-t', '0.2', '-c:a', 'aac', outFile], { timeout: 60000 }).catch(() => null);
      let ok = !!(tr && tr.code === 0);
      if (ok) {
        const pr = await this.run(probe, [outFile], { timeout: 15000 }).catch(() => null);
        ok = !!(pr && pr.code === 0);
      }
      fs.rmSync(tmp, { recursive: true, force: true });
      if (!ok) throw new Error('health-transcode-failed');
      return true;
    }
    if (engine.health === 'aria2') {
      const exe = bin(engine.files[0].dest);
      const v = await this.run(exe, ['--version'], { timeout: 15000 });
      if (v.code !== 0 || parseVersionOutput(engine, v.stdout) !== version) throw new Error('health-version-mismatch');
      return true;
    }
    if (engine.health === 'aether') {
      const exe = bin(engine.files[0].dest);
      const v = await this.run(exe, ['--version'], { timeout: 15000 });
      if (v.code !== 0 || parseVersionOutput(engine, v.stdout) !== version) throw new Error('health-version-mismatch');
      // Bring the tunnel up on the new core and confirm it serves.
      await Promise.race([
        this.ensureTunnel(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('health-tunnel-timeout')), 240000)),
      ]);
      if (!this.tunnelUp()) throw new Error('health-tunnel-down');
      return true;
    }
    throw new Error('health-unknown-engine');
  }

  // The full update flow for one engine. opts.force re-downloads and
  // swaps even when the latest tag equals the installed one (the
  // live probe uses it: same-version reinstall exercises the whole
  // path when no newer release exists yet).
  async update(engineId, opts) {
    if (engineId === PSIPHON_SERVERS_ID) {
      if (this._busy) throw new Error('updater-busy');
      this._busy = engineId;
      try {
        return await this._updatePsiphonServers(!!(opts && opts.force));
      } finally {
        this._busy = null;
      }
    }
    const engine = engineById(engineId);
    if (!engine) throw new Error('unknown-engine');
    if (this._busy) throw new Error('updater-busy');
    this._busy = engineId;
    const force = !!(opts && opts.force);
    const tmpRoot = path.join(this.userDataDir, 'updater-tmp');
    const runDir = path.join(tmpRoot, `${engineId}-${Date.now()}`);
    let backupDir = null;
    let swapped = false;
    let fromTag = null;
    let toTag = null;
    try {
      this._progress(engineId, 'checking');
      const latest = await this.checkLatest();
      const row = latest.find((r) => r.id === engineId) || {};
      if (row.error) throw new Error(`check-failed:${row.error}`);
      if (!row.latestAsset) throw new Error('asset-not-found');
      toTag = row.latestTag;
      const current = await this.currentVersions();
      const cur = current.find((c) => c.id === engineId) || {};
      fromTag = cur.tag || cur.manifestTag || null;
      if (!force && fromTag && toTag && compareVersions(toTag, fromTag) <= 0) {
        this._markUpToDate(engineId, toTag);
        return { ok: true, changed: false, reason: 'up-to-date', from: fromTag, to: toTag };
      }
      fs.mkdirSync(runDir, { recursive: true });
      const assetPath = path.join(runDir, row.latestAsset.name);
      this._progress(engineId, 'downloading', row.latestAsset.name);
      await this._download(row.latestAsset.url, assetPath);
      // Verify before anything is touched.
      this._progress(engineId, 'verifying');
      let verification = null;
      let extractRoot = null;
      if (isZip(row.latestAsset.name)) {
        if (engine.checksumAsset) {
          const sumsPath = path.join(runDir, engine.checksumAsset);
          const sumsUrl = `https://github.com/${engine.repo}/releases/download/${toTag}/${engine.checksumAsset}`;
          await this._download(sumsUrl, sumsPath);
          const expected = parseChecksumFile(fs.readFileSync(sumsPath, 'utf8'), row.latestAsset.name);
          if (!expected) throw new Error('checksum-not-listed');
          if (await sha256Of(assetPath) !== expected) throw new Error('checksum-mismatch');
          verification = 'sha256';
        }
        extractRoot = path.join(runDir, 'extracted');
        await this.extractZip(assetPath, extractRoot);
        // No checksum file for this engine: the extracted contents
        // themselves are the verification (MZ + size + presence).
        if (!verification) {
          this._verifyExtracted(engine, extractRoot);
          verification = 'contents';
        } else {
          // SHA-256 already proved the archive; still confirm the
          // layout is the one we expect before swapping.
          this._verifyExtracted(engine, extractRoot);
        }
      } else {
        if (engine.checksumAsset) {
          const sumsPath = path.join(runDir, engine.checksumAsset);
          const sumsUrl = `https://github.com/${engine.repo}/releases/download/${toTag}/${engine.checksumAsset}`;
          await this._download(sumsUrl, sumsPath);
          const expected = parseChecksumFile(fs.readFileSync(sumsPath, 'utf8'), row.latestAsset.name);
          if (!expected) throw new Error('checksum-not-listed');
          if (await sha256Of(assetPath) !== expected) throw new Error('checksum-mismatch');
          verification = 'sha256';
        }
      }
      // Aether is a live process while the tunnel is up: stop it so
      // its files are not locked, and so the swap cannot strand a
      // running tunnel on a half-replaced core. Remember whether it
      // was up: a user in direct mode must not end up with a tunnel
      // running just because an update health-checked one.
      let wasTunnelUp = false;
      if (engine.health === 'aether') {
        wasTunnelUp = this.tunnelUp();
        try { this.stopTunnel(); } catch (_) { /* already down */ }
        await new Promise((r) => setTimeout(r, 1000));
      }
      // Backup current files first.
      this._progress(engineId, 'backing-up');
      backupDir = path.join(this.userDataDir, 'vendor-backup', `${engineId}-${fromTag || 'unknown'}-${tsStamp(new Date())}`);
      fs.mkdirSync(backupDir, { recursive: true });
      for (const f of engine.files) {
        const src = path.join(this.vendorDir, f.dest);
        if (fs.existsSync(src)) fs.copyFileSync(src, path.join(backupDir, path.basename(f.dest)));
      }
      // Swap.
      this._progress(engineId, 'swapping');
      let inner = extractRoot;
      if (extractRoot && engine.files.some((f) => f.innerDir)) {
        const dirs = fs.readdirSync(extractRoot).filter((d) => fs.statSync(path.join(extractRoot, d)).isDirectory());
        inner = path.join(extractRoot, dirs[0]);
      }
      for (const f of engine.files) {
        const from = isZip(row.latestAsset.name) ? path.join(inner, f.archivePath) : assetPath;
        const to = path.join(this.vendorDir, f.dest);
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.copyFileSync(from, to);
      }
      swapped = true;
      // Health-test the new binaries.
      this._progress(engineId, 'health');
      const newVersion = toTag ? (engine.id === 'aether' ? toTag.replace(/^v/, '') : engine.id === 'aria2' ? toTag.replace(/^release-/, '') : toTag) : null;
      await this.healthCheck(engine, newVersion);
      // The health test brought the tunnel up on the new core; put
      // the connection back the way the user had it.
      if (engine.health === 'aether' && !wasTunnelUp) {
        try { this.stopTunnel(); } catch (_) { /* ignore */ }
      }
      // Record the new tag + hashes in the installed manifest.
      let manifestUpdated = false;
      try {
        const manifestPath = path.join(this.vendorDir, 'vendor-manifest.json');
        const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        const entry = manifest.engines.find((x) => x && x.name === engine.id);
        if (entry) {
          entry.tag = toTag;
          entry.url = `https://github.com/${engine.repo}/releases/download/${toTag}/${row.latestAsset.name}`;
          for (const f of entry.files || []) {
            const full = path.join(this.vendorDir, f.path);
            if (fs.existsSync(full)) f.sha256 = await sha256Of(full);
          }
          fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
          manifestUpdated = true;
        }
      } catch (_) { /* manifest is best-effort: versions come from the binaries */ }
      this._markUpToDate(engineId, toTag);
      this._progress(engineId, 'done');
      return { ok: true, changed: true, from: fromTag, to: toTag, verification, manifestUpdated };
    } catch (e) {
      const reason = String((e && e.message) || e);
      let restored = false;
      if (swapped && backupDir) {
        try {
          for (const f of engine.files) {
            const bak = path.join(backupDir, path.basename(f.dest));
            if (fs.existsSync(bak)) fs.copyFileSync(bak, path.join(this.vendorDir, f.dest));
          }
          restored = true;
        } catch (_) { restored = false; }
      }
      // A swap that failed its health test (or a restore that failed)
      // is exactly the disruption the owner ordered a clear message
      // for: tell the user to download and install the latest
      // version of the program.
      if (swapped) {
        const failure = {
          engineId, engineName: engine.name, fromTag, toTag,
          at: new Date().toISOString(), restored, reason,
        };
        try { this.store.set('updaterLastFailure', JSON.stringify(failure)); } catch (_) { /* ignore */ }
        this._progress(engineId, 'failed', reason);
        await this.showDisruptionDialog(engine.name, restored).catch(() => {});
      }
      throw e;
    } finally {
      this._busy = null;
      try { fs.rmSync(runDir, { recursive: true, force: true }); } catch (_) { /* ignore */ }
    }
  }
  // 6.1.45: update the Psiphon server list in use. Same safety
  // order as the cores: download (If-Modified-Since against the
  // list in use) -> verify Psiphon's signature and the entry
  // floor BEFORE anything is touched -> back up the active list
  // -> swap -> health-check the unpacked entries. A download
  // that is not Psiphon's signed list keeps the list in use and
  // simply fails; a swap that fails its health check restores
  // the backup and shows the disruption dialog, as the cores do.
  // No core needs to stop: the next Psiphon spawn unpacks it.
  async _updatePsiphonServers(force) {
    const id = PSIPHON_SERVERS_ID;
    const activeDir = this._psiphonActiveDir();
    const active = path.join(activeDir, psiphonServers.LIST_FILE);
    const tmpRoot = path.join(this.userDataDir, 'updater-tmp');
    const runDir = path.join(tmpRoot, `${id}-${Date.now()}`);
    let backupDir = null;
    let hadActive = false;
    let swapped = false;
    let fromTag = null;
    let toTag = null;
    try {
      this._progress(id, 'checking');
      const state = psiphonServers.listState(this.vendorDir, activeDir, this._psiphonSigningKey);
      fromTag = isoDay(state.publishedAtMs);
      fs.mkdirSync(runDir, { recursive: true });
      const dest = path.join(runDir, psiphonServers.LIST_FILE);
      this._progress(id, 'downloading', psiphonServers.LIST_FILE);
      const got = await this._downloadPsiphonList(dest, force ? null : state.publishedAtMs);
      if (got.notModified) {
        this._markUpToDate(id, fromTag);
        return { ok: true, changed: false, reason: 'up-to-date', from: fromTag, to: fromTag };
      }
      const publishedMs = got.lastModifiedMs || Date.now();
      toTag = isoDay(publishedMs);
      if (!force && state.publishedAtMs && publishedMs <= state.publishedAtMs) {
        this._markUpToDate(id, toTag);
        return { ok: true, changed: false, reason: 'up-to-date', from: fromTag, to: toTag };
      }
      // Verify before anything is touched.
      this._progress(id, 'verifying');
      let verified;
      try {
        verified = psiphonServers.verify(fs.readFileSync(dest), this._psiphonSigningKey);
      } catch (e) {
        throw new Error(`psiphon-list-invalid:${String((e && e.message) || e)}`);
      }
      // Back up the active list first.
      this._progress(id, 'backing-up');
      backupDir = path.join(this.userDataDir, 'vendor-backup',
        `${id}-${fromTag || 'unknown'}-${tsStamp(new Date())}`);
      fs.mkdirSync(backupDir, { recursive: true });
      hadActive = fs.existsSync(active);
      if (hadActive) fs.copyFileSync(active, path.join(backupDir, psiphonServers.LIST_FILE));
      // Swap, with the publication time as the file's mtime.
      this._progress(id, 'swapping');
      psiphonServers.installList(dest, active, publishedMs);
      swapped = true;
      // Health: the new list unpacks to a verified entries file
      // with at least the entry floor.
      this._progress(id, 'health');
      const entriesPath = psiphonServers.entriesFile(activeDir, this._psiphonSigningKey);
      if (!entriesPath) throw new Error('health-entries-missing');
      const count = psiphonServers.entryCount(fs.readFileSync(entriesPath, 'utf8'));
      if (count < psiphonServers.MINIMUM_ENTRIES) throw new Error('health-entries-too-few');
      this._markUpToDate(id, toTag);
      this._progress(id, 'done');
      return {
        ok: true, changed: true, from: fromTag, to: toTag,
        verification: 'psiphon-signature', entries: verified.count,
      };
    } catch (e) {
      const reason = String((e && e.message) || e);
      let restored = false;
      if (swapped && backupDir) {
        try {
          const bak = path.join(backupDir, psiphonServers.LIST_FILE);
          if (hadActive && fs.existsSync(bak)) {
            fs.copyFileSync(bak, active);
            // Restore the old publication time too, so freshness
            // comparisons keep meaning what they meant.
            const bakAt = fs.statSync(bak).mtime;
            try { fs.utimesSync(active, bakAt, bakAt); } catch (_) { /* advisory */ }
          } else if (!hadActive) {
            fs.rmSync(active, { force: true });
          }
          // The entries file must follow the restored list.
          try { fs.rmSync(path.join(activeDir, psiphonServers.ENTRIES_MARK_FILE), { force: true }); } catch (_) { /* ignore */ }
          psiphonServers.entriesFile(activeDir, this._psiphonSigningKey);
          restored = true;
        } catch (_) { restored = false; }
      }
      if (swapped) {
        const failure = {
          engineId: id, engineName: id, fromTag, toTag,
          at: new Date().toISOString(), restored, reason,
        };
        try { this.store.set('updaterLastFailure', JSON.stringify(failure)); } catch (_) { /* ignore */ }
        this._progress(id, 'failed', reason);
        await this.showDisruptionDialog(id, restored).catch(() => {});
      }
      throw e;
    } finally {
      try { fs.rmSync(runDir, { recursive: true, force: true }); } catch (_) { /* ignore */ }
    }
  }
}

module.exports = { CoreUpdater, ENGINES, engineById, parseChecksumFile, parseVersionOutput, pickAsset, compareVersions, sha256Of, parseHttpHeaders, PSIPHON_SERVERS_ID };

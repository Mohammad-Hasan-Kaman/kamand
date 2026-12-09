'use strict';
/**
 * KamanTube - system-VPN detection (read-only).
 *
 * Round 25, VPN separation: the app needs to know whether the
 * user's own system VPN is on, so the "automatic" separation
 * mode can decide when to keep the app's own connection apart
 * from it. The mechanism is the same check round 24 did by hand
 * on the owner's PC (PowerShell Get-NetAdapter): only
 * 'Tailscale Tunnel' was Up; no WireGuard / OpenVPN / Cisco /
 * TAP adapter existed. This module just runs that check in code.
 *
 * Read-only by design: it lists adapters. It never stops,
 * starts, reconfigures or otherwise touches any VPN process,
 * adapter or route - the user's VPN is theirs.
 *
 * On non-Windows machines (the dev VM) there is no such check:
 * detectSystemVpn reports { on: false, source:
 * 'unsupported-platform' } instead of guessing.
 */
const { execFile } = require('child_process');

// Adapters that mean "a system VPN is installed". The match runs
// over the adapter name plus its interface description, so a
// vendor that names its adapter after its service still matches.
const VPN_PATTERNS = [
  { kind: 'tailscale', re: /tailscale/i },
  { kind: 'wireguard', re: /wireguard/i },
  { kind: 'openvpn', re: /openvpn|tap-windows/i },
  { kind: 'cisco', re: /cisco|anyconnect/i },
  { kind: 'zerotier', re: /zerotier/i },
  { kind: 'vpn', re: /\bvpn\b/i },
];

// One adapter per line, fields separated by '|':
//   Name|Status|InterfaceDescription
function parseAdapterLines(text) {
  const adapters = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const t = line.trim();
    if (!t) continue;
    const parts = t.split('|').map((s) => s.trim());
    if (parts.length < 2 || !parts[0]) continue;
    adapters.push({ name: parts[0], status: parts[1] || '', description: parts[2] || '' });
  }
  return adapters;
}

/** The VPN kind of one adapter, or null when it is not a VPN adapter. */
function classifyAdapter(a) {
  const hay = `${a.name || ''} ${a.description || ''}`;
  for (const p of VPN_PATTERNS) {
    if (p.re.test(hay)) return p.kind;
  }
  return null;
}

/**
 * The system-VPN snapshot for a list of adapters: `on` is true
 * only when a VPN adapter is actually Up (an installed-but-down
 * VPN does not route anything), `adapters` lists the VPN
 * adapters found (Up or not) so the UI can show what was seen.
 */
function classifyAdapters(adapters, now = Date.now()) {
  const vpn = [];
  for (const a of adapters || []) {
    const kind = classifyAdapter(a);
    if (!kind) continue;
    vpn.push({
      name: a.name,
      status: a.status,
      description: a.description,
      kind,
      up: /^up$/i.test(String(a.status || '').trim()),
    });
  }
  return { on: vpn.some((v) => v.up), adapters: vpn, checkedAt: now, source: 'net-adapter' };
}

const CACHE_TTL_MS = 30000;
let cache = null;
function clearSystemVpnCache() { cache = null; }

/**
 * Detect whether a system VPN is on.
 * Options (all optional, for tests): `platform` (default
 * process.platform), `run` (an execFile-shaped function),
 * `noCache` (skip the 30 s cache).
 * Never throws: a failed probe reports `on: false` with
 * source 'probe-failed', so a broken check can never strand
 * the tunnel decision.
 */
async function detectSystemVpn(opts = {}) {
  const platform = opts.platform || process.platform;
  const now = Date.now();
  if (!opts.noCache && cache && now - cache.checkedAt < CACHE_TTL_MS) return cache;
  let snap;
  if (platform !== 'win32') {
    snap = { on: false, adapters: [], checkedAt: now, source: 'unsupported-platform' };
  } else {
    const run = opts.run || ((file, args, runOpts, cb) => execFile(file, args, runOpts, cb));
    try {
      const out = await new Promise((resolve, reject) => {
        run('powershell.exe',
          ['-NoProfile', '-NonInteractive', '-Command',
            "Get-NetAdapter | ForEach-Object { $_.Name + '|' + $_.Status + '|' + $_.InterfaceDescription }"],
          { windowsHide: true, timeout: 10000 },
          (err, stdout) => (err ? reject(err) : resolve(String(stdout || ''))));
      });
      snap = classifyAdapters(parseAdapterLines(out), now);
    } catch (_) {
      snap = { on: false, adapters: [], checkedAt: now, source: 'probe-failed' };
    }
  }
  if (!opts.noCache) cache = snap;
  return snap;
}

module.exports = {
  VPN_PATTERNS,
  parseAdapterLines,
  classifyAdapter,
  classifyAdapters,
  detectSystemVpn,
  clearSystemVpnCache,
};

'use strict';
/**
 * KamanTube - VPN separation mode (pure decision, no I/O).
 *
 * Round 25: the setting "جداسازی اتصال برنامه از VPN سیستم"
 * (stored as `vpnSeparation`) has three modes - the exact
 * labels the owner gave on 2026-12-09:
 *
 *   'auto'      'تشخیص خودکار'            (default) separate only
 *               when it is needed: a system VPN is on.
 *   'separate'  'جداسازی از اتصال سیستم'  always separate.
 *   'off'       'خاموش'                   never separate; the app
 *               uses the system connection as before.
 *
 * "Separated" means, at the app layer: the app's own tunnel
 * (Aether) is brought up, kept up and tested independently of
 * the system VPN - its lifecycle no longer follows the VPN
 * egress country - and no app traffic is sent through the
 * system proxy. It does NOT re-route the OS: Aether's packets
 * still travel the OS routing table, and nothing here touches
 * the user's VPN processes, adapters or routes.
 */
const MODES = ['auto', 'separate', 'off'];

/** Anything unknown (including a hand-edited settings.json) is 'auto'. */
function normalizeMode(v) {
  return MODES.includes(v) ? v : 'auto';
}

/**
 * Whether the app's connection is separated from the system
 * connection right now, and why. `sysVpn` is the snapshot from
 * src/systemVpn.js ({ on, adapters, ... }).
 */
function isSeparated(mode, sysVpn) {
  const clean = normalizeMode(mode);
  if (clean === 'off') return { separated: false, reason: 'off' };
  if (clean === 'separate') return { separated: true, reason: 'always' };
  const on = !!(sysVpn && sysVpn.on);
  return { separated: on, reason: on ? 'system-vpn-on' : 'no-system-vpn' };
}

module.exports = { MODES, normalizeMode, isSeparated };

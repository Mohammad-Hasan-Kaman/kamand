'use strict';
/**
 * KamanTube - VPN separation mode (pure decision, no I/O).
 *
 * Round 25: the setting "جداسازی اتصال برنامه از VPN سیستم"
 * (stored as `vpnSeparation`) had three modes - the exact
 * labels the owner gave on 2026-12-09:
 *
 *   'auto'      'تشخیص خودکار'            (default) separate only
 *               when it is needed: a system VPN is on.
 *   'separate'  'جداسازی از اتصال سیستم'  always separate.
 *   'off'       'خاموش'                   never separate; the app
 *               uses the system connection as before.
 *
 * v6.1.39: 'auto' is gone - the owner asked for two modes only.
 * A stored 'auto' migrates to 'separate' (that is what auto did
 * for him anyway: with his system VPN on, auto always separated),
 * and anything unknown falls back to 'separate', the new default.
 *
 * "Separated" means, at the app layer: the app's own tunnel
 * (Aether) is brought up, kept up and tested independently of
 * the system VPN - its lifecycle no longer follows the VPN
 * egress country - and no app traffic is sent through the
 * system proxy. It does NOT re-route the OS: Aether's packets
 * still travel the OS routing table, and nothing here touches
 * the user's VPN processes, adapters or routes.
 */
const MODES = ['separate', 'off'];

/**
 * Anything unknown - including a hand-edited settings.json and
 * the retired 'auto' - is 'separate': the new default, and what
 * 'auto' already did with the owner's system VPN on.
 */
function normalizeMode(v) {
  return MODES.includes(v) ? v : 'separate';
}

/**
 * Whether the app's connection is separated from the system
 * connection right now, and why. `sysVpn` is the snapshot from
 * src/systemVpn.js ({ on, adapters, ... }) - kept as a parameter
 * so callers do not change shape; 'separate' no longer consults
 * it, and 'off' never did.
 */
function isSeparated(mode, sysVpn) {
  const clean = normalizeMode(mode);
  if (clean === 'off') return { separated: false, reason: 'off' };
  return { separated: true, reason: 'always' };
}

module.exports = { MODES, normalizeMode, isSeparated };

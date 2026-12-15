'use strict';
/**
 * Kamand - vendor completeness guard (v5.0.4, team review).
 *
 * electron-builder copies extraResources wholesale and never
 * checks the payload: a build from a fresh clone (vendor/ is
 * gitignored, so a fresh clone has none of it) silently produced
 * an installer with no download engine inside - no yt-dlp, no
 * ffmpeg, no tunnel. This guard runs before every dist
 * (package.json "predist") and fails loudly unless every runtime
 * binary is present, non-trivial in size, and a real Windows
 * executable (MZ magic): an HTTP error page saved as .exe by a
 * failed download fails HERE, not on a user's machine.
 *
 * Manifest (MAJOR-1, round 25): scripts/fetch-binaries.js writes
 * vendor/vendor-manifest.json recording each engine's pinned
 * release tag and the SHA-256 of every shipped binary. The guard
 * also requires that manifest and re-checks every listed hash, so
 * a vendor/ whose binaries were swapped - or fetched before
 * pinning - cannot slip into an installer unnoticed. A vendor/
 * without a manifest fails here; build.bat then re-runs
 * fetch-binaries.js, which regenerates it.
 */
const fs = require('fs');
const path = require('path');

/* [path under vendor/, minimum plausible size in bytes] */
const REQUIRED = [
  ['aether/aether.exe', 1000000],
  // Round 25: the alternate egress is dead without its core.
  ['aether/pt/psiphon-tunnel-core.exe', 10000000],
  ['yt-dlp/yt-dlp.exe', 5000000],
  ['ffmpeg/ffmpeg.exe', 10000000],
  ['ffmpeg/ffprobe.exe', 10000000],
  ['aria2/aria2c.exe', 1000000],
];

/* [path under vendor/, minimum plausible size in bytes] - license
 * texts: presence and size only, no MZ check. A build that ships
 * GPL code without its license text is a compliance bug, so the
 * guard fails the build on a missing text, same as a binary. */
const REQUIRED_TEXT = [
  // 6.1.45: the bundled Psiphon server list + its publication
  // stamp. Presence/size here; the signature is verified below.
  ['psiphon_servers.dat', 50000],
  ['psiphon_servers.stamp', 9],
  ['aether/LICENSES/aether-LICENSE.txt', 1000],
  ['aether/LICENSES/psiphon-tunnel-core-LICENSE.txt', 1000],
  ['aether/LICENSES/psiphon-tunnel-core-THIRD-PARTY-NOTICES.txt', 1000],
  ['aether/LICENSES/THIRD-PARTY-NOTICES.txt', 1000],
];

/* Built locally by scripts/build-guardian.js (predist), not
 * fetched, so it is required here but never listed in the
 * fetch manifest. 6.2.20: without it Aether's children can
 * outlive the app as orphans. */
const REQUIRED_LOCAL = [
  ['guardian/kamand-guardian.exe', 5000],
];

function checkVendor(vendorDir, opts = {}) {
  const problems = [];
  for (const [rel, minSize] of REQUIRED_TEXT) {
    const full = path.join(vendorDir, rel);
    let st = null;
    try { st = fs.statSync(full); } catch (_) { /* missing */ }
    if (!st || !st.isFile()) { problems.push(`${rel}: missing`); continue; }
    if (st.size < minSize) {
      problems.push(`${rel}: only ${st.size} bytes (expected at least ${minSize})`);
    }
  }
  for (const [rel, minSize] of REQUIRED) {
    const full = path.join(vendorDir, rel);
    let st = null;
    try { st = fs.statSync(full); } catch (_) { /* missing */ }
    if (!st || !st.isFile()) { problems.push(`${rel}: missing`); continue; }
    if (st.size < minSize) {
      problems.push(`${rel}: only ${st.size} bytes (expected at least ${minSize})`);
      continue;
    }
    try {
      const fd = fs.openSync(full, 'r');
      const buf = Buffer.alloc(2);
      fs.readSync(fd, buf, 0, 2, 0);
      fs.closeSync(fd);
      if (buf[0] !== 0x4d || buf[1] !== 0x5a) {
        problems.push(`${rel}: not a Windows executable (no MZ header)`);
      }
    } catch (e) {
      problems.push(`${rel}: unreadable (${e.message})`);
    }
  }
  for (const [rel, minSize] of REQUIRED_LOCAL) {
    const full = path.join(vendorDir, rel);
    let st = null;
    try { st = fs.statSync(full); } catch (_) { /* missing */ }
    if (!st || !st.isFile()) { problems.push(`${rel}: missing (run: node scripts/build-guardian.js)`); continue; }
    if (st.size < minSize) {
      problems.push(`${rel}: only ${st.size} bytes (expected at least ${minSize})`);
      continue;
    }
    try {
      const fd = fs.openSync(full, 'r');
      const buf = Buffer.alloc(2);
      fs.readSync(fd, buf, 0, 2, 0);
      fs.closeSync(fd);
      if (buf[0] !== 0x4d || buf[1] !== 0x5a) {
        problems.push(`${rel}: not a Windows executable (no MZ header)`);
      }
    } catch (e) {
      problems.push(`${rel}: unreadable (${e.message})`);
    }
  }
  for (const p of checkManifest(vendorDir)) problems.push(p);
  for (const p of checkPsiphonList(vendorDir, opts.psiphonSigningKey)) problems.push(p);
  return problems;
}

// vendor-manifest.json (written by fetch-binaries.js): every listed
// binary must exist and hash to the recorded SHA-256, and every
// required binary must be listed - a manifest that does not cover
// the shipped set is as useless as no manifest.
function checkManifest(vendorDir) {
  const problems = [];
  const manifestPath = path.join(vendorDir, 'vendor-manifest.json');
  let manifest = null;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (_) {
    problems.push('vendor-manifest.json: missing or unreadable (re-fetch binaries: node scripts/fetch-binaries.js)');
    return problems;
  }
  if (!Array.isArray(manifest.engines) || !manifest.engines.length) {
    problems.push('vendor-manifest.json: no engines listed');
    return problems;
  }
  const crypto = require('crypto');
  const listed = new Set();
  for (const engine of manifest.engines) {
    if (!engine || !engine.tag || !Array.isArray(engine.files)) {
      problems.push('vendor-manifest.json: malformed engine entry (missing tag/files)');
      continue;
    }
    for (const f of engine.files) {
      if (!f || !f.path || !/^[0-9a-f]{64}$/i.test(f.sha256 || '')) {
        problems.push(`vendor-manifest.json: malformed file entry for ${engine.name || 'unknown engine'}`);
        continue;
      }
      listed.add(f.path);
      const full = path.join(vendorDir, f.path);
      let actual = null;
      try {
        actual = crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex');
      } catch (_) { /* missing: already reported by the REQUIRED loop */ }
      if (actual !== null && actual !== f.sha256.toLowerCase()) {
        problems.push(`${f.path}: sha256 mismatch with vendor-manifest.json (manifest ${f.sha256.toLowerCase()}, file ${actual})`);
      }
    }
  }
  for (const [rel] of REQUIRED) {
    if (!listed.has(rel)) problems.push(`vendor-manifest.json: does not list ${rel}`);
  }
  for (const rel of ['psiphon_servers.dat', 'psiphon_servers.stamp']) {
    if (!listed.has(rel)) problems.push(`vendor-manifest.json: does not list ${rel}`);
  }
  return problems;
}

// 6.1.45: the bundled list must be Psiphon's signed list with at
// least the entry floor - a stale-format or foreign file fails the
// build here, not on a user's first Psiphon connection.
function checkPsiphonList(vendorDir, signingKey) {
  const problems = [];
  const file = path.join(vendorDir, 'psiphon_servers.dat');
  try {
    const psiphonServers = require('../src/psiphon-servers');
    psiphonServers.verify(fs.readFileSync(file), signingKey);
    const stamp = fs.readFileSync(path.join(vendorDir, 'psiphon_servers.stamp'), 'utf8');
    if (!psiphonServers.publishedAtFromStamp(stamp)) {
      problems.push('psiphon_servers.stamp: no usable publication time');
    }
  } catch (e) {
    problems.push(`psiphon_servers.dat: ${e.message}`);
  }
  return problems;
}

if (require.main === module) {
  const vendor = path.join(__dirname, '..', 'vendor');
  const problems = checkVendor(vendor);
  if (problems.length) {
    console.error('VENDOR INCOMPLETE - refusing to build an installer without its engines:');
    for (const p of problems) console.error('  - ' + p);
    console.error('Run: node scripts/fetch-binaries.js');
    process.exit(1);
  }
  console.log('vendor ok: all runtime binaries present and sane');
}

module.exports = { checkVendor, checkManifest, checkPsiphonList, REQUIRED, REQUIRED_TEXT, REQUIRED_LOCAL };

'use strict';
/**
 * Kemend - vendor completeness guard (v5.0.4, team review).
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
 */
const fs = require('fs');
const path = require('path');

/* [path under vendor/, minimum plausible size in bytes] */
const REQUIRED = [
  ['aether/aether.exe', 1000000],
  ['yt-dlp/yt-dlp.exe', 5000000],
  ['ffmpeg/ffmpeg.exe', 10000000],
  ['ffmpeg/ffprobe.exe', 10000000],
  ['aria2/aria2c.exe', 1000000],
];

function checkVendor(vendorDir) {
  const problems = [];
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

module.exports = { checkVendor, REQUIRED };

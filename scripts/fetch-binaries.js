'use strict';
/**
 * KamanTube - fetch runtime binaries into ./vendor for packaging.
 * Downloads:
 *   vendor/aether/aether.exe   (Aether core - censorship bypass)
 *   vendor/aether/pt/psiphon-tunnel-core.exe (Psiphon core, chained
 *     inside Aether as the alternate egress - round 25)
 *   vendor/aether/LICENSES/*   (upstream license texts)
 *   vendor/yt-dlp/yt-dlp.exe   (yt-dlp)
 *   vendor/ffmpeg/ffmpeg.exe, ffprobe.exe (merging)
 *   vendor/aria2/aria2c.exe    (aria2 - multi-connection downloads)
 * Run: node scripts/fetch-binaries.js
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const zlib = require('zlib');

// curl.exe is used for everything (it honours the proxy env vars that
// restricted networks need; Node's fetch does not). --fail is part of
// the deal (v5.0.4, team review): without it an HTTP error page could
// be saved as yt-dlp.exe and the script still printed "ok".
const PROXY = process.env.https_proxy || process.env.HTTPS_PROXY || '';
function curlArgs(extra) {
  return ['-fsSL', '--retry', '5', '--retry-all-errors', ...(PROXY ? ['-x', PROXY] : []), ...extra];
}

function sha256Of(file) {
  const crypto = require('crypto');
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function dl(url, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  console.log('downloading', url);
  execFileSync('curl.exe', curlArgs(['--max-time', '900', '-C', '-', '-o', dest, url]), { stdio: 'inherit' });
}

async function ghAsset(repo, asset) {
  // resolve latest release asset URL via GitHub API (through curl)
  const out = execFileSync('curl.exe', curlArgs([
    '-H', 'User-Agent: KamanTube',
    `https://api.github.com/repos/${repo}/releases/latest`,
  ]), { maxBuffer: 16 * 1024 * 1024 }).toString();
  const rel = JSON.parse(out);
  const a = (rel.assets || []).find((x) => x.name === asset);
  if (!a) throw new Error(`asset ${asset} not found in ${repo} latest`);
  return a.browser_download_url;
}

function unzip(src, extractTo, filter) {
  // PowerShell's Expand-Archive handles zip reliably on Windows
  execFileSync('powershell.exe', [
    '-NoProfile', '-Command',
    `Expand-Archive -LiteralPath "${src}" -DestinationPath "${extractTo}" -Force`,
  ], { windowsHide: true });
  if (filter) {
    // keep only matching files
    for (const f of fs.readdirSync(extractTo)) {
      const full = path.join(extractTo, f);
      if (!filter(f)) fs.rmSync(full, { recursive: true, force: true });
    }
  }
}

async function main() {
  const vendor = path.join(__dirname, '..', 'vendor');
  const tmp = path.join(__dirname, '..', '.tmp-vendor');
  fs.mkdirSync(vendor, { recursive: true });
  fs.mkdirSync(tmp, { recursive: true });

  // 1) Aether (round 25: the Psiphon chain ships in the same zip -
  // pt/psiphon-tunnel-core.exe is the Psiphon core Aether chains
  // as the alternate egress, and LICENSES/ carries the upstream
  // license texts. The lyrebird transport in pt/ is Tor-only and
  // is NOT shipped.)
  const aetherUrl = await ghAsset('CluvexStudio/Aether', 'aether-windows-x86_64.zip');
  const az = path.join(tmp, 'aether.zip');
  dl(aetherUrl, az);
  unzip(az, tmp);
  const aetherDir = path.join(vendor, 'aether');
  fs.mkdirSync(aetherDir, { recursive: true });
  fs.copyFileSync(path.join(tmp, 'aether.exe'), path.join(aetherDir, 'aether.exe'));
  const psiphonFiles = [
    'pt/psiphon-tunnel-core.exe',
    'LICENSES/aether-LICENSE.txt',
    'LICENSES/psiphon-tunnel-core-LICENSE.txt',
    'LICENSES/psiphon-tunnel-core-THIRD-PARTY-NOTICES.txt',
    'LICENSES/THIRD-PARTY-NOTICES.txt',
  ];
  for (const rel of psiphonFiles) {
    const from = path.join(tmp, rel);
    if (!fs.existsSync(from)) throw new Error(`Aether zip has no ${rel} - Psiphon chain cannot ship`);
    const to = path.join(aetherDir, rel);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(from, to);
  }
  console.log('aether ok (with Psiphon chain + LICENSES)');

  // 2) yt-dlp - verified against the release's own SHA2-256SUMS
  //    (v5.0.4, team review): a download that is not the real
  //    binary never reaches vendor/.
  const ydlUrl = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe';
  const ydlDest = path.join(vendor, 'yt-dlp', 'yt-dlp.exe');
  dl(ydlUrl, ydlDest);
  const sumsPath = path.join(tmp, 'SHA2-256SUMS');
  dl('https://github.com/yt-dlp/yt-dlp/releases/latest/download/SHA2-256SUMS', sumsPath);
  const sums = fs.readFileSync(sumsPath, 'utf8');
  const line = sums.split(/\r?\n/).find((l) => /yt-dlp\.exe\s*$/.test(l.trim()));
  if (!line) throw new Error('yt-dlp.exe not listed in SHA2-256SUMS');
  const expected = line.trim().split(/\s+/)[0].toLowerCase();
  const actual = sha256Of(ydlDest);
  if (actual !== expected) {
    throw new Error(`yt-dlp.exe checksum mismatch (expected ${expected}, got ${actual})`);
  }
  console.log('yt-dlp ok (sha256 verified)');

  // 3) ffmpeg essentials (just the two exe files) - asset names are versioned,
  //    so pick the one matching ..._essentials_build.zip from the latest release
  const ffRepo = 'GyanD/codexffmpeg';
  const rlOut = execFileSync('curl.exe', curlArgs([
    '-H', 'User-Agent: KamanTube',
    `https://api.github.com/repos/${ffRepo}/releases/latest`,
  ]), { maxBuffer: 16 * 1024 * 1024 }).toString();
  const rl = JSON.parse(rlOut);
  const ffA = (rl.assets || []).find((x) => /essentials_build\.zip$/.test(x.name));
  if (!ffA) throw new Error(`essentials_build.zip not found in ${ffRepo} latest`);
  const ffUrl = ffA.browser_download_url;
  const fz = path.join(tmp, 'ffmpeg.zip');
  dl(ffUrl, fz);
  const ffDir = path.join(tmp, 'ffmpeg-x');
  unzip(fz, ffDir);
  const inner = fs.readdirSync(ffDir).find((d) => fs.statSync(path.join(ffDir, d)).isDirectory());
  fs.mkdirSync(path.join(vendor, 'ffmpeg'), { recursive: true });
  for (const exe of ['ffmpeg.exe', 'ffprobe.exe']) {
    fs.copyFileSync(path.join(ffDir, inner, 'bin', exe), path.join(vendor, 'ffmpeg', exe));
  }
  console.log('ffmpeg ok');

  // 4) aria2 1.37.0 (official win-64bit build) - accelerates direct-route
  //    downloads as yt-dlp's external downloader and fetches direct
  //    files. Pinned version: the app is tested against this one.
  const ariaUrl = 'https://github.com/aria2/aria2/releases/download/release-1.37.0/aria2-1.37.0-win-64bit-build1.zip';
  const ariaZip = path.join(tmp, 'aria2.zip');
  dl(ariaUrl, ariaZip);
  const ariaDir = path.join(tmp, 'aria2-x');
  unzip(ariaZip, ariaDir);
  const ariaInner = fs.readdirSync(ariaDir).find((d) => fs.statSync(path.join(ariaDir, d)).isDirectory());
  fs.mkdirSync(path.join(vendor, 'aria2'), { recursive: true });
  fs.copyFileSync(path.join(ariaDir, ariaInner, 'aria2c.exe'), path.join(vendor, 'aria2', 'aria2c.exe'));
  console.log('aria2 ok');

  fs.rmSync(tmp, { recursive: true, force: true });

  // Final sanity (v5.0.4): every binary present, plausibly sized
  // and a real Windows executable - the same guard predist runs.
  const { checkVendor } = require('./check-vendor');
  const problems = checkVendor(vendor);
  if (problems.length) {
    throw new Error('fetched binaries failed verification: ' + problems.join('; '));
  }
  console.log('ALL BINARIES READY');
}

main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });

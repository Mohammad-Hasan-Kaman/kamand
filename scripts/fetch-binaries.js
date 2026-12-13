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
 *   vendor/psiphon_servers.dat (+ .stamp) - Psiphon's signed server
 *     list, bundled so the first Psiphon connection does not depend
 *     on downloading it (6.1.45). Unlike the engines it is not
 *     pinned: every fetch takes the newest list Psiphon publishes
 *     and verifies its signature before it lands in vendor/.
 * Run: node scripts/fetch-binaries.js
 *
 * Reproducibility (MAJOR-1, round 25): every engine is pinned to a
 * fixed upstream release tag in scripts/vendor-pins.json - never
 * the newest release, so the same source commit always fetches the
 * same engines. Every download is checksum-verified before it is
 * unpacked or copied into vendor/: Aether and yt-dlp against the
 * checksum file their own pinned release publishes, ffmpeg and
 * aria2 against the asset SHA-256 pinned in vendor-pins.json (they
 * publish no checksum file). A download that fails verification
 * never reaches vendor/. The fetch also writes
 * vendor/vendor-manifest.json recording each shipped engine's
 * version, source URL and SHA-256, so a built installer can be
 * traced back to the exact engines inside it; the manifest ships
 * inside the installer (vendor/ is an extraResource) and
 * scripts/check-vendor.js re-verifies it at build time.
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const zlib = require('zlib');

const PINS = JSON.parse(fs.readFileSync(path.join(__dirname, 'vendor-pins.json'), 'utf8'));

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

// Pinned release download URL - no "latest" anywhere in the fetch path.
function releaseDownloadUrl(repo, tag, asset) {
  return `https://github.com/${repo}/releases/download/${tag}/${asset}`;
}

// Parse a checksum file line for `filename`: accepts the common
// formats - "hash  filename", "hash *filename" (binary mode),
// a bare hash (single-file .sha256, e.g. Aether's), CRLF or LF.
// Returns the lowercase hex digest, or null when not found.
function parseChecksumFile(text, filename) {
  const lines = text.split(/\r?\n/);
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

function verifyFileSha256(file, expected, label) {
  const actual = sha256Of(file);
  if (actual !== expected.toLowerCase()) {
    throw new Error(`${label} checksum mismatch (expected ${expected.toLowerCase()}, got ${actual})`);
  }
  return actual;
}

function dl(url, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  // 6.2.5: never resume onto an existing file. With -C -, bumping a
  // pin resumed the new release onto the old binary in vendor/ and
  // produced a hybrid that failed its checksum both times.
  try { fs.rmSync(dest, { force: true }); } catch (_) { /* fresh dest */ }
  console.log('downloading', url);
  execFileSync('curl.exe', curlArgs(['--max-time', '900', '-C', '-', '-o', dest, url]), { stdio: 'inherit' });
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

// One manifest entry per shipped engine: version, source URL and the
// SHA-256 of each binary as it lands in vendor/.
function buildManifest(appVersion, fetchedAt, engines) {
  return {
    appVersion,
    generatedBy: 'scripts/fetch-binaries.js',
    fetchedAt,
    engines,
  };
}

function manifestEngine(name, pin, files) {
  return {
    name,
    repo: pin.repo,
    tag: pin.tag,
    asset: pin.asset,
    url: releaseDownloadUrl(pin.repo, pin.tag, pin.asset),
    files: files.map(({ rel, full }) => ({ path: rel.replace(/\\/g, '/'), sha256: sha256Of(full) })),
  };
}

async function main() {
  const vendor = path.join(__dirname, '..', 'vendor');
  const tmp = path.join(__dirname, '..', '.tmp-vendor');
  fs.mkdirSync(vendor, { recursive: true });
  fs.mkdirSync(tmp, { recursive: true });
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  const engines = [];

  // 1) Aether (pinned tag) - verified against the .sha256 file the
  //    pinned release itself publishes, before unzipping.
  //    Round 25: the Psiphon chain ships in the same zip -
  //    pt/psiphon-tunnel-core.exe is the Psiphon core Aether chains
  //    as the alternate egress, and LICENSES/ carries the upstream
  //    license texts. The lyrebird transport in pt/ is Tor-only and
  //    is NOT shipped.
  const aether = PINS.aether;
  const aetherUrl = releaseDownloadUrl(aether.repo, aether.tag, aether.asset);
  const az = path.join(tmp, 'aether.zip');
  dl(aetherUrl, az);
  const aetherSumsPath = path.join(tmp, 'aether.zip.sha256');
  dl(releaseDownloadUrl(aether.repo, aether.tag, aether.checksumAsset), aetherSumsPath);
  const aetherExpected = parseChecksumFile(fs.readFileSync(aetherSumsPath, 'utf8'), aether.asset);
  if (!aetherExpected) throw new Error(`${aether.checksumAsset} does not list ${aether.asset}`);
  verifyFileSha256(az, aetherExpected, 'aether.zip');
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
  engines.push(manifestEngine('aether', aether, [
    { rel: 'aether/aether.exe', full: path.join(aetherDir, 'aether.exe') },
    ...psiphonFiles.map((rel) => ({ rel: `aether/${rel}`, full: path.join(aetherDir, rel) })),
  ]));
  console.log('aether ok (sha256 verified, with Psiphon chain + LICENSES)');

  // 2) yt-dlp (pinned tag) - verified against the release's own SHA2-256SUMS
  //    (v5.0.4, team review): a download that is not the real
  //    binary never reaches vendor/.
  const ydl = PINS['yt-dlp'];
  const ydlUrl = releaseDownloadUrl(ydl.repo, ydl.tag, ydl.asset);
  const ydlDest = path.join(vendor, 'yt-dlp', 'yt-dlp.exe');
  dl(ydlUrl, ydlDest);
  const sumsPath = path.join(tmp, 'SHA2-256SUMS');
  dl(releaseDownloadUrl(ydl.repo, ydl.tag, ydl.checksumAsset), sumsPath);
  const sums = fs.readFileSync(sumsPath, 'utf8');
  const expected = parseChecksumFile(sums, ydl.asset);
  if (!expected) throw new Error('yt-dlp.exe not listed in SHA2-256SUMS');
  verifyFileSha256(ydlDest, expected, 'yt-dlp.exe');
  engines.push(manifestEngine('yt-dlp', ydl, [
    { rel: 'yt-dlp/yt-dlp.exe', full: ydlDest },
  ]));
  console.log('yt-dlp ok (sha256 verified)');

  // 3) ffmpeg essentials (pinned tag) - GyanD publishes no checksum
  //    file, so the release asset's SHA-256 pinned in vendor-pins.json
  //    is verified before unzipping.
  const ff = PINS.ffmpeg;
  const ffUrl = releaseDownloadUrl(ff.repo, ff.tag, ff.asset);
  const fz = path.join(tmp, 'ffmpeg.zip');
  dl(ffUrl, fz);
  verifyFileSha256(fz, ff.sha256, 'ffmpeg.zip');
  const ffDir = path.join(tmp, 'ffmpeg-x');
  unzip(fz, ffDir);
  const inner = fs.readdirSync(ffDir).find((d) => fs.statSync(path.join(ffDir, d)).isDirectory());
  fs.mkdirSync(path.join(vendor, 'ffmpeg'), { recursive: true });
  for (const exe of ['ffmpeg.exe', 'ffprobe.exe']) {
    fs.copyFileSync(path.join(ffDir, inner, 'bin', exe), path.join(vendor, 'ffmpeg', exe));
  }
  engines.push(manifestEngine('ffmpeg', ff, [
    { rel: 'ffmpeg/ffmpeg.exe', full: path.join(vendor, 'ffmpeg', 'ffmpeg.exe') },
    { rel: 'ffmpeg/ffprobe.exe', full: path.join(vendor, 'ffmpeg', 'ffprobe.exe') },
  ]));
  console.log('ffmpeg ok (sha256 verified)');

  // 4) aria2 (pinned tag, as before) - now also checksum-verified:
  //    aria2 publishes no checksum file, so the release asset's
  //    SHA-256 pinned in vendor-pins.json is verified before unzipping.
  const aria = PINS.aria2;
  const ariaUrl = releaseDownloadUrl(aria.repo, aria.tag, aria.asset);
  const ariaZip = path.join(tmp, 'aria2.zip');
  dl(ariaUrl, ariaZip);
  verifyFileSha256(ariaZip, aria.sha256, 'aria2.zip');
  const ariaDir = path.join(tmp, 'aria2-x');
  unzip(ariaZip, ariaDir);
  const ariaInner = fs.readdirSync(ariaDir).find((d) => fs.statSync(path.join(ariaDir, d)).isDirectory());
  fs.mkdirSync(path.join(vendor, 'aria2'), { recursive: true });
  fs.copyFileSync(path.join(ariaDir, ariaInner, 'aria2c.exe'), path.join(vendor, 'aria2', 'aria2c.exe'));
  engines.push(manifestEngine('aria2', aria, [
    { rel: 'aria2/aria2c.exe', full: path.join(vendor, 'aria2', 'aria2c.exe') },
  ]));
  console.log('aria2 ok (sha256 verified)');

  // 5) Psiphon server list (6.1.45) - the newest signed list from
  //    Psiphon's official URL, verified (signature + entry floor)
  //    before it lands in vendor/, with its publication time
  //    (Last-Modified) written to the stamp beside it.
  const psiphonServers = require('../src/psiphon-servers');
  const listTmp = path.join(tmp, 'psiphon_servers.dat');
  const headersTmp = path.join(tmp, 'psiphon_servers.headers');
  console.log('downloading', psiphonServers.LIST_URL);
  execFileSync('curl.exe', curlArgs(['--max-time', '180', '-D', headersTmp, '-o', listTmp, psiphonServers.LIST_URL]), { stdio: 'inherit' });
  const verifiedList = psiphonServers.verify(fs.readFileSync(listTmp));
  const headers = fs.readFileSync(headersTmp, 'utf8');
  const lm = /^last-modified:\s*(.+)$/im.exec(headers);
  const publishedMs = lm ? Date.parse(lm[1]) : NaN;
  if (!Number.isFinite(publishedMs)) throw new Error('psiphon server list: no Last-Modified header');
  const listDest = path.join(vendor, psiphonServers.LIST_FILE);
  const stampDest = path.join(vendor, psiphonServers.STAMP_FILE);
  fs.copyFileSync(listTmp, listDest);
  fs.writeFileSync(stampDest, String(Math.floor(publishedMs / 1000)) + '\n');
  engines.push({
    name: 'psiphon_servers',
    repo: 'Psiphon-Inc/psiphon-tunnel-core',
    tag: new Date(publishedMs).toISOString().slice(0, 10),
    asset: 'server_list_compressed',
    url: psiphonServers.LIST_URL,
    files: [
      { path: psiphonServers.LIST_FILE, sha256: sha256Of(listDest) },
      { path: psiphonServers.STAMP_FILE, sha256: sha256Of(stampDest) },
    ],
  });
  console.log(`psiphon_servers ok (signature verified, ${verifiedList.count} entries, published ${new Date(publishedMs).toISOString()})`);

  fs.rmSync(tmp, { recursive: true, force: true });

  // Record exactly which engines went into this vendor/ - the
  // manifest ships inside the installer with them.
  const manifest = buildManifest(pkg.version, new Date().toISOString(), engines);
  fs.writeFileSync(path.join(vendor, 'vendor-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  console.log('vendor-manifest.json written');

  // Final sanity (v5.0.4): every binary present, plausibly sized
  // and a real Windows executable - the same guard predist runs.
  const { checkVendor } = require('./check-vendor');
  const problems = checkVendor(vendor);
  if (problems.length) {
    throw new Error('fetched binaries failed verification: ' + problems.join('; '));
  }
  console.log('ALL BINARIES READY');
}

if (require.main === module) {
  main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });
}

module.exports = { PINS, releaseDownloadUrl, parseChecksumFile, verifyFileSha256, sha256Of, buildManifest, manifestEngine };

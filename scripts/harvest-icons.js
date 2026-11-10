'use strict';
/**
 * Packaging-time site-icon harvest (v4.3).
 *
 * Collects a real icon for every site in the app's directory
 * (providers.cleanSiteList over yt-dlp's extractor names) and
 * bundles the winners under renderer/assets/site-icons/, keyed by
 * domain, with a manifest.json the renderer reads at startup. The
 * renderer's icon chain becomes bundled -> live -> letter.
 *
 * Run it on the owner's PC during packaging, where the network
 * (and the system proxy) works:
 *   npx electron scripts/harvest-icons.js --from-ytdlp vendor/yt-dlp/yt-dlp.exe
 * Electron mode is the production path: net.fetch rides the
 * default session (system proxy honoured, like a browser) and
 * nativeImage measures + downscales oversize icons to <=64px PNG.
 * Plain Node mode (`node scripts/harvest-icons.js --sites names.txt`)
 * works for dry runs: direct fetch only, no downscale, stricter
 * size acceptance.
 *
 * Per domain, candidates are tried in src/siteicons.js order
 * (own files -> Google sz=128 -> DuckDuckGo). A winner must sniff
 * as a real image, clear the byte floor, and not be a tiny
 * placeholder. After the pass, a sweep drops any "winner" whose
 * bytes are identical across >=3 hosts from the same source -
 * that is a favicon service's generic globe, not an icon - and
 * those hosts retry their remaining candidates before falling
 * back to the letter mark.
 *
 * --proxy <rules> (Electron mode) routes all fetching through one
 * exit - e.g. the app's own tunnel, for a resume pass over the
 * domains the first exit could not reach.
 *
 * Outputs in --out (default renderer/assets/site-icons):
 *   <domain>.<ext>     one file per winning icon
 *   manifest.json      { version, generatedAt, icons: {domain: file} }
 *   harvest-report.json  counts + the fallback domain list
 * Re-runs resume: domains already in the manifest with their file
 * present are skipped unless --force is given.
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const SI = require('../src/siteicons');
const providers = require('../src/providers');

const IS_ELECTRON = !!process.versions.electron;
const DOWNSCALE_OVER = 12 * 1024;   // bytes: bigger winners get shrunk (Electron mode)
const ACCEPT_MAX = 48 * 1024;       // bytes: hard ceiling for an undecodable winner
const SVG_MAX = 32 * 1024;          // SVG cannot be rasterised here; keep small ones only
const FETCH_TIMEOUT_MS = 9000;

function parseArgs(argv) {
  const out = {
    outDir: path.join(__dirname, '..', 'renderer', 'assets', 'site-icons'),
    sitesFile: '', ytdlp: '', limit: 0, only: null, concurrency: 10, force: false,
    proxy: '',
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--out') out.outDir = path.resolve(argv[++i]);
    else if (a === '--sites') out.sitesFile = path.resolve(argv[++i]);
    else if (a === '--from-ytdlp') out.ytdlp = path.resolve(argv[++i]);
    else if (a === '--limit') out.limit = Number(argv[++i]) || 0;
    else if (a === '--only') out.only = String(argv[++i]).split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--concurrency') out.concurrency = Math.max(1, Number(argv[++i]) || 10);
    else if (a === '--force') out.force = true;
    else if (a === '--proxy') out.proxy = String(argv[++i] || '');
  }
  return out;
}

function siteNames(args) {
  let raw = [];
  if (args.sitesFile) {
    raw = fs.readFileSync(args.sitesFile, 'utf8').split(/\r?\n/);
  } else if (args.ytdlp) {
    const text = execFileSync(args.ytdlp, ['--list-extractors'], {
      encoding: 'utf8', timeout: 120000, maxBuffer: 16 * 1024 * 1024,
    });
    raw = text.split(/\r?\n/);
  } else {
    throw new Error('give --sites <file> or --from-ytdlp <binary>');
  }
  return providers.cleanSiteList(raw.map((s) => s.trim()).filter(Boolean));
}

/* ------------------------------------------------------------ fetch */

let electronNet = null;
let electronImage = null;
let fetchSession = null;
if (IS_ELECTRON) {
  const el = require('electron'); // eslint-disable-line global-require
  electronNet = el.net;
  electronImage = el.nativeImage;
}

async function fetchBuf(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const opts = {
      method: 'GET',
      redirect: 'follow',
      signal: ctrl.signal,
      headers: { 'accept': 'image/*,*/*;q=0.5' },
    };
    const res = fetchSession ? await fetchSession.fetch(url, opts)
      : electronNet ? await electronNet.fetch(url, opts)
        : await fetch(url, opts);
    if (!res || !res.ok) return null;
    const declared = Number(res.headers.get('content-length') || 0);
    if (declared && declared > SI.MAX_RAW_BYTES) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length || buf.length > SI.MAX_RAW_BYTES) return null;
    return buf;
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Electron-only finishing: measure with nativeImage when the
 * static parser cannot (jpeg/webp), and shrink an oversize
 * winner to a <=64px PNG. Returns { buf, ext, downscaled } or
 * null when the image is unusable.
 */
function finishElectron(buf, sniff) {
  let out = { buf, ext: sniff.ext, downscaled: false };
  const img = electronImage.createFromBuffer(buf);
  if (img.isEmpty()) {
    // ICO under some codecs, or a sniff false positive: keep the
    // original only when it is small enough to ship as-is.
    if (sniff.type === 'ico' && buf.length <= ACCEPT_MAX) return out;
    return null;
  }
  const size = img.getSize();
  if (size.width < 8 || size.height < 8) return null;
  if (buf.length > DOWNSCALE_OVER && sniff.type !== 'gif' && sniff.type !== 'svg') {
    const scaled = size.width >= size.height
      ? img.resize({ width: 64, quality: 'best' })
      : img.resize({ height: 64, quality: 'best' });
    out = { buf: scaled.toPNG(), ext: 'png', downscaled: true };
  }
  return out;
}

/** Try one domain's candidates in order; skip hashes in `banned`. */
async function harvestDomain(domain, banned) {
  for (const cand of SI.candidateUrls(domain)) {
    const buf = await fetchBuf(cand.url);
    if (!buf) continue;
    const plausible = SI.plausibleIcon(buf);
    if (!plausible) continue;
    const hash = SI.sha256Hex(buf);
    if (banned && banned.has(hash)) continue;
    if (plausible.type === 'svg' && buf.length > SVG_MAX) continue;
    if (IS_ELECTRON) {
      const fin = finishElectron(buf, plausible);
      if (!fin) continue;
      if (fin.buf.length > ACCEPT_MAX && !fin.downscaled) continue;
      return { domain, source: cand.source, hash, ...fin };
    }
    if (buf.length > ACCEPT_MAX) continue;
    return { domain, source: cand.source, hash, buf, ext: plausible.ext, downscaled: false };
  }
  return null;
}

/* -------------------------------------------------------------- main */

async function main() {
  const args = parseArgs(process.argv.slice(2));
  // --proxy routes the whole harvest through one exit (Electron
  // mode): the packaging PC's first harvest pass rides the system
  // proxy, and a resume pass can ride the app's own tunnel for the
  // domains the first exit could not reach - the manifest makes
  // the second pass fetch only what is still missing.
  if (IS_ELECTRON && args.proxy) {
    const { session } = require('electron'); // eslint-disable-line global-require
    fetchSession = session.fromPartition('kaman-harvest');
    await fetchSession.setProxy({ proxyRules: args.proxy });
    console.log(`harvest: fetching through proxy ${args.proxy}`);
  }
  const names = siteNames(args);
  // Several extractor names can share one domain; the manifest is
  // keyed by domain, which is also what the renderer looks up.
  const domains = [...new Set(names.map((n) => SI.siteDomain(n)))].sort();
  const targets = (args.only ? domains.filter((d) => args.only.includes(d)) : domains)
    .slice(0, args.limit || undefined);
  fs.mkdirSync(args.outDir, { recursive: true });
  const manifestPath = path.join(args.outDir, 'manifest.json');
  let manifest = { version: 1, generatedAt: '', icons: {} };
  if (!args.force && fs.existsSync(manifestPath)) {
    try { manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); } catch (_) { /* fresh */ }
    if (!manifest.icons) manifest.icons = {};
  }

  const todo = targets.filter((d) => {
    const f = manifest.icons[d];
    return !(f && fs.existsSync(path.join(args.outDir, f)));
  });
  const resumed = targets.length - todo.length;
  console.log(`harvest: ${names.length} sites, ${domains.length} domains, `
    + `${todo.length} to fetch (${resumed} resumed), mode=${IS_ELECTRON ? 'electron' : 'node'}`);

  const wins = [];
  let cursor = 0;
  async function worker() {
    while (cursor < todo.length) {
      const domain = todo[cursor++];
      const win = await harvestDomain(domain, null);
      if (win) wins.push(win);
    }
  }
  await Promise.all(Array.from({ length: Math.min(args.concurrency, todo.length || 1) }, worker));

  // Placeholder sweep: identical bytes winning for many hosts from
  // one source are a service's generic globe, not real icons.
  const banned = SI.placeholderHashes(wins);
  if (banned.size) {
    const victims = wins.filter((w) => banned.has(w.hash));
    console.log(`harvest: placeholder sweep drops ${victims.length} generic wins; retrying their other candidates`);
    for (let i = wins.length - 1; i >= 0; i--) {
      if (banned.has(wins[i].hash)) wins.splice(i, 1);
    }
    let vCursor = 0;
    async function vWorker() {
      while (vCursor < victims.length) {
        const v = victims[vCursor++];
        const win = await harvestDomain(v.domain, banned);
        if (win) wins.push(win);
      }
    }
    await Promise.all(Array.from({ length: Math.min(args.concurrency, victims.length || 1) }, vWorker));
  }

  const bySource = { own: 0, google: 0, ddg: 0 };
  let totalBytes = 0;
  let downscaled = 0;
  for (const win of wins) {
    const file = SI.iconFileName(win.domain, win.ext);
    fs.writeFileSync(path.join(args.outDir, file), win.buf);
    manifest.icons[win.domain] = file;
    bySource[win.source] = (bySource[win.source] || 0) + 1;
    totalBytes += win.buf.length;
    if (win.downscaled) downscaled++;
  }
  manifest.generatedAt = new Date().toISOString();
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 1));

  const covered = targets.filter((d) => manifest.icons[d]);
  const fallback = targets.filter((d) => !manifest.icons[d]);
  const report = {
    generatedAt: manifest.generatedAt,
    mode: IS_ELECTRON ? 'electron' : 'node',
    sites: names.length,
    domains: targets.length,
    withIcon: covered.length,
    fallbackCount: fallback.length,
    fallbackDomains: fallback,
    bySource,
    newBytes: totalBytes,
    downscaled,
  };
  fs.writeFileSync(path.join(args.outDir, 'harvest-report.json'), JSON.stringify(report, null, 1));
  console.log(`harvest: ${covered.length}/${targets.length} domains have a real icon; `
    + `${fallback.length} fall back to letters; ${(totalBytes / 1024).toFixed(0)} KB new, ${downscaled} downscaled`);
}

if (IS_ELECTRON) {
  const { app } = require('electron'); // eslint-disable-line global-require
  app.whenReady().then(async () => {
    try { await main(); } catch (e) { console.error('harvest failed:', e && e.message); process.exitCode = 1; }
    app.quit();
  });
} else {
  main().catch((e) => { console.error('harvest failed:', e && e.message); process.exit(1); });
}

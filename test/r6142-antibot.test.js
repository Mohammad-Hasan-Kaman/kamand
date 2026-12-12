'use strict';
/**
 * 6.1.42 (round 29): Bandcamp impersonation, per-site Psiphon
 * routing (Mixcloud/Streamable/Audius) and the direct-image
 * misclassification fix (valid-xhtml10.png stuck-retry loop).
 *
 * Evidence (probed live 2026-12-11, r6140-antibot):
 * - Bandcamp: tunnel + --impersonate firefox downloaded a real
 *   FLAC (62,844,110 bytes); chrome/safari impersonation still
 *   hit the client challenge.
 * - Mixcloud 19.90 MB, Streamable 3.80 MB, Audius 5.15 MB all
 *   downloaded through the Psiphon chain (Romania exit
 *   109.163.228.74); the WARP-IR exit 104.28.246.163 answered
 *   403 under every impersonation - an IP block, not a TLS
 *   fingerprint.
 * - valid-xhtml10.png: the file landed complete (1,842 bytes)
 *   but the job retried for ever (attempt 16). yt-dlp returns a
 *   direct file URL as a single-format result with NO formats
 *   array, so _videoShape called it video; the run's .png
 *   progress counted as thumbnail activity (mediaDownloaded
 *   stayed false, so the E2 marker never engaged) and the
 *   ffprobe verification of a PNG as video failed - then the
 *   next attempt found the complete file, failed verification
 *   again and DELETED it. Download -> fail -> delete -> repeat.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  YtdlpService, isEgressRejection, impersonationForUrl,
  isDirectImageUrl, isAudiusUrl, socketTimeoutForUrl,
} = require('../src/yt');
const { refusesNormalEgress } = require('../src/routes');
const TunnelManager = require('../src/tunnel');

const BANDCAMP = 'https://desertraven.bandcamp.com/track/promise-of-the-father-original-mix-remaster-free-download';
const MIXCLOUD = 'https://www.mixcloud.com/djtotaleclipse/12_02_2026-total-eclipse-ctrl-alt-d-stroy-shade45-rumble-mix/';
const STREAMABLE = 'https://streamable.com/qc4p4';
const AUDIUS = 'https://audius.co/hyghlofimusic/hygh-lofi-music-your-love-9-pm-450082';
const PNG = 'https://www.w3.org/Icons/valid-xhtml10.png';
const YOUTUBE = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
const TIKTOK = 'https://www.tiktok.com/@someone/video/1234567890123456789';
const E403 = 'ERROR: HTTP Error 403: Forbidden';

// --- item 2: refusesNormalEgress ---------------------------------------------
test('psiphon: the three probed hosts (and their subdomains) need Psiphon', () => {
  for (const u of [MIXCLOUD, 'https://mixcloud.com/x/y', 'https://sub.mixcloud.com/x',
    STREAMABLE, 'https://www.streamable.com/abc',
    AUDIUS, 'https://www.audius.co/x/y', 'https://discover.audius.co/x']) {
    assert.equal(refusesNormalEgress(u), true, u + ' should refuse the normal egress');
  }
});

test('psiphon: nothing else needs Psiphon', () => {
  for (const u of [YOUTUBE, TIKTOK, BANDCAMP, PNG,
    'https://mixcloud.org/x', 'https://notmixcloud.com/x', 'not a url', '']) {
    assert.equal(refusesNormalEgress(u), false, u + ' should not refuse the normal egress');
  }
});

// --- item 2: a bare 403 on those hosts is an egress refusal -----------
test('egress: bare 403 on Mixcloud/Streamable/Audius is a refusal', () => {
  for (const u of [MIXCLOUD, STREAMABLE, AUDIUS]) {
    assert.equal(isEgressRejection(E403, u), true, u);
  }
});

test('egress: bare 403 elsewhere is still NOT a refusal (round 17, 1d stands)', () => {
  for (const u of [YOUTUBE, TIKTOK, BANDCAMP, PNG, 'https://example.com/x']) {
    assert.equal(isEgressRejection(E403, u), false, u);
  }
  // The old rules are untouched: 451 anywhere, Reddit 403.
  assert.equal(isEgressRejection('ERROR: HTTP Error 451: Unavailable', TIKTOK), true);
  assert.equal(isEgressRejection(E403, 'https://www.reddit.com/r/videos/comments/abc/title/'), true);
});

// --- item 1: Bandcamp impersonation ------------------------------------
test('impersonate: Bandcamp (and subdomains) impersonate firefox', () => {
  assert.equal(impersonationForUrl(BANDCAMP), 'firefox');
  assert.equal(impersonationForUrl('https://www.bandcamp.com/x'), 'firefox');
  assert.equal(impersonationForUrl('https://sub.desertraven.bandcamp.com/x'), 'firefox');
});

test('impersonate: no other host impersonates', () => {
  for (const u of [YOUTUBE, MIXCLOUD, STREAMABLE, AUDIUS, PNG, 'not a url', '']) {
    assert.equal(impersonationForUrl(u), '', u);
  }
});

test('impersonate: the flag reaches every yt-dlp call site', () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: '' });
  const common = svc._commonArgs('', ['--dump-single-json', BANDCAMP], {}, BANDCAMP);
  assert.deepEqual(common.slice(common.indexOf('--impersonate'), common.indexOf('--impersonate') + 2),
    ['--impersonate', 'firefox']);
  // Without a URL (search) there is no flag.
  assert.ok(!svc._commonArgs('', ['--dump-json'], {}).includes('--impersonate'));
  const dl = svc._downloadArgs(
    { kind: 'audio', url: BANDCAMP, outDir: 'C:\\x', formatId: 'best' },
    '', false, '', null, false, false, false, false, 0, false);
  assert.ok(dl.includes('--impersonate') && dl[dl.indexOf('--impersonate') + 1] === 'firefox');
  const dlYt = svc._downloadArgs(
    { kind: 'video', url: YOUTUBE, outDir: 'C:\\x', formatId: 'best' },
    '', false, '', null, false, false, false, false, 0, false);
  assert.ok(!dlYt.includes('--impersonate'));
});

// --- item 2: Audius audio format ---------------------------------------
test('audius: audio jobs use the default format, not bestaudio', () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: '' });
  const dl = svc._downloadArgs(
    { kind: 'audio', url: AUDIUS, outDir: 'C:\\x', formatId: 'audio' },
    '', false, '', null, false, false, false, false, 0, false);
  assert.ok(dl.includes('-f') && dl[dl.indexOf('-f') + 1] === 'best',
    'Audius selector must be plain best, got: ' + dl.join(' '));
  assert.ok(!dl.join(' ').includes('bestaudio'));
  assert.equal(isAudiusUrl(AUDIUS), true);
  assert.equal(isAudiusUrl('https://www.audius.co/x'), true);
  assert.equal(isAudiusUrl(MIXCLOUD), false);
  const dlOther = svc._downloadArgs(
    { kind: 'audio', url: 'https://soundcloud.com/x/y', outDir: 'C:\\x', formatId: 'audio' },
    '', false, '', null, false, false, false, false, 0, false);
  assert.equal(dlOther[dlOther.indexOf('-f') + 1], 'bestaudio[ext=m4a]/bestaudio/best');
});

// --- item 3: direct-image classification -------------------------------
test('image: isDirectImageUrl matches direct image files only', () => {
  assert.equal(isDirectImageUrl(PNG), true);
  assert.equal(isDirectImageUrl('https://example.com/a.jpg?x=1'), true);
  assert.equal(isDirectImageUrl('https://example.com/a.webp#frag'), true);
  assert.equal(isDirectImageUrl('https://example.com/a.mp4'), false);
  assert.equal(isDirectImageUrl(YOUTUBE), false);
  assert.equal(isDirectImageUrl('https://example.com/png'), false);
  assert.equal(isDirectImageUrl(''), false);
});

test('image: a single-format PNG result shapes as image, not video', () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: '' });
  const raw = {
    id: 'valid-xhtml10', title: 'valid-xhtml10', ext: 'png', format_id: '0',
    url: PNG, webpage_url: PNG, original_url: PNG, video_ext: 'png',
    audio_ext: 'none', _type: 'video', upload_date: '20251001',
  };
  const shape = svc._videoShape(raw, PNG);
  assert.equal(shape.type, 'image');
  assert.equal(shape.image.ext, 'png');
  assert.equal(shape.image.formatId, '0');
  assert.equal(shape.id, 'valid-xhtml10');
});

test('image: the download ladder gate admits an egress refusal', () => {
  // The gate is `if (wall || egressRej)` in the close handler:
  // a bare 403 on an egress-refusing host must reach the route ladder
  // (its Psiphon arm) even though it is not retryable.
  const fs = require('node:fs');
  const path = require('node:path');
  const ytSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'yt.js'), 'utf8');
  assert.ok(/if \(wall \|\| egressRej\) \{/.test(ytSrc), 'ladder gate does not admit egressRej');
  assert.ok(/if \(routes\.refusesNormalEgress\(url\)\) return true;/.test(ytSrc),
    'isEgressRejection does not consult refusesNormalEgress');
});

// --- round 29 follow-up: Bandcamp socket timeout ----------------------
test('bandcamp: dead format fetches fail fast (5 s socket timeout)', () => {
  assert.equal(socketTimeoutForUrl(BANDCAMP, 15), 5);
  assert.equal(socketTimeoutForUrl('https://www.bandcamp.com/x', 15), 5);
  assert.equal(socketTimeoutForUrl(YOUTUBE, 15), 15);
  assert.equal(socketTimeoutForUrl(MIXCLOUD, 20), 20);
  const svc = new YtdlpService('/nonexistent-vendor-dir', { jsRuntime: '' });
  const common = svc._commonArgs('', ['--dump-single-json', BANDCAMP], {}, BANDCAMP);
  assert.equal(common[common.indexOf('--socket-timeout') + 1], '5');
  const commonYt = svc._commonArgs('', ['--dump-single-json', YOUTUBE], {}, YOUTUBE);
  assert.equal(commonYt[commonYt.indexOf('--socket-timeout') + 1], '15');
  const dl = svc._downloadArgs(
    { kind: 'video', url: BANDCAMP, outDir: 'C:\\x', formatId: 'best' },
    '', false, '', null, false, false, false, false, 0, false);
  assert.equal(dl[dl.indexOf('--socket-timeout') + 1], '5');
  const dlYt = svc._downloadArgs(
    { kind: 'video', url: YOUTUBE, outDir: 'C:\\x', formatId: 'best' },
    '', false, '', null, false, false, false, false, 0, false);
  assert.equal(dlYt[dlYt.indexOf('--socket-timeout') + 1], '20');
});

// --- round 29 follow-up: Psiphon liveness -----------------------------
test('psiphon: a healthy cached chain is reused without respawning', async () => {
  const tm = new TunnelManager('/nonexistent-vendor');
  tm._psiphonReady = true;
  tm.psiphonPort = 1820;
  tm.psiphonProc = { exitCode: null, pid: 999999 };
  tm.verifyProxy = async () => true;
  tm._ensurePsiphonRun = async () => { throw new Error('must not respawn'); };
  assert.equal(await tm.ensurePsiphon(), 'socks5h://127.0.0.1:1820');
});

test('psiphon: a dead cached chain is killed and respawned fresh', async () => {
  const tm = new TunnelManager('/nonexistent-vendor');
  tm._psiphonReady = true;
  tm.psiphonPort = 1820;
  tm.psiphonProc = { exitCode: null, pid: 999999 };
  tm.verifyProxy = async () => false;
  let killed = false;
  tm._killPsiphonProc = () => { killed = true; tm._psiphonReady = false; tm.psiphonPort = 0; tm.psiphonProc = null; };
  tm._ensurePsiphonRun = async () => 'socks5h://127.0.0.1:1999';
  assert.equal(await tm.ensurePsiphon(), 'socks5h://127.0.0.1:1999');
  assert.equal(killed, true, 'stale chain was not killed');
});

test('psiphon: a WARP rebuild leaves the chain alone', async () => {
  const tm = new TunnelManager('/nonexistent-vendor');
  tm._psiphonReady = true;
  tm.psiphonPort = 1820;
  tm.psiphonProc = { exitCode: null, pid: 424242 };
  let killedPsiphon = 0, killedWarp = 0, ensured = 0;
  tm._killPsiphonProc = () => { killedPsiphon++; };
  tm._killProc = () => { killedWarp++; tm.proc = null; };
  tm.ensure = async () => { ensured++; };
  tm.emitStatus = () => {};
  await tm.rebuild();
  assert.equal(killedPsiphon, 0);
  assert.equal(killedWarp, 1);
  assert.equal(ensured, 1);
  assert.equal(tm.psiphonPort, 1820);
  assert.equal(tm._psiphonReady, true);
});

test('psiphon: stop() still takes the chain down', () => {
  const tm = new TunnelManager('/nonexistent-vendor');
  tm.psiphonProc = { exitCode: null, pid: 424242 };
  let killedPsiphon = 0;
  tm._killPsiphonProc = () => { killedPsiphon++; };
  tm._killProc = () => {};
  tm.emitStatus = () => {};
  tm.stop();
  assert.equal(killedPsiphon, 1);
});

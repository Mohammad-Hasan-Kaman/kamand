'use strict';
/**
 * Unit tests for the v4.1 additions in src/yt.js: YouTube bot-wall
 * signature matching, the player-client rotation gate and attempt
 * sequencing (fake runner - no binary is spawned), format-size
 * estimation, and the rotation args in download arg building.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
  YtdlpService, PLAYER_CLIENTS, isBotWall, rotationClients, estimateFormatSize,
} = require('../src/yt');

const svc = new YtdlpService('/nonexistent-vendor-dir');
const YT = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';

test('isBotWall: the signatures yt-dlp emits for the bot wall', () => {
  assert.equal(isBotWall('ERROR: [youtube] x: Sign in to confirm you\u2019re not a bot'), true);
  assert.equal(isBotWall('ERROR: Sign in to confirm your age'), true); // the spec's first signature is the phrase itself
  assert.equal(isBotWall('Please sign in to confirm that you are not a bot'), true);
  assert.equal(isBotWall('HTTP Error 403: Forbidden - this looks like bot traffic, sign in'), true);
  assert.equal(isBotWall('HTTP Error 403: Forbidden'), false); // bare 403 is not enough
  assert.equal(isBotWall('ERROR: Video unavailable'), false);
  assert.equal(isBotWall(''), false);
  assert.equal(isBotWall(null), false);
});

test('rotationClients: youtube only, never with cookies or a pinned client', () => {
  assert.deepEqual(rotationClients(YT, null), PLAYER_CLIENTS);
  assert.deepEqual(rotationClients('https://youtu.be/dQw4w9WgXcQ', {}), PLAYER_CLIENTS);
  assert.deepEqual(rotationClients(YT, { cookiesFile: 'C:/cookies.txt' }), []);
  assert.deepEqual(rotationClients(YT, { cookiesBrowser: 'chrome' }), []);
  assert.deepEqual(rotationClients(YT, { playerClient: 'android' }), []);
  assert.deepEqual(rotationClients('https://www.tiktok.com/@x/video/1', null), []);
  assert.deepEqual(rotationClients('https://vimeo.com/123', null), []);
});

test('rotation sequencing: bot-wall failures cycle tv -> ios -> web_safari, then give up', async () => {
  const seen = [];
  const attempt = async (client) => {
    seen.push(client);
    throw new Error('Sign in to confirm you\u2019re not a bot');
  };
  await assert.rejects(() => svc._runWithRotation(PLAYER_CLIENTS, attempt), /not a bot/);
  assert.deepEqual(seen, [null, 'tv', 'ios', 'web_safari']);
});

test('rotation sequencing: a later client can succeed; the result is returned', async () => {
  const seen = [];
  const attempt = async (client) => {
    seen.push(client);
    if (client === 'ios') return { ok: true };
    throw new Error('ERROR: not a bot check failed');
  };
  const out = await svc._runWithRotation(PLAYER_CLIENTS, attempt);
  assert.deepEqual(out, { ok: true });
  // The race starts every client at once, so every client runs;
  // the winner is the one that returns first.
  assert.equal(seen.length, 4);
  assert.ok(seen.includes('ios'), 'the winning client ran');
});

test('rotation sequencing: a non-bot error aborts immediately', async () => {
  const attempt = async (client) => {
    // "Private video" is definitive: since v6.1.3 "Video
    // unavailable" is a soft wall on YouTube (runs E/F), so it no
    // longer serves as the abort-immediately example.
    if (client === null) throw new Error('ERROR: [youtube] x: Private video');
    await new Promise((r) => setTimeout(r, 1000));
    return { ok: true };
  };
  const t0 = Date.now();
  await assert.rejects(() => svc._runWithRotation(PLAYER_CLIENTS, attempt), /Private video/);
  // The race starts every client at once, so "aborts immediately"
  // is a timing claim now, not a count of started attempts: the
  // slow attempts must not be waited on.
  assert.ok(Date.now() - t0 < 500, 'the race must not wait for the slow attempts');
});

test('rotation sequencing: no clients -> a single default attempt', async () => {
  const seen = [];
  const attempt = async (client) => { seen.push(client); return 42; };
  assert.equal(await svc._runWithRotation([], attempt), 42);
  assert.deepEqual(seen, [null]);
});

test('rotation budget: attempts get the remaining budget as their timeout, capped at 90 s', async () => {
  const timeouts = [];
  const attempt = async (client, timeout) => {
    timeouts.push(timeout);
    throw new Error('Sign in to confirm you\u2019re not a bot');
  };
  await assert.rejects(() => svc._runWithRotation(PLAYER_CLIENTS, attempt, 150000), /not a bot/);
  assert.equal(timeouts.length, 4); // instant failures: the full sequence still runs
  assert.ok(timeouts.every((t) => t === 90000)); // every attempt is capped at 90 s of the 150 s budget
});

test('rotation budget: the budget caps each attempt timeout, not the attempt count', async () => {
  // The race starts every client at once, so the budget no longer
  // gates which attempts start (the old sequential ladder did);
  // it bounds the race's wall-clock by capping each attempt's
  // timeout, and each attempt's own timeout enforces it.
  const timeouts = [];
  const attempt = async (client, timeout) => {
    timeouts.push(timeout);
    throw new Error('Sign in to confirm you\u2019re not a bot');
  };
  await assert.rejects(() => svc._runWithRotation(PLAYER_CLIENTS, attempt, 100), /not a bot/);
  assert.equal(timeouts.length, 4);
  assert.ok(timeouts.every((t) => t === 100));
});

test('rotation budget: a timeout after a bot wall surfaces the bot wall, not the timeout', async () => {
  let n = 0;
  const attempt = async () => {
    n += 1;
    if (n === 1) throw new Error('Sign in to confirm you\u2019re not a bot');
    await new Promise((r) => setTimeout(r, 80));
    throw new Error('Command failed: yt-dlp.exe (killed after timeout)');
  };
  await assert.rejects(() => svc._runWithRotation(PLAYER_CLIENTS, attempt, 50), /not a bot/);
});

test('rotation budget: a definitive non-bot error still aborts inside the budget', async () => {
  const attempt = async (client) => {
    // "Private video" is definitive: since v6.1.3 "Video
    // unavailable" is a soft wall on YouTube (runs E/F), so it no
    // longer serves as the abort-immediately example.
    if (client === 'tv') throw new Error('ERROR: [youtube] x: Private video');
    if (client === null) throw new Error('Sign in to confirm you\u2019re not a bot');
    await new Promise((r) => setTimeout(r, 1000));
    return { ok: true };
  };
  const t0 = Date.now();
  await assert.rejects(() => svc._runWithRotation(PLAYER_CLIENTS, attempt, 150000), /Private video/);
  assert.ok(Date.now() - t0 < 500, 'the race must not wait for the slow attempts');
});

test('estimateFormatSize: filesize, then approx, then tbr x duration estimate', () => {
  assert.deepEqual(estimateFormatSize({ filesize: 5000, filesize_approx: 6000, tbr: 100 }, 60),
    { size: 5000, estimated: false });
  assert.deepEqual(estimateFormatSize({ filesize_approx: 6000, tbr: 100 }, 60),
    { size: 6000, estimated: false });
  // 800 kbit/s over 60 s = 800*1000/8*60 = 6,000,000 bytes, estimated
  assert.deepEqual(estimateFormatSize({ tbr: 800 }, 60), { size: 6000000, estimated: true });
  assert.deepEqual(estimateFormatSize({ tbr: 800 }, 0), { size: 0, estimated: false });
  assert.deepEqual(estimateFormatSize({}, 60), { size: 0, estimated: false });
  assert.deepEqual(estimateFormatSize(null, 60), { size: 0, estimated: false });
});

test('video shape: a tbr-only format now carries an estimated size', () => {
  const shape = svc._videoShape({
    id: 'x', duration: 100,
    formats: [
      { format_id: 'v720', vcodec: 'avc1', acodec: 'none', height: 720, tbr: 1600, video_ext: 'mp4' },
      { format_id: 'a', vcodec: 'none', acodec: 'mp4a', abr: 128 },
    ],
    subtitles: {},
  }, YT);
  assert.equal(shape.qualities.length, 1);
  assert.equal(shape.qualities[0].size, Math.round(1600 * 1000 / 8 * 100));
  assert.equal(shape.qualities[0].sizeEstimated, true);
});

test('download args: a rotation client lands as extractor args', () => {
  const job = { kind: 'video', url: YT, formatId: 'best', subsMode: 'separate', thumbMode: 'separate', outDir: '/tmp/dl' };
  const plain = svc._downloadArgs(job, '', false, null);
  assert.ok(!plain.includes('--extractor-args'));
  const rotated = svc._downloadArgs(job, '', false, null, 'ios');
  const i = rotated.indexOf('--extractor-args');
  assert.ok(i > 0);
  assert.equal(rotated[i + 1], 'youtube:player_client=ios');
});

test('unique landing name: an existing complete file gains a suffix, a resume does not', () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-land-'));
  const svc2 = new YtdlpService('/nonexistent-vendor-dir');
  // Nothing there: the wanted name lands as-is (and is claimed).
  assert.equal(svc2._uniqueLandingName(dir, 'a.mp4'), 'a.mp4');
  // Claimed by the live job above: a second job cannot take it.
  assert.equal(svc2._uniqueLandingName(dir, 'a.mp4'), 'a (2).mp4');
  // A complete file on disk with no partial: suffix.
  fs.writeFileSync(path.join(dir, 'b.mp4'), 'x');
  assert.equal(svc2._uniqueLandingName(dir, 'b.mp4'), 'b (2).mp4');
  // A complete file PLUS its own .part is a resume in progress:
  // the name stays so the partial is picked up, not orphaned.
  fs.writeFileSync(path.join(dir, 'c.mp4'), 'x');
  fs.writeFileSync(path.join(dir, 'c.mp4.part'), 'y');
  const svc3 = new YtdlpService('/nonexistent-vendor-dir');
  assert.equal(svc3._uniqueLandingName(dir, 'c.mp4'), 'c.mp4');
});

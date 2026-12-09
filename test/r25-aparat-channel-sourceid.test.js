'use strict';
/**
 * Round 25, A3 tests: a video picked from an Aparat channel page
 * used to get no usable sourceId, so the engine's skip shortcut
 * and quality-variant decision (decision #8) were dead for it -
 * a 720p re-download of a 240p file on disk was reported
 * "already downloaded" by yt-dlp instead of landing as its own
 * [720p] file.
 *
 * Two layers, both asserted here:
 *  1. The channel pick carries the NUMERIC video id as sourceId
 *     (the same id the single-video card stamps, so both paths
 *     pin the same [id] folder) - parseAparatChannelVideos keeps
 *     the included item's id, _aparatChannelInfo exposes it as
 *     videoId, mountPlaylist stamps it on the job.
 *  2. The engine rescues the vid from an Aparat URL itself
 *     (aparatHash, the same rescue _pinnedTitle and resumeVid
 *     already have) so a job that reaches the engine without
 *     sourceId still finds its own [hash] folder.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const aparat = require('../src/aparat');
const { YtdlpService } = require('../src/yt');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const app = read('renderer/app.js');
const ytSrc = read('src/yt.js');

// Trimmed from the real API answers captured 2026-12-04 for
// aparat.com/hosseinnumbera (same fixture family as
// test/aparat.test.js).
const CHANNEL_PAGE = {
  data: [{
    type: 'Row',
    id: 1,
    attributes: { title: { text: 'آخرین ویدیوها' }, total: 10 },
    relationships: { video: { data: [
      { type: 'Video', id: '14294447' },
      { type: 'Video', id: '14294434' },
    ] } },
  }],
  included: [
    { type: 'Video', id: '14294434', attributes: {
      uid: 'm23106w', title: 'ویدیو خیلی جالب و دیدنی', duration: '354',
      visit_cnt_int: 562, username: 'hosseinnumbera', sender_name: 'HO3EiN',
      big_poster: 'https://static.cdn.asset.aparat.com/avt/14294434-8357-l.jpg',
    } },
    { type: 'Video', id: '14294447', attributes: {
      uid: 'jzut3', title: 'بهترین ویدیو های جالب و دیدنی', duration: '711',
      visit_cnt_int: 17357, username: 'hosseinnumbera', sender_name: 'HO3EiN',
      big_poster: 'https://static.cdn.asset.aparat.com/avt/14294447-8651-l.jpg',
    } },
  ],
};

const CHANNEL_PROFILE = { data: {
  username: 'hosseinnumbera', name: 'HO3EiN', video_cnt: '663',
  follower_cnt_num: 986, description: 'درباره کانال',
  pic_m: 'https://example/m.jpg',
} };

test('r25 A3: parseAparatChannelVideos keeps the numeric video id next to the hash', () => {
  const videos = aparat.parseAparatChannelVideos(CHANNEL_PAGE);
  assert.equal(videos.length, 2);
  // Row order (14294447 first), not included order.
  assert.equal(videos[0].uid, 'jzut3');
  assert.equal(videos[0].id, '14294447');
  assert.equal(videos[0].url, 'https://www.aparat.com/v/jzut3');
  assert.equal(videos[1].uid, 'm23106w');
  assert.equal(videos[1].id, '14294434');
});

test('r25 A3: _aparatChannelInfo entries expose the numeric id as videoId', async () => {
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  svc._fetchJson = async (url) => {
    if (String(url).includes('/api/v0/users/username/')) return CHANNEL_PROFILE;
    if (String(url).includes('last_videos_more')) return CHANNEL_PAGE;
    throw new Error(`unexpected fetch ${url}`);
  };
  const info = await svc._aparatChannelInfo('https://www.aparat.com/hosseinnumbera');
  assert.equal(info.type, 'playlist');
  assert.equal(info.id, 'hosseinnumbera');
  assert.equal(info.entries.length, 2);
  // id stays the hash (the URL key); videoId is the numeric id
  // the single-video card stamps as sourceId.
  assert.equal(info.entries[0].id, 'jzut3');
  assert.equal(info.entries[0].videoId, '14294447');
  assert.equal(info.entries[0].url, 'https://www.aparat.com/v/jzut3');
  assert.equal(info.entries[1].id, 'm23106w');
  assert.equal(info.entries[1].videoId, '14294434');
});

function makeSvc(probeHeight) {
  const svc = new YtdlpService('/nonexistent-vendor-dir');
  svc._probeMedia = async () => (probeHeight === null ? null
    : { streams: 1, duration: 711, hasVideo: true, hasAudio: true, height: probeHeight });
  return svc;
}

// A downloads dir holding one earlier download: the content
// folder the outtmpl produces, with the landed media file in it.
function seedDownloaded(outDir, vid) {
  const folder = path.join(outDir, `Title [${vid}]`);
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, `Title [${vid}].mp4`);
  fs.writeFileSync(file, Buffer.alloc(1024, 0));
  return { folder, file };
}

const APARAT_URL = 'https://www.aparat.com/v/jzut3';

test('r25 A3: channel pick with numeric sourceId - 720p over a 240p file is a variant, same quality skips', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r25-a3-'));
  try {
    seedDownloaded(outDir, '14294447');
    const svc = makeSvc(240);
    // The hunt's repro: the 240p file came from the single-video
    // card (numeric [id] folder); the 720p re-download comes
    // from the channel page carrying the same numeric sourceId.
    assert.equal(await svc._qualityVariantForDownload(
      { kind: 'video', url: APARAT_URL, sourceId: '14294447', maxHeight: 720 },
      outDir), 720);
    assert.equal(await svc._qualityVariantForDownload(
      { kind: 'video', url: APARAT_URL, sourceId: '14294447', maxHeight: 240 },
      outDir), 0);
    // The probe itself finds the file - before the fix it
    // returned null (no id to look up by) and both decisions
    // above fell through to 0.
    const probe = await svc._existingMediaProbe(
      { kind: 'video', url: APARAT_URL, sourceId: '14294447', maxHeight: 720 },
      outDir);
    assert.ok(probe, 'probe finds the on-disk file');
    assert.equal(probe.want, 720);
    assert.equal(probe.probe.height, 240);
  } finally { fs.rmSync(outDir, { recursive: true, force: true }); }
});

test('r25 A3: engine hash rescue - a job without sourceId still finds its own [hash] folder', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r25-a3-'));
  try {
    seedDownloaded(outDir, 'jzut3');
    const svc = makeSvc(240);
    // No sourceId at all (old queue restore, batch add): the
    // hash in the URL is the id now, where _youTubeIdFromUrl
    // used to return '' and the probe returned null.
    const probe = await svc._existingMediaProbe(
      { kind: 'video', url: APARAT_URL, maxHeight: 720 }, outDir);
    assert.ok(probe, 'probe finds the file through the URL hash');
    assert.equal(probe.want, 720);
    assert.equal(await svc._qualityVariantForDownload(
      { kind: 'video', url: APARAT_URL, maxHeight: 720 }, outDir), 720);
    assert.equal(await svc._qualityVariantForDownload(
      { kind: 'video', url: APARAT_URL, maxHeight: 240 }, outDir), 0);
  } finally { fs.rmSync(outDir, { recursive: true, force: true }); }
});

test('r25 A3: the renderer stamps the row video id on the playlist job', () => {
  // The row carries the numeric id (Aparat channel entries only;
  // other playlists have no videoId, so data-vid is empty there).
  assert.ok(app.includes('data-vid="${esc(e.videoId || \'\')}"'),
    'playlist row carries data-vid');
  assert.ok(app.includes('sourceId: b.dataset.vid || undefined,'),
    'playlist go handler stamps sourceId from the row');
  // The engine side of the rescue is in place (belt and braces
  // for jobs that arrive without sourceId).
  assert.ok(ytSrc.includes('|| aparat.aparatHash(job.url)'),
    '_existingMediaProbe / _thumbnailAlreadyOnDisk rescue the vid from the Aparat URL');
});

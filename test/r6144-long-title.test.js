'use strict';
/**
 * Round 31 (6.1.44): the Adebayor endless cycle. A 240-char
 * Streamable title rode the yt-dlp -o template raw (the pin
 * only covered YouTube / direct / stream jobs), so the output
 * path hit 484 chars on Windows' 260-char MAX_PATH and yt-dlp
 * died with [Errno 22] on every attempt - 70 retries, 0 bytes
 * - while the row showed an empty error. Three fixes:
 *   1. _pinnedTitle pins EVERY host (URL slug as last-resort vid).
 *   2. "unable to open for writing" / [Errno 22] is a hard failure.
 *   3. the last error stays on the row across re-queues.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { YtdlpService } = require('../src/yt');
const Q = require('../src/queue');
const files = require('../src/files');

const APP_SRC = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8');

// The Adebayor title, verbatim from the live job (240 chars).
const ADE_TITLE = 'The Real Adebayor su Instagram SEA Everytime I am in Togo its natural for me to join the local teams and play with them But the most important part is when we all seat together after the game They usually like to ask about my career path an';
const ADE_URL = 'https://streamable.com/qc4p4';
const ADE_OUTDIR = 'E:\\kamand downloads\\streamable.com';

const adeJob = (over = {}) => ({
  id: 'jmxj4jjs52',
  url: ADE_URL,
  title: ADE_TITLE,
  sourceId: 'qc4p4',
  kind: 'video',
  formatId: 'best',
  maxHeight: 0,
  outDir: ADE_OUTDIR,
  platform: 'web',
  ...over,
});
const svc = () => new YtdlpService('/nonexistent-vendor-dir');

// ---------------------------------------------------------------- (2)
test('isRetryableFailure: the Adebayor path error is terminal, not retryable', () => {
  const live = `ERROR: unable to open for writing: [Errno 22] Invalid argument: '${ADE_OUTDIR}\\${ADE_TITLE} [qc4p4]\\${ADE_TITLE} [qc4p4].mp4'`;
  for (const m of [live, 'unable to open for writing: [Errno 22] Invalid argument',
    '[Errno 22] Invalid argument', 'ERROR: unable to open for writing']) {
    assert.equal(Q.isRetryableFailure(m), false, m.slice(0, 60));
  }
  // The plan built on it never re-queues the dead path.
  const plan = Q.retryPlanFor({ retryCount: 70 }, Q.isRetryableFailure(live));
  assert.equal(plan.retry, false);
  // Transient failures stay retryable - the new arms swallow nothing else.
  for (const m of ['socket hang up', 'HTTP 503', 'read ECONNRESET', 'download stalled']) {
    assert.equal(Q.isRetryableFailure(m), true, m);
  }
});

// ---------------------------------------------------------------- (1)
test('_pinnedTitle: a long Streamable title pins now (was: null, raw title in the template)', () => {
  const pinned = svc()._pinnedTitle(adeJob(), ADE_OUTDIR, 0, null);
  assert.ok(pinned, 'Streamable must pin, not return null');
  assert.equal(pinned.vid, 'qc4p4');
  const maxTitle = files.pinnedTitleMax(ADE_OUTDIR.length, 5);
  assert.equal(pinned.title.length, maxTitle);
  assert.ok(pinned.title.length < ADE_TITLE.length, 'the title is capped');
  assert.ok(!pinned.title.endsWith(' ') && !pinned.title.endsWith('.'), 'no trailing space/dot');
});

test('_pinnedTitle: the pinned output path fits under MAX_PATH (was: 484 chars)', () => {
  const pinned = svc()._pinnedTitle(adeJob(), ADE_OUTDIR, 0, null);
  const folder = `${pinned.title} [${pinned.vid}]`;
  const file = `${folder}.mp4`;
  const full = `${ADE_OUTDIR}\\${folder}\\${file}`;
  assert.ok(full.length < 240, `pinned path ${full.length} chars must stay under ~240`);
  // With a quality tag and a .part suffix too.
  const variant = `${ADE_OUTDIR}\\${folder}\\${folder} [720p].mp4.part`;
  assert.ok(variant.length < 240, `variant .part path ${variant.length} chars must stay under ~240`);
  // And the unpinned shape really does overflow - the test would
  // have caught the bug (raw folder 248 + raw file 248 + base).
  const rawFolder = `${ADE_TITLE} [qc4p4]`;
  const rawFull = `${ADE_OUTDIR}\\${rawFolder}\\${rawFolder}.mp4`;
  assert.ok(rawFull.length >= 260, `unpinned path ${rawFull.length} chars must overflow MAX_PATH`);
});

test('_pinTitleArgs: the Adebayor args carry the capped title, never the raw one', () => {
  const args = svc()._pinTitleArgs(adeJob(), ADE_OUTDIR, 0, null);
  const joined = args.join(' ');
  assert.ok(!joined.includes(ADE_TITLE), 'the raw 240-char title must not reach the command line');
  const pinned = svc()._pinnedTitle(adeJob(), ADE_OUTDIR, 0, null);
  assert.ok(args.includes('--replace-in-metadata'), 'the pin travels as --replace-in-metadata');
  assert.ok(args.includes(pinned.title), 'the capped title is pinned');
  assert.ok(args.includes('qc4p4'), 'the [id] is pinned');
});

test('_downloadArgs: the Adebayor run pins title+id (template + subtitle pass share it)', () => {
  const args = svc()._downloadArgs(adeJob(), '', false, null, null);
  const joined = args.join(' ');
  assert.ok(!joined.includes(ADE_TITLE), 'the raw title must not reach _downloadArgs either');
  const pinned = svc()._pinnedTitle(adeJob(), ADE_OUTDIR, 0, null);
  assert.ok(joined.includes(pinned.title), 'the capped title is in the args');
});

test('_urlSlugId: a host with no sourceId still pins from its URL slug', () => {
  const s = svc();
  assert.equal(s._urlSlugId('https://www.dailymotion.com/video/x8abcdef'), 'x8abcdef');
  assert.equal(s._urlSlugId('https://streamable.com/'), '', 'a bare host page has no slug');
  assert.equal(s._urlSlugId('not a url'), '', 'an unparsable URL has no slug');
  const job = adeJob({ url: 'https://www.dailymotion.com/video/x8abcdef', sourceId: '' });
  const pinned = s._pinnedTitle(job, ADE_OUTDIR, 0, null);
  assert.ok(pinned, 'the slug rescues the pin');
  assert.equal(pinned.vid, 'x8abcdef');
  // But the slug is the LAST resort: a bare stream URL still pins
  // as 'stream' (r10-item1), not as its URL slug.
  const stream = s._pinnedTitle(
    { url: 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8', title: 'Mux Test Stream', kind: 'video' },
    ADE_OUTDIR, 0, null);
  assert.ok(stream);
  assert.equal(stream.vid, 'stream');
  assert.equal(s._pinnedTitle(adeJob({ title: '' }), ADE_OUTDIR, 0, null), null,
    'a title-less job still does not pin');
});

test('_pinnedTitle: a short title is unchanged (no behaviour change for normal videos)', () => {
  const pinned = svc()._pinnedTitle(
    adeJob({ title: 'Big Buck Bunny', sourceId: 'aqz-KE-bpKQ' }), ADE_OUTDIR, 0, null);
  assert.ok(pinned);
  assert.equal(pinned.title, 'Big Buck Bunny');
  assert.equal(pinned.vid, 'aqz-KE-bpKQ');
});

test('_pinnedTitle: a long-id host keeps a readable title (floor 30, was: crushed to 10)', () => {
  // Mixcloud slugs reach 75 chars; the old max(10, ...) floor let the
  // formula crush the title to 10 chars and the folder turned anonymous.
  const mcJob = adeJob({
    url: 'https://www.mixcloud.com/djtotaleclipse/12_02_2026-total-eclipse-ctrl-alt-d-stroy-shade45-rumble-mix/',
    title: '12_02_2026 TOTAL ECLIPSE CTRL-ALT D-STROY SHADE45 RUMBLE MIX',
    sourceId: 'djtotaleclipse_12_02_2026-total-eclipse-ctrl-alt-d-stroy-shade45-rumble-mix',
  });
  const mcOut = 'E:\\kamand downloads\\mixcloud.com';
  assert.equal(mcJob.sourceId.length, 75);
  assert.equal(mcOut.length, 32);
  const pinned = svc()._pinnedTitle(mcJob, mcOut, 0, null);
  assert.ok(pinned);
  assert.equal(pinned.title.length, 30, 'the floor keeps 30 readable chars');
  assert.ok(pinned.title.startsWith('12_02_2026 TOTAL ECLIPSE'), 'the kept part is the title head');
  const folder = `${pinned.title} [${pinned.vid}]`;
  const full = `${mcOut}\\${folder}\\${folder}.webm`;
  assert.ok(full.length < 260, `Mixcloud pinned path ${full.length} chars must stay under MAX_PATH`);
});

// ---------------------------------------------------------------- (3)
test('renderer: the auto-retry branch keeps the last error, and queued retry rows show it', () => {
  // The retry reset must not blank j.error any more.
  assert.ok(!APP_SRC.includes(
    "j.status = 'queued'; j.pct = 0; j.downloadedKb = 0; j.error = '';"),
    'the auto-retry reset must keep the error');
  // Every automatic re-queue keeps it (two route flips + the retry).
  const kept = (APP_SRC.match(/j\.error = terminalErrorText\(j, String\(e\.message \|\| ''\)\)/g) || []).length;
  assert.ok(kept >= 3, `expected >=3 kept-error resets, found ${kept}`);
  // paintJob shows the error on a queued row awaiting a retry.
  assert.ok(APP_SRC.includes("(j.status === 'queued' && (j.retryCount || 0) > 0)"),
    'paintJob must show the error on queued retry rows');
  // A user-initiated reset still clears it (resume / route restart / re-add).
  assert.ok(APP_SRC.includes("j.status = 'queued'; j.error = ''; j.pct = 0;"),
    'user resets must still clear the error');
});

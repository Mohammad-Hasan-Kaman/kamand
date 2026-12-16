'use strict';
/**
 * KamanTube - download-queue ordering (shared, pure).
 *
 * The queue is priority-ordered, not plain FIFO:
 *   - every job carries a numeric `priority` (default 0) and an
 *     insertion sequence `seq`;
 *   - when a download slot frees, the pending job with the highest
 *     priority starts next; ties are broken by insertion order;
 *   - with every priority at the default, selection is exactly the old
 *     FIFO behaviour, so nothing changes until the user reorders.
 *
 * Pure functions over plain job objects - no DOM, no IPC - so the
 * renderer (window.KamanQueue) and the unit tests share one
 * implementation. Jobs already downloading are never selected here and
 * are never reordered by priority changes.
 */

function priorityOf(job) {
  const p = job && job.priority;
  return Number.isFinite(p) ? p : 0;
}

function seqOf(job, fallback) {
  const s = job && job.seq;
  return Number.isFinite(s) ? s : fallback;
}

/** The next job to start: highest priority, then earliest inserted. */
function pickNext(jobs) {
  let best = null;
  let bestP = -Infinity;
  let bestS = Infinity;
  let i = 0;
  for (const j of jobs || []) {
    const idx = i++;
    if (!j || j.status !== 'queued') continue;
    const p = priorityOf(j);
    const s = seqOf(j, idx);
    if (p > bestP || (p === bestP && s < bestS)) { best = j; bestP = p; bestS = s; }
  }
  return best;
}

/** Up to `count` jobs to start now, in the order they should start. */
function takeNext(jobs, count) {
  const out = [];
  const pool = [...(jobs || [])];
  while (out.length < Math.max(0, count || 0)) {
    const next = pickNext(pool);
    if (!next) break;
    out.push(next);
    pool.splice(pool.indexOf(next), 1);
  }
  return out;
}

/**
 * Raise (dir > 0) or lower (dir < 0) one queued job by one step: it
 * swaps places with the queued neighbour displayed directly on that
 * side - the two jobs exchange BOTH sort keys (priority and seq) -
 * or steps one past the end when it is already at the edge.
 * Mutates the jobs and returns the moved job's new priority; a
 * no-op for jobs that are not queued (active jobs never reorder).
 *
 * v5.0.4 (team review F7): the old level-only version set the moved
 * job's priority EQUAL to the neighbour above it, and the seq
 * tie-break then kept the neighbour first - the first "move up"
 * press visibly did nothing and only a second press moved the row.
 * Exchanging both keys makes one press move exactly one step, at
 * equal levels and at distinct levels alike, with no inflation.
 */
function movePriority(jobs, id, dir) {
  const list = [...(jobs || [])];
  const job = list.find((j) => j && j.id === id);
  if (!job) return 0;
  const mine = priorityOf(job);
  if (job.status !== 'queued' || !dir) return mine;
  const queued = list.filter((j) => j && j.status === 'queued');
  // Materialize implicit seq values (the array-index fallback the
  // sorter otherwise uses) so the swap below has concrete keys to
  // exchange even for jobs that never got an explicit seq.
  for (const j of queued) {
    if (!Number.isFinite(j.seq)) j.seq = list.indexOf(j);
    if (!Number.isFinite(j.priority)) j.priority = priorityOf(j);
  }
  const ordered = [...queued].sort((a, b) => {
    const dp = priorityOf(b) - priorityOf(a);
    if (dp) return dp;
    return seqOf(a, list.indexOf(a)) - seqOf(b, list.indexOf(b));
  });
  const idx = ordered.indexOf(job);
  const nIdx = dir > 0 ? idx - 1 : idx + 1;
  const neighbour = nIdx >= 0 && nIdx < ordered.length ? ordered[nIdx] : null;
  if (!neighbour) {
    job.priority = mine + (dir > 0 ? 1 : -1);
    return job.priority;
  }
  const nPriority = priorityOf(neighbour);
  const mySeq = job.seq;
  job.priority = nPriority;
  job.seq = neighbour.seq;
  neighbour.priority = mine;
  neighbour.seq = mySeq;
  return job.priority;
}

/**
 * Auto-retry plan for a failed job (IDM parity): when the user set
 * a retry count (0-3), a job that errors is re-queued up to that
 * many times with a growing pause (10 s x attempt). A job the user
 * cancelled never retries. Pure: the caller applies the plan
 * (status flip, timer, row badge showing the attempt number).
 */
function retryPlan(job, maxRetries) {
  const max = Number.isFinite(maxRetries) ? Math.max(0, Math.floor(maxRetries)) : 0;
  const used = job && Number.isFinite(job.retryCount) ? job.retryCount : 0;
  if (!job || job.userCanceled || max === 0 || used >= max) {
    return { retry: false, attempt: used, delayMs: 0 };
  }
  const attempt = used + 1;
  return { retry: true, attempt, delayMs: 10000 * attempt };
}

/**
 * Which failures are worth resuming (v6.0.0, the owner's 2 GB
 * rule): a download cut by the network - a dropped connection,
 * a timeout, a transient server answer - must keep resuming
 * until it finishes or the user cancels; a file that is GONE
 * or a sign-in the server refused must fail at once instead of
 * hammering. The hard list is deliberately short and certain:
 * HTTP 401/404/410, removed/private/unavailable content, a
 * bot-wall sign-in demand, the built-in filter, an unsupported
 * address, a verification failure that already failed once
 * after a fresh download (round 25, E2: the engine marks the
 * repeat, because re-downloading the same file can only fail
 * the same check again), and a login wall the server states
 * outright - Vimeo's "The web client only works when
 * logged-in" (r25 V-2, E4).
 * Round 25, E4: the definite login / age / region family joins
 * it - YouTube's age gate ("Sign in to confirm your age"),
 * a region lock ("The uploader has not made this video
 * available in your country"), and members-only content
 * ("Join this channel to get access to members-only
 * content"). None of these can ever pass on a retry: no
 * anonymous attempt, on any route, changes the answer - only
 * a signed-in (or member, or in-country) account does, and
 * the queue cannot perform that. Before, they were read as
 * retryable and retryPlanFor re-queued them for ever, burning
 * one extraction per cycle while the row showed "attempt N"
 * and the human message in terminalErrorText was never seen.
 * Everything else - the long tail of socket errors,
 * stalls, 408/429/5xx and fragment failures - is retryable.
 * Keep the geo wording in sync with isGeoBlocked below: the
 * renderer lets a geo failure flip routes ONCE (direct-first
 * to the tunnel, tunnel to direct) before this list makes it
 * terminal, because the block is per-egress, not per-video.
 * Round 25, F2: an Instagram 403 is hard too, but ONLY for
 * Instagram (second argument: the job, or its platform
 * string). An IG file URL is a SIGNED CDN link - once its
 * signature expires the server answers 403 and no retry of
 * the same URL can ever succeed, so retrying it forever only
 * burns the queue slot; the user must fetch the post again
 * for a fresh link. Other platforms keep 403 retryable: their
 * 403s are often a transient wall or rate limit, and the
 * platform-specific mappers (Play, TikTok 451) own them.
 * Round 31 (6.1.44): a local path failure joins it - yt-dlp's
 * "unable to open for writing: [Errno 22] Invalid argument"
 * means the output path is too long for Windows (MAX_PATH
 * 260) or holds an illegal character; no retry, route or
 * account ever changes the path, so re-queueing it burns one
 * extraction per cycle for ever (Streamable Adebayor: 70
 * attempts, 0 bytes). The folder cap in _pinnedTitle is the
 * real fix; this arm is the backstop for any path that still
 * overflows (a deep user folder, a long id).
 */
const HARD_FAILURE = /\bHTTP (401|404|410)\b|:\s*not found\b|video unavailable|private video|has been removed|not a bot|blocked by the built-in filter|unsupported url|only works when logged-in|confirm your age|age[- ]restricted|not made this video available in your country|not available in your (country|region)|geo[- ]restricted|members-only|join this channel to get access|repeated verification failure|unable to open for writing|\[Errno 22\]|not currently live|only available to subscribers|subscriber-only/i;
function isRetryableFailure(message, jobOrPlatform) {
  if (HARD_FAILURE.test(String(message || ''))) return false;
  const platform = typeof jobOrPlatform === 'string' ? jobOrPlatform
    : (jobOrPlatform && jobOrPlatform.platform);
  if (platform === 'instagram' && /\b403\b/.test(String(message || ''))) return false;
  // 6.2.29: an egress-blocked final code means the engine
  // already walked the whole route ladder (normal, country
  // exit, Psiphon, fresh draw) and every egress was refused -
  // re-queueing would only walk it again forever. Same for a
  // raw Bilibili 412 that reaches the queue without the code.
  if (/egress-blocked/i.test(String(message || ''))) return false;
  if (platform === 'bilibili' && /\b412\b/.test(String(message || ''))) return false;
  return true;
}

/**
 * Round 25, E4: a region lock is a hard failure (see above) but
 * a per-egress one - the tunnel exit and the direct connection
 * sit in different countries, so the other route may serve the
 * same video. The renderer's error handler lets a geo failure
 * flip routes once before the hard list ends the job; that flip
 * must not be gated on isRetryableFailure, which now answers
 * false for geo. Same wording as the geo arm of HARD_FAILURE.
 */
function isGeoBlocked(message) {
  return /not made this video available in your country|not available in your (country|region)|geo[- ]restricted/i.test(String(message || ''));
}

/**
 * The v6.0.0 retry plan: for a retryable failure there is NO
 * attempt cap - the plan keeps re-queueing with a growing
 * pause (15 s x attempt, capped at 2 minutes) until the job
 * completes or the user cancels it. A hard failure, and a job
 * the user cancelled, never retry. retryPlan above stays for
 * its original bounded callers/tests.
 */
function retryPlanFor(job, retryable) {
  const used = job && Number.isFinite(job.retryCount) ? job.retryCount : 0;
  if (!job || job.userCanceled || !retryable) {
    return { retry: false, attempt: used, delayMs: 0 };
  }
  const attempt = used + 1;
  return { retry: true, attempt, delayMs: Math.min(15000 * attempt, 120000) };
}

// NOTE: this file is loaded as a classic <script> in the renderer,
// where top-level const/let share ONE global lexical scope across all
// scripts. providers.js already declares `const api` there - naming
// this one `api` too made the whole script fail with "Identifier 'api'
// has already been declared", window.KamanQueue stayed undefined, and
// every pump() in the renderer died on Q.takeNext: jobs queued forever
// and never downloaded (the v3.0.0 queue bug). Keep this name unique.
/**
 * The Automatic simultaneous-downloads pick (v6.1.0, owner's
 * order): the Settings default lets the app decide how many
 * downloads run at once, from what it measures of the user's
 * connection. The input is the SOLO speed - what one download
 * alone achieves (KB/s), sampled by the renderer while exactly
 * one job is active. The rule, plainly:
 *   a fast connection finishes a big file quickly on its own,
 *   so two at a time is plenty and more only splits the same
 *   pipe thinner; the slower a single download runs, the more
 *   parallel downloads help, because most sources cap each
 *   connection long before they cap the user's line.
 *   solo >= 6000 KB/s  -> 2
 *   solo >= 1500 KB/s  -> 3
 *   solo >= 400 KB/s   -> 4
 *   solo > 0           -> 5
 *   no sample yet      -> 3 (the long-standing default)
 * The result is clamped to 1..6, the same range the manual
 * control offers.
 */
function autoConcurrencyForSpeed(soloKbPerSec) {
  const s = Number(soloKbPerSec) || 0;
  let n;
  if (s <= 0) n = 3;
  else if (s >= 6000) n = 2;
  else if (s >= 1500) n = 3;
  else if (s >= 400) n = 4;
  else n = 5;
  return Math.min(6, Math.max(1, n));
}

/**
 * Progress of one playlist inside the queue (r7c, #26): every
 * playlist item is its own job carrying the same playlistId, so
 * the playlist's state is the sum of its jobs. Returns
 * { total, done, failed, active, pct } (pct 0..100, 0 when empty).
 */
function playlistProgress(jobs, playlistId) {
  const list = [...(jobs || [])].filter((j) => j && j.playlistId === playlistId);
  const total = list.length;
  let done = 0; let failed = 0; let active = 0; let pctSum = 0;
  for (const j of list) {
    // Round 14, item 1: a skipped re-download finished the job
    // (0 bytes, file already there) - it counts as done here,
    // exactly like a fresh finish, not as a failure or a stall.
    if (j.status === 'done' || j.status === 'skipped') { done++; pctSum += 100; }
    else if (j.status === 'failed' || j.status === 'canceled') { failed++; pctSum += 0; }
    else { active++; pctSum += j.pct || 0; }
  }
  return { total, done, failed, active, pct: total ? Math.round(pctSum / total) : 0 };
}

/**
 * Validate one persisted queue row on boot (round 25, Q25-2): a single
 * corrupt entry in `queueV3` used to throw inside the boot restore
 * loop - a null, a string, a row with no id - so history never loaded
 * and the boot pump never ran, and even the healthy rows after it were
 * lost. A row is restorable only when it is an object with a non-empty
 * string id, a non-empty string url (enqueue never creates a job
 * without one) and a status the queue state machine knows. Pure: it
 * takes the stored array and the current insert sequence and returns
 * { jobs, insertSeq, skipped } - the caller renders the survivors and
 * the boot goes on. The first row wins a duplicated id; later copies
 * are skipped, not silently swapped in. An interrupted download stored
 * as 'downloading'/'merging' comes back as 'queued' - persistQueue
 * already writes it that way, and the boot pump only starts 'queued'
 * jobs, so a foreign 'downloading' row would otherwise sit stranded
 * forever. Priority/seq get the same defaults the old loop applied.
 */
const RESTORABLE_JOB_STATUSES = new Set([
  'queued', 'paused', 'downloading', 'merging',
  'failed', 'canceled', 'done', 'skipped',
]);
function sanitizeRestoredQueue(savedQ, insertSeq) {
  let seq = Number.isFinite(insertSeq) ? insertSeq : 0;
  const jobs = [];
  const seen = new Set();
  let skipped = 0;
  for (const j of Array.isArray(savedQ) ? savedQ : []) {
    if (!j || typeof j !== 'object'
      || typeof j.id !== 'string' || !j.id
      || typeof j.url !== 'string' || !j.url.trim()
      || typeof j.status !== 'string' || !RESTORABLE_JOB_STATUSES.has(j.status)
      || seen.has(j.id)) { skipped++; continue; }
    seen.add(j.id);
    if (!Number.isFinite(j.priority)) j.priority = 0;
    if (!Number.isFinite(j.seq)) j.seq = ++seq;
    if (j.seq > seq) seq = j.seq;
    if (j.status === 'downloading' || j.status === 'merging') j.status = 'queued';
    jobs.push(j);
  }
  return { jobs, insertSeq: seq, skipped };
}

const queueApi = { priorityOf, seqOf, pickNext, takeNext, movePriority, retryPlan, isRetryableFailure, isGeoBlocked, retryPlanFor, autoConcurrencyForSpeed, playlistProgress, sanitizeRestoredQueue };
if (typeof module !== 'undefined' && module.exports) module.exports = queueApi;
if (typeof window !== 'undefined') window.KamanQueue = queueApi;

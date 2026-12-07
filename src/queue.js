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
 * address. Everything else - the long tail of socket errors,
 * stalls, 408/429/5xx and fragment failures - is retryable.
 */
const HARD_FAILURE = /\bHTTP (401|404|410)\b|video unavailable|private video|has been removed|not a bot|blocked by the built-in filter|unsupported url/i;
function isRetryableFailure(message) {
  return !HARD_FAILURE.test(String(message || ''));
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

const queueApi = { priorityOf, seqOf, pickNext, takeNext, movePriority, retryPlan, isRetryableFailure, retryPlanFor, autoConcurrencyForSpeed, playlistProgress };
if (typeof module !== 'undefined' && module.exports) module.exports = queueApi;
if (typeof window !== 'undefined') window.KamanQueue = queueApi;

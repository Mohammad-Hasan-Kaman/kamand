'use strict';
/**
 * Round 25, Q25-5: frame thumbnails for the Library used to block
 * `library:list` - the handler awaited a grab for EVERY video with
 * no sidecar thumbnail, each grab holding up to 60 s (two ffmpeg
 * attempts x 30 s timeout), with no cap and no memory of failures,
 * so a large library (or a few corrupt/slow files) froze the
 * Library tab for minutes on every open - and the
 * "consolidate folders" click waited on the same listing even
 * though its plan needs no thumbnails at all.
 *
 * The listing now returns immediately with only the cheap
 * thumbnails (sidecar images next to the file). Frame grabs moved
 * to `fillFrameThumbs`, called from the separate
 * `library:frameThumbs` IPC after the list has rendered:
 *  - capped: at most FRAME_THUMB_BATCH videos per call, oldest
 *    (most-recently-modified) first - the rest stay thumb-less
 *    this time and are picked up on the next open;
 *  - budgeted: no NEW grab starts after FRAME_THUMB_BUDGET_MS
 *    of wall time in the call (a grab already running still
 *    finishes - frameThumb itself caps one file at ~60 s);
 *  - negative cache: a failed grab writes an empty `<key>.failed`
 *    marker next to the cached thumbnail; the key covers
 *    path+size+mtime, so a changed file retries, but a file that
 *    simply cannot yield a frame is never grabbed again on
 *    every Library open.
 * A grab that succeeds writes the cached JPEG; the caller maps
 * file path -> thumbnail URL from the returned object.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// Max videos grabbed in one library:frameThumbs call. Three
// workers share the batch, so a full batch costs at most ~4
// sequential grabs per worker in the background - never on the
// listing path anymore.
const FRAME_THUMB_BATCH = 8;
const FRAME_THUMB_WORKERS = 3;
// Stop starting new grabs after this much wall time in one call.
const FRAME_THUMB_BUDGET_MS = 30000;

function thumbKeyFor(f) {
  return crypto.createHash('sha1')
    .update(`${f.path}|${f.size}|${Math.round(f.mtime)}`).digest('hex');
}

function failedMarkerPath(cacheDir, key) {
  return path.join(cacheDir, key + '.failed');
}

function isFailed(cacheDir, key) {
  try { return fs.existsSync(failedMarkerPath(cacheDir, key)); } catch (_) { return false; }
}

function markFailed(cacheDir, key) {
  try { fs.writeFileSync(failedMarkerPath(cacheDir, key), ''); } catch (_) { /* marker is best-effort */ }
}

// Videos in the listing that still need a frame grab, in listing
// order (newest first), capped - and skipping files a previous
// open already proved un-grabbable.
function pickMissing(files, cap, cacheDir) {
  const limit = Number.isFinite(cap) && cap > 0 ? cap : FRAME_THUMB_BATCH;
  const out = [];
  for (const f of Array.isArray(files) ? files : []) {
    if (out.length >= limit) break;
    if (!f || f.kind !== 'video' || f.thumb) continue;
    if (cacheDir && isFailed(cacheDir, thumbKeyFor(f))) continue;
    out.push(f);
  }
  return out;
}

// Grab frames for a capped batch of videos. `frameThumb` is the
// engine's (path, outPath) -> { ok } grab, `fileUrl` turns a cache
// path into the URL the renderer puts in <img src>. Returns
// { [filePath]: thumbUrl } for every video that has a cached
// frame afterwards - including ones already cached from an
// earlier open. Never throws: a bad file only costs its marker.
async function fillFrameThumbs({ cacheDir, files, frameThumb, fileUrl, batch, workers, budgetMs }) {
  const out = {};
  if (!cacheDir || !frameThumb || !fileUrl) return out;
  const missing = pickMissing(files, batch, cacheDir);
  if (!missing.length) return out;
  try { fs.mkdirSync(cacheDir, { recursive: true }); } catch (_) { return out; }
  const deadline = Date.now() + (Number.isFinite(budgetMs) ? budgetMs : FRAME_THUMB_BUDGET_MS);
  const pool = Number.isFinite(workers) && workers > 0 ? workers : FRAME_THUMB_WORKERS;
  let idx = 0;
  const worker = async () => {
    while (idx < missing.length) {
      if (Date.now() >= deadline) return;
      const f = missing[idx++];
      try {
        const key = thumbKeyFor(f);
        const cached = path.join(cacheDir, key + '.jpg');
        if (!fs.existsSync(cached)) {
          const r = await frameThumb(f.path, cached);
          if (!r || !r.ok) { markFailed(cacheDir, key); continue; }
        }
        if (fs.existsSync(cached)) out[f.path] = fileUrl(cached);
      } catch (_) { /* one bad file must not fail the batch */ }
    }
  };
  await Promise.all(Array.from({ length: Math.min(pool, missing.length) }, () => worker()));
  return out;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    FRAME_THUMB_BATCH, FRAME_THUMB_WORKERS, FRAME_THUMB_BUDGET_MS,
    thumbKeyFor, failedMarkerPath, isFailed, markFailed, pickMissing, fillFrameThumbs,
  };
}

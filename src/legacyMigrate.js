'use strict';
/**
 * KamanTube - one-time recovery of settings + history stranded in
 * legacy userData folders (v6.1.39).
 *
 * Root cause: the v5.0 userData pin (main.js, KamanTube) ran AFTER
 * the module requires, and src/tunnel.js reads state at load time
 * (BLOCKED_COUNTRIES) - so state.file() cached settings.json under
 * Electron's default userData folder, which follows productName.
 * Every display rename then started a fresh settings + history:
 * the owner's real history (200 entries, E:\OneDrive\Videos) sat
 * orphaned in ...\Kemand\history.json while the renamed app showed
 * only the new folder's downloads. The pin now runs first (see the
 * top of main.js); this module merges the orphaned files in once,
 * so the single pinned folder becomes the source of truth.
 *
 * Precedence is by folder, newest first: Kamand (the renamed app's
 * own folder), Kemand (the long-lived one), kamantube (the
 * package-name folder from before v5.0). The LEGACY folders win
 * over the live file: the pinned folder was never the app's live
 * folder before v6.1.39 (the load-time state read predates the
 * v5.0 pin), so its content is stale - early runs and test
 * writes - and only fills gaps. Settings merge deep:
 * plain objects recurse (per-platform login modes survive), the
 * first non-empty array wins (a fresh dir's empty queue must not
 * erase the real one), scalars take the first defined value.
 * History merges by (url, when), newest first, capped at 200.
 * Nothing here moves, renames or deletes a downloaded file, and
 * nothing logs a setting value - the summary carries counts only.
 * Runs once: state flag `legacyDataMerged`. Skipped for explicit
 * --user-data-dir launches (a QA profile must not inherit the
 * owner's data) - main.js gates on that switch.
 */
const fs = require('fs');
const path = require('path');

const LEGACY_DIR_NAMES = ['Kamand', 'Kemand', 'kamantube'];
const HISTORY_CAP = 200;
const FLAG_KEY = 'legacyDataMerged';

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function isEmpty(v) {
  return v === undefined || v === null || (Array.isArray(v) && v.length === 0);
}

/**
 * Deep-merge settings objects. The first argument wins; later
 * arguments only fill gaps. Plain objects recurse; the first
 * non-empty array wins; anything else takes the first defined
 * (non-null, non-undefined) value.
 */
function mergeSettings(...objs) {
  const out = {};
  const keys = new Set();
  for (const o of objs) {
    if (isPlainObject(o)) for (const k of Object.keys(o)) keys.add(k);
  }
  for (const k of keys) {
    const vals = objs
      .map((o) => (isPlainObject(o) ? o[k] : undefined))
      .filter((v) => !isEmpty(v));
    if (!vals.length) continue;
    if (vals.every(isPlainObject)) {
      out[k] = mergeSettings(...vals);
    } else {
      out[k] = vals[0];
    }
  }
  return out;
}

/**
 * Merge history lists. Live entries are always kept - a migration
 * must never delete what the user currently sees - and legacy
 * entries fill the remaining slots, newest first. The same
 * (url, when) counts as the same record. Newest first overall,
 * capped at HISTORY_CAP.
 */
function mergeHistories(live, ...legacies) {
  const seen = new Set();
  const keyOf = (h) => `${h && h.url ? h.url : ''}\n${h && h.when ? Number(h.when) : 0}\n${h && h.title ? h.title : ''}`;
  const liveKept = [];
  for (const h of (Array.isArray(live) ? live : [])) {
    if (!h || typeof h !== 'object') continue;
    const k = keyOf(h);
    if (seen.has(k)) continue;
    seen.add(k);
    liveKept.push(h);
  }
  const legacy = [];
  for (const list of legacies) {
    if (!Array.isArray(list)) continue;
    for (const h of list) {
      if (!h || typeof h !== 'object') continue;
      const k = keyOf(h);
      if (seen.has(k)) continue;
      seen.add(k);
      legacy.push(h);
    }
  }
  legacy.sort((a, b) => (Number(b.when) || 0) - (Number(a.when) || 0));
  const all = [...liveKept, ...legacy.slice(0, Math.max(0, HISTORY_CAP - liveKept.length))];
  all.sort((a, b) => (Number(b.when) || 0) - (Number(a.when) || 0));
  return all.slice(0, HISTORY_CAP);
}

function readJsonFile(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (_) {
    return null;
  }
}

/**
 * Run the one-time migration. `state` is the state module
 * (get/set/data), `historyStore` the history store ({get, set}).
 * Returns a summary with counts only - never a setting value.
 * Never throws: a bad legacy file is skipped, and a failure to
 * write simply leaves the flag unset so the next launch retries.
 */
function runLegacyMigration({ appDataDir, liveDir, state, historyStore }) {
  const summary = { skipped: false, settingsKeys: 0, historyBefore: 0, historyAfter: 0, legacyFiles: 0 };
  try {
    if (!appDataDir || !liveDir || !state || !historyStore) return { ...summary, skipped: true };
    if (state.get(FLAG_KEY)) return { ...summary, skipped: true };
    const liveSettings = state.data() || {};
    const legacySettings = [];
    const legacyHistories = [];
    for (const name of LEGACY_DIR_NAMES) {
      const dir = path.join(appDataDir, name);
      if (path.resolve(dir) === path.resolve(liveDir)) continue;
      const s = readJsonFile(path.join(dir, 'settings.json'));
      if (isPlainObject(s)) { legacySettings.push(s); summary.legacyFiles++; }
      const h = readJsonFile(path.join(dir, 'history.json'));
      if (Array.isArray(h) && h.length) { legacyHistories.push(h); summary.legacyFiles++; }
    }
    if (legacySettings.length || legacyHistories.length) {
      if (legacySettings.length) {
        // Legacy folders first: the pinned folder was never live
        // before v6.1.39, so its file only fills gaps.
        const merged = mergeSettings(...legacySettings, liveSettings);
        let n = 0;
        for (const [k, v] of Object.entries(merged)) {
          state.set(k, v);
          n++;
        }
        summary.settingsKeys = n;
      }
      if (legacyHistories.length) {
        const live = historyStore.get() || [];
        summary.historyBefore = live.length;
        const merged = mergeHistories(live, ...legacyHistories);
        historyStore.set(merged);
        summary.historyAfter = merged.length;
      }
    }
    state.set(FLAG_KEY, true);
    return summary;
  } catch (_) {
    return { ...summary, skipped: true };
  }
}

module.exports = { LEGACY_DIR_NAMES, HISTORY_CAP, FLAG_KEY, isPlainObject, mergeSettings, mergeHistories, runLegacyMigration };

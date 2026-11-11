'use strict';
/**
 * KamanTube - download history store (v4.5).
 *
 * History used to live inside settings.json as the `historyV3`
 * key. That made it fragile twice over: every settings write
 * rewrote the whole file from the main process's cached copy, and
 * the Settings "reset configuration" action deleted the file
 * outright - history included. The owner's v4.4 test report was
 * "History is completely empty in the new version" while his
 * downloaded files sat in the Library: the records had been lost
 * with the settings file, not with the downloads.
 *
 * History now has its own file (history.json next to
 * settings.json), written atomically (tmp + rename, like the
 * settings store since v4.5), and nothing but the History page
 * itself can clear it. On first use, a legacy `historyV3` array
 * still present in the settings is migrated over - injected as a
 * getter so this module stays testable without Electron.
 */
const fs = require('fs');
const path = require('path');

function createHistoryStore({ dir, legacyGet } = {}) {
  if (!dir) throw new Error('createHistoryStore: dir is required');
  const filePath = path.join(dir, 'history.json');
  let cache = null;

  function save() {
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(cache || [], null, 1), 'utf8');
    fs.renameSync(tmp, filePath);
  }

  function load() {
    if (cache !== null) return cache;
    if (fs.existsSync(filePath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        cache = Array.isArray(parsed) ? parsed : [];
      } catch (_) {
        cache = [];
      }
      return cache;
    }
    // First run of the dedicated store: migrate the legacy array
    // out of the settings, if one is still there.
    let legacy = null;
    try { legacy = typeof legacyGet === 'function' ? legacyGet() : null; } catch (_) { legacy = null; }
    cache = Array.isArray(legacy) ? legacy.slice(0, 200) : [];
    if (cache.length) {
      try { save(); } catch (_) { /* migration write is best-effort */ }
    }
    return cache;
  }

  return {
    file: () => filePath,
    get() { return load().slice(); },
    set(items) {
      cache = Array.isArray(items) ? items.slice(0, 200) : [];
      save();
      return true;
    },
  };
}

module.exports = { createHistoryStore };

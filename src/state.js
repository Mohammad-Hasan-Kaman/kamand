'use strict';
/**
 * KamanTube - persistent app state (JSON in userData).
 * Language, download dir, and the cached working tunnel recipe.
 */
const path = require('path');
const fs = require('fs');

let file_ = null;
let data_ = null;

function userDataDir() {
  try {
    const electron = require('electron');
    if (electron && electron.app && electron.app.getPath) {
      const d = electron.app.getPath('userData');
      fs.mkdirSync(d, { recursive: true });
      return d;
    }
  } catch (_) { /* plain node (tests) */ }
  const d = path.join(require('os').homedir(), 'AppData', 'Roaming', 'KamanTube');
  fs.mkdirSync(d, { recursive: true });
  return d;
}

function file() {
  if (!file_) {
    file_ = path.join(userDataDir(), 'settings.json');
  }
  return file_;
}

function load() {
  if (data_ === null) {
    // A kill landing exactly between the temp write and the
    // rename in save() leaves a complete <file>.tmp beside a
    // stale or missing main file (v5.0.4, team review): the tmp
    // is a whole, newer store, so read it when the main file
    // cannot be parsed. On Windows the rename itself is atomic
    // and this path never triggers; the gap is POSIX-side.
    let parsed = null;
    for (const candidate of [file(), `${file()}.tmp`]) {
      try {
        parsed = JSON.parse(fs.readFileSync(candidate, 'utf8'));
        break;
      } catch (_) { /* try the next candidate */ }
    }
    // Only a plain object is a settings store (v5.0.3, fuzz
    // finding): valid JSON scalars and arrays parse fine and
    // then bricked every get/set - `key in null` throws, and a
    // named property assigned onto an array silently never
    // reaches the disk. Anything else resets to defaults.
    data_ = (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
  }
  return data_;
}

function save() {
  try {
    // Atomic write (v4.5): a crash mid-write used to be able to
    // truncate settings.json, and the next load's parse failure
    // silently reset EVERYTHING to {}. Write to a temp file and
    // rename over the target instead.
    const tmp = `${file()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data_, null, 2), 'utf8');
    fs.renameSync(tmp, file());
  } catch (_) { /* non-fatal */ }
}

module.exports = {
  get(key, def) {
    const d = load();
    return key in d ? d[key] : def;
  },
  set(key, value) {
    // Prototype keys are refused (v5.0.4, team review):
    // data_['__proto__'] = {...} would not store a setting - it
    // would swap the store object's prototype, phantom-injecting
    // every key of the assigned object as a "setting" for the
    // rest of the session.
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') return;
    load();
    data_[key] = value;
    save();
  },
  reset() {
    // Round 25, settings hunt item 1 (major): the live download
    // queue ('queueV3') lives in this same file, so deleting
    // settings.json used to wipe the whole queue - including
    // half-downloaded jobs whose .part files were left orphaned
    // on disk - without a word in the confirm dialog. A settings
    // reset resets settings, not work in progress: like history
    // (its own store since v4.5), the queue survives it. Only a
    // well-formed array is kept; anything else is dropped with
    // the rest.
    const queue = load().queueV3;
    data_ = Array.isArray(queue) ? { queueV3: queue } : {};
    // Rewrite the file instead of deleting it: the app can be
    // killed between the reset and the next set, and a deleted
    // file would lose the preserved queue with it.
    save();
  },
  data: load,
  file,
};

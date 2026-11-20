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
    try {
      const parsed = JSON.parse(fs.readFileSync(file(), 'utf8'));
      // Only a plain object is a settings store (v5.0.3, fuzz
      // finding): valid JSON scalars and arrays parse fine and
      // then bricked every get/set - `key in null` throws, and a
      // named property assigned onto an array silently never
      // reaches the disk. Anything else resets to defaults.
      data_ = (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
    } catch (_) {
      data_ = {};
    }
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
    load();
    data_[key] = value;
    save();
  },
  reset() {
    data_ = {};
    try { fs.rmSync(file(), { force: true }); } catch (_) { /* ignore */ }
  },
  data: load,
  file,
};

// Test-only shim (Windows): several suites install a fake yt-dlp as a
// #!/bin/sh script named yt-dlp.exe. CreateProcess cannot run that
// (spawn UNKNOWN), so route shebang files through Git's sh. Real PE
// binaries are untouched. Loaded via --require before any test file.
'use strict';
const cp = require('node:child_process');
const fs = require('node:fs');
const SH_CANDIDATES = [
  'C:\\Program Files\\Git\\bin\\sh.exe',
  'C:\\Program Files\\Git\\usr\\bin\\sh.exe',
];
const SH = SH_CANDIDATES.find((p) => fs.existsSync(p));
function isShebangFile(cmd) {
  try {
    if (typeof cmd !== 'string' || !fs.existsSync(cmd)) return false;
    const fd = fs.openSync(cmd, 'r');
    const buf = Buffer.alloc(2);
    fs.readSync(fd, buf, 0, 2, 0);
    fs.closeSync(fd);
    return buf.toString() === '#!';
  } catch (_) { return false; }
}
function rewrite(cmd, args) {
  if (process.platform === 'win32' && SH && isShebangFile(cmd)) {
    return [SH, [cmd, ...(args || [])]];
  }
  return [cmd, args];
}
for (const name of ['spawn', 'execFile', 'spawnSync', 'execFileSync']) {
  const orig = cp[name];
  cp[name] = function (cmd, args, ...rest) {
    if (Array.isArray(args)) {
      const [c, a] = rewrite(cmd, args);
      return orig.call(this, c, a, ...rest);
    }
    return orig.call(this, cmd, args, ...rest);
  };
}

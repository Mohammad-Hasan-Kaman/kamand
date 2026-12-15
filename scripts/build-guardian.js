'use strict';
/**
 * Kamand - build the aether guardian (6.2.20).
 *
 * native/kamand-guardian.cs is compiled with the .NET Framework C#
 * compiler that ships with Windows (csc.exe) into
 * vendor/guardian/kamand-guardian.exe, which electron-builder then
 * copies with the rest of vendor/. Runs from "predist" before the
 * vendor guard, so an installer can never ship without the
 * guardian that binds Aether's process tree to the app lifetime.
 * A missing compiler fails the build loudly instead of silently
 * shipping an unguarded tunnel.
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

function findCsc(env = process.env) {
  const windir = env.WINDIR || env.SystemRoot || 'C:\\Windows';
  const candidates = [
    path.join(windir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    path.join(windir, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
  ];
  return candidates.find((c) => fs.existsSync(c)) || null;
}

function buildGuardian(root = path.join(__dirname, '..')) {
  const csc = findCsc();
  if (!csc) {
    throw new Error('csc.exe not found under %WINDIR%\\Microsoft.NET - cannot build kamand-guardian.exe');
  }
  const src = path.join(root, 'native', 'kamand-guardian.cs');
  const outDir = path.join(root, 'vendor', 'guardian');
  const out = path.join(outDir, 'kamand-guardian.exe');
  fs.mkdirSync(outDir, { recursive: true });
  execFileSync(csc, ['/nologo', '/optimize+', '/target:exe', `/out:${out}`, src],
    { stdio: 'inherit', windowsHide: true });
  const st = fs.statSync(out);
  if (!st.isFile() || st.size < 5000) {
    throw new Error(`kamand-guardian.exe build produced a suspicious file (${st.size} bytes)`);
  }
  return out;
}

if (require.main === module) {
  try {
    const out = buildGuardian();
    console.log(`guardian ok: ${out}`);
  } catch (e) {
    console.error(`GUARDIAN BUILD FAILED - refusing to build an installer without it: ${e.message}`);
    process.exit(1);
  }
}

module.exports = { buildGuardian, findCsc };

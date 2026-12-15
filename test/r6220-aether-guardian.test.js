// 6.2.20: Aether must never orphan (owner order 2026-12-15
// 13:03, after six orphan translator Aethers held every tunnel
// port). Measured on the owner's PC the same day: Kamand's
// Aether exits ~0.5 s after the main process is killed, but its
// own child psiphon-tunnel-core.exe stayed alive as an orphan.
// Every core therefore starts through kamand-guardian.exe, which
// assigns it to a Job Object with KILL_ON_JOB_CLOSE before it
// runs; normal quit, crash, and kill then end the whole tree.
// These tests pin the wiring; the live kill proof runs on the
// owner's PC against the installed app.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const tunnel = fs.readFileSync(path.join(root, 'src', 'tunnel.js'), 'utf8');
const guardian = fs.readFileSync(path.join(root, 'native', 'kamand-guardian.cs'), 'utf8');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const checkVendor = require('../scripts/check-vendor');
const { findCsc } = require('../scripts/build-guardian');

test('all three Aether spawns go through the guardian helper', () => {
  const calls = tunnel.match(/this\._spawnAether\(args, cwd\)/g) || [];
  assert.equal(calls.length, 3, 'main, Psiphon chain and country exit');
  // The only direct spawn of the core binary is the documented
  // missing-guardian fallback inside _spawnAether itself.
  const direct = tunnel.match(/spawn\(this\.binPath, args/g) || [];
  assert.equal(direct.length, 1);
  assert.match(tunnel, /'--parent', String\(process\.pid\), '--cwd', cwd, '--', this\.binPath, \.\.\.args/);
  assert.match(tunnel, /path\.join\(this\.vendorDir, 'guardian', 'kamand-guardian\.exe'\)/);
});

test('guardian binds the tree with KILL_ON_JOB_CLOSE before resuming', () => {
  assert.match(guardian, /JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x00002000/);
  assert.match(guardian, /CreateJobObject/);
  assert.match(guardian, /CREATE_SUSPENDED/);
  const assign = guardian.indexOf('AssignProcessToJobObject(job, pi.hProcess)');
  const resume = guardian.indexOf('ResumeThread(pi.hThread)');
  assert.ok(assign > 0 && resume > assign, 'assigned to the job before it runs');
  // Parent death is watched explicitly, and a dead parent means
  // the core is never started at all.
  assert.match(guardian, /WaitForMultipleObjects\(2, new\[\] \{ parent, pi\.hProcess \}/);
  assert.match(guardian, /parent already exited, not starting core/);
  assert.match(guardian, /SPDX-License-Identifier: GPL-3\.0-only/);
});

test('installer cannot ship without the guardian', () => {
  assert.match(pkg.scripts.predist, /build-guardian\.js && node scripts\/check-vendor\.js/);
  assert.deepEqual(checkVendor.REQUIRED_LOCAL, [['guardian/kamand-guardian.exe', 5000]]);
  const problems = checkVendor.checkVendor(path.join(root, 'vendor'));
  assert.ok(!problems.some((p) => p.includes('kamand-guardian')),
    `guardian present in vendor/: ${problems.join('; ')}`);
});

test('guardian build finds the Windows C# compiler', () => {
  if (process.platform !== 'win32') return;
  assert.ok(findCsc(), 'csc.exe under %WINDIR%\\Microsoft.NET');
});

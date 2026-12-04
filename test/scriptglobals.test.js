'use strict';
/**
 * The renderer loads the shared src/*.js modules as classic scripts in
 * ONE global scope (renderer/index.html, in order). A top-level name
 * declared twice across those files kills the later script with
 * "Identifier ... has already been declared" and its window.Kaman*
 * export silently never appears — this exact bug shipped in the first
 * v4.5 build (sitedata.js and providers.js both declared `const api`,
 * so KamanProviders was undefined and the History page crashed).
 * Node's require() can never see it; this test replays the browser's
 * loading model in a single vm context.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');

function rendererScriptFiles() {
  const html = fs.readFileSync(path.join(ROOT, 'renderer', 'index.html'), 'utf8');
  const files = [];
  for (const m of html.matchAll(/<script src="\.\.\/(src\/[a-z0-9.-]+\.js)"><\/script>/g)) {
    files.push(m[1]);
  }
  return files;
}

test('shared src scripts load together in one global scope (browser model)', () => {
  const files = rendererScriptFiles();
  assert.ok(files.length >= 10, `expected the shared modules, got ${files.length}`);
  const sandbox = {};
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.console = console;
  sandbox.setTimeout = setTimeout;
  sandbox.clearTimeout = clearTimeout;
  vm.createContext(sandbox);
  for (const rel of files) {
    const code = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    vm.runInContext(code, sandbox, { filename: rel });
  }
  const expected = [
    'KamanSiteData', 'KamanProviders', 'KamanQueue', 'KamanAccounts',
    'KamanRoutes', 'KamanFiles', 'KamanGplay',
    'KamanIg', 'KamanGithub', 'KamanServices', 'KamanPageScan',
  ];
  for (const name of expected) {
    assert.ok(sandbox[name] && typeof sandbox[name] === 'object', `${name} missing after script load`);
  }
  assert.equal(typeof sandbox.KamanProviders.getProvider, 'function');
  assert.equal(sandbox.KamanProviders.getProvider('vimeo').id, 'vimeo');
  assert.equal(sandbox.KamanSiteData.domainFor('ARDMediathek'), 'ardmediathek.de');
});

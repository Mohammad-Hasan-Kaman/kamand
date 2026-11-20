'use strict';
/* The renderer loads every src script as a classic script into
 * ONE shared global scope, in index.html's order. A helper name
 * declared by two of them silently resolves to the LAST loaded
 * version for every caller - including providers.isBlocked,
 * whose trailing-dot-proof hostOf was replaced that way by
 * github.js's plainer one, waving a dotted blocked host past
 * the renderer's blocklist mirror (v5.0.4, live finding). This
 * test replays the real load order in a vm context and pins the
 * behaviour the collision broke. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'renderer', 'index.html'), 'utf8');
const srcs = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)]
  .map((m) => m[1])
  .filter((s) => s.startsWith('../src/'));

function loadRendererGlobals() {
  const sandbox = { console, URL, setTimeout, clearTimeout };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  for (const rel of srcs) {
    const code = fs.readFileSync(path.join(root, 'renderer', rel), 'utf8');
    vm.runInContext(code, sandbox, { filename: rel });
  }
  return sandbox;
}

test('renderer globals: the blocklist mirror survives the shared scope', () => {
  const w = loadRendererGlobals();
  const P = w.KamanProviders;
  assert.ok(P, 'providers registered its window export');
  assert.equal(P.isBlocked('https://pornhub.com/'), true);
  assert.equal(P.isBlocked('https://pornhub.com./'), true,
    'a trailing-dot blocked host stays blocked in the renderer scope');
  assert.equal(P.isBlocked('https://pornhub.com../'), true);
  assert.equal(P.isBlocked('https://www.youtube.com/watch?v=x'), false);
  assert.equal(P.hostOf('https://www.pinterest.com./pin/1'), 'pinterest.com');
});

test('renderer globals: sibling helpers keep their own hosts straight', () => {
  const w = loadRendererGlobals();
  assert.equal(w.KamanGithub.parseReleaseUrl('https://github.com/a/b/releases/tag/v1').tag, 'v1');
  assert.equal(w.KamanGithub.parseReleaseUrl('https://github.com./a/b/releases/tag/v1'), null,
    'github parsing uses its own host rule, not a shadowed one');
  assert.ok(w.KamanProviders.detect('https://www.tiktok.com/@a/video/1'));
});

test('styles: an empty URL field in an RTL UI shows its placeholder on the right', () => {
  const css = fs.readFileSync(path.join(root, 'renderer', 'styles.css'), 'utf8');
  assert.match(css, /html\[dir="rtl"\] \.url-input:placeholder-shown \{\s*direction: rtl;\s*text-align: right;/,
    'the placeholder-shown flip keeps the URL field LTR only once it has content');
});

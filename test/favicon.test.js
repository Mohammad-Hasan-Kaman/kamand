'use strict';
/**
 * Regression guard for the v4.0.1 "broken glyph on site tiles" fix.
 *
 * faviconImg() lives in renderer/app.js, which needs a full DOM and
 * is not loaded by the vm-based renderer tests. These are source-level
 * assertions instead. They pin the behaviours the fix relies on:
 * - the img starts pending/invisible and CSS reveals only .fav-ok;
 * - the fallback chain (own favicon.ico -> DDG ip3 -> remove) exists;
 * - the chain and the reveal are wired from JS listeners, NOT inline
 *   onload/onerror attributes - the page CSP (script-src 'self')
 *   silently blocks inline handlers, which is why the v4 inline
 *   onerror never ran and failed tiles kept the broken glyph.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const appJs = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'styles.css'), 'utf8');

function faviconFn() {
  const start = appJs.indexOf('function faviconImg(');
  assert.notEqual(start, -1, 'faviconImg() not found in renderer/app.js');
  return appJs.slice(start, appJs.indexOf('\n}', start));
}

/* v4.6: the chain markup moved into faviconImgForDomain(domain) -
 * faviconImg(name) resolves the name (platform logo or site domain)
 * and delegates. Chain assertions read the domain function. */
function faviconDomainFn() {
  const start = appJs.indexOf('function faviconImgForDomain(');
  assert.notEqual(start, -1, 'faviconImgForDomain() not found in renderer/app.js');
  return appJs.slice(start, appJs.indexOf('\n}', start));
}

test('favicon img starts pending, points at the site itself, carries its domain', () => {
  const fn = faviconDomainFn();
  assert.match(fn, /class="site-favicon fav-pending"/, 'img must carry fav-pending');
  assert.match(fn, /src="https:\/\/\$\{d\}\/favicon\.ico"/, 'chain must start at the site itself');
  assert.match(fn, /data-domain="\$\{d\}"/, 'img must carry data-domain for the DDG step');
});

test('favicon markup has no CSP-blocked inline handlers', () => {
  const fn = faviconDomainFn();
  assert.doesNotMatch(fn, /onload=/, 'inline onload is blocked by CSP - reveal must be a JS listener');
  assert.doesNotMatch(fn, /onerror=/, 'inline onerror is blocked by CSP - chain must be a JS listener');
});

test('favicon chain + reveal are wired as capture-phase document listeners', () => {
  assert.match(appJs, /document\.addEventListener\('load',/, 'a load listener must exist');
  assert.match(appJs, /document\.addEventListener\('error',/, 'an error listener must exist');
  assert.match(appJs, /classList\.add\('fav-ok'\)/, 'load listener must reveal via fav-ok');
  assert.match(appJs, /img\.dataset\.ddg/, 'error listener must track the DDG step');
  assert.match(appJs, /icons\.duckduckgo\.com\/ip3\/\$\{img\.dataset\.domain\}\.ico/,
    'error listener must fall back to DDG ip3 for the img domain');
  assert.match(appJs, /img\.remove\(\)/, 'error listener must end by removing the img (letter tile remains)');
});

/* v4.3: the bundled harvest icon leads the chain. A tile whose
 * domain is in the packaging-time manifest renders the local file
 * first (data-stage="bundled"); a failure there steps INTO the
 * live chain instead of ending it. Directory entries that are main
 * platforms reuse their bundled platform logo. */
test('favicon chain: bundled icon first, live chain as its fallback (v4.3)', () => {
  const fn = faviconDomainFn();
  assert.match(fn, /siteIconManifest\[domain\]/, 'faviconImgForDomain must consult the bundled manifest');
  assert.match(fn, /data-stage="bundled"/, 'bundled imgs must carry the bundled stage');
  assert.match(fn, /src="assets\/site-icons\/\$\{esc\(bundled\)\}"/, 'bundled imgs must point at the local file');
  assert.match(faviconFn(), /SITE_PLATFORM_LOGOS/, 'main platforms in the directory must reuse their bundled logo');
  assert.match(faviconFn(), /faviconImgForDomain\(siteDomain\(name\)\)/,
    'faviconImg must delegate plain sites to the domain chain');
  assert.match(appJs, /img\.dataset\.stage === 'bundled'/,
    'the error listener must step a failed bundled icon into the live chain');
  assert.match(appJs, /await K\.siteIcons\(\)/, 'the manifest must load through the IPC bridge');
  assert.match(appJs, /await loadSiteIcons\(\);/,
    'the icon manifest must load before the services grid repaints');
});

test('row thumbs carry no inline onerror and start pending (v4.0.1 sibling fix)', () => {
  assert.doesNotMatch(appJs, /onerror="/, 'inline onerror is blocked by CSP - removal must be a JS listener');
  const templates = appJs.match(/class="row-thumb thumb-img thumb-pending"/g) || [];
  assert.equal(templates.length, 6,
    'queue, history, listing, library, Instagram-item and Pinterest-pin row thumbs must all start pending');
  assert.match(appJs, /img\.className = 'row-thumb thumb-img thumb-pending'/,
    'the history row local-file thumb (created in JS) must start pending too');
  assert.doesNotMatch(appJs, /removeAttribute\('onerror'\)/, 'dead attribute cleanup must be gone');
});

test('capture listeners reveal loaded row thumbs and remove failed ones', () => {
  assert.match(appJs, /classList\.contains\('thumb-img'\)[\s\S]{0,120}classList\.add\('thumb-ok'\)/,
    'load listener must reveal a loaded row thumb via thumb-ok');
  assert.match(appJs, /classList\.remove\('thumb-pending'\)/, 'load listener must clear thumb-pending');
  // v4.2: a failed row thumb first tries its data-fb fallback source
  // (the history local/remote pair); only a thumb with no fallback
  // left is removed.
  assert.match(appJs, /img\.dataset\.fb/,
    'error listener must consult the data-fb fallback before removing a row thumb');
  assert.match(appJs, /img\.remove\(\)/,
    'error listener must still remove a row thumb once no source remains');
});

test('row-thumb CSS hides pending thumbs and fades in loaded ones', () => {
  // Round 7, item 38 (#39): the pending rule is one combined
  // selector now - .row-thumb.thumb-pending shares its rule with
  // the preview/playlist thumbs (.thumb-img) - and a thumb still
  // pending after 15 s is dropped by armThumbTimeout in app.js.
  const pending = css.match(/\.row-thumb\.thumb-pending[^{]*\{[^}]*opacity:\s*0[^}]*\}/);
  assert.ok(pending, '.row-thumb.thumb-pending rule missing');
  const ok = css.match(/\.row-thumb\.thumb-ok\s*\{[^}]*\}/);
  assert.ok(ok, '.row-thumb.thumb-ok rule missing');
  assert.match(ok[0], /opacity:\s*1/, 'loaded row thumb must end at opacity 1');
  assert.match(appJs, /function armThumbTimeout\(img\)/, 'the 15 s pending-thumb timeout must exist');
  assert.match(appJs, /armThumbTimeout\(qs\('img\.row-thumb'/, 'row thumbs must arm the timeout');
});

test('v4.1: a loaded favicon hides the tile letters (no double image)', () => {
  // Letters are wrapped in a .site-letters span everywhere the
  // favicon+letter pair appears, so they can be hidden as a unit.
  assert.match(appJs, /class="site-letters"/, 'site tiles must wrap letters in .site-letters');
  assert.match(appJs, /<span class="site-letters">\$\{esc\(siteLetters\(name\)\)\}<\/span>/,
    'the site page header must wrap letters in .site-letters too');
  // The load listener marks the tile .fav-shown once its icon lands.
  assert.match(appJs, /closest\('\.site-ico'\)/, 'load listener must find the tile icon box');
  assert.match(appJs, /classList\.add\('fav-shown'\)/, 'load listener must add fav-shown');
  // ... and CSS hides the letters of a tile whose favicon is shown.
  const rule = css.match(/\.site-ico\.fav-shown \.site-letters\s*\{[^}]*\}/);
  assert.ok(rule, '.site-ico.fav-shown .site-letters rule missing');
  assert.match(rule[0], /visibility:\s*hidden/, 'shown favicon must hide the letters');
});

test('site-favicon CSS hides pending icons and fades in loaded ones', () => {
  const base = css.match(/\.site-favicon\s*\{[^}]*\}/);
  assert.ok(base, '.site-favicon rule missing');
  assert.match(base[0], /opacity:\s*0/, 'pending favicon must start at opacity 0');
  const ok = css.match(/\.site-favicon\.fav-ok\s*\{[^}]*\}/);
  assert.ok(ok, '.site-favicon.fav-ok rule missing');
  assert.match(ok[0], /opacity:\s*1/, 'loaded favicon must end at opacity 1');
});

'use strict';
/* r7b renderer/main static tests (round 7 wave 2): the patches and
 * UI changes are present in the source, and the old shapes are
 * gone. Behavioural checks live in the headless-Electron run
 * (r7b-verify.js); these guard the merge against regressions. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const app = read('renderer/app.js');
const html = read('renderer/index.html');
const main = read('main.js');

function has(hay, needle, label) {
  assert.ok(hay.includes(needle), `missing: ${label || needle}`);
}
function lacks(hay, needle, label) {
  assert.ok(!hay.includes(needle), `still present: ${label || needle}`);
}
function count(hay, needle) {
  return hay.split(needle).length - 1;
}

test('P1-P4 are in main.js', () => {
  has(main, "'--max-time', '15'", 'P1 probe 15s');
  has(main, 'if (alive) systemProxyAliveCache.set', 'P1 no cache on failure');
  has(main, 'async function liveSystemProxy(url)', 'liveSystemProxy helper');
  has(main, 'github.curlArgsFor(apiUrl, proxy)', 'P2 per-route curl');
  has(main, "throw new Error('github-rate-limited')", 'P2 rate-limit error');
  has(main, 'streammatch.noMatchInfo(source, query, url)', 'P3 no-match object');
  has(main, 'liveSystemProxy(url)', 'P4 system-proxy retry');
  lacks(main, "'--max-time', '8'", 'old 8s probe gone');
});

test('P5-P8 are in the renderer', () => {
  has(app, '...(input.sourceUrl ? { sourceUrl: input.sourceUrl } : {})', 'P5 sourceUrl');
  has(app, '...(input.pkg ? { pkg: input.pkg } : {})', 'P5 pkg');
  has(app, '...(Array.isArray(input.parts) ? { parts: input.parts } : {})', 'P5 parts');
  has(app, 'sourceUrl: sourceUrl || info.url || \'\'', 'P6 mountIg sourceUrl');
  has(app, "kind: 'play-bundle', formatId: 'bundle'", 'P7 bundle job');
  lacks(app, 'for (const f of files)', 'P7 per-file loop gone');
  has(app, "if (/no-media-found/.test(m)) return T.noMediaFound || m;", 'P8 no-media');
  has(app, "if (/github-rate-limited/.test(m)) return T.githubRateLimited || m;", 'P8 rate-limit');
  has(app, "if (/ig-audio-missing/.test(m)) return T.igAudioMissing || m;", 'P8 ig-audio');
  has(app, 'T.redditLoginNeeded', 'P8 reddit mapping');
});

test('item 9: one subtitle select, no subtitle-mode select', () => {
  lacks(app, 'data-role="subsmode"', 'no subsmode select');
  lacks(app, 'subsModeSel', 'no subsModeSel lookup');
  assert.equal(count(app, 'data-role="sublang"'), 2, 'one select + one lookup');
  has(app, "subsMode: subSel && subSel.value ? 'separate' : 'disabled'", 'mode derived');
});

test('item 19: eta/speed clear on every completion path', () => {
  has(app, "const running = j.status === 'downloading' || j.status === 'merging';", 'guard');
  // Round 19, item 6 (updated): the guard gained a staleness
  // term - a downloading job with no progress line for 15 s drops
  // its speed and ETA; the running-only guard itself is unchanged.
  // Round 20, item 6 (updated): the guard gained a frozen term
  // too - the engine flags values repeated unchanged for 5 s, and
  // the rates go at once instead of waiting out the 15 s.
  has(app, "qs('[data-f=\"eta\"]', el).textContent = running && !stale && !frozen && j.eta", 'eta guarded');
  has(app, "qs('[data-f=\"speed\"]', el).textContent = running && !stale && !frozen && j.speedKb", 'speed guarded');
  assert.ok(count(app, "j.eta = ''; j.speedKb = 0;") >= 6, 'clears on done/canceled/failed/retry/resume');
});

test('item 32: no-match card, never a dead end', () => {
  has(app, "if (info.matchStatus === 'none')", 'no-match branch');
  has(app, 'T.streamMatchNone', 'no-match copy');
  has(app, 'info.searchedTitle', 'searched title shown');
});

test('items 6/8/29: details + audio line + height-0 labels', () => {
  has(app, 'const scKind = FL.soundCloudKind(sourceUrl', 'preview scKind');
  has(app, 'info.audio.size', 'audio size shown');
  has(app, "(q.height || 0) > 0 ? q.height + 'p'", 'height-0 quality label');
  lacks(app, "mkQ(q.formatId, q.height + 'p'", 'unguarded height+p gone');
  assert.ok(!app.includes("esc(`${q.height}p`)"), 'pin 0p label gone');
  has(app, '<p class="preview-desc bidi">${esc(info.description)}</p>', 'pin description shown');
});

test('item 25/26: SoundCloud labels + playlist progress template', () => {
  has(app, 'j.scKind', 'queue scKind');
  has(app, 'h.scKind', 'history scKind');
  has(app, 'plScKind', 'playlist header kind');
  has(app, "(T.playlistProgress || '').replace('{done}', p.done)", 'progress parens');
  lacks(app, "T.playlistProgress || ''.replace", 'broken precedence gone');
});

test('item 22: open-site is login-or-nothing on the site page', () => {
  has(app, 'async function paintSiteLoginBtn()', 'login painter');
  has(app, 'curSiteMajor', 'major tracking');
  has(app, "ico.classList.add('logo-chip')", 'item 35 white chip');
  lacks(app, 'K.openExternal(`https://${curSiteDomain', 'open-site handler gone');
  lacks(app, "hsl(${siteHue(name)} 42% 30%)", 'item 35 pink hsl gone');
  has(html, 'data-i18n="siteLoginBtn"', 'site button key');
  lacks(html, 'data-i18n="openSite"', 'openSite key gone from HTML');
});

test('item 38: hanging thumbnails are dropped, not black boxes', () => {
  has(app, 'function armThumbTimeout(img)', 'helper');
  assert.ok(count(app, 'armThumbTimeout(') >= 8, 'armed on queue/history/pick-lists');
});

test('item 5: search section sits below the link input', () => {
  const pfUrl = html.indexOf('id="pf-url"');
  const search = html.indexOf('id="pf-search-section"');
  assert.ok(pfUrl > 0 && search > 0 && search > pfUrl, 'search below paste box');
});

test('item 38 follow-up (#39): header/preview covers share the thumb treatment', () => {
  // 6.1.48: one detail page for every platform - the pl-head
  // headers are gone, every cover rides .preview-media, and row
  // thumbs carry a row-thumb prefix before the shared classes.
  assert.ok(count(app, 'thumb-img thumb-pending') >= 5, 'cover imgs carry thumb classes');
  has(app, "armThumbTimeout(qs('.preview-media img', wrap))", 'preview cover armed');
  assert.ok(count(app, "armThumbTimeout(qs('.preview-media img', wrap))") >= 5,
    'every detail-page cover armed (pin/ig/playlist included)');
  assert.ok(!app.includes("qs('.pl-head img'"), 'the old pl-head headers are gone');
  has(app, "armThumbTimeout(qs('.preview-media img', wrap));\n  wireSaveDirRow(wrap, platform);\n  qs('[data-role=\"download\"]', wrap)", 'image card armed');
  const css = read('renderer/styles.css');
  has(css, '.preview-media img.thumb-pending, .pl-head img.thumb-pending { opacity: 0; }', 'pending covers hidden in css');
});

test('r7c inline copy is gone from the renderer', () => {
  lacks(app, 'R7C_STR', 'no R7C_STR');
  lacks(app, 'r7cStr(', 'no r7cStr calls');
});

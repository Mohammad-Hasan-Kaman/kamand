'use strict';
// Round 25, wave 1, U1 (hunt-engine-ui.md): the Pinterest / X-photo
// pin card rendered its description with .page-sub and a hard
// 280-character cut - no three-line clamp, no ellipsis, cut
// mid-word - while every other detail card uses .preview-desc.
// The fix: mountPin renders the full description with
// .preview-desc, exactly like mountPreview / mountImage /
// mountPlaylist / mountIg. The clamp itself lives in styles.css
// (.preview-desc, -webkit-line-clamp: 3); Chromium paints the
// ellipsis, so no JS truncation is needed or wanted. Source-level
// assertions, same convention as r23-ui-timer.test.js: no DOM,
// no Electron, no network.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const appSrc = read('renderer/app.js');
const css = read('renderer/styles.css');

// The mountPin body, from its definition to the next top-level
// function, so the assertions pin the card itself and not some
// other card that happens to share a class name.
const pinBody = appSrc.slice(
  appSrc.indexOf('function mountPin(mount, info, sourceUrl)'),
  appSrc.indexOf('\nfunction ', appSrc.indexOf('function mountPin(mount, info, sourceUrl)') + 1),
);

test('U1: mountPin renders the description with .preview-desc, full text', () => {
  assert.ok(pinBody.length > 0, 'mountPin exists in renderer/app.js');
  // 6.1.48: mountPin renders through the shared detailHeadHtml,
  // which owns the .preview-desc description (full text).
  assert.ok(pinBody.includes('detailHeadHtml(info, plat'),
    'mountPin renders through the shared detail head');
  const headStart = appSrc.indexOf('function detailHeadHtml(');
  assert.ok(headStart >= 0, 'detailHeadHtml exists in renderer/app.js');
  const headBody = appSrc.slice(headStart, appSrc.indexOf('\n/**', headStart));
  assert.ok(
    headBody.includes("${info.description ? `<p class=\"preview-desc bidi\">${esc(info.description)}</p>` : ''}"),
    'the detail head uses .preview-desc and the full description, like the other cards',
  );
});

test('U1: no hard character cut and no .page-sub description left in mountPin', () => {
  assert.ok(!pinBody.includes('slice(0, 280)'), 'the 280-character mid-word cut is gone from mountPin');
  assert.ok(!pinBody.includes('page-sub bidi'), 'no .page-sub description remains in mountPin');
  assert.ok(!appSrc.includes('description.slice(0, 280)'), 'no 280-character description cut remains anywhere in app.js');
});

test('U1: .preview-desc actually clamps to three lines with an ellipsis', () => {
  const rule = /\.preview-desc \{[^}]*\}/.exec(css);
  assert.ok(rule, '.preview-desc exists in styles.css');
  assert.ok(rule[0].includes('-webkit-line-clamp: 3'), '.preview-desc clamps to 3 lines');
  assert.ok(rule[0].includes('display: -webkit-box'), '.preview-desc is a -webkit-box, so the clamp applies');
  assert.ok(rule[0].includes('overflow: hidden'), '.preview-desc hides the overflow the clamp cuts off');
});

test('U1: every detail card that shows a description now uses .preview-desc', () => {
  // 6.1.48: three literal .preview-desc descriptions remain -
  // detailHeadHtml (shared by mountPlaylist, mountIg, mountPin,
  // mountGithub), mountPreview and mountImage.
  const uses = appSrc.match(/<p class="preview-desc bidi">\$\{esc\(info\.description\)\}<\/p>/g) || [];
  assert.equal(uses.length, 3,
    `expected 3 .preview-desc descriptions (detailHeadHtml, mountPreview, mountImage), got ${uses.length}`);
  for (const caller of ["detailHeadHtml(info, 'instagram'", 'detailHeadHtml(info, plat', 'detailHeadHtml(info, platform']) {
    assert.ok(appSrc.includes(caller), `a detail card renders through the shared head: ${caller}`);
  }
  assert.ok(!appSrc.includes('<p class="page-sub bidi">'),
    'no card renders a description with .page-sub any more');
});

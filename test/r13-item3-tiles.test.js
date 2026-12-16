'use strict';
/**
 * Round 13, item 3 tests (v6.1.13): popular-platform tile labels
 * clip at a 1008px window ("Google …", "Apple M…", "SoundCl…").
 *
 * The geometry then: at 1008px the sidebar is the 60px icon
 * rail (the <=1020px breakpoint) and the page keeps 26px of
 * padding per side, so the grid is 896px wide. The old 168px
 * minimum packed five columns in (tile ~171px), leaving the
 * name about 75px after the 56px icon, the gaps and the
 * padding - shorter than "SoundCloud" at 14px. The fix raised
 * the minimum to 200px: four columns, each name about 120px.
 *
 * 6.2.31 (ef4f70a) superseded that trade: with 21 tiles the
 * 200px grid pushed Home's scan card below the fold, so the
 * tiles went compact (172px minimum, 9px grid gap, 12px tile
 * padding, 10px flex gap) and the window now opens sized to
 * the screen's work area (cap 1400px, main.js) instead of the
 * old fixed size. At that default width the page is capped at
 * 1060px, the grid is 1008px wide, five columns of ~194px
 * leave the name ~104px - whole. A hand-shrunk ~1008px window
 * ellipsises the longest names again; that is the accepted
 * compact-Home trade, pinned here so it stays a decision.
 *
 * Widths below are measured, not guessed: the longest service
 * name is 11 characters ("Apple Music", "Google Play"), and
 * 9px per character at 14px semibold is a conservative Latin
 * width (measured ~7.5-8.5px/char in the UI font). The test
 * recomputes the layout from the stylesheet value at the
 * reported width and at the next breakpoint down.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const css = fs.readFileSync(path.join(root, 'renderer/styles.css'), 'utf8').replace(/\r\n/g, '\n');
const services = require('../src/services');

const LONGEST_NAME = Math.max(...services.SERVICES.map((s) => s.name.length));
const CHAR_PX = 9; // conservative per-character width at 14px semibold
const NEEDED_PX = LONGEST_NAME * CHAR_PX;

// Name width inside one tile: tile width minus its own padding
// (12px each side since 6.2.31), the big icon (56px) and the
// flex gap (10px). Sidebar is 236px (--sidebar-w), the 60px
// icon rail at <=1020px; the page itself caps at 1060px.
function nameWidthAt(windowPx, minColPx) {
  const sidebar = windowPx <= 1020 ? 60 : 236; // icon rail below 1020px
  const pagePad = windowPx <= 760 ? 14 : 26;
  const content = Math.min(windowPx - sidebar, 1060) - pagePad * 2;
  const cols = Math.max(1, Math.floor((content + 9) / (minColPx + 9)));
  const tile = (content - (cols - 1) * 9) / cols;
  return { content, cols, tile, name: tile - 24 - 56 - 10 };
}

test('r13 item 3: the longest service name is the one the report clipped', () => {
  assert.equal(LONGEST_NAME, 11, 'Apple Music / Google Play are 11 chars');
  assert.ok(services.SERVICES.some((s) => s.name === 'SoundCloud'));
  assert.ok(services.SERVICES.some((s) => s.name === 'Apple Music'));
  assert.ok(services.SERVICES.some((s) => s.name === 'Google Play'));
});

test('r13 item 3: the compact grid fits every name at the default window', () => {
  const m = /\.pop-grid\s*\{[^}]*minmax\((\d+)px,\s*1fr\)/.exec(css);
  assert.ok(m, 'a .pop-grid minmax rule exists');
  const minCol = Number(m[1]);
  assert.equal(minCol, 172, 'the 6.2.31 compact minimum');
  // Default open: work-area width capped at 1400px (main.js).
  const atDefault = nameWidthAt(1400, minCol);
  assert.equal(atDefault.cols, 5, `default window holds 5 columns at min ${minCol}px`);
  assert.ok(atDefault.name >= NEEDED_PX,
    `name width ${atDefault.name.toFixed(1)}px at the default window must fit ${NEEDED_PX}px (${LONGEST_NAME} chars)`);
});

test('r13 item 3: the same minimum holds at the next breakpoint down', () => {
  const m = /\.pop-grid\s*\{[^}]*minmax\((\d+)px,\s*1fr\)/.exec(css);
  const minCol = Number(m[1]);
  for (const w of [760, 500, 400]) {
    const g = nameWidthAt(w, minCol);
    assert.ok(g.name >= NEEDED_PX,
      `name width ${g.name.toFixed(1)}px at ${w}px must fit ${NEEDED_PX}px`);
  }
});

test('r13 item 3: the old 168px minimum really did clip (the regression guard)', () => {
  const old = nameWidthAt(1008, 168);
  assert.equal(old.cols, 5, 'the old minimum packed five columns at a 1008px window');
  assert.ok(old.name < NEEDED_PX,
    `the old name width ${old.name.toFixed(1)}px is below the ${NEEDED_PX}px the names need`);
});

test('r13 item 3: the name stays single-line with an ellipsis (no wrap change)', () => {
  const m = /\.pop-name\s*\{([^}]*)\}/.exec(css);
  assert.ok(m, 'a .pop-name rule exists');
  assert.ok(/white-space:\s*nowrap/.test(m[1]), 'the name is still one line');
  assert.ok(/text-overflow:\s*ellipsis/.test(m[1]), 'overflow still ellipsises');
});

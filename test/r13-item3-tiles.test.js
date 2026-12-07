'use strict';
/**
 * Round 13, item 3 tests (v6.1.13): popular-platform tile labels
 * clip at a 1008px window ("Google …", "Apple M…", "SoundCl…").
 *
 * The geometry: at 1008px the sidebar is the 60px icon rail
 * (the <=1020px breakpoint) and the page keeps 26px of padding
 * per side, so the grid is 896px wide. The old 168px minimum
 * packed five columns in (tile ~171px), leaving the name about
 * 75px after the 56px icon, the gaps and the padding - shorter
 * than "SoundCloud" at 14px. The fix raises the minimum to
 * 200px: four columns, each name about 120px.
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
// (14px each side), the big icon (56px) and the flex gap (12px).
function nameWidthAt(windowPx, minColPx) {
  const sidebar = windowPx <= 1020 ? 60 : 220; // icon rail below 1020px
  const pagePad = windowPx <= 760 ? 14 : 26;
  const content = windowPx - sidebar - pagePad * 2;
  const cols = Math.max(1, Math.floor((content + 10) / (minColPx + 10)));
  const tile = (content - (cols - 1) * 10) / cols;
  return { content, cols, tile, name: tile - 28 - 56 - 12 };
}

test('r13 item 3: the longest service name is the one the report clipped', () => {
  assert.equal(LONGEST_NAME, 11, 'Apple Music / Google Play are 11 chars');
  assert.ok(services.SERVICES.some((s) => s.name === 'SoundCloud'));
  assert.ok(services.SERVICES.some((s) => s.name === 'Apple Music'));
  assert.ok(services.SERVICES.some((s) => s.name === 'Google Play'));
});

test('r13 item 3: the grid minimum fits every name at the reported 1008px', () => {
  const m = /\.pop-grid\s*\{[^}]*minmax\((\d+)px,\s*1fr\)/.exec(css);
  assert.ok(m, 'a .pop-grid minmax rule exists');
  const minCol = Number(m[1]);
  const at1008 = nameWidthAt(1008, minCol);
  assert.equal(at1008.cols, 4, `1008px holds 4 columns at min ${minCol}px`);
  assert.ok(at1008.name >= NEEDED_PX,
    `name width ${at1008.name.toFixed(1)}px at 1008px must fit ${NEEDED_PX}px (${LONGEST_NAME} chars)`);
  assert.ok(minCol >= 200, 'the minimum column is at least 200px');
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
  assert.equal(old.cols, 5, 'the old minimum packed five columns at 1008px');
  assert.ok(old.name < NEEDED_PX,
    `the old name width ${old.name.toFixed(1)}px is below the ${NEEDED_PX}px the names need`);
});

test('r13 item 3: the name stays single-line with an ellipsis (no wrap change)', () => {
  const m = /\.pop-name\s*\{([^}]*)\}/.exec(css);
  assert.ok(m, 'a .pop-name rule exists');
  assert.ok(/white-space:\s*nowrap/.test(m[1]), 'the name is still one line');
  assert.ok(/text-overflow:\s*ellipsis/.test(m[1]), 'overflow still ellipsises');
});

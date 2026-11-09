'use strict';
/**
 * Unit tests for src/schedule.js - the one-shot download scheduler:
 * arming for the next occurrence (a time that already passed today
 * means tomorrow), holding while the target is ahead, firing once.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const S = require('../src/schedule');

// 2026-11-09 10:00 local time as the fixed "now" for most cases.
const NOW = new Date(2026, 10, 9, 10, 0, 0).getTime();
const at = (day, h, m) => new Date(2026, 10, day, h, m, 0).getTime();

test('parseTime: HH:MM to minutes; junk is null', () => {
  assert.equal(S.parseTime('07:30'), 450);
  assert.equal(S.parseTime('0:00'), 0);
  assert.equal(S.parseTime('23:59'), 1439);
  assert.equal(S.parseTime('24:00'), null);
  assert.equal(S.parseTime('7:60'), null);
  assert.equal(S.parseTime(''), null);
  assert.equal(S.parseTime('dinner'), null);
});

test('nextStart: a time still ahead today resolves to today', () => {
  assert.equal(S.nextStart('18:45', NOW), at(9, 18, 45));
});

test('nextStart: a time that already passed today means tomorrow', () => {
  assert.equal(S.nextStart('07:00', NOW), at(10, 7, 0));
  // exactly now is not "ahead" either
  assert.equal(S.nextStart('10:00', NOW), at(10, 10, 0));
});

test('nextStart: invalid time -> null', () => {
  assert.equal(S.nextStart('', NOW), null);
  assert.equal(S.nextStart('99:99', NOW), null);
});

test('gate: disabled or timeless -> idle, never holds', () => {
  assert.equal(S.gate({ enabled: false, time: '07:00', armedFor: 0 }, NOW).action, 'idle');
  assert.equal(S.gate({ enabled: true, time: '', armedFor: 0 }, NOW).action, 'idle');
  assert.equal(S.isHolding({ enabled: false, time: '07:00', armedFor: 0 }, NOW), false);
});

test('gate: enabling arms for the next occurrence and holds', () => {
  const g = S.gate({ enabled: true, time: '07:00', armedFor: 0 }, NOW);
  assert.equal(g.action, 'arm');
  assert.equal(g.target, at(10, 7, 0)); // past today -> tomorrow
  assert.equal(S.isHolding({ enabled: true, time: '07:00', armedFor: 0 }, NOW), true);
});

test('gate: armed and target ahead -> hold; target reached -> fire once', () => {
  const target = at(9, 18, 0);
  const state = { enabled: true, time: '18:00', armedFor: target };
  assert.deepEqual(S.gate(state, NOW), { action: 'hold', target });
  assert.equal(S.isHolding(state, NOW), true);
  // at the target the arm fires; after the caller clears it, an
  // un-armed state arms again only because it is still enabled -
  // the renderer clears by disarming, so this is the boot edge.
  assert.deepEqual(S.gate(state, target), { action: 'fire', target });
  assert.equal(S.isHolding(state, target), false);
});

test('transitions: arm -> hold -> manual disarm releases the queue', () => {
  // Enable: the settings handler stores enabled=true, armedFor=0,
  // and the tick arms for the next occurrence.
  let g = S.gate({ enabled: true, time: '18:00', armedFor: 0 }, NOW);
  assert.equal(g.action, 'arm');
  const armed = { enabled: true, time: '18:00', armedFor: g.target };
  // While the target is ahead the gate holds the queue.
  assert.equal(S.gate(armed, NOW).action, 'hold');
  assert.equal(S.isHolding(armed, NOW), true);
  // Manual disarm: the handler stores enabled=false and clears the
  // arm. The gate must report idle and NOT holding, so the wiring's
  // idle-branch pump lets the held jobs flow (the v4.1 live bug:
  // gate returned 'idle' and nothing ever pumped again).
  const disarmed = { enabled: false, time: '18:00', armedFor: 0 };
  assert.equal(S.gate(disarmed, NOW).action, 'idle');
  assert.equal(S.isHolding(disarmed, NOW), false);
  // Even if a stale arm somehow survived the disarm, a disabled
  // schedule never holds and never fires.
  const staleArm = { enabled: false, time: '18:00', armedFor: g.target };
  assert.equal(S.gate(staleArm, NOW).action, 'idle');
  assert.equal(S.isHolding(staleArm, NOW), false);
});

test('transitions: clearing the time while armed releases the queue', () => {
  // Arm for 18:00, then the user clears the time input: the handler
  // stores time='' and armedFor=0, still enabled. The gate must not
  // keep holding on the old arm.
  const g = S.gate({ enabled: true, time: '18:00', armedFor: 0 }, NOW);
  assert.equal(g.action, 'arm');
  const cleared = { enabled: true, time: '', armedFor: 0 };
  assert.equal(S.gate(cleared, NOW).action, 'idle');
  assert.equal(S.isHolding(cleared, NOW), false);
  // Same for an unparseable time left in the box.
  const junk = { enabled: true, time: 'soon', armedFor: 0 };
  assert.equal(S.gate(junk, NOW).action, 'idle');
  assert.equal(S.isHolding(junk, NOW), false);
});

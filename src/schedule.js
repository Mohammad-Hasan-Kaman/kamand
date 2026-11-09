'use strict';
/**
 * KamanTube - download start scheduler (shared, pure).
 *
 * IDM-style "start the queue at HH:MM". The model is a one-shot arm:
 *
 *   - enabling the scheduler (or changing the time, or booting with
 *     it enabled and nothing armed) arms it for the NEXT occurrence
 *     of the time - today when the time is still ahead, tomorrow
 *     when it has already passed;
 *   - while armed and the target is in the future, the queue holds:
 *     jobs stay queued and nothing starts;
 *   - when the target is reached the arm fires once (the caller
 *     clears it and pumps the queue) and stays cleared until the
 *     user re-arms by toggling the setting or changing the time.
 *
 * State lives in three settings: scheduleEnabled (bool),
 * scheduleTime ('HH:MM'), scheduleArmedFor (epoch ms, 0 = not
 * armed). This module is only the time math over those values, so
 * the renderer (window.KamanSchedule) and the unit tests share it.
 */

/** Minutes since midnight for an 'HH:MM' string, or null. */
function parseTime(str) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(str || '').trim());
  if (!m) return null;
  const h = parseInt(m[1], 10);
  const min = parseInt(m[2], 10);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

/**
 * Epoch ms of the next occurrence of 'HH:MM' strictly after `now`:
 * today's occurrence when it is still ahead, tomorrow's otherwise.
 * Null when the time string is invalid.
 */
function nextStart(timeStr, now) {
  const mins = parseTime(timeStr);
  if (mins === null || !Number.isFinite(now)) return null;
  const d = new Date(now);
  d.setHours(Math.floor(mins / 60), mins % 60, 0, 0);
  if (d.getTime() <= now) d.setDate(d.getDate() + 1);
  return d.getTime();
}

/**
 * The gate decision for one tick. Input: { enabled, time, armedFor }
 * plus the current time. Exactly one outcome:
 *   arm  - not armed yet: caller stores `target` as the arm and the
 *          queue holds until then;
 *   hold - armed, target still ahead: the queue keeps holding;
 *   fire - the armed target was reached: caller clears the arm and
 *          starts the queue;
 *   idle - scheduler off or unusable: nothing to do.
 */
function gate(state, now) {
  const s = state || {};
  if (!s.enabled) return { action: 'idle', target: 0 };
  const armedFor = Number.isFinite(s.armedFor) ? s.armedFor : 0;
  if (armedFor > 0) {
    return armedFor > now
      ? { action: 'hold', target: armedFor }
      : { action: 'fire', target: armedFor };
  }
  const target = nextStart(s.time, now);
  if (target === null) return { action: 'idle', target: 0 };
  return { action: 'arm', target };
}

/** True while the queue must not start anything. */
function isHolding(state, now) {
  const g = gate(state, now);
  return g.action === 'arm' || g.action === 'hold';
}

const scheduleApi = { parseTime, nextStart, gate, isHolding };
if (typeof module !== 'undefined' && module.exports) module.exports = scheduleApi;
if (typeof window !== 'undefined') window.KamanSchedule = scheduleApi;

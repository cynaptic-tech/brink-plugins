/**
 * The stopwatch, apart from the page so that tests can run it in Node (test/stopwatch.test.mjs).
 * Like a countdown it's an object the functions here never change, and they take the time as
 * `now`. The time is worked out from when it started, never by counting ticks.
 *
 *   { status, startedAt, banked, laps }
 *
 * - `status`: "ready" (at zero), "running" (since `startedAt`) or "paused".
 * - `banked`: the time from earlier runs, before the last pause.
 * - `laps`: each lap, oldest first, as `{ total, name }`: the total time at it, and what the user
 *   called it ("" for none: it's "Lap 3").
 */
import { cleanName } from './countdown.js';

/** How many laps the stopwatch keeps; past that, Lap does nothing. */
export const MAX_LAPS = 999;

/** A stopwatch at zero. */
export function newStopwatch() {
  return { status: 'ready', startedAt: null, banked: 0, laps: [] };
}

/** The time on the stopwatch at `now`, in milliseconds. */
export function elapsed(stopwatch, now) {
  if (stopwatch.status === 'running') return stopwatch.banked + Math.max(0, now - stopwatch.startedAt);
  return stopwatch.banked;
}

/** Starts it, or goes on after a pause. */
export function startStopwatch(stopwatch, now) {
  if (stopwatch.status === 'running') return stopwatch;
  return { ...stopwatch, status: 'running', startedAt: now };
}

export function pauseStopwatch(stopwatch, now) {
  if (stopwatch.status !== 'running') return stopwatch;
  return { ...stopwatch, status: 'paused', banked: elapsed(stopwatch, now), startedAt: null };
}

/** Back to zero, without laps. */
export function resetStopwatch() {
  return newStopwatch();
}

/** Marks a lap at `now`. Only while it runs. */
export function lap(stopwatch, now) {
  if (stopwatch.status !== 'running' || stopwatch.laps.length >= MAX_LAPS) return stopwatch;
  return { ...stopwatch, laps: [...stopwatch.laps, { total: elapsed(stopwatch, now), name: '' }] };
}

/** Calls lap `number` (from 1) `name`; "" goes back to "Lap 3". */
export function renameLap(stopwatch, number, name) {
  if (!stopwatch.laps[number - 1]) return stopwatch;
  return { ...stopwatch, laps: stopwatch.laps.map((each, index) => (index === number - 1 ? { ...each, name: cleanName(name) } : each)) };
}

/** What a lap is called: its name, or "Lap 3". */
export function lapLabel({ number, name }) {
  return name || `Lap ${number}`;
}

/** Whether there's anything to lose: it's running, or paused with time on it. */
export function isActive(stopwatch) {
  return stopwatch.status === 'running' || (stopwatch.status === 'paused' && stopwatch.banked > 0);
}

/**
 * The laps as a list shows them, newest first: `{ number, name, split, total }`, with `split` the
 * lap's own time and `total` the stopwatch's time at its end.
 */
export function lapRows(stopwatch) {
  const rows = stopwatch.laps.map(({ total, name }, index) => ({
    number: index + 1,
    name,
    split: total - (index > 0 ? stopwatch.laps[index - 1].total : 0),
    total,
  }));
  return rows.reverse();
}

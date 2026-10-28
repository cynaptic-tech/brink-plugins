/**
 * Tests for the stopwatch (stopwatch.js), on a made-up clock: starting, pausing, laps and reset.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  MAX_LAPS, elapsed, isActive, lap, lapRows, newStopwatch, pauseStopwatch, resetStopwatch, startStopwatch,
} from '../stopwatch.js';

const T = 1_800_000_000_000;

test('it starts at zero and counts from when it started', () => {
  const ready = newStopwatch();
  assert.equal(elapsed(ready, T), 0);
  assert.equal(isActive(ready), false);
  const running = startStopwatch(ready, T);
  assert.equal(elapsed(running, T + 1234), 1234);
  assert.equal(isActive(running), true);
  assert.equal(startStopwatch(running, T + 5000), running);
});

test('pausing banks the time; starting again goes on from it', () => {
  const paused = pauseStopwatch(startStopwatch(newStopwatch(), T), T + 2000);
  assert.equal(paused.status, 'paused');
  assert.equal(elapsed(paused, T + 60_000), 2000);
  assert.equal(isActive(paused), true);
  const again = startStopwatch(paused, T + 60_000);
  assert.equal(elapsed(again, T + 61_500), 3500);
  assert.equal(pauseStopwatch(paused, T + 70_000), paused);
});

test('laps are taken while it runs, and listed newest first with their own times', () => {
  let stopwatch = startStopwatch(newStopwatch(), T);
  stopwatch = lap(stopwatch, T + 10_000);
  stopwatch = lap(stopwatch, T + 25_000);
  stopwatch = pauseStopwatch(stopwatch, T + 30_000);
  assert.equal(lap(stopwatch, T + 40_000), stopwatch);
  stopwatch = startStopwatch(stopwatch, T + 100_000);
  stopwatch = lap(stopwatch, T + 104_000);
  assert.deepEqual(stopwatch.laps, [10_000, 25_000, 34_000]);
  assert.deepEqual(lapRows(stopwatch), [
    { number: 3, split: 9000, total: 34_000 },
    { number: 2, split: 15_000, total: 25_000 },
    { number: 1, split: 10_000, total: 10_000 },
  ]);
});

test('reset goes back to zero without laps', () => {
  const stopwatch = lap(startStopwatch(newStopwatch(), T), T + 1000);
  assert.deepEqual(resetStopwatch(stopwatch), newStopwatch());
});

test('laps stop at the most it keeps', () => {
  let stopwatch = startStopwatch(newStopwatch(), T);
  stopwatch = { ...stopwatch, laps: Array.from({ length: MAX_LAPS }, (_, index) => index) };
  assert.equal(lap(stopwatch, T + 1), stopwatch);
});

/**
 * Tests for Pomodoro (pomodoro.js), on a made-up clock: rounds of work and breaks, the long break
 * every few rounds, pausing, skipping, and the rounds done today.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MINUTE } from '../duration.js';
import {
  addRound, advancePomodoro, breakAfter, changeRound, localDay, newPomodoro, parseRoundsRecord, pausePomodoro,
  phaseLength, pomodoroProgress, pomodoroTimeLeft, resetPomodoro, roundsToday, shownRound, skipBreak, startPomodoro,
} from '../pomodoro.js';

const T = new Date(2026, 9, 27, 9, 0, 0).getTime(); // 9:00 on 27 October 2026, on this Mac's calendar.
const LENGTHS = { work: 25, shortBreak: 5, longBreak: 15, longBreakEvery: 4 };

test('it starts with round 1\'s work, ready', () => {
  const pomodoro = newPomodoro();
  assert.deepEqual(pomodoro, { phase: 'work', status: 'ready', round: 1, endsAt: null, left: null });
  assert.equal(pomodoroTimeLeft(pomodoro, LENGTHS, T), 25 * MINUTE);
  assert.equal(pomodoroProgress(pomodoro, LENGTHS, T), 0);
  assert.equal(phaseLength('short-break', LENGTHS), 5 * MINUTE);
  assert.equal(phaseLength('long-break', LENGTHS), 15 * MINUTE);
});

test('work runs from its end time, and pauses and goes on', () => {
  const running = startPomodoro(newPomodoro(), LENGTHS, T);
  assert.equal(running.endsAt, T + 25 * MINUTE);
  assert.equal(pomodoroTimeLeft(running, LENGTHS, T + 10 * MINUTE), 15 * MINUTE);
  assert.ok(Math.abs(pomodoroProgress(running, LENGTHS, T + 5 * MINUTE) - 0.2) < 1e-9);
  const paused = pausePomodoro(running, T + 10 * MINUTE);
  assert.equal(paused.status, 'paused');
  assert.equal(pomodoroTimeLeft(paused, LENGTHS, T + 60 * MINUTE), 15 * MINUTE);
  const resumed = startPomodoro(paused, LENGTHS, T + 60 * MINUTE);
  assert.equal(resumed.endsAt, T + 75 * MINUTE);
  assert.equal(startPomodoro(resumed, LENGTHS, T + 61 * MINUTE), resumed);
  // A phase that's over isn't paused: advancing moves on from it.
  assert.equal(pausePomodoro(running, T + 25 * MINUTE), running);
});

test('when work ends, the break starts by itself from that moment', () => {
  const running = startPomodoro(newPomodoro(), LENGTHS, T);
  assert.deepEqual(advancePomodoro(running, LENGTHS, T + 24 * MINUTE), { pomodoro: running, events: [] });

  // Noticed 2 minutes late: the break still started when work ended.
  const { pomodoro, events } = advancePomodoro(running, LENGTHS, T + 27 * MINUTE);
  assert.deepEqual(events, [{ type: 'work-done', at: T + 25 * MINUTE, round: 1, next: 'short-break', nextLength: 5 * MINUTE }]);
  assert.equal(pomodoro.phase, 'short-break');
  assert.equal(pomodoro.status, 'running');
  assert.equal(pomodoro.endsAt, T + 30 * MINUTE);
  assert.equal(pomodoro.round, 1);
});

test('when a break ends, the next round waits for Start', () => {
  const onBreak = advancePomodoro(startPomodoro(newPomodoro(), LENGTHS, T), LENGTHS, T + 25 * MINUTE).pomodoro;
  const { pomodoro, events } = advancePomodoro(onBreak, LENGTHS, T + 30 * MINUTE);
  assert.deepEqual(events, [{ type: 'break-done', at: T + 30 * MINUTE, phase: 'short-break' }]);
  assert.deepEqual(pomodoro, { phase: 'work', status: 'ready', round: 2, endsAt: null, left: null });
});

test('a Mac that slept through work and the break gets both, in order', () => {
  const running = startPomodoro(newPomodoro(), LENGTHS, T);
  const { pomodoro, events } = advancePomodoro(running, LENGTHS, T + 3 * 60 * MINUTE);
  assert.deepEqual(events.map((event) => event.type), ['work-done', 'break-done']);
  assert.equal(pomodoro.status, 'ready');
  assert.equal(pomodoro.round, 2);
});

test('every fourth round\'s break is the long one, and the set starts again after it', () => {
  assert.equal(breakAfter(1, LENGTHS), 'short-break');
  assert.equal(breakAfter(3, LENGTHS), 'short-break');
  assert.equal(breakAfter(4, LENGTHS), 'long-break');
  assert.equal(breakAfter(6, LENGTHS), 'long-break'); // The setting went down mid-set.

  let pomodoro = newPomodoro();
  let now = T;
  const breaks = [];
  for (let round = 1; round <= 5; round++) {
    pomodoro = startPomodoro(pomodoro, LENGTHS, now);
    now = pomodoro.endsAt;
    const afterWork = advancePomodoro(pomodoro, LENGTHS, now);
    breaks.push(afterWork.pomodoro.phase);
    now = afterWork.pomodoro.endsAt;
    pomodoro = advancePomodoro(afterWork.pomodoro, LENGTHS, now).pomodoro;
  }
  assert.deepEqual(breaks, ['short-break', 'short-break', 'short-break', 'long-break', 'short-break']);
  assert.equal(pomodoro.round, 2);
});

test('skipping a break makes the next round ready; work can\'t be skipped', () => {
  const working = startPomodoro(newPomodoro(), LENGTHS, T);
  assert.equal(skipBreak(working), working);
  const onBreak = advancePomodoro(working, LENGTHS, T + 25 * MINUTE).pomodoro;
  assert.deepEqual(skipBreak(onBreak), { phase: 'work', status: 'ready', round: 2, endsAt: null, left: null });
  const onLongBreak = { ...onBreak, phase: 'long-break', round: 4 };
  assert.equal(skipBreak(onLongBreak).round, 1);
});

test('reset goes back to round 1', () => {
  assert.deepEqual(resetPomodoro(), newPomodoro());
});

test('changed lengths apply from the next phase', () => {
  const running = startPomodoro(newPomodoro(), LENGTHS, T);
  const shorter = { ...LENGTHS, work: 10, shortBreak: 2 };
  assert.equal(pomodoroTimeLeft(running, shorter, T), 25 * MINUTE);
  const { pomodoro } = advancePomodoro(running, shorter, T + 25 * MINUTE);
  assert.equal(pomodoro.endsAt, T + 27 * MINUTE);
});

test('rounds done today, counted on this Mac\'s calendar', () => {
  assert.equal(localDay(T), '2026-10-27');
  assert.equal(localDay(new Date(2026, 0, 5, 23, 59).getTime()), '2026-01-05');

  let record = null;
  assert.equal(roundsToday(record, T), 0);
  record = addRound(record, T);
  record = addRound(record, T + 30 * MINUTE);
  assert.deepEqual(record, { day: '2026-10-27', rounds: 2 });
  assert.equal(roundsToday(record, T + 60 * MINUTE), 2);

  // Tomorrow it starts again.
  const tomorrow = new Date(2026, 9, 28, 8, 0).getTime();
  assert.equal(roundsToday(record, tomorrow), 0);
  assert.deepEqual(addRound(record, tomorrow), { day: '2026-10-28', rounds: 1 });

  // A round that ended before midnight, noticed after, counts for its own day; one from a day
  // before the record's changes nothing.
  const lateYesterday = new Date(2026, 9, 26, 23, 50).getTime();
  assert.deepEqual(addRound(null, lateYesterday), { day: '2026-10-26', rounds: 1 });
  assert.equal(addRound(record, lateYesterday), record);
});

test('the round changes by one, from 1 to the rounds in a set, whatever the phase', () => {
  const ready = newPomodoro();
  assert.equal(changeRound(ready, -1, LENGTHS), ready);
  const second = changeRound(ready, 1, LENGTHS);
  assert.deepEqual(second, { ...ready, round: 2 });
  assert.equal(changeRound({ ...ready, round: 4 }, 1, LENGTHS).round, 4);

  // Running work goes on as it was; the round decides the break after it.
  const running = startPomodoro(changeRound(changeRound(second, 1, LENGTHS), 1, LENGTHS), LENGTHS, T);
  assert.equal(running.round, 4);
  assert.equal(running.endsAt, T + 25 * MINUTE);
  const { pomodoro, events } = advancePomodoro(running, LENGTHS, T + 25 * MINUTE);
  assert.equal(events[0].next, 'long-break');
  assert.equal(pomodoro.phase, 'long-break');

  // In a break, it changes the round the break follows: the next is one more.
  const inBreak = changeRound(pomodoro, -2, LENGTHS);
  assert.equal(inBreak.phase, 'long-break');
  assert.equal(inBreak.round, 2);
  assert.equal(inBreak.endsAt, pomodoro.endsAt);
});

test('a round past a set made shorter shows as the last, and steps from there', () => {
  const lengths = { ...LENGTHS, longBreakEvery: 3 };
  const fifth = { ...newPomodoro(), round: 5 };
  assert.equal(shownRound(fifth, lengths), 3);
  assert.equal(changeRound(fifth, -1, lengths).round, 2);
  assert.equal(changeRound(fifth, 1, lengths).round, 3);
});

test('a stored rounds record is checked', () => {
  assert.deepEqual(parseRoundsRecord({ day: '2026-10-27', rounds: 3 }), { day: '2026-10-27', rounds: 3 });
  for (const value of [null, 3, [], {}, { day: 'today', rounds: 3 }, { day: '2026-10-27', rounds: -1 }, { day: '2026-10-27', rounds: 1.5 }]) {
    assert.equal(parseRoundsRecord(value), null, JSON.stringify(value));
  }
});

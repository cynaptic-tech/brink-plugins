/**
 * Tests for what a tab tells Brink (summary.js): its title, status line and busy text, and the
 * pop-up when time's up.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { finishDue, pauseCountdown, startCountdown } from '../countdown.js';
import { MINUTE, SECOND } from '../duration.js';
import { advancePomodoro, newPomodoro, pausePomodoro, startPomodoro } from '../pomodoro.js';
import { DEFAULT_SETTINGS } from '../settings.js';
import { newStopwatch, pauseStopwatch, resetStopwatch, startStopwatch } from '../stopwatch.js';
import {
  alertFor, busyFor, countdownEvent, joinWords, pomodoroEvent, runningClocks, statusFor, titleFor,
} from '../summary.js';

const T = 1_800_000_000_000;
const idle = { countdowns: [], stopwatch: newStopwatch(), pomodoro: newPomodoro() };
const tea = startCountdown({ id: 1, name: 'Tea', duration: 3 * MINUTE }, T);
const eggs = startCountdown({ id: 2, name: 'Eggs', duration: 7 * MINUTE }, T);
const unnamed = startCountdown({ id: 3, duration: 10 * MINUTE }, T);
const working = startPomodoro(newPomodoro(), DEFAULT_SETTINGS, T + MINUTE);

test('the title is the time left on whatever ends soonest', () => {
  assert.equal(titleFor(idle, T), null);
  assert.equal(titleFor({ ...idle, countdowns: [eggs, tea] }, T + 500), '3:00');
  assert.equal(titleFor({ ...idle, countdowns: [eggs, tea] }, T + 2 * MINUTE + 1), '1:00');
  assert.equal(titleFor({ ...idle, countdowns: [unnamed], pomodoro: working }, T + MINUTE), '9:00');
  assert.equal(titleFor({ ...idle, countdowns: [], pomodoro: working }, T + MINUTE), '25:00');
  // Paused ones don't count.
  assert.equal(titleFor({ ...idle, countdowns: [pauseCountdown(tea, T)] }, T), null);
});

test('the title says time\'s up while a finished countdown is listed and nothing runs', () => {
  const { countdowns } = finishDue([tea], T + 3 * MINUTE);
  assert.equal(titleFor({ ...idle, countdowns }, T + 4 * MINUTE), 'Time’s up');
  assert.equal(titleFor({ ...idle, countdowns: [...countdowns, eggs] }, T + 4 * MINUTE), '3:00');
});

test('the status line says when the soonest ends', () => {
  const formatTime = (time) => `${(time - T) / MINUTE} min on`;
  assert.equal(statusFor(idle, formatTime), null);
  assert.equal(statusFor({ ...idle, countdowns: [eggs, unnamed] }, formatTime), 'Eggs ends at 7 min on');
  assert.equal(statusFor({ ...idle, countdowns: [unnamed] }, formatTime), '10 min timer ends at 10 min on');
  assert.equal(statusFor({ ...idle, pomodoro: working }, formatTime), 'Work ends at 26 min on');
});

test('what\'s counting down, soonest first', () => {
  assert.deepEqual(runningClocks({ countdowns: [unnamed, tea], pomodoro: working }), [
    { label: 'Tea', endsAt: T + 3 * MINUTE },
    { label: '10 min timer', endsAt: T + 10 * MINUTE },
    { label: 'Work', endsAt: T + 26 * MINUTE },
  ]);
});

test('busy text says what closing the tab would end', () => {
  assert.equal(busyFor(idle), null);
  assert.equal(busyFor({ ...idle, countdowns: [tea] }), '1 timer is running');
  assert.equal(busyFor({ ...idle, countdowns: [tea, eggs] }), '2 timers are running');
  const stopwatch = startStopwatch(newStopwatch(), T);
  assert.equal(busyFor({ ...idle, stopwatch }), 'The stopwatch is running');
  assert.equal(busyFor({ ...idle, countdowns: [tea], stopwatch }), '1 timer and the stopwatch are running');
  assert.equal(busyFor({ ...idle, pomodoro: working }), 'The Pomodoro timer is running');
  assert.equal(
    busyFor({ countdowns: [tea, pauseCountdown(eggs, T)], stopwatch: pauseStopwatch(stopwatch, T + SECOND), pomodoro: working }),
    '1 timer and the Pomodoro timer are running; 1 timer and the stopwatch are paused',
  );
  assert.equal(busyFor({ ...idle, pomodoro: pausePomodoro(working, T + 2 * MINUTE) }), 'The Pomodoro timer is paused');
});

test('nothing to lose is not busy: done, at zero, or not started', () => {
  const { countdowns } = finishDue([tea], T + 3 * MINUTE);
  const zero = pauseStopwatch(startStopwatch(newStopwatch(), T), T);
  assert.equal(busyFor({ countdowns, stopwatch: zero, pomodoro: newPomodoro() }), null);
  assert.equal(busyFor({ ...idle, stopwatch: resetStopwatch() }), null);
  // Pomodoro between rounds, waiting for Start, has nothing running.
  const between = advancePomodoro(working, DEFAULT_SETTINGS, T + 60 * MINUTE).pomodoro;
  assert.equal(between.status, 'ready');
  assert.equal(busyFor({ ...idle, pomodoro: between }), null);
});

test('lists of words', () => {
  assert.equal(joinWords([]), '');
  assert.equal(joinWords(['Tea']), 'Tea');
  assert.equal(joinWords(['Tea', 'Eggs']), 'Tea and Eggs');
  assert.equal(joinWords(['Tea', 'Eggs', 'Rice']), 'Tea, Eggs and Rice');
});

test('the pop-up for a countdown: its name, and how long it ran', () => {
  const [done] = finishDue([tea], T + 3 * MINUTE).finished;
  assert.deepEqual(alertFor([countdownEvent(done)]), { title: 'Tea', message: 'Time’s up after 3 minutes.' });
  const [plain] = finishDue([startCountdown({ id: 4, duration: 90 * SECOND }, T)], T + MINUTE * 2).finished;
  assert.deepEqual(alertFor([countdownEvent(plain)]), { title: '1 min 30 s timer', message: 'Time’s up after 1 minute 30 seconds.' });
});

test('the pop-up for Pomodoro: a break to take, or the next round to start', () => {
  const { events } = advancePomodoro(working, DEFAULT_SETTINGS, T + 26 * MINUTE);
  assert.deepEqual(alertFor(events.map(pomodoroEvent)), { title: 'Pomodoro', message: 'Round 1 is done: time for a 5-minute break.' });
  const fourth = { ...working, round: 4 };
  const long = advancePomodoro(fourth, DEFAULT_SETTINGS, T + 26 * MINUTE).events.map(pomodoroEvent);
  assert.deepEqual(alertFor(long), { title: 'Pomodoro', message: 'That’s 4 rounds: time for a 15-minute break.' });
  const both = advancePomodoro(working, DEFAULT_SETTINGS, T + 60 * MINUTE).events.map(pomodoroEvent);
  assert.deepEqual(alertFor(both), { title: 'Pomodoro', message: 'The break is over. Start the next round when you’re ready.' });
});

test('several at once make one pop-up naming them all', () => {
  const { finished } = finishDue([tea, eggs, unnamed], T + 20 * MINUTE);
  assert.deepEqual(alertFor(finished.map(countdownEvent)), { title: 'Time’s up', message: 'Tea, Eggs and 10 min timer are done.' });
  const pomodoro = advancePomodoro(working, DEFAULT_SETTINGS, T + 26 * MINUTE).events.map(pomodoroEvent);
  assert.deepEqual(alertFor([countdownEvent(finished[0]), ...pomodoro]), { title: 'Time’s up', message: 'Tea and Pomodoro are done.' });
});

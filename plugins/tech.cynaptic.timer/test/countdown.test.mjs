/**
 * Tests for countdowns (countdown.js), on a made-up clock: starting, pausing, resuming, adding a
 * minute, finishing, and the list's soonest.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  MAX_COUNTDOWNS, NAME_LIMIT, addMinute, cleanName, countdownLabel, createCountdown, finishDue, isDue, pauseCountdown,
  progress, renameCountdown, restartCountdown, resumeCountdown, soonestRunning, startCountdown, timeLeft,
} from '../countdown.js';
import { HOUR, MAX_DURATION, MINUTE, SECOND } from '../duration.js';

const T = 1_800_000_000_000; // Any moment will do.

test('a countdown runs from its end time', () => {
  const tea = startCountdown({ id: 1, name: ' Tea ', duration: 3 * MINUTE }, T);
  assert.deepEqual(tea, {
    id: 1, name: 'Tea', duration: 3 * MINUTE, total: 3 * MINUTE, status: 'running', endsAt: T + 3 * MINUTE, left: null, finishedAt: null,
  });
  assert.equal(timeLeft(tea, T), 3 * MINUTE);
  assert.equal(timeLeft(tea, T + MINUTE + 250), 2 * MINUTE - 250);
  assert.equal(timeLeft(tea, T + 10 * MINUTE), 0);
  assert.equal(isDue(tea, T + 3 * MINUTE - 1), false);
  assert.equal(isDue(tea, T + 3 * MINUTE), true);
  assert.equal(progress(tea, T), 0);
  assert.equal(progress(tea, T + 90 * SECOND), 0.5);
  assert.equal(progress(tea, T + HOUR), 1);
});

test('a countdown made paused waits at its full length, and runs once it\'s resumed', () => {
  const tea = createCountdown({ id: 2, name: ' Tea ', duration: 3 * MINUTE });
  assert.deepEqual(tea, {
    id: 2, name: 'Tea', duration: 3 * MINUTE, total: 3 * MINUTE, status: 'paused', endsAt: null, left: 3 * MINUTE, finishedAt: null,
  });
  assert.equal(timeLeft(tea, T + HOUR), 3 * MINUTE);
  assert.equal(progress(tea, T), 0);
  assert.equal(isDue(tea, T + HOUR), false);
  assert.deepEqual(finishDue([tea], T + HOUR), { countdowns: [tea], finished: [] });
  const running = resumeCountdown(tea, T);
  assert.equal(running.status, 'running');
  assert.equal(running.endsAt, T + 3 * MINUTE);
  assert.equal(soonestRunning([tea]), null);
});

test('pausing keeps the time left; resuming goes on from it', () => {
  const started = startCountdown({ id: 1, duration: 5 * MINUTE }, T);
  const paused = pauseCountdown(started, T + MINUTE);
  assert.equal(paused.status, 'paused');
  assert.equal(paused.left, 4 * MINUTE);
  assert.equal(paused.endsAt, null);
  // Time passes while paused, and nothing changes.
  assert.equal(timeLeft(paused, T + HOUR), 4 * MINUTE);
  assert.equal(isDue(paused, T + HOUR), false);
  const resumed = resumeCountdown(paused, T + HOUR);
  assert.equal(resumed.status, 'running');
  assert.equal(resumed.endsAt, T + HOUR + 4 * MINUTE);
  assert.equal(timeLeft(resumed, T + HOUR + MINUTE), 3 * MINUTE);
  // Pausing twice, or resuming what runs, changes nothing.
  assert.equal(pauseCountdown(paused, T + 2 * HOUR), paused);
  assert.equal(resumeCountdown(started, T), started);
});

test('a countdown whose time is up isn\'t paused: it\'s left to finish', () => {
  const started = startCountdown({ id: 1, duration: MINUTE }, T);
  assert.equal(pauseCountdown(started, T + MINUTE), started);
});

test('adding a minute, while running, paused, or once time\'s up', () => {
  const started = startCountdown({ id: 1, duration: 5 * MINUTE }, T);
  const longer = addMinute(started, T + MINUTE);
  assert.equal(longer.endsAt, T + 6 * MINUTE);
  assert.equal(longer.total, 6 * MINUTE);
  assert.equal(longer.duration, 5 * MINUTE);

  const paused = addMinute(pauseCountdown(started, T + MINUTE), T + 2 * MINUTE);
  assert.equal(paused.left, 5 * MINUTE);
  assert.equal(paused.total, 6 * MINUTE);

  // Time's up: a minute more is a snooze, running from now.
  const { countdowns: [done] } = finishDue([started], T + 5 * MINUTE);
  const snoozed = addMinute(done, T + 7 * MINUTE);
  assert.equal(snoozed.status, 'running');
  assert.equal(snoozed.endsAt, T + 8 * MINUTE);
  assert.equal(snoozed.total, MINUTE);
  assert.equal(snoozed.finishedAt, null);
});

test('adding a minute never goes past a day', () => {
  const day = startCountdown({ id: 1, duration: MAX_DURATION }, T);
  assert.equal(addMinute(day, T), day);
  assert.equal(addMinute(day, T + MINUTE).endsAt, T + MAX_DURATION + MINUTE);
});

test('restarting goes back to the full duration', () => {
  const started = addMinute(startCountdown({ id: 1, name: 'Eggs', duration: 7 * MINUTE }, T), T);
  const restarted = restartCountdown(started, T + 3 * MINUTE);
  assert.equal(restarted.endsAt, T + 10 * MINUTE);
  assert.equal(restarted.total, 7 * MINUTE);
  assert.equal(restarted.name, 'Eggs');
});

test('finishing what\'s due: at its end time, soonest first, the rest untouched', () => {
  const a = startCountdown({ id: 1, duration: 3 * MINUTE }, T);
  const b = startCountdown({ id: 2, duration: MINUTE }, T);
  const c = startCountdown({ id: 3, duration: 10 * MINUTE }, T);
  const d = pauseCountdown(startCountdown({ id: 4, duration: MINUTE }, T), T);
  const list = [a, b, c, d];

  const early = finishDue(list, T + 30 * SECOND);
  assert.equal(early.countdowns, list);
  assert.deepEqual(early.finished, []);

  // Noticed late (the page's timers ran late): each is done at its own end time.
  const { countdowns, finished } = finishDue(list, T + 5 * MINUTE);
  assert.deepEqual(finished.map((countdown) => countdown.id), [2, 1]);
  assert.deepEqual(finished.map((countdown) => countdown.finishedAt), [T + MINUTE, T + 3 * MINUTE]);
  assert.deepEqual(countdowns.map((countdown) => countdown.status), ['done', 'done', 'running', 'paused']);
  assert.equal(timeLeft(countdowns[0], T + 5 * MINUTE), 0);
  assert.equal(progress(countdowns[0], T + 5 * MINUTE), 1);
});

test('the soonest running countdown', () => {
  const a = startCountdown({ id: 1, duration: 3 * MINUTE }, T);
  const b = startCountdown({ id: 2, duration: 2 * MINUTE }, T + 30 * SECOND);
  const paused = pauseCountdown(startCountdown({ id: 3, duration: MINUTE }, T), T);
  assert.equal(soonestRunning([a, b, paused]), b);
  assert.equal(soonestRunning([paused]), null);
  assert.equal(soonestRunning([]), null);
});

test('names are trimmed and cut short; unnamed countdowns are called by length', () => {
  assert.equal(cleanName('  Standup  '), 'Standup');
  assert.equal(cleanName('x'.repeat(100)).length, NAME_LIMIT);
  assert.equal([...cleanName('🍵'.repeat(50))].length, NAME_LIMIT);
  assert.equal(cleanName(undefined), '');
  assert.equal(countdownLabel(startCountdown({ id: 1, name: 'Tea', duration: 3 * MINUTE }, T)), 'Tea');
  assert.equal(countdownLabel(startCountdown({ id: 1, duration: 3 * MINUTE }, T)), '3 min timer');
  assert.equal(countdownLabel(startCountdown({ id: 1, duration: 90 * SECOND }, T)), '1 min 30 s timer');
  assert.ok(MAX_COUNTDOWNS >= 10);
});

test('renaming keeps everything else; an empty name goes back to the length\'s', () => {
  const running = startCountdown({ id: 1, name: 'Tea', duration: 3 * MINUTE }, T);
  const renamed = renameCountdown(running, '  Green tea ');
  assert.deepEqual(renamed, { ...running, name: 'Green tea' });
  assert.equal(countdownLabel(renameCountdown(renamed, '   ')), '3 min timer');
  assert.equal(renameCountdown(running, 'y'.repeat(60)).name.length, NAME_LIMIT);
});

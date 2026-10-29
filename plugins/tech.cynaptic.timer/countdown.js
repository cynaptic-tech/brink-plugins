/**
 * Countdowns, apart from the page so that tests can run them in Node (test/countdown.test.mjs).
 * Each is a small object the functions here never change: they return a new one. Every function
 * that needs the time takes it as `now` (milliseconds since 1970, as `Date.now()` gives), so tests
 * can run them with any clock. Time left is worked out from the end time, never by counting ticks,
 * so a countdown is right however late the page's timers run.
 *
 *   { id, name, duration, total, status, endsAt, left, finishedAt }
 *
 * - `name`: what the user called it ("Tea"), or "".
 * - `duration`: what was asked for; restarting goes back to it.
 * - `total`: the length of this run, with any minutes added, for the progress bar.
 * - `status`: "running" (ending at `endsAt`), "paused" (with `left` to go) or "done" (time was up
 *   at `finishedAt`).
 */
import { MAX_DURATION, MINUTE, shortDuration } from './duration.js';

/** How many countdowns a tab holds at once. */
export const MAX_COUNTDOWNS = 20;

/** The longest name a countdown can have. */
export const NAME_LIMIT = 40;

/** A name as typed, trimmed and cut to `NAME_LIMIT` characters. */
export function cleanName(text) {
  return typeof text === 'string' ? [...text.trim()].slice(0, NAME_LIMIT).join('').trim() : '';
}

/** A new countdown of `duration` milliseconds, running from `now`. */
export function startCountdown({ id, name = '', duration }, now) {
  return {
    id, name: cleanName(name), duration, total: duration, status: 'running', endsAt: now + duration, left: null, finishedAt: null,
  };
}

/** A new countdown of `duration` milliseconds, made paused: it runs once it's resumed. */
export function createCountdown({ id, name = '', duration }) {
  return { id, name: cleanName(name), duration, total: duration, status: 'paused', endsAt: null, left: duration, finishedAt: null };
}

/** The countdown called `name`; "" goes back to what its length calls it ("5 min timer"). */
export function renameCountdown(countdown, name) {
  return { ...countdown, name: cleanName(name) };
}

/** The time left at `now`, in milliseconds: 0 once time's up. */
export function timeLeft(countdown, now) {
  if (countdown.status === 'running') return Math.max(0, countdown.endsAt - now);
  if (countdown.status === 'paused') return countdown.left;
  return 0;
}

/** How far through its run a countdown is at `now`, from 0 to 1. */
export function progress(countdown, now) {
  if (countdown.status === 'done' || !(countdown.total > 0)) return 1;
  return Math.min(1, Math.max(0, 1 - timeLeft(countdown, now) / countdown.total));
}

/** Whether a running countdown's time is up at `now`. */
export function isDue(countdown, now) {
  return countdown.status === 'running' && countdown.endsAt <= now;
}

/** Pauses a running countdown. One whose time is already up is left to be finished. */
export function pauseCountdown(countdown, now) {
  if (countdown.status !== 'running' || isDue(countdown, now)) return countdown;
  return { ...countdown, status: 'paused', left: countdown.endsAt - now, endsAt: null };
}

/** Resumes a paused countdown from `now`. */
export function resumeCountdown(countdown, now) {
  if (countdown.status !== 'paused') return countdown;
  return { ...countdown, status: 'running', endsAt: now + countdown.left, left: null };
}

/**
 * Adds a minute. A countdown whose time is up starts again with a minute to go, as a snooze. It
 * never makes the time left longer than `MAX_DURATION`.
 */
export function addMinute(countdown, now) {
  if (countdown.status === 'done') {
    return { ...countdown, status: 'running', total: MINUTE, endsAt: now + MINUTE, left: null, finishedAt: null };
  }
  if (timeLeft(countdown, now) + MINUTE > MAX_DURATION) return countdown;
  if (countdown.status === 'running') return { ...countdown, endsAt: countdown.endsAt + MINUTE, total: countdown.total + MINUTE };
  return { ...countdown, left: countdown.left + MINUTE, total: countdown.total + MINUTE };
}

/** Starts a countdown again from its full duration. */
export function restartCountdown(countdown, now) {
  const { duration } = countdown;
  return { ...countdown, status: 'running', total: duration, endsAt: now + duration, left: null, finishedAt: null };
}

/** A countdown whose time is up, at its end time (not when the page noticed). */
export function finishCountdown(countdown) {
  return { ...countdown, status: 'done', finishedAt: countdown.endsAt, endsAt: null, left: 0 };
}

/**
 * Finishes every countdown whose time is up at `now`. Returns `{ countdowns, finished }`: the list
 * with them done, in the same order, and the ones that just finished, soonest first.
 */
export function finishDue(countdowns, now) {
  const finished = [];
  const updated = countdowns.map((countdown) => {
    if (!isDue(countdown, now)) return countdown;
    const done = finishCountdown(countdown);
    finished.push(done);
    return done;
  });
  finished.sort((a, b) => a.finishedAt - b.finishedAt);
  return { countdowns: finished.length > 0 ? updated : countdowns, finished };
}

/** The running countdown that ends soonest, or null. */
export function soonestRunning(countdowns) {
  let soonest = null;
  for (const countdown of countdowns) {
    if (countdown.status === 'running' && (soonest === null || countdown.endsAt < soonest.endsAt)) soonest = countdown;
  }
  return soonest;
}

/** What a countdown is called: its name, or its length ("5 min timer"). */
export function countdownLabel(countdown) {
  return countdown.name || `${shortDuration(countdown.duration)} timer`;
}

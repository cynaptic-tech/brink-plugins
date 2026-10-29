/**
 * Pomodoro, apart from the page so that tests can run it in Node (test/pomodoro.test.mjs): rounds
 * of work, each followed by a break, and a longer break every few rounds; and the count of rounds
 * done today. Like a countdown, the state is an object the functions here never change, and they
 * take the time as `now`.
 *
 *   { phase, status, round, endsAt, left }
 *
 * - `phase`: "work", "short-break" or "long-break".
 * - `status`: "ready" (waiting to start), "running" (ending at `endsAt`) or "paused" (`left` to go).
 * - `round`: which round of the set this is, from 1; after a long break it's 1 again.
 *
 * When work ends, the break starts by itself, from the moment work ended: the user is told to
 * step away, and the break should be running while they do. When a break ends, the next round
 * waits for Start, as the user may not be back yet.
 *
 * `lengths` are the user's settings, in minutes: `{ work, shortBreak, longBreak, longBreakEvery }`
 * (settings.js), where `longBreakEvery` is the rounds in a set.
 */
import { MINUTE } from './duration.js';

/** What each phase is called. */
export const PHASE_NAMES = Object.freeze({ work: 'Work', 'short-break': 'Break', 'long-break': 'Long break' });

/** Pomodoro before it starts: round 1's work, ready. */
export function newPomodoro() {
  return { phase: 'work', status: 'ready', round: 1, endsAt: null, left: null };
}

export function isBreak(pomodoro) {
  return pomodoro.phase !== 'work';
}

/** How long a phase lasts, in milliseconds. */
export function phaseLength(phase, lengths) {
  if (phase === 'work') return lengths.work * MINUTE;
  return (phase === 'long-break' ? lengths.longBreak : lengths.shortBreak) * MINUTE;
}

/** The time left in this phase at `now`. Before it starts, the phase's whole length. */
export function pomodoroTimeLeft(pomodoro, lengths, now) {
  if (pomodoro.status === 'running') return Math.max(0, pomodoro.endsAt - now);
  if (pomodoro.status === 'paused') return pomodoro.left;
  return phaseLength(pomodoro.phase, lengths);
}

/** How far through this phase it is at `now`, from 0 to 1. */
export function pomodoroProgress(pomodoro, lengths, now) {
  const length = phaseLength(pomodoro.phase, lengths);
  if (!(length > 0)) return 0;
  return Math.min(1, Math.max(0, 1 - pomodoroTimeLeft(pomodoro, lengths, now) / length));
}

/** Starts the phase that's ready, or goes on after a pause. */
export function startPomodoro(pomodoro, lengths, now) {
  if (pomodoro.status === 'ready') {
    return { ...pomodoro, status: 'running', endsAt: now + phaseLength(pomodoro.phase, lengths), left: null };
  }
  if (pomodoro.status === 'paused') return { ...pomodoro, status: 'running', endsAt: now + pomodoro.left, left: null };
  return pomodoro;
}

/** Pauses a running phase. One that's already over is left for `advancePomodoro`. */
export function pausePomodoro(pomodoro, now) {
  if (pomodoro.status !== 'running' || pomodoro.endsAt <= now) return pomodoro;
  return { ...pomodoro, status: 'paused', left: pomodoro.endsAt - now, endsAt: null };
}

/** Ends a break early: the next round is ready to start. */
export function skipBreak(pomodoro) {
  if (!isBreak(pomodoro)) return pomodoro;
  return nextRound(pomodoro);
}

/** Back to round 1, ready. The rounds done today stay counted. */
export function resetPomodoro() {
  return newPomodoro();
}

/** The round as it shows: never past the rounds in a set (the setting may have come down since). */
export function shownRound(pomodoro, lengths) {
  return Math.min(pomodoro.round, lengths.longBreakEvery);
}

/**
 * The round changed `by` one or more, from 1 to the rounds in a set, whatever the phase: the
 * phase and its time go on as they were, and the long break comes after the set's last round.
 */
export function changeRound(pomodoro, by, lengths) {
  const round = Math.min(Math.max(shownRound(pomodoro, lengths) + by, 1), lengths.longBreakEvery);
  return round === pomodoro.round ? pomodoro : { ...pomodoro, round };
}

/** After a break: work, ready, in the next round (round 1 after a long break). */
function nextRound(pomodoro) {
  const round = pomodoro.phase === 'long-break' ? 1 : pomodoro.round + 1;
  return { phase: 'work', status: 'ready', round, endsAt: null, left: null };
}

/** The break that follows a round's work: a long one when the round ends a set. */
export function breakAfter(round, lengths) {
  return round >= lengths.longBreakEvery ? 'long-break' : 'short-break';
}

/**
 * Moves on from every phase that's over at `now`, as many as there are (the Mac may have slept
 * through a break). Returns `{ pomodoro, events }`, with an event for each phase that ended, in
 * order:
 * - `{ type: "work-done", at, round, next, nextLength }`: a round's work ended at `at`, and the
 *   `next` break, `nextLength` milliseconds long, started then;
 * - `{ type: "break-done", at, phase }`: a break ended, and the next round is ready.
 */
export function advancePomodoro(pomodoro, lengths, now) {
  const events = [];
  let state = pomodoro;
  while (state.status === 'running' && state.endsAt <= now) {
    if (state.phase === 'work') {
      const next = breakAfter(state.round, lengths);
      const nextLength = phaseLength(next, lengths);
      events.push({ type: 'work-done', at: state.endsAt, round: state.round, next, nextLength });
      state = { ...state, phase: next, endsAt: state.endsAt + nextLength };
    } else {
      events.push({ type: 'break-done', at: state.endsAt, phase: state.phase });
      state = nextRound(state);
    }
  }
  return { pomodoro: state, events };
}

// MARK: - Rounds done today

/**
 * The rounds done today are kept as `{ day, rounds }` in local storage, where `day` is the date on
 * this Mac ("2026-10-27"); on another day the count starts again from 0.
 */

/** The date on this Mac's calendar at `time`, as "2026-10-27". */
export function localDay(time) {
  const date = new Date(time);
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** A stored record, or null if it isn't one. */
export function parseRoundsRecord(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  if (typeof value.day !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(value.day)) return null;
  if (!Number.isInteger(value.rounds) || value.rounds < 0) return null;
  return { day: value.day, rounds: value.rounds };
}

/** The rounds done on `now`'s day. */
export function roundsToday(record, now) {
  return record !== null && record.day === localDay(now) ? record.rounds : 0;
}

/**
 * The record with one more round, done at `at`: counted on that day, even if noticed after
 * midnight. A round from a day before the record's (another tab has counted today's) changes
 * nothing.
 */
export function addRound(record, at) {
  const day = localDay(at);
  if (record !== null && record.day > day) return record;
  return { day, rounds: roundsToday(record, at) + 1 };
}

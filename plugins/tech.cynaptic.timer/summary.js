/**
 * What a timer tab tells Brink, worked out from its timers: the tab's title, status line and busy
 * text, and the pop-up when time's up. Apart from the page so that tests can run it in Node
 * (test/summary.test.mjs).
 */
import { countdownLabel } from './countdown.js';
import { MINUTE, describeDuration, formatTimeLeft } from './duration.js';
import { PHASE_NAMES } from './pomodoro.js';
import { isActive } from './stopwatch.js';

/**
 * Everything counting down at the moment, `{ label, endsAt }`, soonest first: running countdowns
 * and a running Pomodoro phase.
 */
export function runningClocks({ countdowns, pomodoro }) {
  const clocks = countdowns
    .filter((countdown) => countdown.status === 'running')
    .map((countdown) => ({ label: countdownLabel(countdown), endsAt: countdown.endsAt }));
  if (pomodoro.status === 'running') clocks.push({ label: PHASE_NAMES[pomodoro.phase], endsAt: pomodoro.endsAt });
  return clocks.sort((a, b) => a.endsAt - b.endsAt);
}

/**
 * The tab's title: the time left on whatever ends soonest, "4:59"; "Time’s up" while a countdown
 * that's done is still listed; otherwise null, which Brink shows as the plugin's name, Timer.
 */
export function titleFor({ countdowns, pomodoro }, now) {
  const [soonest] = runningClocks({ countdowns, pomodoro });
  if (soonest) return formatTimeLeft(soonest.endsAt - now);
  if (countdowns.some((countdown) => countdown.status === 'done')) return 'Time’s up';
  return null;
}

/**
 * The tab's status line: when whatever ends soonest ends, "Tea ends at 3:45 PM", or null.
 * `formatTime` turns a time (milliseconds since 1970) into the Mac's way of showing it.
 */
export function statusFor({ countdowns, pomodoro }, formatTime) {
  const [soonest] = runningClocks({ countdowns, pomodoro });
  return soonest ? `${soonest.label} ends at ${formatTime(soonest.endsAt)}` : null;
}

/** Words as a list: "a", "a and b", "a, b and c". */
export function joinWords(words) {
  if (words.length <= 1) return words.join('');
  return `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;
}

/** "2 timers are running", "The stopwatch is paused": a group of things and what they're doing. */
function sentence(things, doing) {
  const plural = things.length > 1 || /^\d+ timers$/.test(things[0]);
  return `${joinWords(things)} ${plural ? 'are' : 'is'} ${doing}`;
}

/**
 * The tab's busy text: what closing it, or quitting Brink, would end, like "2 timers are running"
 * or "1 timer is running; the stopwatch is paused"; null when nothing would be lost. Countdowns
 * running or paused count, and so do the stopwatch and Pomodoro while running or paused; a
 * countdown that's done, a stopwatch at zero and a Pomodoro round not started don't.
 */
export function busyFor({ countdowns, stopwatch, pomodoro }) {
  const running = [];
  const paused = [];
  const count = (status) => countdowns.filter((countdown) => countdown.status === status).length;
  const timers = (number) => `${number} timer${number === 1 ? '' : 's'}`;

  if (count('running') > 0) running.push(timers(count('running')));
  if (count('paused') > 0) paused.push(timers(count('paused')));
  if (stopwatch.status === 'running') running.push('the stopwatch');
  else if (isActive(stopwatch)) paused.push('the stopwatch');
  if (pomodoro.status === 'running') running.push('the Pomodoro timer');
  else if (pomodoro.status === 'paused') paused.push('the Pomodoro timer');

  const sentences = [];
  if (running.length > 0) sentences.push(sentence(running, 'running'));
  if (paused.length > 0) sentences.push(sentence(paused, 'paused'));
  if (sentences.length === 0) return null;
  const text = sentences.join('; ');
  return text[0].toUpperCase() + text.slice(1);
}

// MARK: - Time's up

/**
 * What finished, as `alertFor` takes it:
 * - a countdown: `{ kind: "countdown", label, length }`, `length` its run's milliseconds;
 * - Pomodoro's events (pomodoro.js › advancePomodoro), with `kind` their `type`.
 */
export function countdownEvent(countdown) {
  return { kind: 'countdown', label: countdownLabel(countdown), length: countdown.total };
}

export function pomodoroEvent(event) {
  return { ...event, kind: event.type };
}

function alertForOne(event) {
  if (event.kind === 'countdown') return { title: event.label, message: `Time’s up after ${describeDuration(event.length)}.` };
  if (event.kind === 'work-done') {
    const minutes = Math.round(event.nextLength / MINUTE);
    const done = event.next === 'long-break' ? `That’s ${event.round} rounds` : `Round ${event.round} is done`;
    return { title: 'Pomodoro', message: `${done}: time for a ${minutes}-minute break.` };
  }
  return { title: 'Pomodoro', message: 'The break is over. Start the next round when you’re ready.' };
}

/**
 * The pop-up for what finished at once, `{ title, message }`: one countdown's name and how long
 * it ran, Pomodoro's news, or, for several, one pop-up naming them all.
 */
export function alertFor(events) {
  if (events.length === 1) return alertForOne(events[0]);
  const countdowns = events.filter((event) => event.kind === 'countdown');
  // Pomodoro alone, several phases over at once (the Mac slept): what's happening now matters.
  if (countdowns.length === 0) return alertForOne(events.at(-1));
  const names = countdowns.map((event) => event.label);
  if (countdowns.length < events.length) names.push('Pomodoro');
  return { title: 'Time’s up', message: `${joinWords(names)} are done.` };
}

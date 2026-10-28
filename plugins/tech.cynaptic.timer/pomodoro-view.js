/**
 * The Pomodoro view: the phase and round, its time left and progress, Start (Pause, Resume),
 * Skip break and Reset, and the rounds done today.
 */
import { formatTimeLeft } from './duration.js';
import { PHASE_NAMES, isBreak, pomodoroProgress, pomodoroTimeLeft } from './pomodoro.js';

const $ = (id) => document.getElementById(id);

function setText(element, text) {
  if (element.textContent !== text) element.textContent = text;
}

/**
 * Sets up the view. `actions` are main.js's: `toggle()` (start, pause or resume), `skip()` (ends
 * a break) and `reset()`. Returns `{ render(pomodoro, lengths, roundsToday, now), focus() }`.
 */
export function setUpPomodoro(actions) {
  const section = $('pomodoro');
  const phase = $('pomodoro-phase');
  const round = $('pomodoro-round');
  const time = $('pomodoro-time');
  const fill = $('pomodoro-progress');
  const start = $('pomodoro-start');
  const skip = $('pomodoro-skip');
  const reset = $('pomodoro-reset');
  const today = $('pomodoro-today');

  start.addEventListener('click', () => actions.toggle());
  // Both buttons may go (Skip break hides, Reset disables): Start keeps the focus.
  skip.addEventListener('click', () => {
    actions.skip();
    start.focus();
  });
  reset.addEventListener('click', () => {
    actions.reset();
    start.focus();
  });

  function render(pomodoro, lengths, roundsToday, now) {
    section.dataset.phase = pomodoro.phase;
    setText(phase, PHASE_NAMES[pomodoro.phase]);
    setText(round, `Round ${Math.min(pomodoro.round, lengths.longBreakEvery)} of ${lengths.longBreakEvery}`);
    setText(time, formatTimeLeft(pomodoroTimeLeft(pomodoro, lengths, now)));
    fill.style.setProperty('--progress', String(pomodoroProgress(pomodoro, lengths, now)));
    setText(start, pomodoro.status === 'running' ? 'Pause' : pomodoro.status === 'paused' ? 'Resume' : 'Start');
    skip.hidden = !isBreak(pomodoro);
    reset.disabled = pomodoro.status === 'ready' && pomodoro.round === 1;
    setText(today, roundsToday === 0 ? 'No rounds done today' : `${roundsToday} round${roundsToday === 1 ? '' : 's'} done today`);
  }

  return { render, focus: () => start.focus() };
}

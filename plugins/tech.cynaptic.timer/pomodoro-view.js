/**
 * The Pomodoro view: the phase and round (with − and + to change the round), its time left and
 * progress, Start (Pause, Resume), Skip break and Reset, and the rounds done today.
 */
import { formatTimeLeft } from './duration.js';
import { icon } from './icons.js';
import { PHASE_NAMES, isBreak, pomodoroProgress, pomodoroTimeLeft, shownRound } from './pomodoro.js';

const $ = (id) => document.getElementById(id);

function setText(element, text) {
  if (element.textContent !== text) element.textContent = text;
}

/**
 * Sets up the view. `actions` are main.js's: `toggle()` (start, pause or resume), `skip()` (ends
 * a break), `reset()` and `changeRound(by)` (−1 or 1). Returns `{ render(pomodoro, lengths,
 * roundsToday, now), focus() }`.
 */
export function setUpPomodoro(actions) {
  const section = $('pomodoro');
  const phase = $('pomodoro-phase');
  const round = $('pomodoro-round');
  const fewer = $('pomodoro-round-down');
  const more = $('pomodoro-round-up');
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
  fewer.append(icon('minus'));
  more.append(icon('plus'));
  // At the first or last round, a button is disabled and drops the focus: the other takes it.
  for (const [button, other, by] of [[fewer, more, -1], [more, fewer, 1]]) {
    button.addEventListener('click', () => {
      actions.changeRound(by);
      if (button.disabled) (other.disabled ? start : other).focus();
    });
  }

  function render(pomodoro, lengths, roundsToday, now) {
    section.dataset.phase = pomodoro.phase;
    setText(phase, PHASE_NAMES[pomodoro.phase]);
    const current = shownRound(pomodoro, lengths);
    setText(round, `Round ${current} of ${lengths.longBreakEvery}`);
    fewer.disabled = current <= 1;
    more.disabled = current >= lengths.longBreakEvery;
    setText(time, formatTimeLeft(pomodoroTimeLeft(pomodoro, lengths, now)));
    fill.style.setProperty('--progress', String(pomodoroProgress(pomodoro, lengths, now)));
    setText(start, pomodoro.status === 'running' ? 'Pause' : pomodoro.status === 'paused' ? 'Resume' : 'Start');
    skip.hidden = !isBreak(pomodoro);
    reset.disabled = pomodoro.status === 'ready' && pomodoro.round === 1;
    setText(today, roundsToday === 0 ? 'No rounds done today' : `${roundsToday} round${roundsToday === 1 ? '' : 's'} done today`);
  }

  return { render, focus: () => start.focus() };
}

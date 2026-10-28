/**
 * The stopwatch view: its time to the tenth, Lap, Start (Pause, Resume) and Reset, and the laps,
 * newest first, each with its own time and the total.
 */
import { formatElapsed } from './duration.js';
import { elapsed, lapRows } from './stopwatch.js';

const $ = (id) => document.getElementById(id);

function setText(element, text) {
  if (element.textContent !== text) element.textContent = text;
}

/**
 * Sets up the view. `actions` are main.js's: `toggle()` (start, pause or resume), `lap()` and
 * `reset()`. Returns `{ render(stopwatch, now), focus() }`.
 */
export function setUpStopwatch(actions) {
  const time = $('stopwatch-time');
  const start = $('stopwatch-start');
  const lapButton = $('stopwatch-lap');
  const reset = $('stopwatch-reset');
  const list = $('lap-list');
  /** The laps the list shows, so it's only rebuilt when there's a new one. */
  let shownLaps = null;

  start.addEventListener('click', () => actions.toggle());
  lapButton.addEventListener('click', () => actions.lap());
  reset.addEventListener('click', () => {
    actions.reset();
    // Reset is now disabled, and a disabled button drops the focus: give it to Start.
    start.focus();
  });

  function showLaps(stopwatch) {
    if (shownLaps === stopwatch.laps) return;
    shownLaps = stopwatch.laps;
    const items = lapRows(stopwatch).map(({ number, split, total }) => {
      const item = document.createElement('li');
      const name = document.createElement('span');
      name.className = 'lap-name';
      name.textContent = `Lap ${number}`;
      const own = document.createElement('span');
      own.className = 'lap-split';
      own.textContent = formatElapsed(split);
      const sum = document.createElement('span');
      sum.className = 'lap-total';
      sum.textContent = formatElapsed(total);
      item.append(name, own, sum);
      return item;
    });
    list.replaceChildren(...items);
    list.hidden = items.length === 0;
  }

  function render(stopwatch, now) {
    setText(time, formatElapsed(elapsed(stopwatch, now)));
    const running = stopwatch.status === 'running';
    setText(start, running ? 'Pause' : stopwatch.status === 'paused' ? 'Resume' : 'Start');
    lapButton.disabled = !running;
    reset.disabled = stopwatch.status === 'ready';
    showLaps(stopwatch);
  }

  return { render, focus: () => start.focus() };
}

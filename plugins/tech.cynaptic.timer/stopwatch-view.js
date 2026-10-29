/**
 * The stopwatch view: its time to the tenth, Lap, Start (Pause, Resume) and Reset, and the laps,
 * newest first, each with its own time and the total. A lap is renamed by clicking its name.
 */
import { formatElapsed } from './duration.js';
import { renameInPlace } from './rename.js';
import { elapsed, lapLabel, lapRows } from './stopwatch.js';

const $ = (id) => document.getElementById(id);

function setText(element, text) {
  if (element.textContent !== text) element.textContent = text;
}

/**
 * Sets up the view. `actions` are main.js's: `toggle()` (start, pause or resume), `lap()`,
 * `reset()` and `renameLap(number, name)`. Returns `{ render(stopwatch, now), focus() }`.
 */
export function setUpStopwatch(actions) {
  const time = $('stopwatch-time');
  const start = $('stopwatch-start');
  const lapButton = $('stopwatch-lap');
  const reset = $('stopwatch-reset');
  const list = $('lap-list');
  /** The laps the list shows, so it's only redrawn when they change. */
  let shownLaps = null;

  start.addEventListener('click', () => actions.toggle());
  lapButton.addEventListener('click', () => actions.lap());
  reset.addEventListener('click', () => {
    actions.reset();
    // Reset is now disabled, and a disabled button drops the focus: give it to Start.
    start.focus();
  });

  list.addEventListener('click', (event) => {
    const name = event.target instanceof Element ? event.target.closest('.lap-name') : null;
    if (!name) return;
    const number = Number(name.dataset.number);
    renameInPlace(name, {
      value: name.dataset.name,
      placeholder: lapLabel({ number, name: '' }),
      label: `Name of ${name.textContent}`,
      keep: (text) => actions.renameLap(number, text),
    });
  });

  function lapItem({ number, name, split, total }) {
    const item = document.createElement('li');
    // The name is a button: clicking it renames the lap.
    const label = document.createElement('button');
    label.type = 'button';
    label.className = 'lap-name';
    label.title = 'Rename';
    const own = document.createElement('span');
    own.className = 'lap-split';
    own.textContent = formatElapsed(split);
    const sum = document.createElement('span');
    sum.className = 'lap-total';
    sum.textContent = formatElapsed(total);
    item.append(label, own, sum);
    nameLap(item, { number, name });
    return item;
  }

  function nameLap(item, lap) {
    const label = item.querySelector('.lap-name');
    label.dataset.number = String(lap.number);
    label.dataset.name = lap.name;
    setText(label, lapLabel(lap));
  }

  /** Lists the laps: anew for a new lap or a reset, and only the names for a rename, so a renamed lap keeps the focus. */
  function showLaps(stopwatch) {
    if (shownLaps === stopwatch.laps) return;
    const rows = lapRows(stopwatch);
    if (shownLaps !== null && shownLaps.length === rows.length) {
      rows.forEach((lap, index) => nameLap(list.children[index], lap));
    } else {
      list.replaceChildren(...rows.map(lapItem));
    }
    shownLaps = stopwatch.laps;
    list.hidden = rows.length === 0;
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

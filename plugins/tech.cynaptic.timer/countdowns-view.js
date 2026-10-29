/**
 * The countdowns view: the form that makes one (a name, and its length in three boxes, hours,
 * minutes and seconds, each with up and down buttons; Start, or Create when new timers begin
 * paused), the preset buttons, and the countdowns, newest first, each with its time left and its
 * buttons. A countdown is renamed by clicking its name, or with Rename in its context menu. A
 * countdown's row is made once and then only its text changes as time passes, so focus stays put.
 */
import { countdownLabel, progress, timeLeft } from './countdown.js';
import { UNIT_LIMITS, describeDuration, formatTimeLeft, readUnit, stepUnit } from './duration.js';
import { icon } from './icons.js';
import { createMenu, isMenuKey } from './menu.js';
import { presetDuration, presetLabel } from './presets.js';
import { renameInPlace } from './rename.js';

const $ = (id) => document.getElementById(id);

/** Sets an element's text only when it changed, as rows are redrawn every second. */
function setText(element, text) {
  if (element.textContent !== text) element.textContent = text;
}

function setLabel(element, text) {
  if (element.getAttribute('aria-label') !== text) {
    element.setAttribute('aria-label', text);
    element.title = text;
  }
}

/** The toggle button's look and words for each status: what it does, with which icon. */
const TOGGLE = {
  running: { action: 'pause', icon: 'pause', words: 'Pause' },
  paused: { action: 'resume', icon: 'play', words: 'Resume' },
  done: { action: 'restart', icon: 'restart', words: 'Restart' },
};

/**
 * Sets up the view. `actions` are main.js's:
 * - `start(name, { hours, minutes, seconds })`: makes a countdown that long; returns a message to
 *   show if it can't (no time at all, too long, too many timers), or null;
 * - `startPreset(index, name)`: makes the preset at `index`'s; returns a message, or null;
 * - `act(action, id)`: "pause", "resume", "restart", "add-minute" or "cancel" for a countdown;
 * - `rename(id, name)`: renames a countdown;
 * - `setBeginImmediately(on)`: whether new countdowns begin at once.
 * Returns `{ render(countdowns, now), showPresets(presets), showSettings(settings), focus() }`.
 */
export function setUpCountdowns(actions) {
  const form = $('new-countdown');
  const nameField = $('countdown-name');
  const startButton = $('countdown-start');
  const begin = $('begin-immediately');
  const hint = $('countdown-hint');
  const list = $('countdown-list');
  const presetButtons = $('preset-buttons');
  const menu = createMenu($('menu'));
  /** Each countdown's row and the parts of it that change, by the countdown's ID. */
  const rows = new Map();
  /** Whether new countdowns begin at once (the setting), and the presets shown. */
  let beginNow = true;
  let shownPresets = [];

  // MARK: - Hours, minutes and seconds

  /** The three boxes: `{ unit, field }`, `unit` being "hours", "minutes" or "seconds". */
  const units = [...form.querySelectorAll('.unit')].map((box) => ({ unit: box.dataset.unit, field: box.querySelector('input') }));

  /** A box's number: what's typed, kept within its limits. */
  const unitValue = ({ unit, field }) => readUnit(unit, field.value) ?? 0;

  /** Puts a number in a box: nothing for 0, which its placeholder shows. */
  function setUnit({ field }, value) {
    field.value = value === 0 ? '' : String(value);
    field.setAttribute('aria-valuenow', String(value));
  }

  for (const part of units) {
    const { unit, field } = part;
    field.setAttribute('aria-valuemax', String(UNIT_LIMITS[unit]));
    // Digits only, as they're typed.
    field.addEventListener('input', () => {
      const digits = field.value.replace(/\D/g, '');
      if (digits !== field.value) field.value = digits;
      field.setAttribute('aria-valuenow', String(unitValue(part)));
      showHint(null);
    });
    // Left, a number past the limit becomes it: 75 minutes is 59.
    field.addEventListener('change', () => setUnit(part, unitValue(part)));
    field.addEventListener('keydown', (event) => {
      const by = { ArrowUp: 1, ArrowDown: -1 }[event.key];
      if (!by) return;
      event.preventDefault();
      step(part, by);
    });

    const [up, down] = field.parentElement.querySelectorAll('.stepper');
    up.append(icon('up'));
    down.append(icon('down'));
    up.setAttribute('aria-label', `More ${unit}`);
    down.setAttribute('aria-label', `Fewer ${unit}`);
    for (const button of [up, down]) {
      // The box keeps the focus, so Return still starts the timer.
      button.addEventListener('pointerdown', (event) => event.preventDefault());
      button.addEventListener('click', () => {
        step(part, button === up ? 1 : -1);
        field.focus();
      });
    }
  }

  function step(part, by) {
    setUnit(part, stepUnit(part.unit, unitValue(part), by));
    showHint(null);
  }

  // MARK: - Starting

  function showHint(text) {
    hint.textContent = text ?? '';
    hint.hidden = !text;
    for (const { field } of units) {
      if (text) field.setAttribute('aria-invalid', 'true');
      else field.removeAttribute('aria-invalid');
    }
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const length = Object.fromEntries(units.map((part) => [part.unit, unitValue(part)]));
    const problem = actions.start(nameField.value, length);
    if (problem) {
      showHint(problem);
      units[1].field.focus();
      return;
    }
    // The length stays, for another timer like it; the name goes.
    showHint(null);
    nameField.value = '';
  });

  begin.addEventListener('change', () => actions.setBeginImmediately(begin.checked));

  presetButtons.addEventListener('click', (event) => {
    const button = event.target instanceof Element ? event.target.closest('button[data-index]') : null;
    if (!button) return;
    const problem = actions.startPreset(Number(button.dataset.index), nameField.value);
    showHint(problem);
    if (!problem) nameField.value = '';
  });

  /** Shows the presets as buttons, each making a countdown. */
  function showPresets(presets) {
    shownPresets = presets;
    const verb = beginNow ? 'Start' : 'Create';
    const buttons = presets.map((preset, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'chip';
      button.dataset.index = String(index);
      button.textContent = presetLabel(preset);
      const length = describeDuration(presetDuration(preset));
      button.setAttribute('aria-label', preset.name ? `${verb} ${preset.name}, ${length}` : `${verb} ${length}`);
      return button;
    });
    presetButtons.replaceChildren(...buttons);
    presetButtons.hidden = buttons.length === 0;
  }

  /** Shows the settings the view has: whether new countdowns begin at once (Start) or paused (Create). */
  function showSettings(settings) {
    begin.checked = settings.beginImmediately;
    setText(startButton, settings.beginImmediately ? 'Start' : 'Create');
    if (beginNow !== settings.beginImmediately) {
      beginNow = settings.beginImmediately;
      showPresets(shownPresets);
    }
  }

  // MARK: - The list

  function iconButton(className) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `icon-button ${className}`;
    return button;
  }

  function makeRow(countdown) {
    const row = document.createElement('li');
    row.className = 'countdown';
    row.dataset.id = String(countdown.id);

    const text = document.createElement('div');
    text.className = 'countdown-text';
    // The name is a button: clicking it renames the countdown.
    const name = document.createElement('button');
    name.type = 'button';
    name.className = 'countdown-name';
    name.dataset.action = 'rename';
    name.title = 'Rename';
    const state = document.createElement('span');
    state.className = 'countdown-state';
    const time = document.createElement('span');
    time.className = 'countdown-time';
    time.setAttribute('role', 'timer');
    const nameLine = document.createElement('span');
    nameLine.className = 'countdown-name-line';
    nameLine.append(name, state);
    text.append(nameLine, time);

    const buttons = document.createElement('div');
    buttons.className = 'countdown-buttons';
    const toggle = iconButton('toggle');
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'push small add-minute';
    more.dataset.action = 'add-minute';
    more.textContent = '+1 min';
    const remove = iconButton('remove');
    remove.dataset.action = 'cancel';
    remove.append(icon('close'));
    buttons.append(toggle, more, remove);

    const bar = document.createElement('div');
    bar.className = 'progress';
    bar.setAttribute('aria-hidden', 'true');
    const fill = document.createElement('div');
    fill.className = 'progress-fill';
    bar.append(fill);

    row.append(text, buttons, bar);
    return { row, name, state, time, toggle, more, remove, fill, countdown, status: null, label: null };
  }

  function updateRow(parts, countdown, now) {
    parts.countdown = countdown;
    const label = countdownLabel(countdown);
    setText(parts.name, label);
    setText(parts.time, formatTimeLeft(timeLeft(countdown, now)));
    parts.fill.style.setProperty('--progress', String(progress(countdown, now)));

    if (parts.status !== countdown.status || parts.label !== label) {
      parts.status = countdown.status;
      parts.label = label;
      parts.row.dataset.status = countdown.status;
      setText(parts.state, countdown.status === 'paused' ? 'Paused' : countdown.status === 'done' ? 'Time’s up' : '');
      const toggle = TOGGLE[countdown.status];
      parts.toggle.dataset.action = toggle.action;
      parts.toggle.replaceChildren(icon(toggle.icon));
      setLabel(parts.toggle, `${toggle.words} ${label}`);
      setLabel(parts.more, countdown.status === 'done' ? `Another minute of ${label}` : `Add a minute to ${label}`);
      setLabel(parts.remove, countdown.status === 'done' ? `Remove ${label}` : `Cancel ${label}`);
    }
  }

  /** Shows the countdowns, in their order, making and removing rows as they come and go. */
  function render(countdowns, now) {
    const ids = new Set(countdowns.map((countdown) => countdown.id));
    for (const [id, parts] of rows) {
      if (!ids.has(id)) {
        parts.row.remove();
        rows.delete(id);
      }
    }
    countdowns.forEach((countdown, index) => {
      let parts = rows.get(countdown.id);
      if (!parts) {
        parts = makeRow(countdown);
        rows.set(countdown.id, parts);
      }
      updateRow(parts, countdown, now);
      if (list.children[index] !== parts.row) list.insertBefore(parts.row, list.children[index] ?? null);
    });
    list.hidden = countdowns.length === 0;
  }

  /** Renames a countdown in place: a field where its name was. */
  function rename(parts) {
    const { countdown } = parts;
    renameInPlace(parts.name, {
      value: countdown.name,
      placeholder: countdownLabel({ ...countdown, name: '' }),
      label: `Name of ${countdownLabel(countdown)}`,
      keep: (name) => actions.rename(countdown.id, name),
    });
  }

  /**
   * Does what a countdown's button or menu item does. When its row goes (it was cancelled), the
   * focus goes to the row now in its place, or the one before, or the form.
   */
  function act(action, id) {
    const parts = rows.get(id);
    if (!parts) return;
    if (action === 'rename') {
      rename(parts);
      return;
    }
    const index = [...list.children].indexOf(parts.row);
    actions.act(action, id);
    if (!parts.row.isConnected) {
      const next = list.children[index] ?? list.children[index - 1];
      (next?.querySelector('button') ?? units[1].field).focus();
    }
  }

  list.addEventListener('click', (event) => {
    const button = event.target instanceof Element ? event.target.closest('button[data-action]') : null;
    if (button) act(button.dataset.action, Number(button.closest('li').dataset.id));
  });

  /** A countdown's context menu, at a point. */
  function showMenu(row, x, y) {
    const { countdown } = rows.get(Number(row.dataset.id));
    const toggle = TOGGLE[countdown.status];
    const done = countdown.status === 'done';
    const id = countdown.id;
    menu.show([
      { label: toggle.words, action: () => act(toggle.action, id) },
      { label: done ? 'Another Minute' : 'Add a Minute', action: () => act('add-minute', id) },
      // In place, as Finder renames, so no ellipsis.
      { label: 'Rename', action: () => act('rename', id) },
      '-',
      { label: done ? 'Remove Timer' : 'Cancel Timer', action: () => act('cancel', id) },
    ], { x, y });
  }

  list.addEventListener('contextmenu', (event) => {
    const row = event.target instanceof Element ? event.target.closest('li.countdown') : null;
    if (!row) return;
    event.preventDefault();
    showMenu(row, event.clientX, event.clientY);
  });

  // From the keyboard, by the focused button.
  list.addEventListener('keydown', (event) => {
    const row = event.target instanceof Element ? event.target.closest('li.countdown') : null;
    if (!row || !isMenuKey(event)) return;
    event.preventDefault();
    const box = event.target.getBoundingClientRect();
    showMenu(row, box.left, box.bottom + 4);
  });

  return {
    render,
    showPresets,
    showSettings,
    /** Focuses the minutes, ready to type. */
    focus: () => units[1].field.focus(),
  };
}

/**
 * The countdowns view: the form that starts one (a name and a duration, typed), the preset
 * buttons, and the countdowns going, newest first, each with its time left and its buttons. A
 * countdown's row is made once and then only its text changes as time passes, so focus stays put.
 */
import { countdownLabel, progress, timeLeft } from './countdown.js';
import { describeDuration, formatTimeLeft } from './duration.js';
import { icon } from './icons.js';
import { presetDuration, presetLabel } from './presets.js';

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
 * - `start(name, text)`: starts a countdown from what was typed; returns a message to show if it
 *   can't (the duration isn't one), or null;
 * - `startPreset(index, name)`: starts the preset at `index`; returns a message, or null;
 * - `act(action, id)`: "pause", "resume", "restart", "add-minute" or "cancel" for a countdown.
 * Returns `{ render(countdowns, now), showPresets(presets), focus() }`.
 */
export function setUpCountdowns(actions) {
  const form = $('new-countdown');
  const nameField = $('countdown-name');
  const durationField = $('countdown-duration');
  const hint = $('countdown-hint');
  const list = $('countdown-list');
  const presetButtons = $('preset-buttons');
  /** Each countdown's row and the parts of it that change, by the countdown's ID. */
  const rows = new Map();

  // MARK: - Starting

  function showHint(text) {
    hint.textContent = text ?? '';
    hint.hidden = !text;
    if (text) durationField.setAttribute('aria-invalid', 'true');
    else durationField.removeAttribute('aria-invalid');
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const problem = actions.start(nameField.value, durationField.value);
    if (problem) {
      showHint(problem);
      durationField.focus();
      durationField.select();
      return;
    }
    showHint(null);
    nameField.value = '';
    durationField.value = '';
  });

  durationField.addEventListener('input', () => showHint(null));

  presetButtons.addEventListener('click', (event) => {
    const button = event.target instanceof Element ? event.target.closest('button[data-index]') : null;
    if (!button) return;
    const problem = actions.startPreset(Number(button.dataset.index), nameField.value);
    showHint(problem);
    if (!problem) nameField.value = '';
  });

  /** Shows the presets as buttons, each starting a countdown. */
  function showPresets(presets) {
    const buttons = presets.map((preset, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'chip';
      button.dataset.index = String(index);
      button.textContent = presetLabel(preset);
      const length = describeDuration(presetDuration(preset));
      button.setAttribute('aria-label', preset.name ? `Start ${preset.name}, ${length}` : `Start ${length}`);
      return button;
    });
    presetButtons.replaceChildren(...buttons);
    presetButtons.hidden = buttons.length === 0;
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
    const name = document.createElement('span');
    name.className = 'countdown-name';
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
    return { row, name, state, time, toggle, more, remove, fill, status: null, label: null };
  }

  function updateRow(parts, countdown, now) {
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

  list.addEventListener('click', (event) => {
    const button = event.target instanceof Element ? event.target.closest('button[data-action]') : null;
    if (!button) return;
    const row = button.closest('li');
    const index = [...list.children].indexOf(row);
    actions.act(button.dataset.action, Number(row.dataset.id));
    // The row went (cancelled): focus the row now in its place, or the one before, or the form.
    if (!row.isConnected) {
      const next = list.children[index] ?? list.children[index - 1];
      (next?.querySelector('button') ?? durationField).focus();
    }
  });

  return {
    render,
    showPresets,
    /** Focuses the duration field, ready to type. */
    focus: () => durationField.focus(),
  };
}

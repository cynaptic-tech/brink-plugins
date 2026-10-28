/**
 * The timer's settings panel: the gear's popover, with what time's up does (a sound, which one,
 * a pop-up), Pomodoro's lengths, and the presets, removed one by one or added from a duration and
 * a name. The settings and presets are the same in every tab (main.js keeps them in synced
 * storage). The popover closes on Escape and on a click outside, as a menu does.
 */
import { describeDuration, parseDuration } from './duration.js';
import { icon } from './icons.js';
import { presetDuration, presetLabel } from './presets.js';
import { readNumberSetting } from './settings.js';
import { SOUNDS } from './sounds.js';

const $ = (id) => document.getElementById(id);

/**
 * Sets up the panel. `current()` returns `{ settings, presets }` as they are now. The rest are
 * main.js's, called when the user changes something:
 * - `change(changes)` with the settings that changed (`{ popup: false }`);
 * - `addPreset({ name, duration })`, returning a message to show if it can't be added, or null;
 * - `removePreset(index)`;
 * - `playSound(id)`, to hear a sound.
 * Returns `{ refresh }`, for when settings or presets changed elsewhere.
 */
export function setUpSettings({ current, change, addPreset, removePreset, playSound }) {
  const panel = $('settings');
  const gear = $('gear');
  const sound = $('alert-sound');
  const soundName = $('sound-name');
  const popup = $('alert-popup');
  const presetList = $('preset-list');
  const presetForm = $('new-preset');
  const presetDurationField = $('preset-duration');
  const presetNameField = $('preset-name');
  const presetHint = $('preset-hint');
  const numbers = [...panel.querySelectorAll('input[data-setting]')];

  for (const { id, name } of SOUNDS) soundName.append(new Option(name, id));

  // MARK: - Opening and closing

  panel.addEventListener('beforetoggle', (event) => {
    if (event.newState !== 'open') return;
    showHint(null);
    show();
  });

  panel.addEventListener('toggle', (event) => {
    const open = event.newState === 'open';
    gear.setAttribute('aria-expanded', String(open));
    if (open) {
      if (!panel.contains(document.activeElement)) sound.focus();
    } else if (panel.contains(document.activeElement) || document.activeElement === document.body) {
      gear.focus();
    }
  });

  // MARK: - What time's up does

  sound.addEventListener('change', () => change({ sound: sound.checked }));
  popup.addEventListener('change', () => change({ popup: popup.checked }));
  soundName.addEventListener('change', () => {
    change({ soundName: soundName.value });
    playSound(soundName.value);
  });
  $('sound-test').addEventListener('click', () => playSound(soundName.value));

  // MARK: - Pomodoro's lengths

  // Saved when the field is left or Return is pressed; what isn't a number goes back to what was.
  for (const field of numbers) {
    field.addEventListener('change', () => {
      const name = field.dataset.setting;
      const value = readNumberSetting(name, field.value);
      if (value === null) {
        field.value = String(current().settings[name]);
        return;
      }
      field.value = String(value);
      if (value !== current().settings[name]) change({ [name]: value });
    });
  }

  // MARK: - Presets

  function showHint(text) {
    presetHint.textContent = text ?? '';
    presetHint.hidden = !text;
    if (text) presetDurationField.setAttribute('aria-invalid', 'true');
    else presetDurationField.removeAttribute('aria-invalid');
  }

  presetForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const duration = parseDuration(presetDurationField.value);
    if (duration === null) {
      showHint('Type how long: 10 (minutes), 1:30, 90s or 1h 15m.');
      presetDurationField.focus();
      return;
    }
    const problem = addPreset({ name: presetNameField.value, duration });
    if (problem) {
      showHint(problem);
      presetDurationField.focus();
      return;
    }
    showHint(null);
    presetDurationField.value = '';
    presetNameField.value = '';
    presetNameField.focus();
  });

  presetDurationField.addEventListener('input', () => showHint(null));

  presetList.addEventListener('click', (event) => {
    const button = event.target instanceof Element ? event.target.closest('button[data-index]') : null;
    if (!button) return;
    const index = Number(button.dataset.index);
    removePreset(index);
    // The row went: focus the one now in its place, or the one before, or the form.
    const next = presetList.children[index] ?? presetList.children[index - 1];
    (next?.querySelector('button') ?? presetNameField).focus();
  });

  function showPresets(presets) {
    const rows = presets.map((preset, index) => {
      const row = document.createElement('li');
      const label = document.createElement('span');
      label.className = 'preset-label';
      label.textContent = presetLabel(preset);
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'icon-button';
      remove.dataset.index = String(index);
      const name = preset.name ? `${preset.name}, ` : '';
      remove.setAttribute('aria-label', `Remove the preset ${name}${describeDuration(presetDuration(preset))}`);
      remove.title = 'Remove';
      remove.append(icon('close'));
      row.append(label, remove);
      return row;
    });
    if (rows.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'empty';
      empty.textContent = 'No presets';
      rows.push(empty);
    }
    presetList.replaceChildren(...rows);
  }

  // MARK: - Showing the settings

  function show() {
    const { settings, presets } = current();
    sound.checked = settings.sound;
    soundName.value = settings.soundName;
    popup.checked = settings.popup;
    $('alert-none').hidden = settings.sound || settings.popup;
    for (const field of numbers) {
      // Not while it's being typed in.
      if (document.activeElement !== field) field.value = String(settings[field.dataset.setting]);
    }
    showPresets(presets);
  }

  /** Shows the settings as they are now, if the panel is open. */
  function refresh() {
    if (panel.matches(':popover-open')) show();
  }

  return { refresh };
}

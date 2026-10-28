/**
 * Presets: the countdowns a click starts. They're the same in every tab and on every Mac, kept in
 * `brink.storage.synced` under "presets" as a list, shortest first:
 *
 *   [{"name":"","seconds":60},{"name":"Tea","seconds":180},{"name":"","seconds":600}]
 *
 * `name` is what a countdown started from it is called ("" for none), and `seconds` its length.
 * Tested in test/presets.test.mjs.
 */
import { MAX_DURATION, SECOND, shortDuration } from './duration.js';
import { cleanName } from './countdown.js';

/** How many presets there can be: enough for a row or two of buttons in a narrow tab. */
export const MAX_PRESETS = 12;

/** To start with: 1, 3, 5, 10, 15 and 30 minutes, unnamed. */
export const DEFAULT_PRESETS = Object.freeze(
  [1, 3, 5, 10, 15, 30].map((minutes) => Object.freeze({ name: '', seconds: minutes * 60 })),
);

/** Shortest first; the same length by name. */
function byLength(a, b) {
  return a.seconds - b.seconds || a.name.localeCompare(b.name);
}

const isPresetLength = (seconds) => Number.isInteger(seconds) && seconds > 0 && seconds * SECOND <= MAX_DURATION;

/**
 * The presets in a stored value. Nothing stored (null) gets the defaults; a list keeps the
 * presets in it that are presets (so a user who removed them all keeps none), sorted, without
 * repeats, at most `MAX_PRESETS`.
 */
export function parsePresets(value) {
  if (!Array.isArray(value)) return DEFAULT_PRESETS.map((preset) => ({ ...preset }));
  const presets = [];
  for (const item of value) {
    if (item === null || typeof item !== 'object' || !isPresetLength(item.seconds)) continue;
    const preset = { name: cleanName(item.name), seconds: item.seconds };
    if (!presets.some((other) => samePreset(other, preset))) presets.push(preset);
  }
  return presets.sort(byLength).slice(0, MAX_PRESETS);
}

function samePreset(a, b) {
  return a.seconds === b.seconds && a.name.toLowerCase() === b.name.toLowerCase();
}

/**
 * The presets with one more, of `duration` milliseconds (whole seconds) and called `name`.
 * Returns `{ presets }`, sorted, or `{ error }` saying why not, for showing: there are already
 * as many as there can be, it's there already, or the length isn't one a preset can have.
 */
export function addPreset(presets, { name = '', duration }) {
  const seconds = Math.round(duration / SECOND);
  if (!isPresetLength(seconds)) return { error: 'A preset can be from 1 second to 24 hours long.' };
  const preset = { name: cleanName(name), seconds };
  if (presets.some((other) => samePreset(other, preset))) return { error: 'That preset is already there.' };
  if (presets.length >= MAX_PRESETS) return { error: `There can be ${MAX_PRESETS} presets. Remove one first.` };
  return { presets: [...presets, preset].sort(byLength) };
}

/** The presets without the one at `index`. */
export function removePreset(presets, index) {
  return presets.filter((_, at) => at !== index);
}

/** A preset's length in milliseconds. */
export function presetDuration(preset) {
  return preset.seconds * SECOND;
}

/** What a preset's button says: "5 min", or "Tea · 3 min". */
export function presetLabel(preset) {
  const length = shortDuration(presetDuration(preset));
  return preset.name ? `${preset.name} · ${length}` : length;
}

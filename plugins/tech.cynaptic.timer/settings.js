/**
 * The timer's settings, the same in every tab and on every Mac: kept in `brink.storage.synced`
 * under "settings", as a small JSON object:
 *
 *   {"sound":true,"soundName":"bell","popup":true,"work":25,"shortBreak":5,"longBreak":15,"longBreakEvery":4,
 *    "beginImmediately":true}
 *
 * - `sound`, `soundName`: whether time's up plays a sound, and which (sounds.js).
 * - `popup`: whether time's up shows Brink's pop-up.
 * - `work`, `shortBreak`, `longBreak`: Pomodoro's lengths, in minutes.
 * - `longBreakEvery`: the rounds before a long break.
 * - `beginImmediately`: whether a new timer counts down at once, or is made paused. Version
 *   1.0.0's settings don't have it; they get the default, as 1.0.0 began at once.
 *
 * Tested in test/settings.test.mjs.
 */
import { SOUNDS } from './sounds.js';

/**
 * To start with: a bell and a pop-up; Pomodoro's classic 25 and 5, with 15 every 4 rounds; new
 * timers counting down at once.
 */
export const DEFAULT_SETTINGS = Object.freeze({
  sound: true,
  soundName: 'bell',
  popup: true,
  work: 25,
  shortBreak: 5,
  longBreak: 15,
  longBreakEvery: 4,
  beginImmediately: true,
});

/** The whole numbers each of Pomodoro's settings can be, smallest and largest. */
export const LIMITS = Object.freeze({
  work: Object.freeze([1, 120]),
  shortBreak: Object.freeze([1, 60]),
  longBreak: Object.freeze([1, 120]),
  longBreakEvery: Object.freeze([1, 12]),
});

const isSound = (value) => SOUNDS.some((sound) => sound.id === value);

/** Whether `value` is one of a numeric setting's values. */
function isInRange(name, value) {
  const [lowest, highest] = LIMITS[name];
  return Number.isInteger(value) && value >= lowest && value <= highest;
}

/**
 * The settings in a stored value. Nothing stored (null), and any setting that isn't one of its
 * values (a sound this version doesn't have, say), get the defaults.
 */
export function parseSettings(value) {
  const saved = value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const settings = { ...DEFAULT_SETTINGS };
  if (typeof saved.sound === 'boolean') settings.sound = saved.sound;
  if (isSound(saved.soundName)) settings.soundName = saved.soundName;
  if (typeof saved.popup === 'boolean') settings.popup = saved.popup;
  if (typeof saved.beginImmediately === 'boolean') settings.beginImmediately = saved.beginImmediately;
  for (const name of Object.keys(LIMITS)) {
    if (isInRange(name, saved[name])) settings[name] = saved[name];
  }
  return settings;
}

/**
 * A number setting as typed in a field: the whole number, kept within its limits, or null if
 * the field doesn't hold a number.
 */
export function readNumberSetting(name, text) {
  const number = Number(String(text).trim());
  if (String(text).trim() === '' || !Number.isFinite(number)) return null;
  const [lowest, highest] = LIMITS[name];
  return Math.min(highest, Math.max(lowest, Math.round(number)));
}

/** Pomodoro's lengths in settings, as pomodoro.js takes them. */
export function pomodoroLengths(settings) {
  const { work, shortBreak, longBreak, longBreakEvery } = settings;
  return { work, shortBreak, longBreak, longBreakEvery };
}

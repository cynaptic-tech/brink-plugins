/**
 * Durations as the timer reads and shows them, apart from the page so that tests can run them in
 * Node (test/duration.test.mjs). A duration is milliseconds, in whole seconds.
 *
 * A new timer's length is set in three boxes, hours, minutes and seconds, each a whole number. A
 * preset's is typed, as:
 * - a number alone is minutes: "10", "2.5";
 * - with colons, minutes and seconds or hours, minutes and seconds: "1:30", "1:15:00";
 * - numbers with units, in any order, each unit once: "90s", "1h 15m", "1.5h", "2 min 30 sec",
 *   "1h, 15m". A number without a unit after one with a unit is the next unit down: "1h 30" is an
 *   hour and a half, "5m 30" five and a half minutes.
 */

export const SECOND = 1000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;

/** The longest countdown: a day. Anything longer belongs in a calendar. */
export const MAX_DURATION = 24 * HOUR;

/** The units a number can have, as typed (lower case). */
const UNITS = {
  h: HOUR, hr: HOUR, hrs: HOUR, hour: HOUR, hours: HOUR,
  m: MINUTE, min: MINUTE, mins: MINUTE, minute: MINUTE, minutes: MINUTE,
  s: SECOND, sec: SECOND, secs: SECOND, second: SECOND, seconds: SECOND,
};

/** The unit a bare number after `unit` is in: minutes after hours, seconds after minutes. */
const NEXT_UNIT_DOWN = new Map([[HOUR, MINUTE], [MINUTE, SECOND]]);

// MARK: - Hours, minutes and seconds

/** The largest number each of a new timer's boxes takes. */
export const UNIT_LIMITS = Object.freeze({ hours: 24, minutes: 59, seconds: 59 });

/**
 * A box's text as its whole number, from 0 to its limit (`unit` is "hours", "minutes" or
 * "seconds"): an empty box is 0, and a number past the limit is the limit. Null for anything
 * that isn't a whole number.
 */
export function readUnit(unit, text) {
  const value = String(text ?? '').trim();
  if (value === '') return 0;
  if (!/^\d+$/.test(value)) return null;
  return Math.min(Number(value), UNIT_LIMITS[unit]);
}

/** A box's number one step up or down (`by` 1 or −1), kept from 0 to its limit. */
export function stepUnit(unit, value, by) {
  return Math.min(Math.max(value + by, 0), UNIT_LIMITS[unit]);
}

/**
 * The duration the boxes make, `{ duration }` in milliseconds, or `{ error }` saying why there's
 * none: they come to no time at all, or to more than `MAX_DURATION`.
 */
export function durationFromUnits({ hours = 0, minutes = 0, seconds = 0 }) {
  const duration = hours * HOUR + minutes * MINUTE + seconds * SECOND;
  if (!(duration > 0)) return { error: 'Set how long: hours, minutes and seconds.' };
  if (duration > MAX_DURATION) return { error: 'A timer can be at most 24 hours.' };
  return { duration };
}

// MARK: - Reading what's typed

/**
 * The duration `text` names, in milliseconds rounded to the second, or null if it doesn't name
 * one, or names none at all ("0"). It can be longer than `MAX_DURATION`; callers say so.
 */
export function parseDuration(text) {
  if (typeof text !== 'string') return null;
  const value = text.trim().toLowerCase();
  if (value === '') return null;
  const ms = value.includes(':') ? readColons(value) : readUnits(value);
  if (ms === null || !Number.isFinite(ms)) return null;
  const rounded = Math.round(ms / SECOND) * SECOND;
  return rounded > 0 ? rounded : null;
}

/** "1:30" (minutes and seconds) or "1:15:00" (hours, minutes and seconds). */
function readColons(value) {
  const match = /^(\d+):(\d\d)(?::(\d\d))?$/.exec(value);
  if (!match) return null;
  const [first, second, third] = [match[1], match[2], match[3]].map((part) => (part === undefined ? null : Number(part)));
  if (third === null) return second < 60 ? first * MINUTE + second * SECOND : null;
  return second < 60 && third < 60 ? first * HOUR + second * MINUTE + third * SECOND : null;
}

/** One number and its unit (or none), with the commas, spaces or "and" before it. */
const PART = /(?:\s*,\s*|\s+and\s+|\s*)(\d+(?:\.\d+)?|\.\d+)\s*([a-z]*)/y;

/** Numbers with units: "90s", "1h 15m", "1h 30"; a number alone is minutes. */
function readUnits(value) {
  const parts = [];
  PART.lastIndex = 0;
  while (PART.lastIndex < value.length) {
    const start = PART.lastIndex;
    const match = PART.exec(value);
    if (!match || PART.lastIndex === start) return null;
    parts.push({ number: Number(match[1]), unit: match[2] });
  }
  if (parts.length === 1 && parts[0].unit === '') return parts[0].number * MINUTE;

  let total = 0;
  let previous = null;
  const used = new Set();
  for (const { number, unit } of parts) {
    let size;
    if (unit !== '') {
      size = UNITS[unit];
      if (size === undefined) return null;
    } else {
      // A bare number is only understood after a unit it can follow.
      size = previous === null ? undefined : NEXT_UNIT_DOWN.get(previous);
      if (size === undefined) return null;
    }
    if (used.has(size)) return null;
    used.add(size);
    total += number * size;
    previous = size;
  }
  return total;
}

// MARK: - Showing

const pad = (value) => String(value).padStart(2, '0');

/** Whole seconds as "4:59", "0:05" or "1:02:03". */
function clockText(seconds) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const rest = seconds % 60;
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(rest)}` : `${minutes}:${pad(rest)}`;
}

/**
 * A countdown's time left, as "4:59" or "1:02:03". It rounds up, as countdowns do: with 4.2
 * seconds to go it shows 0:05, and 0:00 only once time's up.
 */
export function formatTimeLeft(ms) {
  return clockText(Math.max(0, Math.ceil(ms / SECOND)));
}

/** A stopwatch's time, to the tenth of a second (rounded down): "0:07.3", "12:01.0", "1:00:00.0". */
export function formatElapsed(ms) {
  const tenths = Math.max(0, Math.floor(ms / 100));
  return `${clockText(Math.floor(tenths / 10))}.${tenths % 10}`;
}

/** A duration's parts, rounded to the second. */
function parts(ms) {
  const seconds = Math.max(0, Math.round(ms / SECOND));
  return { hours: Math.floor(seconds / 3600), minutes: Math.floor(seconds / 60) % 60, seconds: seconds % 60 };
}

/** A duration in words, for reading aloud and pop-ups: "5 minutes", "1 hour 15 minutes", "45 seconds". */
export function describeDuration(ms) {
  const { hours, minutes, seconds } = parts(ms);
  const words = [];
  const add = (count, unit) => {
    if (count > 0) words.push(`${count} ${unit}${count === 1 ? '' : 's'}`);
  };
  add(hours, 'hour');
  add(minutes, 'minute');
  add(seconds, 'second');
  return words.length > 0 ? words.join(' ') : '0 seconds';
}

/** A duration in short, for presets and unnamed timers: "5 min", "1 h 15 min", "1 min 30 s", "45 s". */
export function shortDuration(ms) {
  const { hours, minutes, seconds } = parts(ms);
  const words = [];
  if (hours > 0) words.push(`${hours} h`);
  if (minutes > 0) words.push(`${minutes} min`);
  if (seconds > 0) words.push(`${seconds} s`);
  return words.length > 0 ? words.join(' ') : '0 s';
}

/** A duration as it could be typed back in: "5m", "1h 15m", "1m 30s", "45s". For filling in a field. */
export function typedDuration(ms) {
  const { hours, minutes, seconds } = parts(ms);
  const words = [];
  if (hours > 0) words.push(`${hours}h`);
  if (minutes > 0) words.push(`${minutes}m`);
  if (seconds > 0) words.push(`${seconds}s`);
  return words.join(' ');
}

// MARK: - When the display next changes

/**
 * How long until a countdown with `left` milliseconds to go shows a different second, a few
 * milliseconds past it, so the redraw shows the new second even if its timer fires a little early.
 * Each redraw asks again, so the display never drifts however late timers run.
 */
export function nextSecondDelay(left) {
  if (left <= 0) return 0;
  return ((left - 1) % SECOND) + 1 + 5;
}

/** How long until a stopwatch at `elapsed` milliseconds shows a different tenth of a second. */
export function nextTenthDelay(elapsed) {
  return 100 - (Math.max(0, elapsed) % 100) + 5;
}

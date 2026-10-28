/**
 * Dates: reading the ones feeds write (RSS's RFC 822 dates, Atom's and JSON Feed's RFC 3339
 * ones, and what feeds get wrong in both), and showing them on article rows. Tested in
 * test/dates.test.mjs.
 */

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** Time zone names RFC 822 allows (and feeds use), in minutes from UTC. Military letters count as UTC. */
const ZONES = {
  ut: 0, utc: 0, gmt: 0, z: 0,
  est: -300, edt: -240, cst: -360, cdt: -300, mst: -420, mdt: -360, pst: -480, pdt: -420,
};

/**
 * RFC 822 and its many variants: "Tue, 27 Oct 2026 14:05:00 GMT", "27 Oct 26 14:05 +0100",
 * "Tuesday, 27 October 2026 14:05:00 -05:00", "27-Oct-2026 14:05:00 EST".
 */
const RFC_822 = new RegExp(
  '^(?:[a-z]{2,}\\.?,?\\s*)?(\\d{1,2})[\\s-]+([a-z]{3,})\\.?[\\s-]+(\\d{2,4})' +
  '(?:[\\sT]+(\\d{1,2}):(\\d{2})(?::(\\d{2}))?)?\\s*([+-]\\d{2}:?\\d{2}|[a-z]{1,5})?\\b',
  'i',
);

/** ISO 8601 as feeds write it: "2026-10-27T14:05:00Z", "2026-10-27 14:05:00+01:00", "2026-10-27". */
const ISO_8601 = /^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d+))?)?\s*(Z|[+-]\d{2}(?::?\d{2})?)?)?$/i;

/** Minutes from UTC in "+0100", "-05:00", "+01" or "Z". */
function offsetMinutes(text) {
  if (/^z$/i.test(text)) return 0;
  const match = /^([+-])(\d{2}):?(\d{2})?$/.exec(text);
  if (!match) return null;
  const minutes = Number(match[2]) * 60 + Number(match[3] ?? 0);
  return match[1] === '-' ? -minutes : minutes;
}

/** The time for a date and time in UTC, if they're a real date and time; else null. */
function utc(year, month, day, hours, minutes, seconds, milliseconds = 0) {
  if (month < 0 || month > 11 || day < 1 || day > 31 || hours > 24 || minutes > 59 || seconds > 60) return null;
  const time = Date.UTC(year, month, day, hours, minutes, Math.min(seconds, 59), milliseconds);
  const check = new Date(time);
  return check.getUTCDate() === day || hours === 24 ? time : null;
}

function parseRFC822(text) {
  const match = RFC_822.exec(text);
  if (!match) return null;
  const [, day, monthName, yearText, hours = '0', minutes = '0', seconds = '0', zone = 'gmt'] = match;
  const month = MONTHS.indexOf(monthName.slice(0, 3).toLowerCase());
  if (month < 0) return null;
  let year = Number(yearText);
  if (yearText.length === 2) year += year < 50 ? 2000 : 1900;
  else if (yearText.length === 3) return null;
  const offset = /^[+-]/.test(zone) ? offsetMinutes(zone) : (ZONES[zone.toLowerCase()] ?? 0);
  if (offset === null) return null;
  const time = utc(year, month, Number(day), Number(hours), Number(minutes), Number(seconds));
  return time === null ? null : time - offset * MINUTE;
}

function parseISO8601(text) {
  const match = ISO_8601.exec(text);
  if (!match) return null;
  const [, year, month, day, hours = '0', minutes = '0', seconds = '0', fraction = '0', zone = 'Z'] = match;
  const offset = offsetMinutes(zone);
  if (offset === null) return null;
  const milliseconds = Math.round(Number(`0.${fraction}`) * 1000);
  const time = utc(Number(year), Number(month) - 1, Number(day), Number(hours), Number(minutes), Number(seconds), milliseconds);
  return time === null ? null : time - offset * MINUTE;
}

/**
 * The time (milliseconds since 1970) a feed's date names, or null if it isn't one. RFC 822 dates
 * without a zone, or with one RFC 822 doesn't know, are taken as UTC, and so are ISO 8601 dates
 * without one.
 */
export function parseDate(text) {
  if (typeof text !== 'string') return null;
  const value = text.trim();
  if (value === '') return null;
  // A date in one of the two forms is read as that, or not at all ("2026-02-30" isn't March 2).
  if (ISO_8601.test(value) || RFC_822.test(value)) return parseISO8601(value) ?? parseRFC822(value);
  // Anything else the engine can read ("2026/10/27 14:05", say), as a last resort.
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

// MARK: - Showing dates

/** Formatters made so far, by their locale and options: a list of articles formats many dates. */
const formatters = new Map();

/** An `Intl.DateTimeFormat` for `locale` and `options`, made once. */
function formatter(locale, options) {
  const key = JSON.stringify([locale ?? null, options]);
  if (!formatters.has(key)) formatters.set(key, new Intl.DateTimeFormat(locale, options));
  return formatters.get(key);
}

/** A time's calendar day in `timeZone` (the Mac's, when left out): its year, and its number (days since 1970). */
function calendarDay(time, timeZone) {
  const parts = formatter('en-US', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(new Date(time));
  const part = (type) => Number(parts.find((each) => each.type === type).value);
  return { year: part('year'), number: Date.UTC(part('year'), part('month') - 1, part('day')) / DAY };
}

/** The days from `time`'s calendar day to `now`'s: 0 today, 1 yesterday. */
function daysBefore(time, now, timeZone) {
  return calendarDay(now, timeZone).number - calendarDay(time, timeZone).number;
}

/**
 * An article's date as its row shows it, as Mail does: the time today, "Yesterday", the weekday
 * within the week, the month and day this year, and the full date before that. `locale` and
 * `timeZone` are the Mac's when left out.
 */
export function formatRowDate(time, now, { locale, timeZone } = {}) {
  const days = daysBefore(time, now, timeZone);
  const date = new Date(time);
  if (days <= 0) {
    return formatter(locale, { timeZone, hour: 'numeric', minute: '2-digit' }).format(date);
  }
  if (days === 1) {
    const text = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(-1, 'day');
    return text.charAt(0).toLocaleUpperCase(locale) + text.slice(1);
  }
  if (days < 7) return formatter(locale, { timeZone, weekday: 'long' }).format(date);
  const sameYear = calendarDay(now, timeZone).year === calendarDay(time, timeZone).year;
  const options = sameYear ? { month: 'short', day: 'numeric' } : { year: 'numeric', month: 'short', day: 'numeric' };
  return formatter(locale, { timeZone, ...options }).format(date);
}

/** A date in full, for a row's tooltip and for screen readers. */
export function formatFullDate(time, { locale, timeZone } = {}) {
  return formatter(locale, { timeZone, dateStyle: 'full', timeStyle: 'short' }).format(new Date(time));
}

/** A time of day, for "Trying again at 3:40 PM"; with the date when it isn't today. */
export function formatWhen(time, now, { locale, timeZone } = {}) {
  const today = daysBefore(time, now, timeZone) === 0;
  const options = today ? { hour: 'numeric', minute: '2-digit' } : { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' };
  return formatter(locale, { timeZone, ...options }).format(new Date(time));
}

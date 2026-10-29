/**
 * The clock's time keeping, apart from the page so that tests can run it in Node
 * (test/clock.test.mjs): the time in a zone, the time as the digital look shows it, the zone's
 * name and how it relates to the Mac's, and when the next tick is due. `Intl.DateTimeFormat` does
 * the zones and daylight saving time; there's no time zone data of our own.
 */
import { cityName } from './zones.js';

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;

/** A minus sign, not a hyphen, for offsets and differences ("−3 hours"). */
const MINUS = '−';

// MARK: - The Mac's preferences

/** The Mac's time zone as `Intl` reports it, like "America/New_York". It follows changes to it. */
export function systemZone() {
  return new Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/**
 * Whether `locale` (the Mac's, when left out) shows the time with a 12-hour clock, as `Intl`
 * reports it. `Intl` doesn't see the Mac's "24-hour time" switch; `macPrefersTwelveHour` does.
 */
export function prefersTwelveHour(locale) {
  const { hourCycle, hour12 } = new Intl.DateTimeFormat(locale, { hour: 'numeric' }).resolvedOptions();
  if (hourCycle) return hourCycle === 'h11' || hourCycle === 'h12';
  return Boolean(hour12);
}

/**
 * Whether the Mac shows the time with a 12-hour clock, given `brink.locale`: its `hour12`, which
 * follows System Settings' "24-hour time" switch, or what `Intl` reports in an older Brink,
 * without `brink.locale`.
 */
export function macPrefersTwelveHour(locale) {
  if (locale && typeof locale.hour12 === 'boolean') return locale.hour12;
  return prefersTwelveHour();
}

// MARK: - The time in a zone

/** A formatter that reads a zone's date and time as numbers. */
function makePartsFormatter(zone) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  });
}

/** The formatters for the zones the clock shows, kept, as they're used on every tick. */
const partsFormatters = new Map();

/**
 * The date and time in `zone` at `date`, as numbers: `{ year, month, day, hour, minute, second,
 * offset }`, with `month` from 1 and `hour` from 0 to 23. `offset` is the zone's offset from UTC
 * then, in minutes (Tokyo's is 540; New York's −300, or −240 in summer).
 */
export function zoneTime(date, zone) {
  let formatter = partsFormatters.get(zone);
  if (!formatter) {
    formatter = makePartsFormatter(zone);
    partsFormatters.set(zone, formatter);
  }
  return readZoneTime(formatter, date);
}

/**
 * A zone's offset from UTC at `date`, in minutes, keeping nothing: for listing every zone, whose
 * formatters would otherwise stay in memory.
 */
export function zoneOffset(date, zone) {
  return readZoneTime(makePartsFormatter(zone), date).offset;
}

function readZoneTime(formatter, date) {
  const values = {};
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== 'literal') values[part.type] = Number(part.value);
  }
  const time = {
    year: values.year,
    month: values.month,
    day: values.day,
    hour: values.hour % 24, // Some engines have said 24 for midnight.
    minute: values.minute,
    second: values.second,
  };
  // The wall clock time read as if it were UTC, less the moment itself (to the second, as the
  // wall clock shows it), is the offset.
  const wall = Date.UTC(time.year, time.month - 1, time.day, time.hour, time.minute, time.second);
  const moment = Math.floor(date.getTime() / 1000) * 1000;
  time.offset = Math.round((wall - moment) / MINUTE);
  return time;
}

/** A zone's offset from UTC in minutes, as a time zone picker shows it: "GMT+9", "GMT−3:30", "GMT". */
export function formatOffset(minutes) {
  if (minutes === 0) return 'GMT';
  const sign = minutes > 0 ? '+' : MINUS;
  const hours = Math.floor(Math.abs(minutes) / 60);
  const rest = Math.abs(minutes) % 60;
  return `GMT${sign}${hours}${rest ? `:${String(rest).padStart(2, '0')}` : ''}`;
}

// MARK: - The digital look

/** Formatters for the digital look, by their options. */
const timeFormatters = new Map();

function timeFormatter(locale, zone, hour12, seconds) {
  const key = JSON.stringify([locale ?? null, zone, hour12, seconds]);
  let formatter = timeFormatters.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, {
      timeZone: zone,
      // hourCycle rather than hour12, so a 24-hour clock never shows "24:05".
      hourCycle: hour12 ? 'h12' : 'h23',
      hour: 'numeric',
      minute: '2-digit',
      ...(seconds ? { second: '2-digit' } : {}),
    });
    timeFormatters.set(key, formatter);
  }
  return formatter;
}

/**
 * The time at `date` in `zone` as the digital look shows it, in `locale` (the Mac's when left
 * out): `{ text, time, period, periodFirst }`. `text` is all of it ("9:41 PM"), for reading
 * aloud; `time` is the digits ("9:41"); `period` is AM or PM, or "" on a 24-hour clock; and
 * `periodFirst` says whether the locale puts the period first (Korean's "오후 9:41").
 */
export function timeParts(date, { zone, hour12, seconds, locale }) {
  const parts = timeFormatter(locale, zone, hour12, seconds).formatToParts(date);
  const periodIndex = parts.findIndex((part) => part.type === 'dayPeriod');
  const text = parts.map((part) => part.value).join('');
  if (periodIndex === -1) return { text, time: text.trim(), period: '', periodFirst: false };

  const hourIndex = parts.findIndex((part) => part.type === 'hour');
  const time = parts.filter((part, index) => index !== periodIndex).map((part) => part.value).join('').trim();
  return { text, time, period: parts[periodIndex].value, periodFirst: periodIndex < hourIndex };
}

/** A sample of the widest time a look can show, for sizing the digits so they don't jump at 10:00. */
export function widestTimeParts({ hour12, seconds, locale }) {
  // 22:58:58, which is 10:58:58 PM: two-digit hours on both clocks.
  return timeParts(new Date(Date.UTC(2001, 0, 1, 22, 58, 58)), { zone: 'UTC', hour12, seconds, locale });
}

/** A `<time>` element's `datetime` for a zone's time: "21:41", or "21:41:05" with seconds. */
export function machineTime({ hour, minute, second }, seconds) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${pad(hour)}:${pad(minute)}${seconds ? `:${pad(second)}` : ''}`;
}

// MARK: - The zone's name

/** Formatters for zones' abbreviations, by locale and zone. */
const abbreviationFormatters = new Map();

/**
 * A zone's abbreviation at `date`, as `locale` (the Mac's, when left out) writes it: "EDT" for
 * New York in summer, "BST" for London in British English, "GMT+9" for a zone the locale has no
 * name for. "" if `Intl` gives none.
 */
export function zoneAbbreviation(date, zone, locale) {
  const key = JSON.stringify([locale ?? null, zone]);
  let formatter = abbreviationFormatters.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, { timeZone: zone, timeZoneName: 'short' });
    abbreviationFormatters.set(key, formatter);
  }
  const name = formatter.formatToParts(date).find((part) => part.type === 'timeZoneName')?.value ?? '';
  // A minus sign, as the picker's offsets have, not Intl's hyphen ("GMT−4").
  return name.replace(/^(GMT|UTC)-/, `$1${MINUS}`);
}

/**
 * The line naming a clock's zone at `date`: its city and abbreviation, "New York (EDT)" or
 * "Tokyo (GMT+9)"; just the city when the abbreviation says no more ("UTC").
 */
export function zoneLine(date, zone, locale) {
  const city = cityName(zone);
  const abbreviation = zoneAbbreviation(date, zone, locale);
  return abbreviation === '' || abbreviation === city ? city : `${city} (${abbreviation})`;
}

// MARK: - How a zone relates to the Mac's

/** The calendar days from one zone's date to another's: 1 when `there` is a day ahead of `here`. */
export function dayDifference(there, here) {
  const days = (time) => Date.UTC(time.year, time.month - 1, time.day) / DAY;
  return days(there) - days(here);
}

/** A day difference as a word: "Today", "Tomorrow", "Yesterday", "In 2 days", "2 days ago". */
export function dayWord(days) {
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days === -1) return 'Yesterday';
  return days > 0 ? `In ${days} days` : `${-days} days ago`;
}

const QUARTERS = { 15: '¼', 30: '½', 45: '¾' };

/**
 * How far ahead of (or behind) the Mac a zone is, from a difference in minutes: "+9 hours",
 * "−1 hour", "+5½ hours", "+30 minutes", "same time".
 */
export function describeDifference(minutes) {
  if (minutes === 0) return 'same time';
  const sign = minutes > 0 ? '+' : MINUS;
  const hours = Math.floor(Math.abs(minutes) / 60);
  const rest = Math.abs(minutes) % 60;
  if (hours === 0) return `${sign}${rest} minute${rest === 1 ? '' : 's'}`;
  if (rest === 0) return `${sign}${hours} hour${hours === 1 ? '' : 's'}`;
  // Today's zones are all whole quarter hours apart; anything else is spelled out.
  if (QUARTERS[rest]) return `${sign}${hours}${QUARTERS[rest]} hours`;
  return `${sign}${hours} hour${hours === 1 ? '' : 's'} ${rest} minute${rest === 1 ? '' : 's'}`;
}

/**
 * The line under a clock set to another zone, saying how it relates to the Mac's at `date`:
 * "Tomorrow, +9 hours", "Today, −3 hours", "Today, same time".
 */
export function relationText(date, zone, macZone) {
  const there = zoneTime(date, zone);
  const here = zoneTime(date, macZone);
  return `${dayWord(dayDifference(there, here))}, ${describeDifference(there.offset - here.offset)}`;
}

// MARK: - Ticking

/**
 * How long to wait, at `now` (milliseconds since 1970), for the next whole `unit`: a second or a
 * minute. It aims a few milliseconds past the boundary, so the tick shows the new time even if
 * the timer fires a little early; each tick asks again, so the clock never drifts.
 */
export function nextTickDelay(now, unit) {
  return unit - (now % unit) + 5;
}

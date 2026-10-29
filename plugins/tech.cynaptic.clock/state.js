/**
 * A clock tab's settings, kept in the tab's state (`brink.tab.state`) as a small JSON string:
 *
 *   {"look":"analog","hours":null,"amPm":false,"seconds":true,"zone":"Asia/Tokyo","showZone":null,"name":"Office"}
 *
 * - `look`: "digital" or "analog".
 * - `hours`: the digital look's clock, 12 or 24; null follows the Mac's preference, as Brink
 *   reports it (`brink.locale`).
 * - `amPm`: whether the analog look's face shows AM or PM; null follows the Mac (shown when it
 *   uses a 12-hour clock).
 * - `seconds`: whether the time shows seconds (the analog look's second hand).
 * - `zone`: a time zone ID; null is the Mac's, following changes to it.
 * - `showZone`: whether the zone shows under the clock ("New York (EDT)", and how another zone
 *   relates to the Mac's); null shows it for a city's zone and not for the Mac's.
 * - `name`: what the user called the clock, shown above it; "" for none.
 *
 * Version 1.0.0's states have no `amPm`, `showZone` or `name`. Its analog look showed AM or PM
 * on a 12-hour clock, so `amPm` is read from `hours`; the other two get their defaults.
 *
 * Tested in test/state.test.mjs.
 */
import { isTimeZone } from './zones.js';

export const LOOKS = ['digital', 'analog'];

/** The longest name a clock can have. */
export const NAME_LIMIT = 40;

/**
 * A new tab's settings: digital, the Mac's 12- or 24-hour clock (and AM or PM on the analog face
 * as it does), no seconds, the Mac's zone, shown as a city's would be, and no name.
 */
export const DEFAULT_SETTINGS = Object.freeze({
  look: 'digital', hours: null, amPm: null, seconds: false, zone: null, showZone: null, name: '',
});

/** A name as typed, trimmed and cut to `NAME_LIMIT` characters. */
export function cleanName(text) {
  return typeof text === 'string' ? [...text.trim()].slice(0, NAME_LIMIT).join('').trim() : '';
}

/** Whether the analog face showed AM or PM in 1.0.0, from its hours: on a 12-hour clock, and as the Mac's did. */
function amPmFromHours(hours) {
  return hours === null ? null : hours === 12;
}

/**
 * The settings in a tab's state. A new tab (null), a state that isn't JSON, and any setting that
 * isn't one of its values (a zone this Mac doesn't know, say) get the defaults.
 */
export function parseState(state) {
  let saved = null;
  if (typeof state === 'string') {
    try {
      saved = JSON.parse(state);
    } catch {
      saved = null;
    }
  }
  if (saved === null || typeof saved !== 'object' || Array.isArray(saved)) return { ...DEFAULT_SETTINGS };
  const hours = saved.hours === 12 || saved.hours === 24 ? saved.hours : DEFAULT_SETTINGS.hours;
  let amPm = amPmFromHours(hours);
  if (Object.hasOwn(saved, 'amPm')) amPm = typeof saved.amPm === 'boolean' ? saved.amPm : DEFAULT_SETTINGS.amPm;
  return {
    look: LOOKS.includes(saved.look) ? saved.look : DEFAULT_SETTINGS.look,
    hours,
    amPm,
    seconds: typeof saved.seconds === 'boolean' ? saved.seconds : DEFAULT_SETTINGS.seconds,
    zone: isTimeZone(saved.zone) ? saved.zone : DEFAULT_SETTINGS.zone,
    showZone: typeof saved.showZone === 'boolean' ? saved.showZone : DEFAULT_SETTINGS.showZone,
    name: cleanName(saved.name),
  };
}

/** Settings as a tab's state. */
export function stateFor(settings) {
  const { look, hours, amPm, seconds, zone, showZone, name } = settings;
  return JSON.stringify({ look, hours, amPm, seconds, zone, showZone, name });
}

/** Whether the digital look shows a 12-hour clock, given whether the Mac prefers one. */
export function usesTwelveHour(settings, macPrefersTwelveHour) {
  return settings.hours === null ? macPrefersTwelveHour : settings.hours === 12;
}

/** Whether the analog face shows AM or PM, given whether the Mac prefers a 12-hour clock. */
export function showsAmPm(settings, macPrefersTwelveHour) {
  return settings.amPm ?? macPrefersTwelveHour;
}

/** Whether the zone shows under the clock: as the user set it, else for a city's zone and not the Mac's. */
export function showsZone(settings) {
  return settings.showZone ?? settings.zone !== null;
}

/**
 * A clock tab's settings, kept in the tab's state (`brink.tab.state`) as a small JSON string:
 *
 *   {"look":"analog","hours":24,"seconds":true,"zone":"Asia/Tokyo"}
 *
 * - `look`: "digital" or "analog".
 * - `hours`: 12 or 24; null follows the Mac's preference, as Brink reports it (`brink.locale`).
 * - `seconds`: whether the time shows seconds (the analog look's second hand).
 * - `zone`: a time zone ID; null is the Mac's, following changes to it.
 *
 * Tested in test/state.test.mjs.
 */
import { isTimeZone } from './zones.js';

export const LOOKS = ['digital', 'analog'];

/** A new tab's settings: digital, the Mac's 12- or 24-hour clock, no seconds, the Mac's zone. */
export const DEFAULT_SETTINGS = Object.freeze({ look: 'digital', hours: null, seconds: false, zone: null });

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
  return {
    look: LOOKS.includes(saved.look) ? saved.look : DEFAULT_SETTINGS.look,
    hours: saved.hours === 12 || saved.hours === 24 ? saved.hours : DEFAULT_SETTINGS.hours,
    seconds: typeof saved.seconds === 'boolean' ? saved.seconds : DEFAULT_SETTINGS.seconds,
    zone: isTimeZone(saved.zone) ? saved.zone : DEFAULT_SETTINGS.zone,
  };
}

/** Settings as a tab's state. */
export function stateFor(settings) {
  const { look, hours, seconds, zone } = settings;
  return JSON.stringify({ look, hours, seconds, zone });
}

/** Whether the settings show a 12-hour clock, given whether the Mac prefers one. */
export function usesTwelveHour(settings, macPrefersTwelveHour) {
  return settings.hours === null ? macPrefersTwelveHour : settings.hours === 12;
}

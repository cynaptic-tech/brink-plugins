/**
 * When each feed is fetched next, from its fetch state. Tested in test/schedule.test.mjs.
 *
 * - Every feed is fetched on one interval, the tab's setting: 30 minutes unless it's changed,
 *   and never under 15.
 * - A feed whose server asks to be fetched less often (`Cache-Control: max-age`, or `Expires`)
 *   waits that long instead, up to a day.
 * - A feed that fails waits longer each time: the interval, then twice it, four times, up to a
 *   day; a 429 or 503 waits at least as long as its `Retry-After` says. A success returns it to
 *   the interval.
 * - A feed that's gone (410) isn't fetched again.
 * - Each wait gets a little random jitter, so feeds added together don't stay in step.
 *
 * A feed's fetch state, kept in `storage.local` (store.js), holds what the timing needs rather
 * than a time, so a change to the interval applies at once:
 *
 *   { checked, etag, modified, wait, failures, error, retryUntil, gone, jitter }
 *
 * - `checked`: when it was last fetched, or tried (milliseconds since 1970).
 * - `etag`, `modified`: the last 200's `ETag` and `Last-Modified`, for conditional requests.
 * - `wait`: how long its server asked for, in milliseconds (0 for nothing asked).
 * - `failures`: how many fetches in a row have failed; `error` the last one's message.
 * - `retryUntil`: when a 429's or 503's `Retry-After` ends; even **Refresh** waits for it.
 * - `gone`: the server said 410 Gone.
 * - `jitter`: a random number from 0 to 1, drawn at each fetch, scaling the jitter.
 */

export const MINUTE = 60 * 1000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

/** The intervals the tab offers, in minutes. */
export const INTERVALS = [15, 30, 60, 120, 240, 480, 720, 1440];
export const DEFAULT_INTERVAL = 30;
export const MINIMUM_INTERVAL = 15;
/** The longest any feed waits: for its server, after failures, or for `Retry-After`. */
export const LONGEST_WAIT = DAY;
/** Jitter is up to a tenth of a wait, and at most this. */
const MOST_JITTER = 5 * MINUTE;

/** An interval setting in minutes, as one the tab offers: at least 15, at most a day; 30 for anything that isn't a number. */
export function intervalMinutes(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_INTERVAL;
  return Math.min(Math.max(Math.round(value), MINIMUM_INTERVAL), LONGEST_WAIT / MINUTE);
}

/**
 * How long a response's headers ask a client to wait before fetching again, in milliseconds, up
 * to a day: `Cache-Control`'s `max-age` less the response's `Age`, else `Expires` less `Date`
 * (or now). `no-cache` and `no-store` ask for nothing. Header names are lower case, as
 * `brink.fetch` gives them.
 */
export function cacheWait(headers, now) {
  const cacheControl = (headers['cache-control'] ?? '').toLowerCase();
  if (/(^|[\s,])(no-cache|no-store)\b/.test(cacheControl)) return 0;
  const maxAge = /(?:^|[\s,])max-age\s*=\s*"?(\d+)/.exec(cacheControl);
  let wait = 0;
  if (maxAge) {
    const age = Number.parseInt(headers.age ?? '0', 10);
    wait = (Number(maxAge[1]) - (Number.isFinite(age) && age > 0 ? age : 0)) * 1000;
  } else if (headers.expires) {
    const expires = Date.parse(headers.expires);
    const date = headers.date ? Date.parse(headers.date) : NaN;
    wait = Number.isNaN(expires) ? 0 : expires - (Number.isNaN(date) ? now : date);
  }
  return Math.min(Math.max(wait, 0), LONGEST_WAIT);
}

/** How long a `Retry-After` header (seconds, or an HTTP date) asks for, in milliseconds up to a day; null without one. */
export function retryAfterWait(value, now) {
  if (typeof value !== 'string' || value.trim() === '') return null;
  const text = value.trim();
  const wait = /^\d+$/.test(text) ? Number(text) * 1000 : Date.parse(text) - now;
  if (Number.isNaN(wait)) return null;
  return Math.min(Math.max(wait, 0), LONGEST_WAIT);
}

/** How long a feed waits after `failures` failures in a row: the interval, doubled for each after the first, up to a day. */
export function backoff(failures, interval) {
  if (failures <= 0) return interval;
  return Math.min(interval * 2 ** Math.min(failures - 1, 20), LONGEST_WAIT);
}

/** The jitter for a wait: up to a tenth of it (at most five minutes), scaled by `fraction` (0 to 1). */
export function jitter(wait, fraction) {
  return Math.round(Math.min(wait / 10, MOST_JITTER) * fraction);
}

/**
 * When a feed is next due, in milliseconds since 1970: 0 for a feed never fetched, Infinity for
 * one that's gone. `interval` is the setting, in minutes.
 */
export function dueAt(state, interval) {
  if (!state || typeof state.checked !== 'number') return 0;
  if (state.gone) return Infinity;
  const every = intervalMinutes(interval) * MINUTE;
  const wait = Math.min(Math.max(backoff(state.failures ?? 0, every), state.wait ?? 0), LONGEST_WAIT);
  return state.checked + wait + jitter(wait, state.jitter ?? 0);
}

/**
 * Whether a feed should be fetched now: when it's due, or for **Refresh** (`force`) unless it's
 * gone, a `Retry-After` hasn't passed, or it was fetched in the last `recent` milliseconds (by
 * another tab, most likely).
 */
export function shouldFetch(state, { interval, now, force = false, recent = 30 * 1000 }) {
  if (state?.gone) return false;
  if (typeof state?.retryUntil === 'number' && state.retryUntil > now) return false;
  if (force) return !(typeof state?.checked === 'number' && now - state.checked < recent);
  return dueAt(state, interval) <= now;
}

/** A stored fetch state made safe to use, or null if there's none. */
export function normalizeState(value) {
  if (value === null || typeof value !== 'object' || typeof value.checked !== 'number') return null;
  const number = (field, fallback) => (typeof value[field] === 'number' && Number.isFinite(value[field]) ? value[field] : fallback);
  const text = (field) => (typeof value[field] === 'string' ? value[field] : null);
  return {
    checked: value.checked,
    etag: text('etag'),
    modified: text('modified'),
    wait: Math.min(Math.max(number('wait', 0), 0), LONGEST_WAIT),
    failures: Math.max(Math.round(number('failures', 0)), 0),
    error: text('error'),
    retryUntil: number('retryUntil', null),
    gone: value.gone === true,
    jitter: Math.min(Math.max(number('jitter', 0), 0), 1),
  };
}

// MARK: - After a fetch

/** The state after a 200 or 304. A 200's validators replace the old ones; a 304 keeps them unless it sends new ones. */
export function afterSuccess(previous, { status, headers }, now, random = Math.random) {
  const keep = status === 304 ? previous ?? {} : {};
  return {
    checked: now,
    etag: headers.etag ?? keep.etag ?? null,
    modified: headers['last-modified'] ?? keep.modified ?? null,
    wait: cacheWait(headers, now),
    failures: 0,
    error: null,
    retryUntil: null,
    gone: false,
    jitter: random(),
  };
}

/** The state after a failure with `message`; `retryAfter` is the wait a 429 or 503 asked for, if any. */
export function afterFailure(previous, { message, retryAfter = null }, now, random = Math.random) {
  return {
    checked: now,
    etag: previous?.etag ?? null,
    modified: previous?.modified ?? null,
    wait: retryAfter ?? 0,
    failures: (previous?.failures ?? 0) + 1,
    error: message,
    retryUntil: retryAfter === null ? null : now + retryAfter,
    gone: false,
    jitter: random(),
  };
}

/** The state after a 410 Gone: it isn't fetched again. */
export function afterGone(previous, now) {
  return {
    checked: now,
    etag: null,
    modified: null,
    wait: 0,
    failures: (previous?.failures ?? 0) + 1,
    error: 'This feed is gone (410). Brink no longer fetches it.',
    retryUntil: null,
    gone: true,
    jitter: 0,
  };
}

/**
 * Tests for refresh timing (schedule.js): the interval, what servers ask for, backoff, Retry-After
 * and 410.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DAY, HOUR, MINUTE, afterFailure, afterGone, afterSuccess, backoff, cacheWait, dueAt, intervalMinutes, jitter,
  normalizeState, retryAfterWait, shouldFetch,
} from '../schedule.js';

const now = Date.parse('2026-10-27T12:00:00Z');
const noJitter = () => 0;

test('the interval is 30 minutes unless set, never under 15, at most a day', () => {
  assert.equal(intervalMinutes(undefined), 30);
  assert.equal(intervalMinutes('60'), 30);
  assert.equal(intervalMinutes(Number.NaN), 30);
  assert.equal(intervalMinutes(5), 15);
  assert.equal(intervalMinutes(60), 60);
  assert.equal(intervalMinutes(100000), 1440);
});

test('Cache-Control max-age, less Age', () => {
  assert.equal(cacheWait({ 'cache-control': 'public, max-age=3600' }, now), HOUR);
  assert.equal(cacheWait({ 'cache-control': 'max-age=3600', age: '600' }, now), 50 * MINUTE);
  assert.equal(cacheWait({ 'cache-control': 'max-age=7200, s-maxage=60' }, now), 2 * HOUR);
  assert.equal(cacheWait({ 'cache-control': 's-maxage=7200' }, now), 0);
});

test('no-cache and no-store ask for nothing', () => {
  assert.equal(cacheWait({ 'cache-control': 'no-cache, max-age=3600' }, now), 0);
  assert.equal(cacheWait({ 'cache-control': 'private, no-store' }, now), 0);
});

test('Expires, against Date or now', () => {
  assert.equal(cacheWait({ expires: 'Tue, 27 Oct 2026 14:00:00 GMT' }, now), 2 * HOUR);
  assert.equal(cacheWait({ expires: 'Tue, 27 Oct 2026 14:00:00 GMT', date: 'Tue, 27 Oct 2026 13:00:00 GMT' }, now), HOUR);
  assert.equal(cacheWait({ expires: '0' }, now), 0);
  assert.equal(cacheWait({ expires: 'Mon, 26 Oct 2026 12:00:00 GMT' }, now), 0);
});

test('what servers ask for is capped at a day', () => {
  assert.equal(cacheWait({ 'cache-control': 'max-age=31536000' }, now), DAY);
  assert.equal(cacheWait({}, now), 0);
});

test('Retry-After, in seconds or as a date', () => {
  assert.equal(retryAfterWait('120', now), 2 * MINUTE);
  assert.equal(retryAfterWait('Tue, 27 Oct 2026 13:00:00 GMT', now), HOUR);
  assert.equal(retryAfterWait('Tue, 27 Oct 2026 11:00:00 GMT', now), 0);
  assert.equal(retryAfterWait('999999999', now), DAY);
  assert.equal(retryAfterWait(undefined, now), null);
  assert.equal(retryAfterWait('soon', now), null);
});

test('backoff doubles from the interval, up to a day', () => {
  const interval = 30 * MINUTE;
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7, 50].map((failures) => backoff(failures, interval) / MINUTE),
    [30, 30, 60, 120, 240, 480, 960, 1440, 1440]);
});

test('jitter is up to a tenth, at most five minutes', () => {
  assert.equal(jitter(30 * MINUTE, 0), 0);
  assert.equal(jitter(30 * MINUTE, 1), 3 * MINUTE);
  assert.equal(jitter(DAY, 1), 5 * MINUTE);
  assert.equal(jitter(30 * MINUTE, 0.5), 1.5 * MINUTE);
});

test('a feed never fetched is due now; one that\'s gone, never', () => {
  assert.equal(dueAt(null, 30), 0);
  assert.equal(dueAt(afterGone(null, now), 30), Infinity);
});

test('after a success, the interval, or the server\'s wait if longer', () => {
  const plain = afterSuccess(null, { status: 200, headers: {} }, now, noJitter);
  assert.equal(dueAt(plain, 30), now + 30 * MINUTE);
  assert.equal(dueAt(plain, 60), now + HOUR, 'a new interval applies at once');
  const cached = afterSuccess(null, { status: 200, headers: { 'cache-control': 'max-age=7200' } }, now, noJitter);
  assert.equal(dueAt(cached, 30), now + 2 * HOUR);
  const short = afterSuccess(null, { status: 200, headers: { 'cache-control': 'max-age=60' } }, now, noJitter);
  assert.equal(dueAt(short, 30), now + 30 * MINUTE, 'never sooner than the interval');
  const jittered = afterSuccess(null, { status: 200, headers: {} }, now, () => 1);
  assert.equal(dueAt(jittered, 30), now + 33 * MINUTE);
});

test('a 200 keeps its validators; a 304 keeps the old ones', () => {
  const first = afterSuccess(null, { status: 200, headers: { etag: '"v1"', 'last-modified': 'Tue, 27 Oct 2026 10:00:00 GMT' } }, now);
  assert.equal(first.etag, '"v1"');
  assert.equal(first.modified, 'Tue, 27 Oct 2026 10:00:00 GMT');
  const unchanged = afterSuccess(first, { status: 304, headers: {} }, now + HOUR);
  assert.equal(unchanged.etag, '"v1"');
  assert.equal(unchanged.modified, 'Tue, 27 Oct 2026 10:00:00 GMT');
  const changed = afterSuccess(first, { status: 200, headers: {} }, now + HOUR);
  assert.equal(changed.etag, null);
  assert.equal(changed.modified, null);
});

test('failures back off, and a success returns the feed to the interval', () => {
  let state = afterSuccess(null, { status: 200, headers: { etag: '"v1"' } }, now, noJitter);
  state = afterFailure(state, { message: 'The site had a problem (500).' }, now, noJitter);
  assert.equal(state.failures, 1);
  assert.equal(state.error, 'The site had a problem (500).');
  assert.equal(state.etag, '"v1"');
  assert.equal(dueAt(state, 30), now + 30 * MINUTE);
  state = afterFailure(state, { message: 'again' }, now, noJitter);
  state = afterFailure(state, { message: 'again' }, now, noJitter);
  assert.equal(dueAt(state, 30), now + 2 * HOUR);
  for (let i = 0; i < 10; i++) state = afterFailure(state, { message: 'again' }, now, noJitter);
  assert.equal(dueAt(state, 30), now + DAY);
  state = afterSuccess(state, { status: 304, headers: {} }, now, noJitter);
  assert.equal(state.failures, 0);
  assert.equal(state.error, null);
  assert.equal(dueAt(state, 30), now + 30 * MINUTE);
});

test('Retry-After is waited out, even by Refresh', () => {
  const state = afterFailure(null, { message: 'slow down', retryAfter: 2 * HOUR }, now, noJitter);
  assert.equal(state.retryUntil, now + 2 * HOUR);
  assert.equal(dueAt(state, 30), now + 2 * HOUR);
  assert.equal(shouldFetch(state, { interval: 30, now: now + HOUR, force: true }), false);
  assert.equal(shouldFetch(state, { interval: 30, now: now + 2 * HOUR, force: true }), true);
});

test('a gone feed isn\'t fetched, even by Refresh', () => {
  const gone = afterGone(afterSuccess(null, { status: 200, headers: { etag: 'x' } }, now), now);
  assert.equal(gone.gone, true);
  assert.match(gone.error, /410/);
  assert.equal(shouldFetch(gone, { interval: 30, now: now + 10 * DAY }), false);
  assert.equal(shouldFetch(gone, { interval: 30, now: now + 10 * DAY, force: true }), false);
});

test('Refresh fetches what isn\'t due, except what was fetched a moment ago', () => {
  const state = afterSuccess(null, { status: 200, headers: {} }, now, noJitter);
  assert.equal(shouldFetch(state, { interval: 30, now: now + MINUTE }), false);
  assert.equal(shouldFetch(state, { interval: 30, now: now + MINUTE, force: true }), true);
  assert.equal(shouldFetch(state, { interval: 30, now: now + 10 * 1000, force: true }), false);
  assert.equal(shouldFetch(null, { interval: 30, now, force: true }), true);
});

test('a stored state is read safely', () => {
  assert.equal(normalizeState(null), null);
  assert.equal(normalizeState({ etag: 'x' }), null);
  assert.deepEqual(normalizeState({ checked: now, wait: -5, failures: 'many', jitter: 7, gone: 'yes', etag: 3 }), {
    checked: now, etag: null, modified: null, wait: 0, failures: 0, error: null, retryUntil: null, gone: false, jitter: 1,
  });
  const state = afterFailure(null, { message: 'm', retryAfter: HOUR }, now, () => 0.5);
  assert.deepEqual(normalizeState(JSON.parse(JSON.stringify(state))), state);
});

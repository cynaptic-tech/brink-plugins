/**
 * Tests for reading feeds' dates and showing them (dates.js).
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatFullDate, formatRowDate, formatWhen, parseDate } from '../dates.js';

const at = (iso) => Date.parse(iso);

test('RFC 822 dates, as RSS has them', () => {
  assert.equal(parseDate('Tue, 27 Oct 2026 14:05:00 GMT'), at('2026-10-27T14:05:00Z'));
  assert.equal(parseDate('Tue, 27 Oct 2026 14:05:00 +0100'), at('2026-10-27T13:05:00Z'));
  assert.equal(parseDate('27 Oct 2026 14:05 -0500'), at('2026-10-27T19:05:00Z'));
  assert.equal(parseDate('Mon, 26 Oct 2026 21:00:00 PST'), at('2026-10-27T05:00:00Z'));
  assert.equal(parseDate('Tue, 20 Oct 2026 07:05:00 EDT'), at('2026-10-20T11:05:00Z'));
});

test('what feeds get wrong in RFC 822', () => {
  assert.equal(parseDate('Tuesday, 27 October 2026 14:05:00 GMT'), at('2026-10-27T14:05:00Z'));
  assert.equal(parseDate('Tue, 27 Oct 26 14:05:00 GMT'), at('2026-10-27T14:05:00Z'));
  assert.equal(parseDate('Tue, 27 Oct 2026 14:05:00 +01:00'), at('2026-10-27T13:05:00Z'));
  assert.equal(parseDate('Tue, 27 Oct 2026 14:05:00'), at('2026-10-27T14:05:00Z'));
  assert.equal(parseDate('Tue, 27 Oct 2026'), at('2026-10-27T00:00:00Z'));
  assert.equal(parseDate('27-Oct-2026 14:05:00 EST'), at('2026-10-27T19:05:00Z'));
  assert.equal(parseDate('Tue, 6 Oct 2026 4:05:00 XYZ'), at('2026-10-06T04:05:00Z'));
  assert.equal(parseDate('Tue,27 Sept 2026 14:05:00 GMT'), at('2026-09-27T14:05:00Z'));
});

test('RFC 3339 and ISO 8601 dates, as Atom and JSON Feed have them', () => {
  assert.equal(parseDate('2026-10-27T14:05:00Z'), at('2026-10-27T14:05:00Z'));
  assert.equal(parseDate('2026-10-27T14:05:00.250+01:00'), at('2026-10-27T13:05:00.250Z'));
  assert.equal(parseDate('2026-10-27T14:05:00-0500'), at('2026-10-27T19:05:00Z'));
  assert.equal(parseDate('2026-10-27 14:05:00'), at('2026-10-27T14:05:00Z'));
  assert.equal(parseDate('2026-10-27T14:05Z'), at('2026-10-27T14:05:00Z'));
  assert.equal(parseDate('2026-10-27'), at('2026-10-27T00:00:00Z'));
});

test('what isn\'t a date', () => {
  for (const text of ['', '   ', 'yesterday', 'Tue, 32 Oct 2026 10:00:00 GMT', '2026-13-01', '2026-02-30', 'Tue, 27 Foo 2026']) {
    assert.equal(parseDate(text), null, text);
  }
  assert.equal(parseDate(null), null);
  assert.equal(parseDate(42), null);
});

const options = { locale: 'en-US', timeZone: 'UTC' };
const now = at('2026-10-27T15:00:00Z'); // a Tuesday

test('a row shows the time today, then Yesterday, the weekday, the date', () => {
  assert.equal(formatRowDate(at('2026-10-27T09:05:00Z'), now, options), '9:05 AM');
  assert.equal(formatRowDate(at('2026-10-26T23:59:00Z'), now, options), 'Yesterday');
  assert.equal(formatRowDate(at('2026-10-23T12:00:00Z'), now, options), 'Friday');
  assert.equal(formatRowDate(at('2026-10-20T12:00:00Z'), now, options), 'Oct 20');
  assert.equal(formatRowDate(at('2025-12-31T12:00:00Z'), now, options), 'Dec 31, 2025');
});

test('days are counted in the Mac\'s time zone', () => {
  // 02:00 UTC on the 27th is still the 26th in New York.
  assert.equal(formatRowDate(at('2026-10-27T02:00:00Z'), now, { locale: 'en-US', timeZone: 'America/New_York' }), 'Yesterday');
});

test('a date ahead of now shows as today\'s time', () => {
  assert.equal(formatRowDate(at('2026-10-27T18:00:00Z'), now, options), '6:00 PM');
});

test('a full date, and a time for "trying again at"', () => {
  assert.match(formatFullDate(at('2026-10-27T09:05:00Z'), options), /Tuesday, October 27, 2026.*9:05\sAM/);
  assert.equal(formatWhen(at('2026-10-27T16:40:00Z'), now, options), '4:40 PM');
  assert.match(formatWhen(at('2026-10-28T16:40:00Z'), now, options), /Oct 28.*4:40\sPM/);
});

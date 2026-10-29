/**
 * Tests for the clock's time keeping (clock.js): times and offsets in zones, daylight saving
 * time, the digital look's text, the line naming a zone and the one relating it to the Mac's, and
 * tick timing. Fixed moments and locales, so they pass wherever they run.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  dayDifference, dayWord, describeDifference, formatOffset, machineTime, macPrefersTwelveHour, nextTickDelay,
  prefersTwelveHour, relationText, systemZone, timeParts, widestTimeParts, zoneAbbreviation, zoneLine, zoneOffset, zoneTime,
} from '../clock.js';
import { isTimeZone } from '../zones.js';

/** A moment in UTC: month from 1. */
const utc = (year, month, day, hour = 0, minute = 0, second = 0) => new Date(Date.UTC(year, month - 1, day, hour, minute, second));

test('the time in a zone, as numbers, with its offset', () => {
  const noon = utc(2026, 1, 15, 12, 34, 56);
  assert.deepEqual(zoneTime(noon, 'Asia/Tokyo'), { year: 2026, month: 1, day: 15, hour: 21, minute: 34, second: 56, offset: 540 });
  assert.deepEqual(zoneTime(noon, 'America/New_York'), { year: 2026, month: 1, day: 15, hour: 7, minute: 34, second: 56, offset: -300 });
  assert.equal(zoneTime(noon, 'Asia/Calcutta').offset, 330);
  assert.equal(zoneTime(noon, 'Asia/Kathmandu').offset, 345);
  assert.equal(zoneTime(noon, 'UTC').offset, 0);
  assert.equal(zoneOffset(noon, 'America/St_Johns'), -210);
});

test('midnight is hour 0, not 24', () => {
  assert.equal(zoneTime(utc(2026, 1, 15, 15, 0, 0), 'Asia/Tokyo').hour, 0);
});

test('daylight saving time comes from Intl', () => {
  // New York springs forward at 2:00 on 8 March 2026 (07:00 UTC) and falls back on 1 November.
  assert.equal(zoneTime(utc(2026, 3, 8, 6, 59, 59), 'America/New_York').offset, -300);
  const after = zoneTime(utc(2026, 3, 8, 7, 0, 0), 'America/New_York');
  assert.equal(after.offset, -240);
  assert.equal(after.hour, 3);
  assert.equal(zoneTime(utc(2026, 7, 1), 'America/New_York').offset, -240);
  assert.equal(zoneTime(utc(2026, 11, 1, 6, 0, 0), 'America/New_York').offset, -300);
  // The southern hemisphere's summer is January: Sydney is +11, and +10 in July.
  assert.equal(zoneTime(utc(2026, 1, 15), 'Australia/Sydney').offset, 660);
  assert.equal(zoneTime(utc(2026, 7, 15), 'Australia/Sydney').offset, 600);
});

test('offsets as a picker shows them', () => {
  assert.equal(formatOffset(0), 'GMT');
  assert.equal(formatOffset(540), 'GMT+9');
  assert.equal(formatOffset(-300), 'GMT−5');
  assert.equal(formatOffset(-210), 'GMT−3:30');
  assert.equal(formatOffset(345), 'GMT+5:45');
});

test('the digital look on a 12-hour clock splits off AM and PM', () => {
  const evening = utc(2026, 1, 15, 12, 4, 9); // 21:04:09 in Tokyo
  assert.deepEqual(
    pick(timeParts(evening, { zone: 'Asia/Tokyo', hour12: true, seconds: false, locale: 'en-US' })),
    { time: '9:04', period: 'PM', periodFirst: false },
  );
  assert.deepEqual(
    pick(timeParts(evening, { zone: 'Asia/Tokyo', hour12: true, seconds: true, locale: 'en-US' })),
    { time: '9:04:09', period: 'PM', periodFirst: false },
  );
  const morning = timeParts(utc(2026, 1, 15, 0, 4), { zone: 'Asia/Tokyo', hour12: true, seconds: false, locale: 'en-US' });
  assert.equal(morning.period, 'AM');
  assert.match(morning.text, /^9:04\sAM$/);
});

test('the digital look on a 24-hour clock has no period, and midnight is 00', () => {
  const evening = utc(2026, 1, 15, 12, 4, 9);
  assert.deepEqual(
    pick(timeParts(evening, { zone: 'Asia/Tokyo', hour12: false, seconds: true, locale: 'en-GB' })),
    { time: '21:04:09', period: '', periodFirst: false },
  );
  const midnight = timeParts(utc(2026, 1, 15, 15, 5), { zone: 'Asia/Tokyo', hour12: false, seconds: false, locale: 'en-US' });
  assert.equal(midnight.time, '00:05');
});

test('a locale that puts the period first says so', () => {
  const parts = timeParts(utc(2026, 1, 15, 12, 4), { zone: 'Asia/Tokyo', hour12: true, seconds: false, locale: 'ko-KR' });
  assert.equal(parts.periodFirst, true);
  assert.equal(parts.period, '오후');
  assert.equal(parts.time, '9:04');
});

test('the widest time has two-digit hours', () => {
  assert.equal(widestTimeParts({ hour12: true, seconds: true, locale: 'en-US' }).time, '10:58:58');
  assert.equal(widestTimeParts({ hour12: false, seconds: false, locale: 'en-US' }).time, '22:58');
});

test('a <time> element gets a valid time string', () => {
  assert.equal(machineTime({ hour: 9, minute: 5, second: 7 }, false), '09:05');
  assert.equal(machineTime({ hour: 21, minute: 41, second: 0 }, true), '21:41:00');
});

test('the Mac\'s preferences come from Intl', () => {
  assert.equal(prefersTwelveHour('en-US'), true);
  assert.equal(prefersTwelveHour('en-GB'), false);
  assert.equal(prefersTwelveHour('de-DE'), false);
  assert.ok(isTimeZone(systemZone()));
});

test('the Mac\'s clock is brink.locale\'s, whatever Intl says, and Intl\'s in an older Brink', () => {
  // A Mac in the US switched to 24-hour time, and one in Germany switched to 12-hour.
  assert.equal(macPrefersTwelveHour({ identifier: 'en-US', hour12: false }), false);
  assert.equal(macPrefersTwelveHour({ identifier: 'de-DE', hour12: true }), true);
  assert.equal(macPrefersTwelveHour(undefined), prefersTwelveHour());
});

test('day differences, and their words', () => {
  assert.equal(dayDifference({ year: 2026, month: 1, day: 1 }, { year: 2025, month: 12, day: 31 }), 1);
  assert.equal(dayDifference({ year: 2026, month: 3, day: 1 }, { year: 2026, month: 3, day: 1 }), 0);
  assert.equal(dayWord(0), 'Today');
  assert.equal(dayWord(1), 'Tomorrow');
  assert.equal(dayWord(-1), 'Yesterday');
  assert.equal(dayWord(2), 'In 2 days');
  assert.equal(dayWord(-2), '2 days ago');
});

test('time differences in words', () => {
  assert.equal(describeDifference(0), 'same time');
  assert.equal(describeDifference(60), '+1 hour');
  assert.equal(describeDifference(-60), '−1 hour');
  assert.equal(describeDifference(540), '+9 hours');
  assert.equal(describeDifference(-180), '−3 hours');
  assert.equal(describeDifference(570), '+9½ hours');
  assert.equal(describeDifference(-765), '−12¾ hours');
  assert.equal(describeDifference(75), '+1¼ hours');
  assert.equal(describeDifference(30), '+30 minutes');
  assert.equal(describeDifference(-1), '−1 minute');
  assert.equal(describeDifference(80), '+1 hour 20 minutes');
});

test('the line relating a zone to the Mac\'s', () => {
  // 12:00 UTC on 15 January: 07:00 in New York, 21:00 in Tokyo, 04:00 in Los Angeles.
  const noon = utc(2026, 1, 15, 12);
  assert.equal(relationText(noon, 'Asia/Tokyo', 'America/New_York'), 'Today, +14 hours');
  assert.equal(relationText(noon, 'America/Los_Angeles', 'America/New_York'), 'Today, −3 hours');
  assert.equal(relationText(noon, 'America/Toronto', 'America/New_York'), 'Today, same time');
  assert.equal(relationText(noon, 'Asia/Calcutta', 'Europe/London'), 'Today, +5½ hours');
  // 16:00 UTC: 11:00 in New York, 01:00 the next day in Tokyo.
  const later = utc(2026, 1, 15, 16);
  assert.equal(relationText(later, 'Asia/Tokyo', 'America/New_York'), 'Tomorrow, +14 hours');
  assert.equal(relationText(later, 'America/New_York', 'Asia/Tokyo'), 'Yesterday, −14 hours');
  // In summer New York is an hour nearer Tokyo, which has no daylight saving time.
  assert.equal(relationText(utc(2026, 7, 15, 12), 'Asia/Tokyo', 'America/New_York'), 'Today, +13 hours');
  // Kiritimati (+14) is 25 hours ahead of Pago Pago (−11): late on the 12th there, it's the 14th.
  assert.equal(relationText(utc(2026, 1, 13, 10, 30), 'Pacific/Kiritimati', 'Pacific/Pago_Pago'), 'In 2 days, +25 hours');
});

test('a zone\'s abbreviation is the locale\'s, and changes with daylight saving time', () => {
  const winter = utc(2026, 1, 15, 12);
  const summer = utc(2026, 7, 15, 12);
  assert.equal(zoneAbbreviation(winter, 'America/New_York', 'en-US'), 'EST');
  assert.equal(zoneAbbreviation(summer, 'America/New_York', 'en-US'), 'EDT');
  assert.equal(zoneAbbreviation(summer, 'Europe/London', 'en-GB'), 'BST');
  // A zone the locale has no name for is its offset, with a minus sign.
  assert.equal(zoneAbbreviation(winter, 'Asia/Tokyo', 'en-US'), 'GMT+9');
  assert.equal(zoneAbbreviation(summer, 'America/New_York', 'en-GB'), 'GMT−4');
});

test('the line naming a zone: its city and abbreviation', () => {
  const summer = utc(2026, 7, 15, 12);
  assert.equal(zoneLine(summer, 'America/New_York', 'en-US'), 'New York (EDT)');
  assert.equal(zoneLine(summer, 'Asia/Calcutta', 'en-US'), 'Kolkata (GMT+5:30)');
  assert.equal(zoneLine(summer, 'America/Indiana/Knox', 'en-US'), 'Knox, Indiana (CDT)');
  // Nothing said twice.
  assert.equal(zoneLine(summer, 'UTC', 'en-US'), 'UTC');
  assert.equal(zoneLine(summer, 'Etc/GMT+5', 'en-US'), 'GMT−5');
});

test('ticks land just past the next second or minute', () => {
  assert.equal(nextTickDelay(1_000_500, 1000), 505);
  assert.equal(nextTickDelay(2000, 1000), 1005);
  assert.equal(nextTickDelay(60_000 * 5 + 30_000, 60_000), 30_005);
  assert.equal(nextTickDelay(60_000 * 5 + 59_999, 60_000), 6);
});

function pick({ time, period, periodFirst }) {
  return { time, period, periodFirst };
}

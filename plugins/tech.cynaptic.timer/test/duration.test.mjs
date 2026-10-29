/**
 * Tests for durations (duration.js): the new timer's hours, minutes and seconds, reading what's
 * typed, showing them, and when a display next changes.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  HOUR, MAX_DURATION, MINUTE, SECOND, UNIT_LIMITS, describeDuration, durationFromUnits, formatElapsed, formatTimeLeft,
  nextSecondDelay, nextTenthDelay, parseDuration, readUnit, shortDuration, stepUnit, typedDuration,
} from '../duration.js';

test('a box holds a whole number, from 0 to its limit; empty is 0', () => {
  assert.equal(readUnit('minutes', '25'), 25);
  assert.equal(readUnit('minutes', ' 7 '), 7);
  assert.equal(readUnit('seconds', ''), 0);
  assert.equal(readUnit('hours', undefined), 0);
  assert.equal(readUnit('minutes', '75'), UNIT_LIMITS.minutes);
  assert.equal(readUnit('hours', '99'), 24);
  for (const text of ['1.5', '-3', 'ten', '1e2', '5m']) assert.equal(readUnit('minutes', text), null, text);
});

test('the up and down buttons step within the limits', () => {
  assert.equal(stepUnit('minutes', 0, 1), 1);
  assert.equal(stepUnit('minutes', 0, -1), 0);
  assert.equal(stepUnit('seconds', 59, 1), 59);
  assert.equal(stepUnit('hours', 24, 1), 24);
  assert.equal(stepUnit('hours', 3, -1), 2);
});

test('hours, minutes and seconds make a duration, from a second to a day', () => {
  assert.deepEqual(durationFromUnits({ hours: 1, minutes: 15, seconds: 30 }), { duration: HOUR + 15 * MINUTE + 30 * SECOND });
  assert.deepEqual(durationFromUnits({ minutes: 5 }), { duration: 5 * MINUTE });
  assert.deepEqual(durationFromUnits({ hours: 24 }), { duration: MAX_DURATION });
  assert.match(durationFromUnits({ hours: 0, minutes: 0, seconds: 0 }).error, /Set how long/);
  assert.match(durationFromUnits({}).error, /Set how long/);
  assert.match(durationFromUnits({ hours: 24, seconds: 1 }).error, /at most 24 hours/);
});

test('a number alone is minutes', () => {
  assert.equal(parseDuration('10'), 10 * MINUTE);
  assert.equal(parseDuration(' 5 '), 5 * MINUTE);
  assert.equal(parseDuration('2.5'), 2 * MINUTE + 30 * SECOND);
  assert.equal(parseDuration('.5'), 30 * SECOND);
  assert.equal(parseDuration('90'), 90 * MINUTE);
});

test('colons are minutes and seconds, or hours, minutes and seconds', () => {
  assert.equal(parseDuration('1:30'), 90 * SECOND);
  assert.equal(parseDuration('0:45'), 45 * SECOND);
  assert.equal(parseDuration('90:00'), 90 * MINUTE);
  assert.equal(parseDuration('1:15:00'), HOUR + 15 * MINUTE);
  assert.equal(parseDuration('0:00:30'), 30 * SECOND);
  for (const text of ['1:60', '1:5', '1:2:3', '1:60:00', '1:00:60', ':30', '1:', '1::30', '1:30:', 'a:30']) {
    assert.equal(parseDuration(text), null, text);
  }
});

test('numbers with units, in any order, each unit once', () => {
  assert.equal(parseDuration('90s'), 90 * SECOND);
  assert.equal(parseDuration('1h 15m'), HOUR + 15 * MINUTE);
  assert.equal(parseDuration('1h15m'), HOUR + 15 * MINUTE);
  assert.equal(parseDuration('1.5h'), 90 * MINUTE);
  assert.equal(parseDuration('2 min 30 sec'), 2 * MINUTE + 30 * SECOND);
  assert.equal(parseDuration('2 minutes, 30 seconds'), 2 * MINUTE + 30 * SECOND);
  assert.equal(parseDuration('1 hour and 5 minutes'), HOUR + 5 * MINUTE);
  assert.equal(parseDuration('1 Hr 2 Mins 3 Secs'), HOUR + 2 * MINUTE + 3 * SECOND);
  assert.equal(parseDuration('30s 1m'), 90 * SECOND);
  assert.equal(parseDuration('45 S'), 45 * SECOND);
});

test('a bare number after a unit is the next unit down', () => {
  assert.equal(parseDuration('1h 30'), 90 * MINUTE);
  assert.equal(parseDuration('5m 30'), 5 * MINUTE + 30 * SECOND);
  assert.equal(parseDuration('1h 2m 3'), HOUR + 2 * MINUTE + 3 * SECOND);
  assert.equal(parseDuration('1h 30 15'), HOUR + 30 * MINUTE + 15 * SECOND);
  // After seconds there's no unit down; and a bare number first, with more after, is a guess.
  assert.equal(parseDuration('30s 5'), null);
  assert.equal(parseDuration('1 30'), null);
  assert.equal(parseDuration('1h 30 15 5'), null);
});

test('what isn\'t a duration is null', () => {
  for (const text of ['', '   ', 'tea', '5 days', '1h 1h', '1m 60s 1m', '5x', '-5', '1e3', '5 m m', '1h,', 'h', '1,5']) {
    assert.equal(parseDuration(text), null, text);
  }
  assert.equal(parseDuration(null), null);
  assert.equal(parseDuration(5), null);
  assert.equal(parseDuration('9'.repeat(400)), null);
});

test('durations are whole seconds, and none is no duration', () => {
  assert.equal(parseDuration('1.4s'), SECOND);
  assert.equal(parseDuration('1.6s'), 2 * SECOND);
  assert.equal(parseDuration('0'), null);
  assert.equal(parseDuration('0:00'), null);
  assert.equal(parseDuration('0.2s'), null);
});

test('longer than a day still reads, for the caller to refuse', () => {
  assert.equal(parseDuration('25h'), 25 * HOUR);
  assert.ok(parseDuration('25h') > MAX_DURATION);
  assert.equal(parseDuration('24h'), MAX_DURATION);
});

test('time left rounds up, so 0:00 means time\'s up', () => {
  assert.equal(formatTimeLeft(5 * MINUTE), '5:00');
  assert.equal(formatTimeLeft(5 * MINUTE - 1), '5:00');
  assert.equal(formatTimeLeft(4 * MINUTE + 59 * SECOND), '4:59');
  assert.equal(formatTimeLeft(4200), '0:05');
  assert.equal(formatTimeLeft(1), '0:01');
  assert.equal(formatTimeLeft(0), '0:00');
  assert.equal(formatTimeLeft(-500), '0:00');
  assert.equal(formatTimeLeft(HOUR + 2 * MINUTE + 3 * SECOND), '1:02:03');
  assert.equal(formatTimeLeft(24 * HOUR), '24:00:00');
});

test('a stopwatch shows tenths, rounded down', () => {
  assert.equal(formatElapsed(0), '0:00.0');
  assert.equal(formatElapsed(99), '0:00.0');
  assert.equal(formatElapsed(7350), '0:07.3');
  assert.equal(formatElapsed(12 * MINUTE + 1000), '12:01.0');
  assert.equal(formatElapsed(HOUR - 1), '59:59.9');
  assert.equal(formatElapsed(HOUR), '1:00:00.0');
});

test('durations in words and in short', () => {
  assert.equal(describeDuration(5 * MINUTE), '5 minutes');
  assert.equal(describeDuration(MINUTE), '1 minute');
  assert.equal(describeDuration(HOUR + 15 * MINUTE), '1 hour 15 minutes');
  assert.equal(describeDuration(90 * SECOND), '1 minute 30 seconds');
  assert.equal(describeDuration(45 * SECOND), '45 seconds');
  assert.equal(describeDuration(2 * HOUR + SECOND), '2 hours 1 second');
  assert.equal(describeDuration(0), '0 seconds');
  assert.equal(shortDuration(5 * MINUTE), '5 min');
  assert.equal(shortDuration(HOUR + 15 * MINUTE), '1 h 15 min');
  assert.equal(shortDuration(90 * SECOND), '1 min 30 s');
  assert.equal(shortDuration(45 * SECOND), '45 s');
  assert.equal(shortDuration(HOUR), '1 h');
});

test('a duration typed back reads as itself', () => {
  for (const ms of [SECOND, 45 * SECOND, 5 * MINUTE, 90 * SECOND, HOUR + 15 * MINUTE, 2 * HOUR + 3 * SECOND, MAX_DURATION]) {
    assert.equal(parseDuration(typedDuration(ms)), ms, typedDuration(ms));
  }
  assert.equal(typedDuration(HOUR + 15 * MINUTE), '1h 15m');
});

test('a countdown\'s display next changes at the next whole second', () => {
  // With 4.3 s left it shows 0:05 until 4 s are left, 0.3 s on (and a few milliseconds over).
  assert.equal(nextSecondDelay(4300), 305);
  assert.equal(nextSecondDelay(4000), 1005);
  assert.equal(nextSecondDelay(4001), 6);
  assert.equal(nextSecondDelay(1), 6);
  assert.equal(nextSecondDelay(0), 0);
  for (const left of [1, 999, 1000, 1001, 59999, 60000, 3600001]) {
    const shownNow = formatTimeLeft(left);
    const delay = nextSecondDelay(left);
    assert.notEqual(formatTimeLeft(left - delay), shownNow, `${left}`);
    assert.equal(formatTimeLeft(left - delay + 6), shownNow, `${left}`);
  }
});

test('a stopwatch\'s display next changes at the next tenth', () => {
  assert.equal(nextTenthDelay(0), 105);
  assert.equal(nextTenthDelay(7350), 55);
  assert.equal(nextTenthDelay(7399), 6);
  for (const elapsed of [0, 1, 99, 100, 7350]) {
    assert.notEqual(formatElapsed(elapsed + nextTenthDelay(elapsed)), formatElapsed(elapsed));
  }
});

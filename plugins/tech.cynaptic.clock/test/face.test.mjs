/**
 * Tests for the clock's geometry (face.js): the dial's marks, where the hands point, and the
 * digital look's size.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DIAL, dialNumerals, dialTicks, fitFontSize, handAngles, pointAt } from '../face.js';

test('points go clockwise from 12 o\'clock', () => {
  assert.deepEqual(pointAt(0, 10), { x: 0, y: -10 });
  assert.deepEqual(pointAt(90, 10), { x: 10, y: 0 });
  assert.deepEqual(pointAt(180, 10), { x: 0, y: 10 });
  assert.deepEqual(pointAt(270, 10), { x: -10, y: 0 });
  assert.ok(!Object.is(pointAt(180, 10).x, -0));
});

test('the dial has 60 ticks, every fifth longer, from 12 o\'clock', () => {
  const ticks = dialTicks();
  assert.equal(ticks.length, 60);
  assert.equal(ticks.filter((tick) => tick.hour).length, 12);
  assert.deepEqual(ticks[0], { x1: 0, y1: -DIAL.hourTickInner, x2: 0, y2: -DIAL.tickOuter, hour: true });
  assert.deepEqual(ticks[1].hour, false);
  assert.deepEqual(ticks[15], { x1: DIAL.hourTickInner, y1: 0, x2: DIAL.tickOuter, y2: 0, hour: true });
});

test('the numerals sit round the dial', () => {
  const numerals = dialNumerals();
  assert.deepEqual(numerals.map((numeral) => numeral.hour), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  const at = (hour) => numerals.find((numeral) => numeral.hour === hour);
  assert.deepEqual(at(12), { hour: 12, x: 0, y: -DIAL.numerals });
  assert.deepEqual(at(3), { hour: 3, x: DIAL.numerals, y: 0 });
  assert.deepEqual(at(6), { hour: 6, x: 0, y: DIAL.numerals });
  assert.deepEqual(at(9), { hour: 9, x: -DIAL.numerals, y: 0 });
});

test('the hands, without seconds, move each minute', () => {
  assert.deepEqual(handAngles({ hour: 15, minute: 0, second: 0 }, false), { hour: 90, minute: 0, second: 0 });
  assert.deepEqual(handAngles({ hour: 9, minute: 30, second: 0 }, false), { hour: 285, minute: 180, second: 0 });
  assert.deepEqual(handAngles({ hour: 0, minute: 0, second: 30 }, false), { hour: 0, minute: 0, second: 180 });
  assert.equal(handAngles({ hour: 12, minute: 0, second: 0 }, false).hour, 0);
  assert.equal(handAngles({ hour: 23, minute: 59, second: 0 }, false).hour, 359.5);
});

test('the hands, with seconds, move each second', () => {
  assert.deepEqual(handAngles({ hour: 0, minute: 0, second: 30 }, true), { hour: 0.25, minute: 3, second: 180 });
  assert.deepEqual(handAngles({ hour: 6, minute: 15, second: 45 }, true), { hour: 187.875, minute: 94.5, second: 270 });
});

test('the digits fit the narrower of the width and the height', () => {
  const text = { size: 100, width: 400, height: 100 };
  // A wide tab: the height limits it (60% of 200 is 120 px).
  assert.equal(fitFontSize({ width: 1000, height: 200 }, text), 120);
  // A narrow one: the width does (90% of 300 is 270, a quarter of which is 67.5).
  assert.equal(fitFontSize({ width: 300, height: 600 }, text), 67);
  // Never too small to read, and never broken by a measurement of nothing.
  assert.equal(fitFontSize({ width: 20, height: 20 }, text), 12);
  assert.equal(fitFontSize({ width: 300, height: 300 }, { size: 100, width: 0, height: 0 }), 12);
  assert.equal(fitFontSize({ width: 300, height: 300 }, text, { widthShare: 1, heightShare: 1, minimum: 1 }), 75);
});

/**
 * Tests for Hello's logic. A plugin's tests live in its test/ folder, run with `node --test`
 * from the repository's root, and need nothing outside Node.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appendRecent, countFrom, describeState, titleFor } from '../hello.js';

test('the title shows the count once there is one', () => {
  assert.equal(titleFor(0), 'Hello');
  assert.equal(titleFor(3), 'Hello (3)');
});

test('a stored count is read as a whole number, or 0', () => {
  assert.equal(countFrom(5), 5);
  assert.equal(countFrom(null), 0);
  assert.equal(countFrom(-1), 0);
  assert.equal(countFrom(2.5), 0);
  assert.equal(countFrom('4'), 0);
});

test('a tab state is shown as JSON, or as a new tab', () => {
  assert.equal(describeState(null), 'none (a new tab)');
  assert.equal(describeState('Paris'), '"Paris"');
});

test('the event list keeps the newest entries', () => {
  let list = [];
  for (let i = 1; i <= 10; i++) list = appendRecent(list, i, 3);
  assert.deepEqual(list, [8, 9, 10]);
});

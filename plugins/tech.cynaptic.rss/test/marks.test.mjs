/**
 * Tests for read marks (marks.js).
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MARK_LIMIT, emptyMarks, isRead, marksForStorage, marksFromStorage, pruneMarks, withMarks } from '../marks.js';

const DAY = 24 * 60 * 60 * 1000;
const now = Date.parse('2026-10-27T12:00:00Z');

test('marking read and unread', () => {
  let marks = withMarks(emptyMarks('https://example.com/feed'), ['a', 'b'], true, now);
  assert.ok(isRead(marks, 'a') && isRead(marks, 'b'));
  assert.ok(!isRead(marks, 'c'));
  marks = withMarks(marks, ['a'], false, now);
  assert.ok(!isRead(marks, 'a'));
  assert.ok(!isRead(null, 'a'));
});

test('an article read again keeps when it was first read', () => {
  const first = withMarks(emptyMarks(), ['a'], true, now);
  assert.equal(withMarks(first, ['a'], true, now + DAY).read.get('a'), now);
});

test('marks round-trip through storage, odd IDs too', () => {
  const marks = withMarks(emptyMarks('https://example.com/feed'), ['__proto__', 'constructor', 'https://example.com/1'], true, now);
  const stored = JSON.parse(JSON.stringify(marksForStorage(marks)));
  assert.equal(stored.url, 'https://example.com/feed');
  assert.deepEqual(Object.keys(stored.read).sort(), ['__proto__', 'constructor', 'https://example.com/1']);
  assert.equal(Object.getPrototypeOf(stored.read), Object.prototype);
  const back = marksFromStorage(stored);
  assert.deepEqual([...back.read.keys()].sort(), ['__proto__', 'constructor', 'https://example.com/1']);
  assert.equal(back.url, 'https://example.com/feed');
});

test('stored marks are read safely', () => {
  assert.deepEqual(marksFromStorage(null), emptyMarks());
  assert.deepEqual([...marksFromStorage({ read: { a: now, b: 'x', c: null } }).read], [['a', now]]);
});

test('a mark goes once it\'s over 30 days old and its article isn\'t kept', () => {
  let marks = withMarks(emptyMarks(), ['kept', 'dropped'], true, now - 40 * DAY);
  marks = withMarks(marks, ['recent'], true, now - DAY);
  const { marks: pruned, changed } = pruneMarks(marks, new Set(['kept']), now);
  assert.equal(changed, true);
  assert.deepEqual([...pruned.read.keys()].sort(), ['kept', 'recent']);
  assert.equal(pruneMarks(pruned, new Set(['kept']), now).changed, false);
});

test('a mark for an article not fetched here yet stays while it\'s recent', () => {
  const marks = withMarks(emptyMarks(), ['from-another-mac'], true, now - DAY);
  assert.equal(pruneMarks(marks, new Set(), now).changed, false);
});

test('beyond the limit, the oldest go, those whose articles aren\'t kept first', () => {
  let marks = emptyMarks();
  for (let i = 0; i < MARK_LIMIT + 10; i++) marks = withMarks(marks, [`m${i}`], true, now - i * 1000);
  const kept = new Set([`m${MARK_LIMIT + 9}`]);
  const { marks: pruned } = pruneMarks(marks, kept, now);
  assert.equal(pruned.read.size, MARK_LIMIT);
  assert.ok(pruned.read.has(`m${MARK_LIMIT + 9}`), 'the oldest, but its article is kept');
  assert.ok(pruned.read.has('m0'));
  assert.ok(!pruned.read.has(`m${MARK_LIMIT + 8}`));
});

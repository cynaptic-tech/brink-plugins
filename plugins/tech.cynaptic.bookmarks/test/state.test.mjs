/**
 * Tests for a bookmarks tab's state (state.js): its set and open folders.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { STATE_LIMIT, makeSetId, parseState, stateFor } from '../state.js';

test('a new tab has no set and nothing open', () => {
  assert.deepEqual(parseState(null), { set: null, open: [] });
  for (const state of ['', 'not json', '[]', '"set"', '42', 'null', '{']) {
    assert.deepEqual(parseState(state), { set: null, open: [] }, state);
  }
});

test('a saved state is read back, without what isn\'t an ID', () => {
  assert.deepEqual(parseState('{"set":"k2x9f0q1ab","open":["a1b2c3d4","e5f6g7h8"]}'), { set: 'k2x9f0q1ab', open: ['a1b2c3d4', 'e5f6g7h8'] });
  assert.deepEqual(parseState('{"set":"../x","open":["ok", 7, "a/b", "ok", ""]}'), { set: null, open: ['ok'] });
  assert.deepEqual(parseState('{"set":"abc","open":"a1b2"}'), { set: 'abc', open: [] });
});

test('a state is written as small JSON and read back the same', () => {
  const settings = { set: 'k2x9f0q1ab', open: ['a1b2c3d4'] };
  const state = stateFor(settings);
  assert.equal(state, '{"set":"k2x9f0q1ab","open":["a1b2c3d4"]}');
  assert.deepEqual(parseState(state), settings);
});

test('with too many folders open to fit in 4 KB, the oldest opened are left out', () => {
  const open = Array.from({ length: 600 }, (_, i) => `folder${String(i).padStart(4, '0')}`);
  const state = stateFor({ set: 'k2x9f0q1ab', open });
  assert.ok(new TextEncoder().encode(state).length <= STATE_LIMIT);
  const kept = parseState(state).open;
  assert.ok(kept.length > 100 && kept.length < 600);
  assert.equal(kept.at(-1), 'folder0599');
  assert.deepEqual(kept, open.slice(open.length - kept.length));
});

test('set IDs are ten lower-case letters and digits, and differ', () => {
  const id = makeSetId();
  assert.match(id, /^[a-z0-9]{10}$/);
  assert.notEqual(makeSetId(), id);
});

/**
 * Tests for presets (presets.js): the defaults, reading what's stored, adding and removing.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HOUR, MINUTE, SECOND } from '../duration.js';
import {
  DEFAULT_PRESETS, MAX_PRESETS, addPreset, parsePresets, presetDuration, presetLabel, removePreset,
} from '../presets.js';

test('nothing stored gets the defaults', () => {
  const presets = parsePresets(null);
  assert.deepEqual(presets.map((preset) => preset.seconds / 60), [1, 3, 5, 10, 15, 30]);
  assert.deepEqual(presets, DEFAULT_PRESETS);
  assert.notEqual(presets[0], DEFAULT_PRESETS[0]); // Copies, free to change.
});

test('what\'s stored is read back sorted, without what isn\'t a preset or repeats', () => {
  assert.deepEqual(parsePresets([]), []);
  assert.deepEqual(
    parsePresets([
      { name: 'Tea', seconds: 180 },
      { name: '', seconds: 60 },
      { name: 'tea', seconds: 180 },
      { name: 'Eggs', seconds: 420.5 },
      { seconds: 0 },
      { seconds: 25 * 3600 },
      null,
      'five',
      { name: 42, seconds: 30 },
    ]),
    [{ name: '', seconds: 30 }, { name: '', seconds: 60 }, { name: 'Tea', seconds: 180 }],
  );
  const many = Array.from({ length: 20 }, (_, index) => ({ name: '', seconds: index + 1 }));
  assert.equal(parsePresets(many).length, MAX_PRESETS);
});

test('adding a preset keeps the list sorted', () => {
  const { presets } = addPreset(parsePresets(null), { name: ' Tea ', duration: 3 * MINUTE });
  assert.deepEqual(presets.slice(1, 3), [{ name: '', seconds: 180 }, { name: 'Tea', seconds: 180 }]);
  assert.equal(presets.length, 7);
});

test('a preset that\'s there already, one too many, or too long is refused, saying why', () => {
  const presets = parsePresets(null);
  assert.match(addPreset(presets, { duration: 5 * MINUTE }).error, /already/);
  assert.match(addPreset(presets, { duration: 25 * HOUR }).error, /24 hours/);
  const full = Array.from({ length: MAX_PRESETS }, (_, index) => ({ name: '', seconds: (index + 1) * 60 }));
  assert.match(addPreset(full, { duration: 99 * SECOND }).error, /Remove one/);
});

test('removing a preset', () => {
  const presets = parsePresets(null);
  assert.deepEqual(removePreset(presets, 0).map((preset) => preset.seconds / 60), [3, 5, 10, 15, 30]);
  assert.deepEqual(removePreset(presets, 99), presets);
});

test('a preset\'s button and length', () => {
  assert.equal(presetLabel({ name: '', seconds: 300 }), '5 min');
  assert.equal(presetLabel({ name: 'Tea', seconds: 180 }), 'Tea · 3 min');
  assert.equal(presetLabel({ name: '', seconds: 5400 }), '1 h 30 min');
  assert.equal(presetDuration({ name: '', seconds: 90 }), 90 * SECOND);
});

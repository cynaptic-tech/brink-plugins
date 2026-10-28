/**
 * Tests for a clock tab's state (state.js): reading it with defaults, and writing it.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_SETTINGS, parseState, stateFor, usesTwelveHour } from '../state.js';

test('a new tab gets the defaults', () => {
  assert.deepEqual(parseState(null), { look: 'digital', hours: null, seconds: false, zone: null });
  assert.deepEqual(parseState(null), DEFAULT_SETTINGS);
});

test('a state that isn\'t a JSON object gets the defaults', () => {
  for (const state of ['', 'not json', '[]', '"Tokyo"', '42', 'null', '{']) {
    assert.deepEqual(parseState(state), DEFAULT_SETTINGS, state);
  }
});

test('a saved state is read back', () => {
  assert.deepEqual(
    parseState('{"look":"analog","hours":24,"seconds":true,"zone":"Asia/Tokyo"}'),
    { look: 'analog', hours: 24, seconds: true, zone: 'Asia/Tokyo' },
  );
  assert.deepEqual(parseState('{"hours":12}'), { ...DEFAULT_SETTINGS, hours: 12 });
});

test('each setting that isn\'t one of its values gets its default', () => {
  assert.deepEqual(
    parseState('{"look":"sundial","hours":13,"seconds":"yes","zone":"Mars/Olympus_Mons"}'),
    DEFAULT_SETTINGS,
  );
  assert.deepEqual(parseState('{"look":"analog","hours":"24","zone":7}'), { ...DEFAULT_SETTINGS, look: 'analog' });
});

test('settings are written as small JSON and read back the same', () => {
  const settings = { look: 'analog', hours: 12, seconds: true, zone: 'America/Argentina/Buenos_Aires' };
  const state = stateFor(settings);
  assert.equal(state, '{"look":"analog","hours":12,"seconds":true,"zone":"America/Argentina/Buenos_Aires"}');
  assert.deepEqual(parseState(state), settings);
  assert.ok(new TextEncoder().encode(state).length < 4096);
  assert.deepEqual(parseState(stateFor(DEFAULT_SETTINGS)), DEFAULT_SETTINGS);
});

test('the hours follow the Mac until the tab picks', () => {
  assert.equal(usesTwelveHour(DEFAULT_SETTINGS, true), true);
  assert.equal(usesTwelveHour(DEFAULT_SETTINGS, false), false);
  assert.equal(usesTwelveHour({ ...DEFAULT_SETTINGS, hours: 24 }, true), false);
  assert.equal(usesTwelveHour({ ...DEFAULT_SETTINGS, hours: 12 }, false), true);
});

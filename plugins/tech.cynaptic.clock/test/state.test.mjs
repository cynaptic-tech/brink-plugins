/**
 * Tests for a clock tab's state (state.js): reading it with defaults, reading version 1.0.0's,
 * and writing it.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DEFAULT_SETTINGS, NAME_LIMIT, cleanName, parseState, showsAmPm, showsZone, stateFor, usesTwelveHour,
} from '../state.js';

test('a new tab gets the defaults', () => {
  assert.deepEqual(parseState(null), {
    look: 'digital', hours: null, amPm: null, seconds: false, zone: null, showZone: null, name: '',
  });
  assert.deepEqual(parseState(null), DEFAULT_SETTINGS);
});

test('a state that isn\'t a JSON object gets the defaults', () => {
  for (const state of ['', 'not json', '[]', '"Tokyo"', '42', 'null', '{']) {
    assert.deepEqual(parseState(state), DEFAULT_SETTINGS, state);
  }
});

test('a saved state is read back', () => {
  assert.deepEqual(
    parseState('{"look":"analog","hours":24,"amPm":true,"seconds":true,"zone":"Asia/Tokyo","showZone":false,"name":"Office"}'),
    { look: 'analog', hours: 24, amPm: true, seconds: true, zone: 'Asia/Tokyo', showZone: false, name: 'Office' },
  );
  assert.deepEqual(parseState('{"look":"analog","amPm":null}'), { ...DEFAULT_SETTINGS, look: 'analog' });
});

test('version 1.0.0\'s states read as they looked: AM and PM on the dial on a 12-hour clock', () => {
  assert.deepEqual(
    parseState('{"look":"analog","hours":24,"seconds":true,"zone":"Asia/Tokyo"}'),
    { look: 'analog', hours: 24, amPm: false, seconds: true, zone: 'Asia/Tokyo', showZone: null, name: '' },
  );
  assert.deepEqual(parseState('{"look":"analog","hours":12,"seconds":false,"zone":null}'), {
    ...DEFAULT_SETTINGS, look: 'analog', hours: 12, amPm: true,
  });
  assert.deepEqual(parseState('{"look":"digital","hours":null,"seconds":false,"zone":null}'), DEFAULT_SETTINGS);
});

test('each setting that isn\'t one of its values gets its default', () => {
  assert.deepEqual(
    parseState('{"look":"sundial","hours":13,"amPm":"yes","seconds":"yes","zone":"Mars/Olympus_Mons","showZone":1,"name":7}'),
    DEFAULT_SETTINGS,
  );
  assert.deepEqual(parseState('{"look":"analog","hours":"24","zone":7}'), { ...DEFAULT_SETTINGS, look: 'analog' });
});

test('a name is trimmed and cut to its limit', () => {
  assert.equal(cleanName('  Office  '), 'Office');
  assert.equal(cleanName('   '), '');
  assert.equal(cleanName(null), '');
  assert.equal(cleanName('x'.repeat(NAME_LIMIT + 10)), 'x'.repeat(NAME_LIMIT));
  // Characters, not UTF-16 units: an emoji isn't cut in half.
  assert.equal(cleanName('😀'.repeat(NAME_LIMIT + 1)), '😀'.repeat(NAME_LIMIT));
  assert.equal(parseState(`{"name":"  ${'y'.repeat(NAME_LIMIT + 1)}"}`).name, 'y'.repeat(NAME_LIMIT));
});

test('settings are written as small JSON and read back the same', () => {
  const settings = {
    look: 'analog', hours: 12, amPm: false, seconds: true, zone: 'America/Argentina/Buenos_Aires', showZone: true, name: 'Abuela',
  };
  const state = stateFor(settings);
  assert.equal(state, '{"look":"analog","hours":12,"amPm":false,"seconds":true,' +
    '"zone":"America/Argentina/Buenos_Aires","showZone":true,"name":"Abuela"}');
  assert.deepEqual(parseState(state), settings);
  const longest = stateFor({ ...settings, name: '漢'.repeat(NAME_LIMIT) });
  assert.ok(new TextEncoder().encode(longest).length < 4096);
  assert.deepEqual(parseState(stateFor(DEFAULT_SETTINGS)), DEFAULT_SETTINGS);
});

test('the digital look\'s hours follow the Mac until the tab picks', () => {
  assert.equal(usesTwelveHour(DEFAULT_SETTINGS, true), true);
  assert.equal(usesTwelveHour(DEFAULT_SETTINGS, false), false);
  assert.equal(usesTwelveHour({ ...DEFAULT_SETTINGS, hours: 24 }, true), false);
  assert.equal(usesTwelveHour({ ...DEFAULT_SETTINGS, hours: 12 }, false), true);
});

test('AM and PM on the dial follow the Mac until the tab picks', () => {
  assert.equal(showsAmPm(DEFAULT_SETTINGS, true), true);
  assert.equal(showsAmPm(DEFAULT_SETTINGS, false), false);
  assert.equal(showsAmPm({ ...DEFAULT_SETTINGS, amPm: false }, true), false);
  assert.equal(showsAmPm({ ...DEFAULT_SETTINGS, amPm: true }, false), true);
  // The digital look's hours don't decide it.
  assert.equal(showsAmPm({ ...DEFAULT_SETTINGS, hours: 24, amPm: true }, false), true);
});

test('the zone shows for a city and not for the Mac, until the tab picks', () => {
  assert.equal(showsZone(DEFAULT_SETTINGS), false);
  assert.equal(showsZone({ ...DEFAULT_SETTINGS, zone: 'Asia/Tokyo' }), true);
  assert.equal(showsZone({ ...DEFAULT_SETTINGS, showZone: true }), true);
  assert.equal(showsZone({ ...DEFAULT_SETTINGS, zone: 'Asia/Tokyo', showZone: false }), false);
});

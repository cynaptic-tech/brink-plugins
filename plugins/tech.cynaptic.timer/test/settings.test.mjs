/**
 * Tests for the timer's settings (settings.js) and a tab's state (state.js): reading them with
 * defaults, and writing them.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_SETTINGS, LIMITS, parseSettings, pomodoroLengths, readNumberSetting } from '../settings.js';
import { DEFAULT_STATE, parseState, stateFor } from '../state.js';

test('nothing stored gets the defaults: a bell and a pop-up, 25 and 5, 15 every 4, beginning at once', () => {
  assert.deepEqual(parseSettings(null), {
    sound: true, soundName: 'bell', popup: true, work: 25, shortBreak: 5, longBreak: 15, longBreakEvery: 4, beginImmediately: true,
  });
  assert.deepEqual(parseSettings(null), DEFAULT_SETTINGS);
  for (const value of [[], 'bell', 42]) assert.deepEqual(parseSettings(value), DEFAULT_SETTINGS);
});

test('stored settings are read back; each that isn\'t one of its values gets its default', () => {
  const stored = {
    sound: false, soundName: 'chime', popup: false, work: 50, shortBreak: 10, longBreak: 30, longBreakEvery: 3, beginImmediately: false,
  };
  assert.deepEqual(parseSettings(stored), stored);
  assert.deepEqual(
    parseSettings({
      sound: 'yes', soundName: 'gong', popup: 1, work: 0, shortBreak: 61, longBreak: 2.5, longBreakEvery: '4', beginImmediately: 'no',
    }),
    DEFAULT_SETTINGS,
  );
  // Both alerts off is allowed: the tab still shows that time's up.
  assert.deepEqual(parseSettings({ sound: false, popup: false }), { ...DEFAULT_SETTINGS, sound: false, popup: false });
});

test('version 1.0.0\'s settings read as they were, beginning at once', () => {
  const old = { sound: false, soundName: 'chime', popup: true, work: 50, shortBreak: 10, longBreak: 30, longBreakEvery: 3 };
  assert.deepEqual(parseSettings(old), { ...old, beginImmediately: true });
});

test('a number setting as typed is kept within its limits', () => {
  assert.equal(readNumberSetting('work', '50'), 50);
  assert.equal(readNumberSetting('work', ' 0 '), LIMITS.work[0]);
  assert.equal(readNumberSetting('work', '500'), LIMITS.work[1]);
  assert.equal(readNumberSetting('shortBreak', '4.6'), 5);
  assert.equal(readNumberSetting('longBreakEvery', '-3'), 1);
  assert.equal(readNumberSetting('work', ''), null);
  assert.equal(readNumberSetting('work', 'ten'), null);
});

test('Pomodoro\'s lengths, from the settings', () => {
  assert.deepEqual(pomodoroLengths(DEFAULT_SETTINGS), { work: 25, shortBreak: 5, longBreak: 15, longBreakEvery: 4 });
});

test('a tab\'s state is its view; a new tab, or one that isn\'t a state, shows countdowns', () => {
  assert.deepEqual(parseState(null), { view: 'countdowns' });
  assert.deepEqual(parseState(null), DEFAULT_STATE);
  for (const state of ['', 'not json', '[]', '"pomodoro"', '{"view":"alarm"}', '{']) {
    assert.deepEqual(parseState(state), DEFAULT_STATE, state);
  }
  for (const view of ['countdowns', 'stopwatch', 'pomodoro']) {
    assert.deepEqual(parseState(stateFor({ view })), { view });
  }
  assert.equal(stateFor({ view: 'stopwatch' }), '{"view":"stopwatch"}');
});

/**
 * Tests for the sounds (sounds.js): their notes, and that playing one schedules them in an
 * AudioContext (a stand-in here, which records what it's asked) and wakes a sleeping one.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SOUNDS, VOLUME, createPlayer, playSound, soundLength, soundNotes } from '../sounds.js';

test('there are a few sounds: bell, chime and beep', () => {
  assert.deepEqual(SOUNDS.map((sound) => sound.id), ['bell', 'chime', 'beep']);
  for (const sound of SOUNDS) assert.ok(sound.name.length > 0);
});

test('each sound\'s notes are sensible: audible, short, and never too loud together', () => {
  for (const { id } of SOUNDS) {
    const notes = soundNotes(id);
    assert.ok(notes.length > 0, id);
    for (const note of notes) {
      assert.ok(note.at >= 0 && note.length > 0, id);
      assert.ok(note.frequency >= 100 && note.frequency <= 10_000, `${id} ${note.frequency}`);
      assert.ok(note.gain > 0 && note.gain <= 1, id);
      assert.ok(['sine', 'square', 'triangle'].includes(note.wave), id);
      assert.ok(['strike', 'tone'].includes(note.shape), id);
    }
    const length = soundLength(id);
    assert.ok(length >= 1.5 && length <= 5, `${id} lasts ${length} s`);
    // At the start of each note, the peaks of every note sounding then, as if none had decayed:
    // under 1 with the volume, so nothing clips.
    for (const note of notes) {
      const sounding = notes.filter((other) => other.at <= note.at && other.at + other.length > note.at);
      const strikesNow = sounding.filter((other) => other.at === note.at || other.shape === 'tone');
      const peak = strikesNow.reduce((sum, other) => sum + other.gain, 0);
      assert.ok(peak * VOLUME < 1, `${id} peaks at ${peak * VOLUME}`);
    }
  }
});

test('the sounds differ', () => {
  const shapes = SOUNDS.map(({ id }) => JSON.stringify(soundNotes(id)));
  assert.equal(new Set(shapes).size, SOUNDS.length);
});

test('a sound that isn\'t there plays the bell', () => {
  assert.deepEqual(soundNotes('gong'), soundNotes('bell'));
});

/** A stand-in for an AudioContext that records what it's asked. */
function fakeContext({ state = 'running' } = {}) {
  const calls = [];
  const param = (name) => ({
    value: 0,
    setValueAtTime: (value, time) => calls.push([`${name}.set`, value, time]),
    linearRampToValueAtTime: (value, time) => calls.push([`${name}.linear`, value, time]),
    exponentialRampToValueAtTime: (value, time) => calls.push([`${name}.exponential`, value, time]),
  });
  const context = {
    state,
    currentTime: 10,
    destination: { name: 'destination' },
    calls,
    oscillators: [],
    resumed: 0,
    async resume() {
      context.resumed++;
      context.state = 'running';
    },
    createGain() {
      const node = { gain: param('gain'), connect: (to) => calls.push(['connect gain', to]), disconnect: () => calls.push(['disconnect']) };
      return node;
    },
    createOscillator() {
      const oscillator = {
        type: 'sine',
        frequency: param('frequency'),
        connect: () => {},
        start: (time) => calls.push(['start', time]),
        stop: (time) => calls.push(['stop', time]),
        onended: null,
      };
      context.oscillators.push(oscillator);
      return oscillator;
    },
  };
  return context;
}

test('playing a sound schedules an oscillator for each note, from now', () => {
  const context = fakeContext();
  const length = playSound(context, 'beep');
  const notes = soundNotes('beep');
  assert.equal(length, soundLength('beep'));
  assert.equal(context.oscillators.length, notes.length);
  assert.deepEqual(context.oscillators.map((oscillator) => oscillator.type), notes.map((note) => note.wave));
  assert.deepEqual(context.oscillators.map((oscillator) => oscillator.frequency.value), notes.map((note) => note.frequency));
  const starts = context.calls.filter(([name]) => name === 'start').map(([, time]) => time);
  assert.ok(starts.every((time) => time >= context.currentTime));
  assert.ok(Math.abs(starts[0] - context.currentTime - 0.03) < 1e-9);
  // The sound's nodes are let go once its last note has played.
  const last = context.oscillators.filter((oscillator) => oscillator.onended !== null);
  assert.equal(last.length, 1);
  last[0].onended();
  assert.ok(context.calls.some(([name]) => name === 'disconnect'));
});

test('the player makes its context on the first click, and wakes a sleeping one to play', async () => {
  let made = 0;
  const context = fakeContext({ state: 'suspended' });
  const player = createPlayer(() => {
    made++;
    return context;
  });
  assert.equal(made, 0);
  player.unlock();
  assert.equal(made, 1);
  await Promise.resolve();
  assert.equal(context.resumed, 1);

  context.state = 'interrupted';
  const length = await player.play('chime');
  assert.equal(made, 1);
  assert.equal(context.resumed, 2);
  assert.equal(length, soundLength('chime'));
});

test('a player without sound plays nothing and says so', async () => {
  const warn = console.warn;
  console.warn = () => {};
  try {
    const player = createPlayer(() => {
      throw new Error('No audio here.');
    });
    player.unlock();
    assert.equal(await player.play('bell'), 0);
  } finally {
    console.warn = warn;
  }
});

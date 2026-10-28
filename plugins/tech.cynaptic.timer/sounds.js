/**
 * The sounds time's up can play, made with Web Audio rather than shipped as files: each is a list
 * of notes (data, tested in test/sounds.test.mjs) that `playSound` turns into oscillators.
 *
 * A note is `{ at, frequency, length, gain, wave, shape }`:
 * - `at`: when it starts, in seconds from the sound's start; `length`: how long it lasts;
 * - `frequency` in hertz; `gain`, its peak, from 0 to 1, before the overall volume;
 * - `wave`: the oscillator's type ("sine", "square", "triangle");
 * - `shape`: "strike" (sharp, then dying away, as a bell's struck note does) or "tone" (on, then
 *   off, as a beep).
 */

export const SOUNDS = Object.freeze([
  Object.freeze({ id: 'bell', name: 'Bell' }),
  Object.freeze({ id: 'chime', name: 'Chime' }),
  Object.freeze({ id: 'beep', name: 'Beep' }),
]);

/** The overall volume, under the Mac's own. */
export const VOLUME = 0.5;

/** How quickly each shape of note starts, and how quickly a tone stops, in seconds. */
const ATTACK = { strike: 0.004, tone: 0.005 };
const RELEASE = 0.012;
/** Exponential ramps can't reach 0: this is quiet enough to be silence. */
const SILENT = 0.0001;

/**
 * A struck bell at `at`: its partials, as multiples of the bell's note, with how loud each is and
 * how long it rings. They aren't whole multiples (the minor third, 1.19, is what makes a bell
 * sound like one), and the higher ones die first.
 */
function bellStrike(at, note) {
  const partials = [
    [0.5, 0.12, 2.4],
    [1, 0.4, 2.2],
    [1.19, 0.14, 1.8],
    [1.5, 0.1, 1.4],
    [2, 0.22, 1.6],
    [2.74, 0.08, 0.9],
    [4.1, 0.05, 0.5],
  ];
  return partials.map(([ratio, gain, length]) => ({ at, frequency: note * ratio, length, gain, wave: 'sine', shape: 'strike' }));
}

/** A chime's rising notes from `at`: C, E, G and C above, each with a quiet octave for shimmer. */
function chimeRun(at) {
  const notes = [1046.5, 1318.51, 1567.98, 2093.0];
  return notes.flatMap((frequency, index) => [
    { at: at + index * 0.16, frequency, length: 1.4, gain: 0.3, wave: 'sine', shape: 'strike' },
    { at: at + index * 0.16, frequency: frequency * 2, length: 0.5, gain: 0.05, wave: 'sine', shape: 'strike' },
  ]);
}

/** A digital watch's four quick beeps from `at`. */
function beepGroup(at) {
  return [0, 1, 2, 3].map((index) => ({
    at: at + index * 0.14, frequency: 1318.51, length: 0.08, gain: 0.12, wave: 'square', shape: 'tone',
  }));
}

/** Each sound's notes: a few seconds, so it's heard but doesn't go on. */
const PATTERNS = {
  bell: () => [0, 1.2, 2.4].flatMap((at) => bellStrike(at, 660)),
  chime: () => [0, 1.6].flatMap((at) => chimeRun(at)),
  beep: () => [0, 0.8, 1.6].flatMap((at) => beepGroup(at)),
};

/** A sound's notes, by its ID; the bell's for an ID there isn't. */
export function soundNotes(id) {
  return (PATTERNS[id] ?? PATTERNS.bell)();
}

/** How long a sound lasts, in seconds. */
export function soundLength(id) {
  return Math.max(...soundNotes(id).map((note) => note.at + note.length));
}

/**
 * Plays a sound in an `AudioContext` (or anything with its calls), starting at once. Returns how
 * long it lasts, in seconds.
 */
export function playSound(context, id, { volume = VOLUME } = {}) {
  const start = context.currentTime + 0.03;
  const master = context.createGain();
  master.gain.value = volume;
  master.connect(context.destination);

  let last = null;
  for (const note of soundNotes(id)) {
    const begin = start + note.at;
    const end = begin + note.length;
    const oscillator = context.createOscillator();
    oscillator.type = note.wave;
    oscillator.frequency.value = note.frequency;
    const envelope = context.createGain();
    envelope.gain.setValueAtTime(0, begin);
    envelope.gain.linearRampToValueAtTime(note.gain, begin + ATTACK[note.shape]);
    if (note.shape === 'strike') {
      envelope.gain.exponentialRampToValueAtTime(SILENT, end);
    } else {
      envelope.gain.setValueAtTime(note.gain, end - RELEASE);
      envelope.gain.linearRampToValueAtTime(0, end);
    }
    oscillator.connect(envelope);
    envelope.connect(master);
    oscillator.start(begin);
    oscillator.stop(end + 0.02);
    if (last === null || end > last.end) last = { oscillator, end };
  }
  // Once the last note has stopped, the sound's nodes can go.
  if (last) last.oscillator.onended = () => master.disconnect();
  return soundLength(id);
}

/**
 * A player that keeps one `AudioContext` for the page. `makeContext` makes it (tests pass a
 * stand-in). Browsers let a page start sound only after a click, so `unlock()` is called from the
 * clicks that start timers: it makes the context, or wakes it, so the sound can play later, when
 * time's up, with no click. (Brink lets a plugin play sound without one; the harness's browser
 * may not.)
 */
export function createPlayer(makeContext = () => new AudioContext()) {
  let context = null;

  function ensureContext() {
    if (context === null) context = makeContext();
    return context;
  }

  return {
    /** Call from a click. */
    unlock() {
      try {
        const audio = ensureContext();
        if (audio.state !== 'running') audio.resume().catch(() => {});
      } catch (error) {
        console.warn('Timer: sound isn’t available.', error);
      }
    },

    /** Plays a sound; resolves when it's started, to how long it lasts (0 if it can't play). */
    async play(id) {
      try {
        const audio = ensureContext();
        // A context the system suspended or interrupted (while the tab was hidden, say) wakes
        // first. A browser that won't let it may never answer, so it waits a second at most.
        if (audio.state !== 'running') {
          await Promise.race([audio.resume(), new Promise((resolve) => setTimeout(resolve, 1000))]);
        }
        return playSound(audio, id);
      } catch (error) {
        console.warn('Timer: the sound couldn’t play.', error);
        return 0;
      }
    },
  };
}

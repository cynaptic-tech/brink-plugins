/**
 * The geometry of the clock's two looks: the analog dial's ticks, numerals and hands, and how big
 * the digital look's digits can be in the space there is. Tested in test/face.test.mjs.
 *
 * The dial is drawn in an SVG whose viewBox is centred on 0,0 (-100 -100 200 200), so a point at
 * an angle is a sine and a cosine away from the centre. Angles are in degrees, clockwise from 12.
 */

/** The dial's radius, and where its marks sit, in the viewBox's units. */
export const DIAL = Object.freeze({
  radius: 96,
  tickOuter: 90,
  minuteTickInner: 86,
  hourTickInner: 80,
  numerals: 67,
});

const round = (value) => Math.round(value * 100) / 100 + 0; // + 0 turns -0 into 0.

/** The point `radius` from the centre at `angle` degrees clockwise from 12 o'clock. */
export function pointAt(angle, radius) {
  const radians = (angle * Math.PI) / 180;
  return { x: round(Math.sin(radians) * radius), y: round(-Math.cos(radians) * radius) };
}

/** The dial's 60 ticks, `{ x1, y1, x2, y2, hour }`, from 12 o'clock round; every fifth marks an hour. */
export function dialTicks() {
  const ticks = [];
  for (let minute = 0; minute < 60; minute++) {
    const hour = minute % 5 === 0;
    const inner = pointAt(minute * 6, hour ? DIAL.hourTickInner : DIAL.minuteTickInner);
    const outer = pointAt(minute * 6, DIAL.tickOuter);
    ticks.push({ x1: inner.x, y1: inner.y, x2: outer.x, y2: outer.y, hour });
  }
  return ticks;
}

/** The dial's numerals, `{ hour, x, y }`, 1 to 12, each centred on its point. */
export function dialNumerals() {
  const numerals = [];
  for (let hour = 1; hour <= 12; hour++) numerals.push({ hour, ...pointAt(hour * 30, DIAL.numerals) });
  return numerals;
}

/**
 * Where the hands point for a time (`hour` 0–23, `minute`, `second`), in degrees from 12. With
 * `seconds`, the minute and hour hands move on with each second, as a second hand's clock does;
 * without, they move each minute.
 */
export function handAngles({ hour, minute, second }, seconds) {
  const extra = seconds ? second : 0;
  return {
    hour: (hour % 12) * 30 + minute / 2 + extra / 120,
    minute: minute * 6 + extra / 10,
    second: second * 6,
  };
}

/**
 * The digital look's font size, in pixels: as big as fits `share` of the space (`width` by
 * `height`), given the size `text` was measured at (`text.size`, `text.width`, `text.height`).
 * Never under `minimum`.
 */
export function fitFontSize({ width, height }, text, { widthShare = 0.9, heightShare = 0.6, minimum = 12 } = {}) {
  if (!(text.width > 0 && text.height > 0)) return minimum;
  const scale = Math.min((width * widthShare) / text.width, (height * heightShare) / text.height);
  return Math.max(minimum, Math.floor(text.size * scale));
}

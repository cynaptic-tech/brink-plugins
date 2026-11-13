/**
 * The texts every tool's round trips run over, and helpers the tests share. Not a test of its
 * own (`node --test` runs it, finding none).
 */
import { utf8Text } from '../bytes.js';

const MIXED = 'Mixed: café, 漢字, 👨‍👩‍👧‍👦, é, tabs\tand\r\nlines\n<tag attr="x">&amp;</tag> 100% + more; ';

/** About 1 MB of mixed text. */
const MEGABYTE = MIXED.repeat(Math.ceil((1024 * 1024) / new TextEncoder().encode(MIXED).length));

export const CORPUS = {
  empty: '',
  ascii: 'Hello, world! 0123456789 ~`!@#$%^&*()_+-=[]{}|;:\'",.<>/?',
  café: 'café',
  cjk: '漢字かなカナ 한국어 中文',
  emoji: 'Wave 👋🏽, family 👨‍👩‍👧‍👦, flag 🏳️‍🌈',
  combining: 'é ä ñ Z̵͇',
  controls: 'NUL \0 bell \x07 escape \x1b delete \x7f tab \t end',
  crlf: 'line one\r\nline two\r\n',
  lf: 'line one\nline two\n',
  megabyte: MEGABYTE,
};

/** The corpus without the megabyte, for what's slow or pointless at that size. */
export const SMALL_CORPUS = Object.fromEntries(Object.entries(CORPUS).filter(([name]) => name !== 'megabyte'));

/**
 * A stand-in for the page's HTML decoder: numeric entities and the few names the tests use. The
 * page's own decoder is the browser's parser, checked in the harness.
 */
export function decodeEntities(text) {
  const names = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'', eacute: 'é', nbsp: ' ' };
  return text.replace(/&(?:#x([0-9a-f]+)|#([0-9]+)|([a-z]+));/gi, (entity, hex, decimal, name) => {
    if (hex) return String.fromCodePoint(parseInt(hex, 16));
    if (decimal) return String.fromCodePoint(parseInt(decimal, 10));
    return names[name] ?? entity;
  });
}

/** The environment tools get from the page, with a fixed `now`. */
export function testEnv(now = Date.UTC(2011, 2, 20, 18, 43)) {
  return { decodeEntities, locale: { identifier: 'en_US', hour12: true }, now: () => now };
}

/** A result's text: of text, of UTF-8 bytes, or of a view that has text. */
export function resultText(result) {
  if (result.kind === 'text') return result.text;
  if (result.kind === 'bytes') return utf8Text(result.bytes);
  return result.data.text;
}

/**
 * Every combination of a tool's options for a direction: [{ alphabet: 'standard', … }, …]. An
 * option shown only with another's value (`when`) keeps its default otherwise.
 */
export function optionCombinations(options) {
  let combinations = [{}];
  for (const option of options) {
    combinations = combinations.flatMap((combination) => {
      const shown = !option.when || combination[option.when.option] === option.when.value;
      const values = shown ? option.values : [option.values[0]];
      return values.map((value) => ({ ...combination, [option.id]: value }));
    });
  }
  return combinations;
}

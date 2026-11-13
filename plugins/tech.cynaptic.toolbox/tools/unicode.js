/**
 * Unicode: text as code points, escapes, UTF-8 bytes or UTF-16 units, with a breakdown of each
 * character; and back, from any of those, mixed with literal text.
 *
 * Tested in test/unicode.test.mjs.
 */
import { ToolError, characterAt, countCharacters, hexByte, utf8Bytes, utf8Text } from '../bytes.js';

/** The most rows the breakdown shows. */
export const BREAKDOWN_LIMIT = 500;

const hex = (value, digits) => value.toString(16).toUpperCase().padStart(digits, '0');
const codePointText = (codePoint) => `U+${hex(codePoint, 4)}`;

/** UTF-16 units of a character, as four hex digits each. */
function utf16Units(character) {
  const units = [];
  for (let i = 0; i < character.length; i++) units.push(hex(character.charCodeAt(i), 4));
  return units;
}

/** Text as one of the forms, with characters (or bytes, or units) separated as the form is written. */
export function encodeUnicode(text, form) {
  const parts = [];
  if (form === 'utf8') {
    for (const byte of utf8Bytes(text)) parts.push(hexByte(byte));
    return parts.join(' ');
  }
  if (form === 'utf16') {
    for (let i = 0; i < text.length; i++) parts.push(hex(text.charCodeAt(i), 4));
    return parts.join(' ');
  }
  for (const character of text) {
    const codePoint = character.codePointAt(0);
    if (form === 'escapes') parts.push(utf16Units(character).map((unit) => `\\u${unit}`).join(''));
    else if (form === 'braces') parts.push(`\\u{${hex(codePoint, 1)}}`);
    else parts.push(codePointText(codePoint));
  }
  return parts.join(form === 'codePoints' ? ' ' : '');
}

/** Characters shown by their U+ in the breakdown: spaces, controls, joiners, selectors and the like. */
const INVISIBLE = /^[\p{White_Space}\p{Cc}\p{Cf}\p{Cs}\p{Cn}\p{Default_Ignorable_Code_Point}]$/u;
const MARK = /^\p{M}$/u;

/**
 * A row per character of `text`, up to `BREAKDOWN_LIMIT`: how it shows, its U+, UTF-8 bytes and
 * UTF-16 units. A character that can't be seen shows as its U+; a combining mark on a dotted circle.
 */
export function breakdown(text) {
  const rows = [];
  for (const character of text) {
    if (rows.length === BREAKDOWN_LIMIT) break;
    const codePoint = character.codePointAt(0);
    const invisible = INVISIBLE.test(character);
    rows.push({
      character: invisible ? codePointText(codePoint) : MARK.test(character) ? `◌${character}` : character,
      invisible,
      codePoint: codePointText(codePoint),
      utf8: [...utf8Bytes(character)].map(hexByte).join(' '),
      utf16: utf16Units(character).join(' '),
    });
  }
  return rows;
}

const BYTES = /^[0-9A-Fa-f]{2}(?:\s+[0-9A-Fa-f]{2})*$/;
const UNITS = /^[0-9A-Fa-f]{4}(?:\s+[0-9A-Fa-f]{4})*$/;
const ESCAPE = /U\+([0-9A-Fa-f]{4,6})|\\u\{([0-9A-Fa-f]{1,6})\}|\\u([0-9A-Fa-f]{4})/g;

const isHigh = (unit) => unit >= 0xd800 && unit <= 0xdbff;
const isLow = (unit) => unit >= 0xdc00 && unit <= 0xdfff;

/** Hex bytes ("C3 A9") as text. Bytes that aren't UTF-8 are an error at the first that fails. */
function decodeBytes(input) {
  const tokens = [...input.matchAll(/[0-9A-Fa-f]{2}/g)];
  const bytes = new Uint8Array(tokens.map((token) => parseInt(token[0], 16)));
  const text = utf8Text(bytes);
  if (text !== null) return text;
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bad = tokens.length - 1;
  for (let i = 0; i < bytes.length; i++) {
    try {
      decoder.decode(bytes.subarray(i, i + 1), { stream: true });
    } catch {
      bad = i;
      break;
    }
  }
  throw new ToolError(`Not UTF-8: byte “${tokens[bad][0]}”`, characterAt(input, tokens[bad].index));
}

/** Hex UTF-16 units ("00E9 D83D DE00") as text. A lone surrogate is an error. */
function decodeUnits(input) {
  const tokens = [...input.matchAll(/[0-9A-Fa-f]{4}/g)];
  const units = tokens.map((token) => parseInt(token[0], 16));
  for (let i = 0; i < units.length; i++) {
    if (isHigh(units[i]) && isLow(units[i + 1] ?? 0)) i++;
    else if (isHigh(units[i]) || isLow(units[i])) throw new ToolError('A lone surrogate', characterAt(input, tokens[i].index));
  }
  const parts = [];
  for (let i = 0; i < units.length; i += 0x8000) parts.push(String.fromCharCode(...units.slice(i, i + 0x8000)));
  return parts.join('');
}

/**
 * Text with its escapes (`U+1F600`, `\u{1F600}`, `😀`) turned into characters. Spaces
 * between two U+ forms only separate them. A lone surrogate, or a code point past U+10FFFF, is an
 * error.
 */
function decodeEscapes(input) {
  const parts = [];
  let plain = 0;
  let previousWasCodePoint = false;
  const matches = [...input.matchAll(ESCAPE)];
  for (let m = 0; m < matches.length; m++) {
    const match = matches[m];
    const between = input.slice(plain, match.index);
    const isCodePoint = match[1] !== undefined;
    if (!(previousWasCodePoint && isCodePoint && /^[ \t]+$/.test(between))) parts.push(between);
    plain = match.index + match[0].length;
    previousWasCodePoint = isCodePoint;
    // Counted only for an error: counting for every escape would take as long as the text squared.
    const position = () => characterAt(input, match.index);
    if (match[3] !== undefined) {
      // \uXXXX: UTF-16, so an astral character is a pair of them.
      const unit = parseInt(match[3], 16);
      if (isHigh(unit)) {
        const next = matches[m + 1];
        const low = next && next.index === plain && next[3] !== undefined ? parseInt(next[3], 16) : -1;
        if (!isLow(low)) throw new ToolError('A lone surrogate', position());
        parts.push(String.fromCharCode(unit, low));
        plain = next.index + next[0].length;
        m++;
      } else if (isLow(unit)) {
        throw new ToolError('A lone surrogate', position());
      } else {
        parts.push(String.fromCharCode(unit));
      }
      continue;
    }
    const codePoint = parseInt(match[1] ?? match[2], 16);
    if (codePoint > 0x10ffff) throw new ToolError(`${match[0]} is past U+10FFFF, the last code point`, position());
    if (isHigh(codePoint) || isLow(codePoint)) throw new ToolError('A lone surrogate', position());
    parts.push(String.fromCodePoint(codePoint));
  }
  parts.push(input.slice(plain));
  return parts.join('');
}

/** Any of the encoded forms as text: hex bytes or units on their own, else escapes in text. */
export function decodeUnicode(input) {
  const trimmed = input.trim();
  if (BYTES.test(trimmed)) return decodeBytes(input);
  if (UNITS.test(trimmed)) return decodeUnits(input);
  return decodeEscapes(input);
}

function result(text, rowsOf) {
  return { kind: 'view', view: 'unicode', data: { text, rows: breakdown(rowsOf), characters: countCharacters(rowsOf) } };
}

export default {
  id: 'unicode',
  name: 'Unicode',
  directions: ['encode', 'decode'],
  options: {
    encode: [
      {
        id: 'form',
        label: 'As',
        values: ['codePoints', 'escapes', 'braces', 'utf8', 'utf16'],
        labels: ['U+ code points', '\\u escapes', '\\u{…} escapes', 'UTF-8 bytes', 'UTF-16 units'],
      },
    ],
    decode: [],
  },
  takesFile: false,

  async encode(input, options) {
    return result(encodeUnicode(input, options.form), input);
  },

  async decode(input) {
    const text = decodeUnicode(input);
    return result(text, text);
  },
};

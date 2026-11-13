/**
 * Hex: text or a file as bytes in hex, binary or octal; and back, tolerating whitespace, colons,
 * commas and `0x` prefixes.
 *
 * Tested in test/hex.test.mjs.
 */
import { ToolError, characterAt, hexFromBytes, inputBytes, quoteCharacter } from '../bytes.js';

const SEPARATORS = { space: ' ', none: '', colon: ':' };

/** Each radix: its base, digits per byte, its name and the prefix it may have. */
const RADIXES = {
  hex: { base: 16, digits: 2, name: 'Hex', prefix: 'x' },
  binary: { base: 2, digits: 8, name: 'Binary', prefix: 'b' },
  octal: { base: 8, digits: 3, name: 'Octal', prefix: 'o' },
};

/** Each ASCII character's value as a digit, up to f; -1 for others. */
const DIGITS = new Int8Array(128).fill(-1);
for (let i = 0; i < 10; i++) DIGITS[0x30 + i] = i;
for (let i = 0; i < 6; i++) {
  DIGITS[0x41 + i] = 10 + i;
  DIGITS[0x61 + i] = 10 + i;
}

/** Whitespace, colons and commas separate groups of digits. */
const isSeparator = (unit) => unit === 0x20 || (unit >= 0x09 && unit <= 0x0d) || unit === 0x3a || unit === 0x2c;

/** Bytes in a radix, each a fixed number of digits, separated. */
export function encodeBytes(bytes, { radix = 'hex', separator = 'space', upper = false } = {}) {
  const between = SEPARATORS[separator] ?? ' ';
  if (radix === 'hex') return hexFromBytes(bytes, { separator: between, upper });
  const { base, digits } = RADIXES[radix];
  const table = Array.from({ length: 256 }, (_, byte) => byte.toString(base).padStart(digits, '0'));
  const parts = new Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) parts[i] = table[bytes[i]];
  return parts.join(between);
}

/**
 * Digits in a radix as bytes. Groups are separated by whitespace, colons or commas, and may start
 * with the radix's prefix (`0x`, `0b`, `0o`). Hex runs on, two digits a byte, and a prefixed
 * single digit (`0xA`) is a byte of its own. Binary and octal groups are a byte each, or, with no
 * separators, run on 8 or 3 digits a byte.
 */
export function decodeBytes(input, radix = 'hex') {
  const { base, digits, name, prefix } = RADIXES[radix];
  // Every digit's value in order, and for binary and octal each group: where it starts in the
  // input, where its digits start, and how many there are.
  const values = new Uint8Array(input.length + 1);
  let count = 0;
  const groups = [];
  let i = 0;
  while (i < input.length) {
    if (isSeparator(input.charCodeAt(i))) {
      i++;
      continue;
    }
    const prefixed = input.charCodeAt(i) === 0x30 && (input.charCodeAt(i + 1) | 0x20) === prefix.charCodeAt(0);
    if (prefixed) i += 2;
    const start = i;
    const first = count;
    for (; i < input.length && !isSeparator(input.charCodeAt(i)); i++) {
      const unit = input.charCodeAt(i);
      const value = unit < 128 ? DIGITS[unit] : -1;
      if (value < 0 || value >= base) {
        const character = String.fromCodePoint(input.codePointAt(i));
        throw new ToolError(`Not ${name.toLowerCase()}: ${quoteCharacter(character)}`, characterAt(input, i));
      }
      values[count++] = value;
    }
    if (count === first) continue;
    if (radix === 'hex' && prefixed && count - first === 1) {
      values[count++] = values[first];
      values[first] = 0;
    }
    groups.push({ start, first, length: count - first });
  }

  const combine = (from, length) => {
    let value = 0;
    for (let j = from; j < from + length; j++) value = value * base + values[j];
    return value;
  };
  if (radix === 'hex' || groups.length === 1) {
    if (count % digits !== 0) {
      const counted = count.toLocaleString('en-US');
      throw new ToolError(`${name} needs ${digits} digits a byte; this has ${counted} digit${count === 1 ? '' : 's'}`);
    }
    const bytes = new Uint8Array(count / digits);
    for (let k = 0; k < bytes.length; k++) {
      const value = combine(k * digits, digits);
      if (value > 255) {
        const at = groups[0].start + k * digits;
        throw new ToolError(`Not a byte: “${input.slice(at, at + digits)}”`, characterAt(input, at));
      }
      bytes[k] = value;
    }
    return bytes;
  }
  const bytes = new Uint8Array(groups.length);
  groups.forEach((group, k) => {
    const value = group.length > digits ? 256 : combine(group.first, group.length);
    if (value > 255) {
      throw new ToolError(`Not a byte: “${input.slice(group.start, group.start + group.length)}”`, characterAt(input, group.start));
    }
    bytes[k] = value;
  });
  return bytes;
}

export default {
  id: 'hex',
  name: 'Hex',
  directions: ['encode', 'decode'],
  options: {
    encode: [
      { id: 'radix', label: 'As', values: ['hex', 'binary', 'octal'], labels: ['Hex', 'Binary', 'Octal'] },
      { id: 'separator', label: 'Separator', values: ['space', 'none', 'colon'], labels: ['Space', 'None', 'Colon'] },
      { id: 'case', label: 'Case', values: ['lower', 'upper'], labels: ['Lower', 'Upper'], when: { option: 'radix', value: 'hex' } },
    ],
    decode: [
      { id: 'radix', label: 'From', values: ['hex', 'binary', 'octal'], labels: ['Hex', 'Binary', 'Octal'] },
    ],
  },
  takesFile: true,

  async encode(input, options) {
    const text = encodeBytes(inputBytes(input), {
      radix: options.radix, separator: options.separator, upper: options.case === 'upper',
    });
    return { kind: 'text', text };
  },

  async decode(input, options) {
    return { kind: 'bytes', bytes: decodeBytes(input, options.radix) };
  },
};

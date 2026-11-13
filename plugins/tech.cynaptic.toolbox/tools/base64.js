/**
 * Base64: text or a file to Base64, in either alphabet, padded or not, wrapped or not; and back,
 * from either alphabet, ignoring whitespace, PEM armor and a `data:` URL's start.
 *
 * Tested in test/base64.test.mjs.
 */
import { base64FromBytes, bytesFromBase64, inputBytes } from '../bytes.js';

const PEM_BEGIN = /-----BEGIN ([^\r\n-][^\r\n]*?)-----[^\S\r\n]*\r?\n?/g;
const DATA_URL = /^\s*data:([^,]*?);base64,/i;

/**
 * Where the Base64 in `text` is, with what was around it: a PEM block's label ("CERTIFICATE"),
 * or a `data:` URL's type. Only the first of several PEM blocks.
 */
export function findBase64(text) {
  const data = DATA_URL.exec(text);
  if (data) {
    return { start: data[0].length, end: text.length, heading: `data:${data[1]}`, notes: [] };
  }
  PEM_BEGIN.lastIndex = 0;
  const begin = PEM_BEGIN.exec(text);
  if (!begin) return { start: 0, end: text.length, heading: null, notes: [] };
  const label = begin[1];
  let start = begin.index + begin[0].length;
  const endMarker = `-----END ${label}-----`;
  let end = text.indexOf(endMarker, start);
  if (end < 0) end = text.length;
  // An encrypted key's headers ("Proc-Type: 4,ENCRYPTED"), up to a blank line, aren't Base64.
  const body = text.slice(start, end);
  if (/^[^\r\n:]+:/.test(body)) {
    const blank = /\r?\n[^\S\r\n]*\r?\n/.exec(body);
    if (blank) start += blank.index + blank[0].length;
  }
  const notes = [];
  const others = text.slice(end).match(/-----BEGIN [^\r\n]*?-----/g)?.length ?? 0;
  if (others > 0) notes.push({ text: `Showing the first of ${others + 1} PEM blocks.` });
  return { start, end, heading: label, notes };
}

export default {
  id: 'base64',
  name: 'Base64',
  directions: ['encode', 'decode'],
  options: {
    encode: [
      { id: 'alphabet', label: 'Alphabet', values: ['standard', 'url'], labels: ['Standard', 'URL-safe'] },
      // On for the standard alphabet and off for URL-safe until the user picks.
      { id: 'padding', label: 'Padding', values: [true, false], follows: { option: 'alphabet', values: { standard: true, url: false } } },
      { id: 'wrap', label: 'Wrap', values: [0, 76, 64], labels: ['None', '76 (MIME)', '64 (PEM)'] },
    ],
    decode: [],
  },
  takesFile: true,

  async encode(input, options) {
    const text = base64FromBytes(inputBytes(input), {
      urlSafe: options.alphabet === 'url', padding: options.padding, wrap: options.wrap,
    });
    return { kind: 'text', text };
  },

  async decode(input) {
    const { start, end, heading, notes } = findBase64(input);
    const bytes = bytesFromBase64(input, start, end);
    return { kind: 'bytes', bytes, heading, notes };
  },
};

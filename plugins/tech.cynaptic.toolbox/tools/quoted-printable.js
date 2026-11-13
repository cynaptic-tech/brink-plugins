/**
 * Quoted-printable (RFC 2045): text as UTF-8 with `=XX` for what needs it and lines no longer
 * than 76 characters; and back, in a charset, with MIME header encoded-words (RFC 2047,
 * `=?UTF-8?Q?caf=C3=A9?=`) decoded too, each in its own charset, so a pasted `Subject:` works.
 *
 * Line breaks stay as they are: the text's own are hard line breaks, kept, and soft line breaks
 * use CRLF when the text has any, else LF (a Mac's text area holds only LF).
 *
 * Tested in test/quoted-printable.test.mjs.
 */
import { bytesFromBase64, decodeCharset, hexByte, utf8Bytes, utf8Text } from '../bytes.js';

/** The longest an encoded line is, its soft break's `=` included. */
export const LINE_LIMIT = 76;

/** One line of text (no line breaks in it) as quoted-printable lines, joined by soft breaks. */
function encodeLine(line, softBreak) {
  const bytes = utf8Bytes(line);
  const lines = [];
  let current = '';
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes[i];
    const last = i === bytes.length - 1;
    let token;
    if (byte === 0x20 || byte === 0x09) token = last ? `=${hexByte(byte)}` : String.fromCharCode(byte);
    else if (byte >= 33 && byte <= 126 && byte !== 0x3d) token = String.fromCharCode(byte);
    else token = `=${hexByte(byte)}`;
    // Room for the soft break's `=`, unless this is the line's last token.
    const room = last ? LINE_LIMIT : LINE_LIMIT - 1;
    if (current.length + token.length > room) {
      lines.push(`${current}=`);
      current = '';
    }
    current += token;
  }
  lines.push(current);
  return lines.join(softBreak);
}

/** Text as quoted-printable, in UTF-8. */
export function encodeQuotedPrintable(text) {
  const softBreak = text.includes('\r\n') ? '\r\n' : '\n';
  const parts = text.split(/(\r\n|\n)/);
  for (let i = 0; i < parts.length; i += 2) parts[i] = encodeLine(parts[i], softBreak);
  return parts.join('');
}

const isHex = (unit) => (unit >= 0x30 && unit <= 0x39) || (unit >= 0x41 && unit <= 0x46) || (unit >= 0x61 && unit <= 0x66);

/**
 * Quoted-printable as text in `charset`. Soft breaks with CRLF or LF go; `=XX`, in either case,
 * is a byte. An `=` that's neither stays as it is, counted in `report.bad`.
 */
function decodeBody(text, charset, report) {
  const parts = [];
  let run = [];
  const flush = () => {
    if (run.length === 0) return;
    const bytes = new Uint8Array(run);
    if (charset === 'utf-8' && utf8Text(bytes) === null) report.notUtf8 = true;
    parts.push(decodeCharset(bytes, charset));
    run = [];
  };
  let plain = 0;
  for (let i = text.indexOf('='); i >= 0; i = text.indexOf('=', i + 1)) {
    if (i > plain) {
      flush();
      parts.push(text.slice(plain, i));
    }
    const soft = /^=[ \t]*(\r\n|\n)/.exec(text.slice(i, i + 80));
    if (soft) {
      i += soft[0].length - 1;
    } else if (isHex(text.charCodeAt(i + 1)) && isHex(text.charCodeAt(i + 2))) {
      run.push(parseInt(text.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      flush();
      parts.push('=');
      report.bad++;
    }
    plain = i + 1;
  }
  if (plain < text.length) {
    flush();
    parts.push(text.slice(plain));
  }
  flush();
  return parts.join('');
}

const ENCODED_WORD = /=\?([^?\s]+)\?([QqBb])\?([^?\s]*)\?=/g;

/** An encoded-word's text, or null when its charset isn't one `TextDecoder` knows or it isn't Base64. */
function decodeWord(charset, encoding, text) {
  let bytes;
  if (encoding.toUpperCase() === 'B') {
    try {
      bytes = bytesFromBase64(text);
    } catch {
      return null;
    }
  } else {
    const values = [];
    for (let i = 0; i < text.length; i++) {
      if (text[i] === '_') values.push(0x20);
      else if (text[i] === '=' && isHex(text.charCodeAt(i + 1)) && isHex(text.charCodeAt(i + 2))) {
        values.push(parseInt(text.slice(i + 1, i + 3), 16));
        i += 2;
      } else values.push(text.charCodeAt(i) & 0xff);
    }
    bytes = new Uint8Array(values);
  }
  // RFC 2231 adds a language after a `*`: `UTF-8*en`.
  return decodeCharset(bytes, charset.split('*')[0]);
}

/**
 * Quoted-printable as text, with encoded-words decoded in their own charsets. Returns the text
 * and notes: for `=` sequences left as they are, bytes that weren't UTF-8, and unknown charsets.
 */
export function decodeQuotedPrintable(input, charset = 'utf-8') {
  const report = { bad: 0, notUtf8: false, unknown: false };
  const parts = [];
  let plain = 0;
  let lastWordEnd = -1;
  for (const match of input.matchAll(ENCODED_WORD)) {
    const between = input.slice(plain, match.index);
    // Space between two encoded-words only separates them (RFC 2047, 6.2).
    if (!(lastWordEnd >= 0 && /^\s+$/.test(between))) {
      parts.push(decodeBody(between, charset, report));
    }
    const word = decodeWord(match[1], match[2], match[3]);
    if (word === null) report.unknown = true;
    parts.push(word ?? match[0]);
    plain = match.index + match[0].length;
    lastWordEnd = plain;
  }
  parts.push(decodeBody(input.slice(plain), charset, report));

  const notes = [];
  if (report.bad > 0) {
    const count = report.bad === 1 ? 'an “=”' : `${report.bad} “=”s`;
    notes.push({ text: `Left ${count} that ${report.bad === 1 ? 'isn’t' : 'aren’t'} quoted-printable as ${report.bad === 1 ? 'it is' : 'they are'}.` });
  }
  if (report.notUtf8) notes.push({ text: 'Some bytes aren’t UTF-8; another charset may read them.' });
  if (report.unknown) notes.push({ text: 'Left encoded-words in a charset Toolbox doesn’t know as they are.' });
  return { text: parts.join(''), notes };
}

export default {
  id: 'qp',
  name: 'Quoted-printable',
  directions: ['encode', 'decode'],
  options: {
    encode: [],
    decode: [
      { id: 'charset', label: 'Charset', values: ['utf-8', 'iso-8859-1', 'windows-1252'], labels: ['UTF-8', 'ISO-8859-1', 'Windows-1252'] },
    ],
  },
  takesFile: false,

  async encode(input) {
    return { kind: 'text', text: encodeQuotedPrintable(input) };
  },

  async decode(input, options) {
    const { text, notes } = decodeQuotedPrintable(input, options.charset);
    return { kind: 'text', text, notes };
  },
};

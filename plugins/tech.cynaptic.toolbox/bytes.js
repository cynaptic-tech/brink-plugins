/**
 * What the tools share: their error, UTF-8, Base64 and hex. "Text" is UTF-8 throughout: encoded
 * with `TextEncoder`, decoded with a fatal `TextDecoder` (keeping a byte order mark as the
 * character it is), so bytes that aren't UTF-8 are found and shown as binary data instead.
 *
 * Tested in test/bytes.test.mjs.
 */

/**
 * A conversion that can't be done, said for the user: "Not Base64: “#”". `position` is the
 * 1-based character where it went wrong, if there is one; `errorText` adds it to the message.
 */
export class ToolError extends Error {
  constructor(message, position) {
    super(message);
    this.name = 'ToolError';
    this.position = position ?? null;
  }
}

/** A tool's error as the page shows it: "Not Base64: “#” at character 41". */
export function errorText(error) {
  return error.position === null ? error.message : `${error.message} at character ${error.position}`;
}

/** The most Toolbox converts, and the most it shows: 10 MB. */
export const SIZE_LIMIT = 10 * 1024 * 1024;

// MARK: - Characters

/**
 * The 1-based character (code point, as the user sees one) at a UTF-16 index of `text`, for an
 * error's position.
 */
export function characterAt(text, index) {
  let count = 1;
  for (let i = 0; i < index && i < text.length; i++) {
    const unit = text.charCodeAt(i);
    if (unit >= 0xd800 && unit <= 0xdbff && i + 1 < index) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) i++;
    }
    count++;
  }
  return count;
}

/** How many characters (code points) `text` has. */
export function countCharacters(text) {
  return characterAt(text, text.length) - 1;
}

/** How many bytes `text` is in UTF-8, without encoding it. A lone surrogate counts as U+FFFD's 3. */
export function utf8Length(text) {
  let length = 0;
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    if (unit < 0x80) length += 1;
    else if (unit < 0x800) length += 2;
    else if (unit >= 0xd800 && unit <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        length += 4;
        i++;
      } else {
        length += 3;
      }
    } else {
      length += 3;
    }
  }
  return length;
}

/** A character for an error message, in quotes: “#”, or its U+ when it can't be seen. */
export function quoteCharacter(character) {
  if (/^[\p{Cc}\p{Cf}\p{Z}]$/u.test(character)) {
    return `U+${character.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`;
  }
  return `“${character}”`;
}

// MARK: - UTF-8

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** Text as UTF-8 bytes. */
export function utf8Bytes(text) {
  return encoder.encode(text);
}

/** UTF-8 bytes as text, or null when they aren't UTF-8. */
export function utf8Text(bytes) {
  try {
    return decoder.decode(bytes);
  } catch {
    return null;
  }
}

/** File types known from their first bytes: what the suggestion and Save… call them. */
const FILE_TYPES = [
  { mime: 'image/png', name: 'a PNG image', extension: 'png', magic: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  { mime: 'image/jpeg', name: 'a JPEG image', extension: 'jpg', magic: [0xff, 0xd8, 0xff] },
  { mime: 'image/gif', name: 'a GIF image', extension: 'gif', magic: [0x47, 0x49, 0x46, 0x38] },
  // RIFF, a 4-byte size, then WEBP.
  { mime: 'image/webp', name: 'a WebP image', extension: 'webp', magic: [0x52, 0x49, 0x46, 0x46, -1, -1, -1, -1, 0x57, 0x45, 0x42, 0x50] },
  { mime: 'application/pdf', name: 'a PDF', extension: 'pdf', magic: [0x25, 0x50, 0x44, 0x46, 0x2d] },
];

/**
 * A file's type from its first bytes, as `{ mime, name, extension }`: PNG, JPEG, GIF, WebP or
 * PDF; null for anything else.
 */
export function fileType(bytes) {
  const type = FILE_TYPES.find(({ magic }) => bytes.length >= magic.length && magic.every((value, i) => value === -1 || bytes[i] === value));
  if (!type) return null;
  const { mime, name, extension } = type;
  return { mime, name, extension };
}

/** A tool's input as bytes: a file's as they are, text in UTF-8. */
export function inputBytes(input) {
  return typeof input === 'string' ? utf8Bytes(input) : input;
}

/**
 * Bytes as text in a charset: `utf-8` (with U+FFFD for what isn't), `iso-8859-1` (each byte its
 * code point: the WHATWG label means Windows-1252 instead, which isn't what a mail says), or
 * any other label `TextDecoder` knows. Null for a label it doesn't.
 */
export function decodeCharset(bytes, label) {
  const name = label.trim().toLowerCase();
  if (['iso-8859-1', 'iso8859-1', 'latin1', 'latin-1', 'l1', 'us-ascii', 'ascii'].includes(name)) {
    let text = '';
    for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return text;
  }
  try {
    return new TextDecoder(name, { ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
}

// MARK: - Base64

const STANDARD = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Each character's 6 bits, for both alphabets (`+` and `-` are 62, `/` and `_` 63); -1 for others. */
const SEXTETS = new Int8Array(128).fill(-1);
for (let i = 0; i < 64; i++) SEXTETS[STANDARD.charCodeAt(i)] = i;
SEXTETS['-'.charCodeAt(0)] = 62;
SEXTETS['_'.charCodeAt(0)] = 63;

const isSpace = (unit) => unit === 0x20 || unit === 0x09 || unit === 0x0a || unit === 0x0d || unit === 0x0c;

/**
 * Bytes as Base64. `urlSafe` uses `-` and `_` for `+` and `/`; `padding` adds the `=`s; `wrap`
 * breaks lines at that many characters (0 for none), with LF.
 *
 * `btoa` takes only Latin-1, so the bytes go in as a binary string, 32 KB at a time (less 2, a
 * multiple of 3, so no padding comes between them).
 */
export function base64FromBytes(bytes, { urlSafe = false, padding = true, wrap = 0 } = {}) {
  const chunk = 32 * 1024 - 2;
  let text = '';
  for (let i = 0; i < bytes.length; i += chunk) {
    text += btoa(String.fromCharCode(...bytes.subarray(i, i + chunk)));
  }
  if (urlSafe) text = text.replaceAll('+', '-').replaceAll('/', '_');
  if (!padding) text = text.replace(/=+$/, '');
  if (wrap > 0 && text.length > wrap) {
    const lines = [];
    for (let i = 0; i < text.length; i += wrap) lines.push(text.slice(i, i + wrap));
    text = lines.join('\n');
  }
  return text;
}

/**
 * Base64 (or the part of `text` from `start` to `end`) as bytes. Either alphabet, mixed, with or
 * without padding, ignoring whitespace and line breaks. Throws a `ToolError` for a character that
 * isn't Base64, for `=` before the end, and for a length Base64 can't have.
 */
export function bytesFromBase64(text, start = 0, end = text.length) {
  // Four characters make three bytes; the last group can have two or three.
  const out = new Uint8Array(Math.ceil(((end - start) * 3) / 4) + 3);
  let length = 0;
  let count = 0;
  let bits = 0;
  let paddingAt = -1;
  for (let i = start; i < end; i++) {
    const unit = text.charCodeAt(i);
    if (isSpace(unit)) continue;
    if (unit === 0x3d) {
      if (paddingAt < 0) paddingAt = i;
      continue;
    }
    const sextet = unit < 128 ? SEXTETS[unit] : -1;
    if (sextet < 0) {
      const character = String.fromCodePoint(text.codePointAt(i));
      throw new ToolError(`Not Base64: ${quoteCharacter(character)}`, characterAt(text, i));
    }
    if (paddingAt >= 0) throw new ToolError('Not Base64: “=” before the end', characterAt(text, paddingAt));
    bits = (bits << 6) | sextet;
    count++;
    if (count % 4 === 0) {
      out[length++] = (bits >> 16) & 0xff;
      out[length++] = (bits >> 8) & 0xff;
      out[length++] = bits & 0xff;
      bits = 0;
    }
  }
  const left = count % 4;
  if (left === 1) {
    throw new ToolError(`Not Base64: ${count.toLocaleString('en-US')} characters is a length Base64 can’t have`);
  }
  if (left === 2) {
    out[length++] = (bits >> 4) & 0xff;
  } else if (left === 3) {
    out[length++] = (bits >> 10) & 0xff;
    out[length++] = (bits >> 2) & 0xff;
  }
  return out.slice(0, length);
}

// MARK: - Hex

/** Each byte's two hex digits, lower and upper case. */
const HEX_LOWER = Array.from({ length: 256 }, (_, byte) => byte.toString(16).padStart(2, '0'));
const HEX_UPPER = HEX_LOWER.map((digits) => digits.toUpperCase());

/** Bytes as hex, two digits each, with `separator` between them. */
export function hexFromBytes(bytes, { separator = '', upper = false } = {}) {
  const table = upper ? HEX_UPPER : HEX_LOWER;
  const parts = new Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) parts[i] = table[bytes[i]];
  return parts.join(separator);
}

/** A byte as two upper-case hex digits. */
export function hexByte(byte) {
  return byte.toString(16).toUpperCase().padStart(2, '0');
}

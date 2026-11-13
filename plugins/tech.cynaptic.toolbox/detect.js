/**
 * What an input looks like, for the suggestion under it: "Looks like a JWT · Decode as JWT". The
 * detectors run in order, each a regular expression and at most one trial decode of the first
 * 4 KB, and only ever suggest decoding. A detector's test can name what it found, which then
 * takes the place of its `what`: "Looks like a PNG image in Base64". A tool is suggested, never switched to on its own.
 *
 * Tested in test/detect.test.mjs.
 */
import { bytesFromBase64, fileType, utf8Text } from './bytes.js';

/** How much of the input a trial decode reads. */
const SAMPLE = 4096;

const JWT = /^\s*(?:bearer\s+)?(["'`]?)([A-Za-z0-9_-]+)\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*\1\s*$/i;
const GZIP = /^\s*H4sI[A-Za-z0-9+/_\-=\s]*$/;
const PEM = /-----BEGIN [^\r\n]*?-----/;
const PUNYCODE = /(?<![a-z0-9-])xn--[a-z0-9-]+/i;
const ENCODED_WORD = /=\?[^?\s]+\?[QqBb]\?[^?\s]*\?=/;
const QP_ESCAPE = /=[0-9A-F]{2}/;
const QP_SOFT_BREAK = /=\r?\n/;
const PERCENT = /%[0-9A-Fa-f]{2}/;
// What encodeURIComponent leaves as it is, and the % of its escapes.
const URL_SAFE = /^[A-Za-z0-9\-_.!~*'()%]+$/;
const ENTITY = /&(?:[a-z][a-z0-9]{1,31}|#[0-9]{1,7}|#x[0-9a-f]{1,6});/i;
const UNICODE_ESCAPE = /\\u[0-9A-Fa-f]{4}|\\u\{[0-9A-Fa-f]{1,6}\}|U\+[0-9A-Fa-f]{4,6}/;
const HEX = /^(?:\s|0x|[0-9A-Fa-f]|[:,])+$/;
const BASE64_STANDARD = /^[A-Za-z0-9+/]+=*$/;
const BASE64_URL = /^[A-Za-z0-9_-]+=*$/;

/** Base64's first 4 KB (whole groups of four), decoded; null if it isn't Base64. */
function trialBase64(text) {
  try {
    return bytesFromBase64(text.slice(0, SAMPLE - (SAMPLE % 4)));
  } catch {
    return null;
  }
}

/** Input that's all Base64 (spaces aside, at least 16 characters): its first 4 KB, decoded; else null. */
function base64Sample(input) {
  const compact = input.replace(/\s+/g, '');
  if (compact.length < 16 || compact.replace(/=+$/, '').length % 4 === 1) return null;
  if (!BASE64_STANDARD.test(compact) && !BASE64_URL.test(compact)) return null;
  return trialBase64(compact);
}

/** Whether bytes are UTF-8 text, mostly printable (at least 90% not control characters). */
function isPrintableText(bytes) {
  const text = utf8Text(bytes);
  if (text === null || text === '') return false;
  let control = 0;
  for (const character of text) if (/[\p{Cc}\p{Cs}\p{Co}]/u.test(character) && !/[\t\n\r]/.test(character)) control++;
  return control <= text.length * 0.1;
}

/** The detectors, in order: `test(input)` and what the suggestion calls it. */
export const DETECTORS = [
  {
    tool: 'jwt',
    what: 'a JWT',
    test(input) {
      const match = JWT.exec(input);
      if (!match) return false;
      const header = trialBase64(match[2]);
      const text = header && utf8Text(header);
      try {
        const json = JSON.parse(text);
        return json !== null && typeof json === 'object' && Object.hasOwn(json, 'alg');
      } catch {
        return false;
      }
    },
  },
  {
    tool: 'gzip',
    what: 'gzip + Base64',
    test(input) {
      if (!GZIP.test(input)) return false;
      const bytes = trialBase64(input.replace(/\s+/g, ''));
      return bytes !== null && bytes[0] === 0x1f && bytes[1] === 0x8b;
    },
  },
  { tool: 'base64', what: 'PEM', test: (input) => PEM.test(input) },
  { tool: 'punycode', what: 'Punycode', test: (input) => PUNYCODE.test(input) },
  {
    tool: 'qp',
    what: 'quoted-printable',
    test: (input) => ENCODED_WORD.test(input) || (QP_ESCAPE.test(input) && QP_SOFT_BREAK.test(input)),
  },
  { tool: 'url', what: 'URL-encoded text', test: (input) => PERCENT.test(input) && URL_SAFE.test(input.trim()) },
  { tool: 'entities', what: 'HTML entities', test: (input) => ENTITY.test(input) },
  { tool: 'unicode', what: 'Unicode escapes', test: (input) => UNICODE_ESCAPE.test(input) },
  {
    tool: 'hex',
    what: 'hex',
    test(input) {
      if (!HEX.test(input)) return false;
      const digits = input.replace(/0x/gi, '').replace(/[^0-9A-Fa-f]/g, '');
      // All decimal digits is more likely a number.
      return digits.length >= 8 && digits.length % 2 === 0 && /[A-Fa-f]/.test(digits);
    },
  },
  {
    tool: 'base64',
    what: 'Base64',
    test(input) {
      const bytes = base64Sample(input);
      return bytes !== null && isPrintableText(bytes);
    },
  },
  {
    tool: 'base64',
    what: 'a file in Base64',
    test(input) {
      const bytes = base64Sample(input);
      const type = bytes && fileType(bytes);
      return type ? `${type.name} in Base64` : false;
    },
  },
];

/** Every detector that matches the input, in order, as `{ tool, what }`. */
export function detectAll(input) {
  if (input.trim() === '') return [];
  const matches = [];
  for (const detector of DETECTORS) {
    const found = detector.test(input);
    if (found) matches.push({ tool: detector.tool, what: typeof found === 'string' ? found : detector.what });
  }
  return matches;
}

/**
 * The suggestion for an input, given the current tool and direction: the first match, as
 * `{ tool, direction: 'decode', what }`; null when nothing matches, or when the current tool and
 * direction are among the matches.
 */
export function suggest(input, current) {
  const matches = detectAll(input);
  if (matches.length === 0) return null;
  if (current.direction === 'decode' && matches.some((match) => match.tool === current.tool)) return null;
  const [first] = matches;
  return { tool: first.tool, direction: 'decode', what: first.what };
}

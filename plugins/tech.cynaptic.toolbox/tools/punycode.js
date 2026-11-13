/**
 * Punycode: a Unicode domain name (or a URL's or email address's) to ASCII, and each `xn--` label
 * back to Unicode.
 *
 * Encoding goes through the `URL` API, which applies IDNA's mapping (case folding,
 * normalization) as browsers do; plain Punycode doesn't. The `URL` API doesn't decode, so this
 * has Punycode itself, from RFC 3492 (section 6, with its sample code's checks for overflow).
 *
 * Tested in test/punycode.test.mjs.
 */
import { ToolError, characterAt } from '../bytes.js';

// MARK: - RFC 3492

const BASE = 36;
const T_MIN = 1;
const T_MAX = 26;
const SKEW = 38;
const DAMP = 700;
const INITIAL_BIAS = 72;
const INITIAL_N = 128;
const MAX_INT = 0x7fffffff;

/** The bias for the next delta (RFC 3492, 6.1). */
function adapt(delta, points, first) {
  let value = first ? Math.floor(delta / DAMP) : Math.floor(delta / 2);
  value += Math.floor(value / points);
  let k = 0;
  while (value > ((BASE - T_MIN) * T_MAX) >> 1) {
    value = Math.floor(value / (BASE - T_MIN));
    k += BASE;
  }
  return k + Math.floor(((BASE - T_MIN + 1) * value) / (value + SKEW));
}

const threshold = (k, bias) => (k <= bias ? T_MIN : k >= bias + T_MAX ? T_MAX : k - bias);

/** A digit's value: a–z (either case) are 0–25, 0–9 are 26–35; anything else is BASE. */
function digitValue(unit) {
  if (unit >= 0x30 && unit <= 0x39) return unit - 22;
  if (unit >= 0x41 && unit <= 0x5a) return unit - 0x41;
  if (unit >= 0x61 && unit <= 0x7a) return unit - 0x61;
  return BASE;
}

const digitCharacter = (digit) => String.fromCharCode(digit < 26 ? digit + 0x61 : digit + 22);

/** Punycode (without `xn--`) as Unicode (RFC 3492, 6.2). Throws a `RangeError` for what isn't Punycode. */
export function punycodeDecode(input) {
  const output = [];
  const delimiter = input.lastIndexOf('-');
  for (let j = 0; j < Math.max(delimiter, 0); j++) {
    const unit = input.charCodeAt(j);
    if (unit >= 0x80) throw new RangeError('Not basic');
    output.push(unit);
  }
  let n = INITIAL_N;
  let bias = INITIAL_BIAS;
  let i = 0;
  for (let index = delimiter > 0 ? delimiter + 1 : 0; index < input.length;) {
    const old = i;
    let weight = 1;
    for (let k = BASE; ; k += BASE) {
      if (index >= input.length) throw new RangeError('Ends early');
      const digit = digitValue(input.charCodeAt(index++));
      if (digit >= BASE) throw new RangeError('Not a digit');
      if (digit > Math.floor((MAX_INT - i) / weight)) throw new RangeError('Overflow');
      i += digit * weight;
      const t = threshold(k, bias);
      if (digit < t) break;
      if (weight > Math.floor(MAX_INT / (BASE - t))) throw new RangeError('Overflow');
      weight *= BASE - t;
    }
    const length = output.length + 1;
    bias = adapt(i - old, length, old === 0);
    if (Math.floor(i / length) > MAX_INT - n) throw new RangeError('Overflow');
    n += Math.floor(i / length);
    i %= length;
    if (n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)) throw new RangeError('Not a character');
    output.splice(i++, 0, n);
  }
  return String.fromCodePoint(...output);
}

/** Unicode as Punycode, without `xn--` (RFC 3492, 6.3). */
export function punycodeEncode(input) {
  const points = Array.from(input, (character) => character.codePointAt(0));
  let output = points.filter((point) => point < 0x80).map((point) => String.fromCharCode(point)).join('');
  const basic = output.length;
  let handled = basic;
  if (basic > 0) output += '-';
  let n = INITIAL_N;
  let delta = 0;
  let bias = INITIAL_BIAS;
  while (handled < points.length) {
    let m = Infinity;
    for (const point of points) if (point >= n && point < m) m = point;
    if (m - n > Math.floor((MAX_INT - delta) / (handled + 1))) throw new RangeError('Overflow');
    delta += (m - n) * (handled + 1);
    n = m;
    for (const point of points) {
      if (point < n && ++delta > MAX_INT) throw new RangeError('Overflow');
      if (point !== n) continue;
      let q = delta;
      for (let k = BASE; ; k += BASE) {
        const t = threshold(k, bias);
        if (q < t) break;
        output += digitCharacter(t + ((q - t) % (BASE - t)));
        q = Math.floor((q - t) / (BASE - t));
      }
      output += digitCharacter(q);
      bias = adapt(delta, handled + 1, handled === basic);
      delta = 0;
      handled++;
    }
    delta++;
    n++;
  }
  return output;
}

// MARK: - Domains

/** A host name in ASCII, as a browser makes it. A `ToolError` at `position` if it can't be one. */
export function hostToASCII(host, position) {
  if (host === '') return '';
  const fail = () => new ToolError(`Not a domain name: “${host.length > 40 ? `${host.slice(0, 40)}…` : host}”`, position);
  if (/[\s/?#@:\\%[\]]/.test(host)) throw fail();
  try {
    return new URL(`https://${host}/`).hostname;
  } catch {
    throw fail();
  }
}

/** A line's host in ASCII: of a URL (`https://bücher.example/a`), an email address, or the line itself. */
function lineToASCII(line, position) {
  const url = /^([a-z][a-z0-9+.-]*:\/\/)([^/?#]*)([\s\S]*)$/i.exec(line);
  if (url) {
    const [, scheme, authority, rest] = url;
    const at = authority.lastIndexOf('@');
    const user = authority.slice(0, at + 1);
    const hostPort = authority.slice(at + 1);
    if (hostPort.startsWith('[')) return line;
    const port = /:\d*$/.exec(hostPort)?.[0] ?? '';
    const host = hostPort.slice(0, hostPort.length - port.length);
    return scheme + user + hostToASCII(host, position) + port + rest;
  }
  const email = /^([^@\s]+)@([^@\s]+)$/.exec(line);
  if (email) return `${email[1]}@${hostToASCII(email[2], position)}`;
  return hostToASCII(line, position);
}

/** Every `xn--` label in `text` decoded, in lower case as domain names are; the rest as it is. */
export function decodeLabels(text) {
  return text.replace(/(?<![a-z0-9-])xn--[a-z0-9-]*/gi, (label, index) => {
    try {
      const decoded = punycodeDecode(label.slice(4).toLowerCase());
      if (decoded === '') throw new RangeError('Empty');
      return decoded;
    } catch {
      throw new ToolError(`Not a valid Punycode label: “${label}”`, characterAt(text, index));
    }
  });
}

export default {
  id: 'punycode',
  name: 'Punycode',
  directions: ['encode', 'decode'],
  options: { encode: [], decode: [] },
  takesFile: false,

  /** Each line on its own, so a list of domains works; the space round a line stays. */
  async encode(input) {
    const parts = input.split(/(\r?\n)/);
    let offset = 0;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      if (i % 2 === 0) {
        const lead = /^\s*/.exec(part)[0];
        const line = part.trim();
        if (line !== '') {
          const converted = lineToASCII(line, characterAt(input, offset + lead.length));
          parts[i] = lead + converted + part.slice(lead.length + line.length);
        }
      }
      offset += part.length;
    }
    return { kind: 'text', text: parts.join('') };
  },

  async decode(input) {
    return { kind: 'text', text: decodeLabels(input) };
  },
};

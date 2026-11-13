/**
 * JWT: a token's header and payload as JSON, its signature as it is (not verified), and its time
 * claims as dates, in the Mac's locale, with how long ago or from now they are. Decode only.
 *
 * Tested in test/jwt.test.mjs.
 */
import { ToolError, bytesFromBase64, characterAt, utf8Text } from '../bytes.js';

/** The claims that are times, in seconds since 1970. */
export const TIME_CLAIMS = ['exp', 'iat', 'nbf', 'auth_time'];

/**
 * The Mac's locale as a tag `Intl` takes. Brink 0.2 can give it with an underscore ("en_US"),
 * which `Intl` refuses; anything it can't read is undefined, the page's own locale.
 */
export function localeTag(identifier) {
  if (typeof identifier !== 'string' || identifier === '') return undefined;
  try {
    return Intl.getCanonicalLocales(identifier.replaceAll('_', '-'))[0];
  } catch {
    return undefined;
  }
}

const SECOND = 1000;
const UNITS = [
  ['year', 365 * 24 * 3600 * SECOND],
  ['month', 30 * 24 * 3600 * SECOND],
  ['day', 24 * 3600 * SECOND],
  ['hour', 3600 * SECOND],
  ['minute', 60 * SECOND],
  ['second', SECOND],
];

/** How far `time` is from `now` (both in milliseconds), in its largest whole unit: "in 2 days", "3 hours ago". */
export function relativeTime(time, now, tag) {
  const difference = time - now;
  const format = new Intl.RelativeTimeFormat(tag, { numeric: 'auto' });
  for (const [unit, length] of UNITS) {
    if (Math.abs(difference) >= length || unit === 'second') return format.format(Math.sign(difference) * Math.round(Math.abs(difference) / length), unit);
  }
  return '';
}

/**
 * A note for each time claim in a payload: its date and time in the Mac's locale, and how far
 * from now it is, "expires in 2 days" or, past `exp`, "expired 3 hours ago".
 */
export function timeClaims(payload, env) {
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) return [];
  const tag = localeTag(env.locale?.identifier);
  const dates = new Intl.DateTimeFormat(tag, { dateStyle: 'medium', timeStyle: 'long', hour12: env.locale?.hour12 });
  const now = env.now();
  const claims = [];
  for (const name of TIME_CLAIMS) {
    const value = payload[name];
    if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value * SECOND) > 8.64e15) continue;
    const time = value * SECOND;
    const relative = relativeTime(time, now, tag);
    const expired = name === 'exp' && time <= now;
    let prefix = '';
    if (name === 'exp') prefix = expired ? 'expired' : 'expires';
    claims.push({ name, value, date: dates.format(new Date(time)), relative, prefix, expired });
  }
  return claims;
}

/** A token as pasted: trimmed, without `Authorization:`, `Bearer ` or quotes round it. Where it starts, too. */
export function cleanToken(input) {
  const match = /^\s*(?:authorization:\s*)?(?:bearer\s+)?(["'`]?)([\s\S]*?)\1\s*$/i.exec(input);
  const token = match[2].trim();
  return { token, start: input.indexOf(token) };
}

/** One part of a token, Base64url JSON; an error says which part isn't. */
function parsePart(part, which, input, start) {
  const position = characterAt(input, start);
  let bytes;
  try {
    bytes = bytesFromBase64(part);
  } catch {
    throw new ToolError(`The ${which} isn’t Base64url`, position);
  }
  const text = utf8Text(bytes);
  try {
    if (text === null) throw new SyntaxError();
    return JSON.parse(text);
  } catch {
    throw new ToolError(`The ${which} isn’t JSON`, position);
  }
}

export default {
  id: 'jwt',
  name: 'JWT',
  directions: ['decode'],
  options: { encode: [], decode: [] },
  takesFile: false,

  async decode(input, options, env) {
    const { token, start } = cleanToken(input);
    const parts = token.split('.');
    const offsets = [];
    let offset = start;
    for (const part of parts) {
      offsets.push(offset);
      offset += part.length + 1;
    }
    if (parts.length === 5) {
      const header = parsePart(parts[0], 'header', input, offsets[0]);
      return {
        kind: 'view',
        view: 'jwt',
        data: { encrypted: true, header, headerText: JSON.stringify(header, null, 2) },
        notes: [{ text: 'This is an encrypted JWT (JWE). Toolbox can show its header only.' }],
      };
    }
    if (parts.length !== 3) throw new ToolError(`A JWT has three parts separated by dots; this has ${parts.length}`);
    const header = parsePart(parts[0], 'header', input, offsets[0]);
    const payload = parsePart(parts[1], 'payload', input, offsets[1]);
    if (!/^[A-Za-z0-9_-]*=*$/.test(parts[2])) {
      throw new ToolError('The signature isn’t Base64url', characterAt(input, offsets[2]));
    }
    return {
      kind: 'view',
      view: 'jwt',
      data: {
        encrypted: false,
        header,
        headerText: JSON.stringify(header, null, 2),
        payload,
        payloadText: JSON.stringify(payload, null, 2),
        signature: parts[2],
        claims: timeClaims(payload, env),
      },
    };
  },
};

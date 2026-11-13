/**
 * The tools, in the menu's order. Each module exports one object:
 *
 *   {
 *     id: 'base64',                 saved in the tab's state
 *     name: 'Base64',               the menu and the tab's title
 *     directions: ['encode', 'decode'],
 *     options: { encode: [...], decode: [...] },
 *     takesFile: true,              Open File… when encoding
 *     async encode(input, options, env),
 *     async decode(input, options, env),
 *   }
 *
 * An option is `{ id, label, values, labels? }`, its first value the default. Values `[false,
 * true]` (or `[true, false]`) are a checkbox, others a choice of `labels`. `when: { option, value }`
 * shows it only while another option has that value; `follows: { option, values }` sets it as the
 * other option is set (Base64's padding follows its alphabet).
 *
 * `input` is a string, or a `Uint8Array` for a file. `env` is what only the page has:
 * `decodeEntities(text)`, `locale` (`brink.locale`) and `now()`.
 *
 * A result is one of:
 * - `{ kind: 'text', text, notes? }`
 * - `{ kind: 'bytes', bytes, heading?, notes? }`: the page shows text if they're UTF-8, else binary
 * - `{ kind: 'view', view: 'jwt' | 'unicode' | 'query', data, notes? }`
 * A note is `{ text, action?, label? }`; `action: 'again'` is HTML's Decode Again.
 *
 * Errors are a thrown `ToolError(message, position?)` (bytes.js). Anything else thrown shows as
 * "Couldn’t convert this."
 */
import base64 from './base64.js';
import entities from './entities.js';
import gzip from './gzip.js';
import hex from './hex.js';
import jwt from './jwt.js';
import punycode from './punycode.js';
import quotedPrintable from './quoted-printable.js';
import unicode from './unicode.js';
import url from './url.js';

export const TOOLS = [base64, url, entities, unicode, hex, jwt, punycode, gzip, quotedPrintable];

/** The tool with an ID, or undefined. */
export function toolById(id) {
  return TOOLS.find((tool) => tool.id === id);
}

/** The options a tool shows for a direction, given the values it has (`when`). */
export function visibleOptions(tool, direction, values) {
  return tool.options[direction].filter((option) => !option.when || values[option.when.option] === option.when.value);
}

/** Whether an option is a checkbox: its values are `true` and `false`. */
export function isCheckbox(option) {
  return option.values.length === 2 && option.values.every((value) => typeof value === 'boolean');
}

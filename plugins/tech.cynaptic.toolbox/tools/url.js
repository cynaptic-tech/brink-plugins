/**
 * URL: percent-encoding a URL component or a whole URL, and decoding it, with a table of a query
 * string's keys and values.
 *
 * Tested in test/url.test.mjs.
 */
import { ToolError, characterAt, utf8Text } from '../bytes.js';

/** The first lone surrogate in `text`, as a UTF-16 index, or -1. */
export function loneSurrogate(text) {
  const match = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.exec(text);
  return match ? match.index : -1;
}

const isHex = (unit) => (unit >= 0x30 && unit <= 0x39) || (unit >= 0x41 && unit <= 0x46) || (unit >= 0x61 && unit <= 0x66);

/**
 * Percent-encoded text decoded, as `decodeURIComponent` does, with `+` as a space if asked. A `%`
 * that doesn't start two hex digits, or escapes that aren't UTF-8, are a `ToolError` with where
 * they are.
 */
export function percentDecode(text, plusAsSpace = false) {
  const parts = [];
  let plain = 0;
  let i = 0;
  while (i < text.length) {
    const unit = text.charCodeAt(i);
    if (unit === 0x2b && plusAsSpace) {
      parts.push(text.slice(plain, i), ' ');
      plain = ++i;
    } else if (unit === 0x25) {
      parts.push(text.slice(plain, i));
      const bytes = [];
      let end = i;
      while (text.charCodeAt(end) === 0x25 && isHex(text.charCodeAt(end + 1)) && isHex(text.charCodeAt(end + 2))) {
        bytes.push(parseInt(text.slice(end + 1, end + 3), 16));
        end += 3;
      }
      if (bytes.length === 0) {
        const shown = [...text.slice(i, i + 3)].slice(0, 3).join('');
        throw new ToolError(`Not URL-encoded: “${shown}”`, characterAt(text, i));
      }
      const decoded = utf8Text(new Uint8Array(bytes));
      if (decoded === null) {
        const run = text.slice(i, end);
        throw new ToolError(`Not UTF-8: “${run.length > 24 ? `${run.slice(0, 24)}…` : run}”`, characterAt(text, i));
      }
      parts.push(decoded);
      plain = i = end;
    } else {
      i++;
    }
  }
  parts.push(text.slice(plain));
  return parts.join('');
}

/**
 * The query string in `text`, if it has one: after a `?` (up to a `#`), or all of it when it's
 * a bare `a=1&b=2`. Null when there's none.
 */
export function findQuery(text) {
  const trimmed = text.trim();
  const mark = trimmed.indexOf('?');
  let query;
  if (mark >= 0) {
    query = trimmed.slice(mark + 1).split('#')[0];
  } else if (/^[^\s=&?#/]+=[^\s&#]*(?:&[^\s=&#]+(?:=[^\s&#]*)?)*&?$/.test(trimmed)) {
    query = trimmed;
  } else {
    return null;
  }
  return query.includes('=') ? query : null;
}

/** A query string's keys and values, decoded, in order, repeated keys included. */
export function queryParameters(query) {
  return [...new URLSearchParams(query)];
}

export default {
  id: 'url',
  name: 'URL',
  directions: ['encode', 'decode'],
  options: {
    encode: [
      { id: 'part', label: 'Encode', values: ['component', 'url'], labels: ['Component', 'Whole URL'] },
      { id: 'plus', label: 'Spaces as +', values: [false, true] },
    ],
    decode: [
      { id: 'plus', label: '+ as space', values: [false, true] },
    ],
  },
  takesFile: false,

  async encode(input, options) {
    const lone = loneSurrogate(input);
    if (lone >= 0) throw new ToolError('A lone surrogate can’t be URL-encoded', characterAt(input, lone));
    let text = options.part === 'url' ? encodeURI(input) : encodeURIComponent(input);
    if (options.plus) text = text.replaceAll('%20', '+');
    return { kind: 'text', text };
  },

  async decode(input, options) {
    const text = percentDecode(input, options.plus);
    const query = findQuery(input);
    if (query === null) return { kind: 'text', text };
    return { kind: 'view', view: 'query', data: { text, parameters: queryParameters(query) } };
  },
};

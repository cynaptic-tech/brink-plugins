/**
 * Feed text as plain text. Nothing a feed sends is shown as HTML: titles and summaries are turned
 * into text here, and the page only ever sets `textContent`. Tested in test/text.test.mjs.
 */
import { ENTITIES, WINDOWS_1252 } from './entities.js';

/**
 * How much of an HTML summary is looked at. Only its start is shown, and a bound keeps the work
 * small for a feed whose every item holds a whole article.
 */
const HTML_SCAN_LIMIT = 32 * 1024;

/** Elements whose content isn't text to read. */
const HIDDEN_ELEMENTS = /<(script|style|template|noscript|svg|math|iframe|object|head|title)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;

/** Elements that break a line, so their words don't run together. */
const BREAKING_TAGS = new RegExp(
  '<\\/?(?:p|div|br|li|ul|ol|dl|dt|dd|h[1-6]|tr|td|th|table|blockquote|pre|hr|figure|figcaption|section|article|' +
  'header|footer|aside|nav|main|address)\\b[^>"\']*(?:(?:"[^"]*"|\'[^\']*\')[^>"\']*)*>',
  'gi',
);

/** Any other tag: a letter or slash after `<`, then anything up to `>` outside quotes. */
const TAGS = /<\/?[A-Za-z][^>"']*(?:(?:"[^"]*"|'[^']*')[^>"']*)*>/g;

/** A character reference: `&name;`, `&#8217;` or `&#x2019;`. */
const REFERENCE = /&(?:#(\d{1,8})|#[xX]([0-9a-fA-F]{1,7})|([A-Za-z][A-Za-z0-9]{1,31}));/g;

/** The character a numeric reference names, as HTML reads it. */
function fromCodePoint(code) {
  if (WINDOWS_1252.has(code)) return String.fromCodePoint(WINDOWS_1252.get(code));
  if (code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return '�';
  return String.fromCodePoint(code);
}

/** `text` with its character references decoded. Unknown names, and references without a `;`, stay as written. */
export function decodeEntities(text) {
  return text.replace(REFERENCE, (match, decimal, hex, name) => {
    if (decimal !== undefined) return fromCodePoint(Number.parseInt(decimal, 10));
    if (hex !== undefined) return fromCodePoint(Number.parseInt(hex, 16));
    const code = ENTITIES.get(name);
    return code === undefined ? match : String.fromCodePoint(code);
  });
}

/** White space, non-breaking spaces and line breaks collapsed to single spaces, trimmed. */
export function collapseSpace(text) {
  return text.replace(/[\s ​]+/g, ' ').trim();
}

/** HTML as plain text, on one line: tags and comments dropped, references decoded, space collapsed. */
export function htmlToText(html) {
  if (typeof html !== 'string' || html === '') return '';
  const text = html
    .slice(0, HTML_SCAN_LIMIT)
    .replace(/<!--[\s\S]*?(?:-->|$)/g, ' ')
    .replace(/<!\[CDATA\[([\s\S]*?)(?:\]\]>|$)/g, '$1')
    .replace(HIDDEN_ELEMENTS, ' ')
    .replace(BREAKING_TAGS, ' ')
    .replace(TAGS, '');
  return collapseSpace(decodeEntities(text));
}

/**
 * `text` cut to at most `limit` characters, ending with an ellipsis if it was cut. Cuts at a
 * word's end when one is near, and never inside a surrogate pair.
 */
export function clip(text, limit) {
  if (text.length <= limit) return text;
  let end = limit - 1;
  const space = text.lastIndexOf(' ', end);
  if (space > limit * 0.75) end = space;
  if (/[\ud800-\udbff]/.test(text[end - 1] ?? '')) end -= 1;
  return `${text.slice(0, end).trimEnd()}…`;
}

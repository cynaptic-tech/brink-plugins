/**
 * Reading XML (feeds and OPML files) with the page's `DOMParser`, given to these functions as
 * `parseXML(text)` so the tests can use a stand-in (test/support/xml.mjs). Tested in
 * test/xml.test.mjs.
 *
 * Many feeds aren't well-formed XML: a bare `&` in a title, HTML's `&nbsp;` (XML knows five
 * names), a control character pasted from a word processor, a blank line or a PHP warning before
 * the XML declaration, a `dc:` prefix nobody declared. `DOMParser` then stops at the error: it
 * keeps what it read and puts a `<parsererror>` element first in the root. So a feed that fails is
 * repaired for those mistakes and read again, and if it still fails, what was read before the
 * error is used.
 */
import { ENTITIES, XML_ENTITIES } from './entities.js';

/** The namespaces feeds use. */
export const NS = Object.freeze({
  atom: 'http://www.w3.org/2005/Atom',
  atom03: 'http://purl.org/atom/ns#',
  rss090: 'http://my.netscape.com/rdf/simple/0.9/',
  rss1: 'http://purl.org/rss/1.0/',
  rdf: 'http://www.w3.org/1999/02/22-rdf-syntax-ns#',
  dc: 'http://purl.org/dc/elements/1.1/',
  content: 'http://purl.org/rss/1.0/modules/content/',
});

/** Where prefixes feeds use without declaring them should point. Any other gets a made-up namespace. */
const KNOWN_PREFIXES = {
  atom: NS.atom,
  a10: NS.atom,
  content: NS.content,
  dc: NS.dc,
  rdf: NS.rdf,
  media: 'http://search.yahoo.com/mrss/',
  itunes: 'http://www.itunes.com/dtds/podcast-1.0.dtd',
  slash: 'http://purl.org/rss/1.0/modules/slash/',
  sy: 'http://purl.org/rss/1.0/modules/syndication/',
  wfw: 'http://wellformedweb.org/CommentAPI/',
};

/** Whether a code point may appear in XML 1.0. */
function isXMLCharacter(code) {
  return code === 0x9 || code === 0xa || code === 0xd || (code >= 0x20 && code <= 0xd7ff) ||
    (code >= 0xe000 && code <= 0xfffd) || (code >= 0x10000 && code <= 0x10ffff);
}

/** Applies `fix` to the parts of `xml` outside CDATA sections, where text is taken as it is. */
function outsideCDATA(xml, fix) {
  return xml.split(/(<!\[CDATA\[[\s\S]*?\]\]>)/).map((part, index) => (index % 2 === 1 ? part : fix(part))).join('');
}

/** `&` and references fixed: HTML's names become numbers, a bare `&` becomes `&amp;`. */
function fixReferences(part) {
  return part.replace(/&(#\d{1,8};|#[xX][0-9a-fA-F]{1,7};|[A-Za-z][A-Za-z0-9._-]{0,31};)?/g, (match, reference) => {
    if (!reference) return '&amp;';
    if (reference.startsWith('#')) {
      const code = reference[1] === 'x' || reference[1] === 'X'
        ? Number.parseInt(reference.slice(2), 16)
        : Number.parseInt(reference.slice(1), 10);
      return isXMLCharacter(code) ? match : '';
    }
    const name = reference.slice(0, -1);
    if (XML_ENTITIES.has(name)) return match;
    const code = ENTITIES.get(name);
    return code === undefined ? `&amp;${reference}` : `&#${code};`;
  });
}

/** Declarations for prefixes used on elements or attributes but never declared, added to the root element. */
function declarePrefixes(xml) {
  const declared = new Set(Array.from(xml.matchAll(/\sxmlns:([A-Za-z_][\w.-]*)\s*=/g), (match) => match[1]));
  const used = new Set([
    ...Array.from(xml.matchAll(/<\/?([A-Za-z_][\w.-]*):[A-Za-z_]/g), (match) => match[1]),
    ...Array.from(xml.matchAll(/\s([A-Za-z_][\w.-]*):[A-Za-z_][\w.-]*\s*=\s*["']/g), (match) => match[1]),
  ]);
  const missing = [...used].filter((prefix) => prefix !== 'xml' && prefix !== 'xmlns' && !declared.has(prefix));
  if (missing.length === 0) return xml;
  const root = /<[A-Za-z_][\w.:-]*/.exec(xml);
  if (!root) return xml;
  const declarations = missing
    .map((prefix) => ` xmlns:${prefix}="${KNOWN_PREFIXES[prefix.toLowerCase()] ?? `urn:x-undeclared:${prefix}`}"`)
    .join('');
  const end = root.index + root[0].length;
  return xml.slice(0, end) + declarations + xml.slice(end);
}

/**
 * XML with the common mistakes repaired: anything before the XML declaration (or the first tag),
 * characters XML doesn't allow, HTML's named references and bare `&`s (outside CDATA sections),
 * and undeclared prefixes. Returns the text unchanged when there's nothing to repair.
 */
export function repairXML(text) {
  const declaration = text.indexOf('<?xml');
  const start = declaration >= 0 ? declaration : text.indexOf('<');
  let xml = start > 0 ? text.slice(start) : text;
  xml = xml.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F￾￿]/g, '');
  xml = outsideCDATA(xml, fixReferences);
  return declarePrefixes(xml);
}

/**
 * Whether `DOMParser` gave up on a document. WebKit and Chromium put `<parsererror>` first in the
 * root, or, when the error comes before there is a root, make the document
 * `<html><body><parsererror>`; Firefox makes it the root.
 */
export function hasParseError(document) {
  const root = document?.documentElement;
  if (!root) return true;
  if (root.localName === 'parsererror') return true;
  return Array.from(root.children).some((child) => child.localName === 'parsererror' ||
    (child.localName === 'body' && Array.from(child.children).some((inner) => inner.localName === 'parsererror')));
}

/**
 * Reads XML: `{ root, broken }`, `root` being the document's root element and `broken` true when
 * even the repaired text has an error, so `root` holds only what came before it (and the
 * `<parsererror>`, which `childElements` leaves out).
 */
export function readXML(text, parseXML) {
  let document = parseXML(text);
  if (!hasParseError(document)) return { root: document.documentElement, broken: false };
  const repaired = repairXML(text);
  if (repaired !== text) {
    document = parseXML(repaired);
    if (!hasParseError(document)) return { root: document.documentElement, broken: false };
  }
  return { root: document?.documentElement ?? null, broken: true };
}

// MARK: - Finding things

/** An element's child elements, without a `<parsererror>`. */
export function childElements(element) {
  if (!element) return [];
  return Array.from(element.children).filter((child) => child.localName !== 'parsererror');
}

/** Whether an element has `name` (in any case) and is in one of `namespaces` (null for none). */
export function isElement(element, name, namespaces) {
  return element.localName.toLowerCase() === name.toLowerCase() && namespaces.includes(element.namespaceURI ?? null);
}

/** The child elements named `name` in one of `namespaces`. */
export function findChildren(element, name, namespaces) {
  return childElements(element).filter((child) => isElement(child, name, namespaces));
}

/** The first child element named `name` in one of `namespaces`, or null. */
export function findChild(element, name, namespaces) {
  return childElements(element).find((child) => isElement(child, name, namespaces)) ?? null;
}

/** The text of the first child named `name` that has any, trimmed; '' if there's none. */
export function childText(element, name, namespaces) {
  for (const child of findChildren(element, name, namespaces)) {
    const text = child.textContent.trim();
    if (text !== '') return text;
  }
  return '';
}

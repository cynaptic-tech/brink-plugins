/**
 * A small XML parser for the tests, standing in for the browser's `DOMParser` (Node has none).
 * It makes just the DOM the plugin's modules use: `documentElement`, and elements with
 * `localName`, `namespaceURI`, `children`, `attributes`, `getAttribute` and `textContent`.
 *
 * It's strict where WebKit's and Chromium's parser (libxml2) is: undefined entities, a bare `&`,
 * characters XML doesn't allow, text before the XML declaration, undeclared prefixes, tags that
 * don't match. And it fails as they do: it stops at the first error, keeps what it had read, and
 * puts a `<parsererror>` element first in the root (or, if there's no root yet, makes the
 * document `<html><body><parsererror>`, as Chromium does).
 *
 * It isn't a module under test: node --test runs it too, finding nothing to run.
 */

const XHTML = 'http://www.w3.org/1999/xhtml';
const XML_NAMESPACE = 'http://www.w3.org/XML/1998/namespace';
const PREDEFINED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const NAME = /[A-Za-z_À-￯][\w.\-·À-￯]*(?::[A-Za-z_À-￯][\w.\-·À-￯]*)?/y;
const ILLEGAL = /[\x00-\x08\x0B\x0C\x0E-\x1F￾￿]/;

class ParseError extends Error {}

class Text {
  constructor(data) {
    this.nodeType = 3;
    this.data = data;
  }

  get textContent() {
    return this.data;
  }
}

class Element {
  constructor(qualifiedName, namespaceURI) {
    const colon = qualifiedName.indexOf(':');
    this.nodeType = 1;
    this.tagName = qualifiedName;
    this.prefix = colon >= 0 ? qualifiedName.slice(0, colon) : null;
    this.localName = colon >= 0 ? qualifiedName.slice(colon + 1) : qualifiedName;
    this.namespaceURI = namespaceURI;
    this.attributes = [];
    this.childNodes = [];
    this.parentElement = null;
  }

  get children() {
    return this.childNodes.filter((node) => node.nodeType === 1);
  }

  get textContent() {
    return this.childNodes.map((node) => node.textContent).join('');
  }

  getAttribute(name) {
    return this.attributes.find((attribute) => attribute.name === name)?.value ?? null;
  }

  append(node) {
    if (node.nodeType === 1) node.parentElement = this;
    this.childNodes.push(node);
  }
}

/** Decodes the references in text or an attribute value; throws on one XML doesn't define. */
function decode(text) {
  if (ILLEGAL.test(text)) throw new ParseError('PCDATA invalid Char value');
  return text.replace(/&([^;&\s<]*)(;?)/g, (match, name, semicolon) => {
    if (!semicolon || name === '') throw new ParseError('xmlParseEntityRef: no name');
    if (name.startsWith('#')) {
      const code = name[1] === 'x' ? Number.parseInt(name.slice(2), 16) : Number.parseInt(name.slice(1), 10);
      const allowed = code === 9 || code === 10 || code === 13 || (code >= 0x20 && code <= 0xd7ff) ||
        (code >= 0xe000 && code <= 0xfffd) || (code >= 0x10000 && code <= 0x10ffff);
      if (!allowed) throw new ParseError('xmlParseCharRef: invalid xmlChar value');
      return String.fromCodePoint(code);
    }
    if (!Object.hasOwn(PREDEFINED, name)) throw new ParseError(`Entity '${name}' not defined`);
    return PREDEFINED[name];
  });
}

/** Parses `text` into a document: `{ documentElement }`. */
export function parseXML(text) {
  const document = { documentElement: null };
  const stack = [];
  /** Namespace scopes: one Map of prefix to URI per open element ('' for the default). */
  const scopes = [new Map([['xml', XML_NAMESPACE]])];
  let i = 0;
  let rootClosed = false;

  const lookup = (prefix) => {
    for (let s = scopes.length - 1; s >= 0; s--) if (scopes[s].has(prefix)) return scopes[s].get(prefix);
    return undefined;
  };
  const appendText = (data) => {
    if (data === '') return;
    if (stack.length === 0) {
      if (data.trim() !== '') throw new ParseError(rootClosed ? 'Extra content at the end of the document' : 'Start tag expected');
      return;
    }
    stack.at(-1).append(new Text(data));
  };

  try {
    while (i < text.length) {
      if (text[i] !== '<') {
        const end = text.indexOf('<', i);
        const raw = text.slice(i, end === -1 ? text.length : end);
        // Keep the text before a bad reference, as libxml2 does, then fail.
        try {
          appendText(decode(raw));
        } catch (error) {
          const bad = raw.search(/&|[\x00-\x08\x0B\x0C\x0E-\x1F]/);
          if (stack.length > 0 && bad > 0) stack.at(-1).append(new Text(decode(raw.slice(0, bad))));
          throw error;
        }
        i = end === -1 ? text.length : end;
      } else if (text.startsWith('<?', i)) {
        const end = text.indexOf('?>', i);
        if (end === -1) throw new ParseError('PI not terminated');
        if (/^<\?xml[\s?]/i.test(text.slice(i, i + 6)) && i !== 0) {
          throw new ParseError('XML declaration allowed only at the start of the document');
        }
        i = end + 2;
      } else if (text.startsWith('<!--', i)) {
        const end = text.indexOf('-->', i + 4);
        if (end === -1) throw new ParseError('Comment not terminated');
        i = end + 3;
      } else if (text.startsWith('<![CDATA[', i)) {
        const end = text.indexOf(']]>', i);
        if (end === -1 || stack.length === 0) throw new ParseError('CData section not finished');
        stack.at(-1).append(new Text(text.slice(i + 9, end)));
        i = end + 3;
      } else if (text.startsWith('<!DOCTYPE', i)) {
        if (document.documentElement) throw new ParseError('DOCTYPE after the root element');
        let depth = 0;
        let j = i + 9;
        for (; j < text.length; j++) {
          if (text[j] === '[') depth++;
          else if (text[j] === ']') depth--;
          else if (text[j] === '>' && depth <= 0) break;
        }
        i = j + 1;
      } else if (text.startsWith('</', i)) {
        NAME.lastIndex = i + 2;
        const name = NAME.exec(text)?.[0];
        const close = text.indexOf('>', i);
        if (!name || close === -1 || text.slice(NAME.lastIndex, close).trim() !== '') throw new ParseError('expected \'>\'');
        const open = stack.pop();
        if (!open || open.tagName !== name) throw new ParseError(`Opening and ending tag mismatch: ${open?.tagName} and ${name}`);
        scopes.pop();
        if (stack.length === 0) rootClosed = true;
        i = close + 1;
      } else {
        if (rootClosed) throw new ParseError('Extra content at the end of the document');
        NAME.lastIndex = i + 1;
        const name = NAME.exec(text)?.[0];
        if (!name) throw new ParseError('StartTag: invalid element name');
        let j = NAME.lastIndex;
        const attributes = [];
        let selfClosing = false;
        for (;;) {
          const space = /^\s*/.exec(text.slice(j, j + 200))[0].length;
          j += space;
          if (text.startsWith('/>', j)) {
            selfClosing = true;
            j += 2;
            break;
          }
          if (text[j] === '>') {
            j += 1;
            break;
          }
          if (space === 0 || j >= text.length) throw new ParseError('attributes construct error');
          NAME.lastIndex = j;
          const attribute = NAME.exec(text)?.[0];
          if (!attribute) throw new ParseError('attributes construct error');
          j = NAME.lastIndex;
          const equals = /^\s*=\s*/.exec(text.slice(j, j + 100));
          if (!equals) throw new ParseError('Specification mandates value for attribute');
          j += equals[0].length;
          const quote = text[j];
          if (quote !== '"' && quote !== "'") throw new ParseError('AttValue: " or \' expected');
          const end = text.indexOf(quote, j + 1);
          if (end === -1) throw new ParseError('AttValue: \' expected');
          const raw = text.slice(j + 1, end);
          if (raw.includes('<')) throw new ParseError('Unescaped \'<\' not allowed in attributes values');
          if (attributes.some((each) => each.name === attribute)) throw new ParseError(`Attribute ${attribute} redefined`);
          attributes.push({ name: attribute, value: decode(raw).replace(/[\t\n\r]/g, ' ') });
          j = end + 1;
        }

        const scope = new Map();
        for (const { name: attribute, value } of attributes) {
          if (attribute === 'xmlns') scope.set('', value);
          else if (attribute.startsWith('xmlns:')) scope.set(attribute.slice(6), value);
        }
        scopes.push(scope);
        const colon = name.indexOf(':');
        const prefix = colon >= 0 ? name.slice(0, colon) : '';
        const namespace = lookup(prefix);
        if (prefix !== '' && namespace === undefined) {
          throw new ParseError(`Namespace prefix ${prefix} on ${name.slice(colon + 1)} is not defined`);
        }
        for (const { name: attribute } of attributes) {
          const attributePrefix = attribute.includes(':') ? attribute.slice(0, attribute.indexOf(':')) : null;
          if (attributePrefix && attributePrefix !== 'xmlns' && lookup(attributePrefix) === undefined) {
            throw new ParseError(`Namespace prefix ${attributePrefix} for ${attribute} is not defined`);
          }
        }

        const element = new Element(name, namespace === undefined || namespace === '' ? null : namespace);
        element.attributes = attributes;
        if (stack.length > 0) stack.at(-1).append(element);
        else document.documentElement = element;
        if (selfClosing) {
          scopes.pop();
          if (stack.length === 0) rootClosed = true;
        } else {
          stack.push(element);
        }
        i = j;
      }
    }
    if (stack.length > 0) throw new ParseError('Premature end of data');
    if (!document.documentElement) throw new ParseError('Document is empty');
  } catch (error) {
    if (!(error instanceof ParseError)) throw error;
    const report = new Element('parsererror', XHTML);
    report.append(new Text(error.message));
    if (document.documentElement) {
      report.parentElement = document.documentElement;
      document.documentElement.childNodes.unshift(report);
    } else {
      const html = new Element('html', XHTML);
      const body = new Element('body', XHTML);
      html.append(body);
      body.append(report);
      document.documentElement = html;
    }
  }
  return document;
}

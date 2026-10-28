/**
 * The few parts of Mustache that publishing's page templates (templates/plugins/ in brink-www)
 * use, so that brink-www keeps the pages' wording and markup, and this repository only fills
 * them in:
 *
 *   {{name}}               a value, HTML-escaped; `{{pulled.reason}}` reaches into an object
 *   {{#plugins}}…{{/plugins}}   repeated for each item of a list, with the item's values in reach;
 *                          for an object, shown once with its values; otherwise shown if the
 *                          value is true, a non-empty string or a number
 *   {{^pulled}}…{{/pulled}}     shown when the value is false, null, empty or an empty list
 *   {{! a note }}          left out of the page
 *
 * A line holding only a section tag or a note is left out whole, so they don't leave blank lines.
 * Nothing is ever written unescaped. A name the values don't have is an error rather than an
 * empty string, so a mistyped one doesn't go unnoticed.
 */

const TAG = /\{\{([#^/!]?)\s*([\s\S]*?)\s*\}\}/g;
const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** `text` made safe to put in HTML, between tags or in a quoted attribute. */
export function escapeHTML(text) {
  return String(text).replace(/[&<>"']/g, (c) => ESCAPES[c]);
}

/** `template` filled in with `values`. `name` (a file name) goes in error messages. */
export function render(template, values, name = 'the template') {
  return renderNodes(parse(template, name), [values], name);
}

/** The template as a tree: strings, `{ value, line }`, and `{ section, inverted, children, line }`. */
function parse(template, name) {
  const root = { children: [] };
  const open = [root];
  let last = 0;
  for (const match of template.matchAll(TAG)) {
    const [whole, kind, key] = match;
    const line = template.slice(0, match.index).split('\n').length;
    let start = match.index;
    let end = start + whole.length;
    if (kind !== '') {
      // A line holding only this tag is left out whole.
      const lineStart = template.lastIndexOf('\n', start - 1) + 1;
      const newline = template.indexOf('\n', end);
      const lineEnd = newline === -1 ? template.length : newline + 1;
      const alone = /^[ \t]*$/.test(template.slice(lineStart, start)) && /^[ \t]*\r?\n?$/.test(template.slice(end, lineEnd));
      if (alone && lineStart >= last) {
        start = lineStart;
        end = lineEnd;
      }
    }
    const current = open[open.length - 1];
    if (start > last) current.children.push(template.slice(last, start));
    last = end;
    if (kind === '!') continue;
    if (!/^[\w$]+(\.[\w$]+)*$/.test(key)) throw new Error(`${name}:${line}: "${whole}" isn't a name.`);
    if (kind === '#' || kind === '^') {
      const section = { section: key, inverted: kind === '^', children: [], line };
      current.children.push(section);
      open.push(section);
    } else if (kind === '/') {
      if (current === root || current.section !== key) {
        throw new Error(`${name}:${line}: {{/${key}}} doesn't close ${current === root ? 'a section' : `{{#${current.section}}}`}.`);
      }
      open.pop();
    } else {
      current.children.push({ value: key, line });
    }
  }
  if (open.length > 1) {
    const section = open[open.length - 1];
    throw new Error(`${name}:${section.line}: {{#${section.section}}} is never closed.`);
  }
  if (last < template.length) root.children.push(template.slice(last));
  return root.children;
}

function renderNodes(nodes, stack, name) {
  let out = '';
  for (const node of nodes) {
    if (typeof node === 'string') {
      out += node;
    } else if (node.value !== undefined) {
      const value = lookUp(node.value, stack, name, node.line);
      if (value === null || typeof value === 'object') {
        throw new Error(`${name}:${node.line}: {{${node.value}}} is ${value === null ? 'null' : 'not text'}; use it as a section.`);
      }
      out += escapeHTML(value);
    } else {
      const value = lookUp(node.section, stack, name, node.line);
      const items = Array.isArray(value) ? value : [value];
      const shown = Array.isArray(value) ? value.length > 0 : value !== false && value !== null && value !== '';
      if (node.inverted) {
        if (!shown) out += renderNodes(node.children, stack, name);
      } else if (shown) {
        for (const item of items) {
          const inner = item !== null && typeof item === 'object' ? [...stack, item] : stack;
          out += renderNodes(node.children, inner, name);
        }
      }
    }
  }
  return out;
}

/** A name's value: its first part from the innermost values that have it, the rest from there. */
function lookUp(key, stack, name, line) {
  const [first, ...rest] = key.split('.');
  const scope = [...stack].reverse().find((values) => values !== null && typeof values === 'object' && Object.hasOwn(values, first));
  if (!scope) throw new Error(`${name}:${line}: {{${key}}} isn't one of the values publishing gives templates.`);
  let value = scope[first];
  for (const part of rest) {
    if (value === null || typeof value !== 'object' || !Object.hasOwn(value, part)) {
      throw new Error(`${name}:${line}: {{${key}}} isn't one of the values publishing gives templates.`);
    }
    value = value[part];
  }
  return value === undefined ? null : value;
}

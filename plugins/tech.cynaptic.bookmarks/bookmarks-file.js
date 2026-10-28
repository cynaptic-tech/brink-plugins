/**
 * A browser's bookmarks file: the "Netscape bookmark file" every browser exports and imports
 * (Safari, Chrome, Firefox, Edge, Arc), an HTML page of nested lists:
 *
 *   <!DOCTYPE NETSCAPE-Bookmark-file-1>
 *   <TITLE>Bookmarks</TITLE>
 *   <H1>Bookmarks</H1>
 *   <DL><p>
 *       <DT><H3 ADD_DATE="1700000000">Work</H3>
 *       <DL><p>
 *           <DT><A HREF="https://example.com/" ADD_DATE="1700000000">Example</A>
 *       </DL><p>
 *   </DL><p>
 *
 * A folder is an `<H3>` followed by its `<DL>`; a bookmark is an `<A>`. The format was never
 * written down, and browsers differ (Safari leaves out the outer `<DL>`, Firefox adds `<HR>`
 * separators and `<DD>` descriptions, `<p>` tags go unclosed), so the parser reads it as a stream
 * of tags rather than as a document, and passes over what it doesn't know.
 *
 * Both directions use nodes: a bookmark `{ title, url, added }`, a folder `{ title, added,
 * children }`, with `added` in milliseconds since 1970 (or null). Tested in
 * test/bookmarks-file.test.mjs, with files shaped like each browser's.
 */
import { parseAddress } from './address.js';
import { collapseWhitespace, decodeEntities, escapeAttribute, escapeHTML, parseAttributes } from './html.js';
import { limitTitle } from './title.js';

/** The tags the parser acts on, and comments, which it skips. Attribute values may hold `>`. */
const TOKEN = /<!--[\s\S]*?(?:-->|$)|<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;

/**
 * The bookmarks in a bookmarks file: `{ title, children, bookmarks, folders, skipped }`: the file's heading, its top-level nodes, how many bookmarks and folders there are
 * in all, and how many links were left out because Brink can't open them (`javascript:`
 * bookmarklets, `place:` queries, `file:` and `data:` addresses).
 */
export function parseBookmarksFile(text) {
  const root = { title: '', added: null, children: [] };
  const stack = [root];
  /** The folder an `<H3>` just made, which the next `<DL>` holds the contents of. */
  let pending = null;
  const counts = { bookmarks: 0, folders: 0, skipped: 0 };

  const token = new RegExp(TOKEN.source, 'g');
  let match;
  while ((match = token.exec(text)) !== null) {
    if (match[2] === undefined) continue; // A comment.
    const closing = match[1] === '/';
    const name = match[2].toLowerCase();
    const current = stack[stack.length - 1];

    if (name === 'dl') {
      if (closing) {
        if (stack.length > 1) stack.pop();
      } else {
        // A list without a heading before it (the outermost one) holds more of the same folder.
        stack.push(pending ?? current);
      }
      pending = null;
    } else if (closing) {
      continue;
    } else if (name === 'dt') {
      // A new item: a heading before it that had no list was an empty folder.
      pending = null;
    } else if (name === 'h3') {
      const folder = { title: readText(text, token, 'h3'), added: readDate(parseAttributes(match[3])), children: [] };
      current.children.push(folder);
      counts.folders++;
      pending = folder;
    } else if (name === 'a') {
      const attributes = parseAttributes(match[3]);
      const title = readText(text, token, 'a');
      const url = parseAddress(attributes.get('href') ?? '');
      if (url === null) {
        counts.skipped++;
      } else {
        current.children.push({ title, url, added: readDate(attributes) });
        counts.bookmarks++;
      }
    } else if (name === 'h1') {
      root.title = readText(text, token, 'h1');
    } else if (name === 'title' && root.title === '') {
      root.title = readText(text, token, 'title');
    }
  }
  return { title: root.title, children: root.children, ...counts };
}

/**
 * The text of the element whose start tag `pattern` just matched, up to its end tag, decoded and
 * with its white space collapsed; `pattern` then goes on after it. Files don't always close an
 * `<A>`, so a list's next item or end stops the text too.
 */
function readText(text, pattern, name) {
  const start = pattern.lastIndex;
  const end = new RegExp(`</${name}\\s*>|<(?:/?dl|dt|dd|h3|a|hr)\\b`, 'gi');
  end.lastIndex = start;
  const found = end.exec(text);
  const stop = found ? found.index : text.length;
  pattern.lastIndex = found && found[0].startsWith('</') ? stop + found[0].length : stop;
  const content = text.slice(start, stop).replace(/<[^>]*>/g, '');
  return limitTitle(collapseWhitespace(decodeEntities(content)));
}

/**
 * When a bookmark or folder was added, from its ADD_DATE: seconds since 1970 in every browser's
 * files, though some tools write milliseconds or microseconds. Null when there's none.
 */
function readDate(attributes) {
  const value = Number(attributes.get('add_date'));
  if (!Number.isFinite(value) || value <= 0) return null;
  let milliseconds = value;
  if (value < 1e11) milliseconds = value * 1000; // seconds
  else if (value > 1e14) milliseconds = value / 1000; // microseconds
  return Math.round(milliseconds);
}

/** Whether `text` looks like a bookmarks file, to tell one from some other page picked by mistake. */
export function isBookmarksFile(text) {
  return /<!DOCTYPE\s+NETSCAPE-Bookmark-file-1\s*>/i.test(text) || (/<dt\b/i.test(text) && /<a\b[^>]*\bhref\s*=/i.test(text));
}

// MARK: - Writing

/**
 * `nodes` as a bookmarks file that browsers import, laid out as they write it themselves.
 * `title` is the file's heading.
 */
export function writeBookmarksFile(nodes, { title = 'Bookmarks' } = {}) {
  const lines = [
    '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
    '<!-- This is an automatically generated file.',
    '     It will be read and overwritten.',
    '     DO NOT EDIT! -->',
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    `<TITLE>${escapeHTML(title)}</TITLE>`,
    `<H1>${escapeHTML(title)}</H1>`,
    '<DL><p>',
  ];
  writeNodes(nodes, 1, lines);
  lines.push('</DL><p>');
  return `${lines.join('\n')}\n`;
}

function writeNodes(nodes, depth, lines) {
  const indent = '    '.repeat(depth);
  for (const node of nodes) {
    const date = Number.isFinite(node.added) && node.added > 0 ? ` ADD_DATE="${Math.floor(node.added / 1000)}"` : '';
    if (Array.isArray(node.children)) {
      lines.push(`${indent}<DT><H3${date}>${escapeHTML(node.title ?? '')}</H3>`);
      lines.push(`${indent}<DL><p>`);
      writeNodes(node.children, depth + 1, lines);
      lines.push(`${indent}</DL><p>`);
    } else {
      // A bookmark still showing its address is named with it, as browsers show a nameless one blank.
      lines.push(`${indent}<DT><A HREF="${escapeAttribute(node.url)}"${date}>${escapeHTML(node.title || node.url)}</A>`);
    }
  }
}

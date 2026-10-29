/**
 * OPML, the file feed readers move subscriptions in and out with. Reading one gives a list of
 * feeds with their folders; writing one gives OPML 2.0 with a folder as an outline around its
 * feeds. Tested in test/opml.test.mjs.
 */
import { FeedError, webURL } from './feed.js';
import { collapseSpace } from './text.js';
import { childElements, readXML } from './xml.js';

const NOT_OPML = 'This isn’t an OPML file Brink can read.';

/** An attribute in any of the cases OPML files use (`xmlUrl`, `xmlurl`, `xmlURL`). */
function attribute(element, name) {
  const lower = name.toLowerCase();
  for (const each of Array.from(element.attributes ?? [])) {
    if (each.name.toLowerCase() === lower) return each.value;
  }
  return element.getAttribute(name);
}

/** A feed URL from OPML, with `feed:` schemes as discover.js takes them. */
function feedURL(value) {
  const text = (value ?? '').trim();
  if (/^feed:\/\//i.test(text)) return webURL(`https://${text.slice(7)}`);
  if (/^feed:/i.test(text)) return webURL(text.slice(5));
  return webURL(text);
}

/**
 * The feeds in an OPML file: `[{ url, title, site, folder }]`, in the file's order, `folder` being
 * the name of the outline the feed is in (the innermost, for outlines in outlines) or null. A feed
 * listed twice is kept once. An http `url` stays one: it's fetched at its https address, and
 * switched to it once that works (subscriptions.js). Throws a `FeedError` if the text isn't OPML.
 */
export function parseOPML(text, { parseXML }) {
  const { root } = readXML(text, parseXML);
  if (!root || root.localName.toLowerCase() !== 'opml') throw new FeedError(NOT_OPML);
  const body = childElements(root).find((element) => element.localName.toLowerCase() === 'body');
  if (!body) throw new FeedError(NOT_OPML);

  const feeds = [];
  const seen = new Set();
  const walk = (element, folder) => {
    for (const outline of childElements(element)) {
      if (outline.localName.toLowerCase() !== 'outline') continue;
      const name = collapseSpace(attribute(outline, 'title') || attribute(outline, 'text') || '');
      const xmlUrl = attribute(outline, 'xmlUrl');
      if (xmlUrl) {
        const url = feedURL(xmlUrl);
        if (url && !seen.has(url)) {
          seen.add(url);
          feeds.push({ url, title: name, site: webURL(attribute(outline, 'htmlUrl')), folder });
        }
      } else {
        walk(outline, name || folder);
      }
    }
  };
  walk(body, null);
  return feeds;
}

/** Text for an XML attribute's value. */
function escapeAttribute(value) {
  return String(value)
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F￾￿]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/\t/g, '&#9;')
    .replace(/\n/g, '&#10;')
    .replace(/\r/g, '&#13;');
}

/** One feed's outline. */
function feedOutline(feed, indent) {
  const title = escapeAttribute(feed.title || new URL(feed.url).hostname);
  const site = feed.site ? ` htmlUrl="${escapeAttribute(feed.site)}"` : '';
  return `${indent}<outline type="rss" text="${title}" title="${title}" xmlUrl="${escapeAttribute(feed.url)}"${site}/>`;
}

/**
 * Subscriptions as OPML 2.0: each folder an outline around its feeds, then the feeds in no
 * folder. `feeds` and `folders` are as subscriptions.js keeps them, in the order to write;
 * `date` is when the file is made.
 */
export function writeOPML({ feeds, folders }, { title = 'RSS Feeds from Brink', date = new Date() } = {}) {
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<opml version="2.0">',
    '  <head>',
    `    <title>${escapeAttribute(title)}</title>`,
    `    <dateCreated>${date.toUTCString()}</dateCreated>`,
    '  </head>',
    '  <body>',
  ];
  for (const folder of folders) {
    const inside = feeds.filter((feed) => feed.folder === folder.id);
    const name = escapeAttribute(folder.name);
    if (inside.length === 0) {
      lines.push(`    <outline text="${name}" title="${name}"/>`);
      continue;
    }
    lines.push(`    <outline text="${name}" title="${name}">`);
    for (const feed of inside) lines.push(feedOutline(feed, '      '));
    lines.push('    </outline>');
  }
  const folderIds = new Set(folders.map((folder) => folder.id));
  for (const feed of feeds.filter((each) => !folderIds.has(each.folder))) lines.push(feedOutline(feed, '    '));
  lines.push('  </body>', '</opml>', '');
  return lines.join('\n');
}

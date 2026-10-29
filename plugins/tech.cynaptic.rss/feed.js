/**
 * Reading feeds: RSS 2.0 (and 0.9x and 1.0, which are near enough), Atom (1.0, and 0.3) and JSON
 * Feed, into one shape:
 *
 *   { format: 'rss' | 'atom' | 'json', title, site, items: [{ id, title, link, date, summary }] }
 *
 * `title` and `summary` are plain text (text.js), `site` and each `link` an http or https URL or
 * null, `date` a time in milliseconds or null. XML is read with `parseXML` (xml.js says why it's
 * given). Tested in test/feed.test.mjs against the fixtures in test/fixtures/.
 */
import { parseDate } from './dates.js';
import { articleId } from './ids.js';
import { clip, collapseSpace, htmlToText } from './text.js';
import { NS, childElements, childText, findChild, findChildren, isElement, readXML } from './xml.js';

/** At most this many items are read from one feed: the first ones, which are the newest in nearly every feed. */
export const ITEM_LIMIT = 500;
/** Titles and summaries are kept to this many characters; a row shows one line of a summary. */
export const TITLE_LIMIT = 300;
export const SUMMARY_LIMIT = 240;
/** Links longer than this aren't kept. */
export const LINK_LIMIT = 2048;

/** What's wrong with a feed, in words for the user. */
export class FeedError extends Error {
  constructor(message) {
    super(message);
    this.name = 'FeedError';
  }
}

export const NOT_A_FEED = 'This isn’t a feed Brink can read.';

/** RSS elements have no namespace, or one of these. */
const RSS = [null, '', NS.rss1, NS.rss090, 'http://backend.userland.com/rss2', 'http://backend.userland.com/rss'];
const ATOM = [NS.atom, NS.atom03];
const DC = [NS.dc];
const CONTENT = [NS.content];

/**
 * `value` as an absolute http or https URL (resolved against `base`), or null. Links to articles
 * keep either, as the browser opens both; feeds are fetched over https (`httpsURL`).
 */
export function webURL(value, base) {
  if (typeof value !== 'string' || value.trim() === '') return null;
  try {
    const url = new URL(value.trim(), base ?? undefined);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.href.length > LINK_LIMIT ? null : url.href;
  } catch {
    return null;
  }
}

/** Whether a URL is plain http, which Brink doesn't fetch. */
export function isHTTP(url) {
  return /^http:/i.test(url);
}

/** The https address for a web URL: an http one with its scheme switched ("http://a/b" is "https://a/b"); others as they are. */
export function httpsURL(url) {
  return isHTTP(url) ? `https:${url.slice('http:'.length)}` : url;
}

/** A finished item: its ID, and its title and summary cut to size. An item with no title borrows its summary's start. */
function makeItem({ guid, link, title, dateText, summary }) {
  const plainTitle = clip(title, TITLE_LIMIT);
  return {
    id: articleId({ guid, link: link ?? '', title, dateText, summary }),
    title: plainTitle !== '' ? plainTitle : clip(summary, 80),
    link,
    date: parseDate(dateText),
    summary: clip(summary, SUMMARY_LIMIT),
  };
}

/** Items with the same ID as an earlier one left out. */
function uniqueItems(items) {
  const seen = new Set();
  return items.filter((item) => !seen.has(item.id) && seen.add(item.id));
}

// MARK: - RSS

function readRSS(root, url) {
  // RSS 2.0 keeps its items in <channel>; RSS 1.0 (RDF) puts them beside it.
  const channel = findChild(root, 'channel', RSS) ?? root;
  const site = webURL(childText(channel, 'link', RSS), url);
  const elements = [...findChildren(channel, 'item', RSS), ...(channel === root ? [] : findChildren(root, 'item', RSS))];
  const items = elements.slice(0, ITEM_LIMIT).map((item) => {
    const guidElement = findChild(item, 'guid', RSS);
    const guid = guidElement ? guidElement.textContent.trim() : '';
    const permalink = guidElement?.getAttribute('isPermaLink')?.trim().toLowerCase() !== 'false';
    const link = webURL(childText(item, 'link', RSS), url) ??
      (permalink ? webURL(guid, url) : null) ??
      atomLink(item, url) ??
      webURL(item.getAttribute('rdf:about'), url);
    const dateText = childText(item, 'pubDate', RSS) || childText(item, 'date', DC) ||
      childText(item, 'published', ATOM) || childText(item, 'updated', ATOM);
    const description = findChild(item, 'description', RSS);
    const content = findChild(item, 'encoded', CONTENT);
    const summary = htmlToText(description?.textContent ?? '') || htmlToText(content?.textContent ?? '');
    return makeItem({ guid, link, title: htmlToText(childText(item, 'title', RSS)), dateText, summary });
  });
  return { format: 'rss', title: htmlToText(childText(channel, 'title', RSS)), site, items: uniqueItems(items) };
}

// MARK: - Atom

/** An Atom text construct as plain text: `type="html"` is HTML; `text` and `xhtml` are taken as text. */
function atomText(element) {
  if (!element) return '';
  const type = (element.getAttribute('type') ?? 'text').toLowerCase();
  if (type.includes('html') && type !== 'xhtml') return htmlToText(element.textContent);
  if (element.getAttribute('mode') === 'escaped') return htmlToText(element.textContent);
  return collapseSpace(element.textContent);
}

/** An element's base URL: its `xml:base` resolved against its parent's. */
function baseOf(element, parentBase) {
  return webURL(element.getAttribute('xml:base'), parentBase) ?? parentBase;
}

/** The link an Atom element (or an RSS item with Atom links) points readers to: `rel="alternate"`, or no `rel`; HTML first. */
function atomLink(element, base) {
  const links = findChildren(element, 'link', ATOM).filter((link) => {
    const rel = (link.getAttribute('rel') ?? 'alternate').trim().toLowerCase();
    return rel === 'alternate' && link.getAttribute('href');
  });
  const html = links.find((link) => /html/i.test(link.getAttribute('type') ?? 'text/html')) ?? links[0];
  return html ? webURL(html.getAttribute('href'), baseOf(html, base)) : null;
}

function readAtom(root, url) {
  const base = baseOf(root, url);
  const items = findChildren(root, 'entry', ATOM).slice(0, ITEM_LIMIT).map((entry) => {
    const entryBase = baseOf(entry, base);
    const dateText = ['published', 'updated', 'issued', 'modified', 'created']
      .map((name) => childText(entry, name, ATOM))
      .find((text) => text !== '') ?? '';
    const summary = atomText(findChild(entry, 'summary', ATOM)) || atomText(findChild(entry, 'content', ATOM));
    return makeItem({
      guid: childText(entry, 'id', ATOM),
      link: atomLink(entry, entryBase),
      title: atomText(findChild(entry, 'title', ATOM)),
      dateText,
      summary,
    });
  });
  return { format: 'atom', title: atomText(findChild(root, 'title', ATOM)), site: atomLink(root, base), items: uniqueItems(items) };
}

// MARK: - JSON Feed

function readJSONFeed(text, url) {
  let feed;
  try {
    feed = JSON.parse(text);
  } catch {
    throw new FeedError(NOT_A_FEED);
  }
  const isFeed = feed !== null && typeof feed === 'object' && Array.isArray(feed.items) &&
    ((typeof feed.version === 'string' && feed.version.includes('jsonfeed.org')) || typeof feed.title === 'string');
  if (!isFeed) throw new FeedError(NOT_A_FEED);
  const string = (value) => (typeof value === 'string' ? value : '');
  const items = feed.items.slice(0, ITEM_LIMIT).filter((item) => item !== null && typeof item === 'object').map((item) => {
    const id = typeof item.id === 'number' ? String(item.id) : string(item.id);
    const summary = collapseSpace(string(item.summary)) || collapseSpace(string(item.content_text)) ||
      htmlToText(string(item.content_html));
    return makeItem({
      guid: id,
      link: webURL(string(item.url), url) ?? webURL(string(item.external_url), url),
      title: collapseSpace(string(item.title)),
      dateText: string(item.date_published) || string(item.date_modified),
      summary,
    });
  });
  return {
    format: 'json',
    title: collapseSpace(string(feed.title)),
    site: webURL(string(feed.home_page_url), url),
    items: uniqueItems(items),
  };
}

// MARK: - Any feed

/**
 * Reads a feed fetched from `url` (relative links are resolved against it). Throws a `FeedError`
 * if the text isn't a feed. A feed broken partway is read as far as it goes, if that's any whole
 * items.
 */
export function parseFeed(text, { url, parseXML }) {
  const start = text.replace(/^[\s﻿]+/, '').slice(0, 1);
  if (start === '{') return readJSONFeed(text, url);
  if (start !== '<') throw new FeedError(NOT_A_FEED);

  const { root, broken } = readXML(text, parseXML);
  if (!root) throw new FeedError(NOT_A_FEED);
  let feed = null;
  if (isElement(root, 'rss', RSS) || isElement(root, 'RDF', [NS.rdf])) feed = readRSS(root, url);
  else if (isElement(root, 'feed', ATOM)) feed = readAtom(root, url);
  else if (isElement(root, 'channel', RSS) && childElements(root).length > 0) feed = readRSS(root, url);
  if (!feed) throw new FeedError(NOT_A_FEED);
  if (!broken) return feed;
  // The last item read is where reading stopped, so it's likely cut short: it's left out until the feed is fixed.
  const items = feed.items.slice(0, -1);
  if (items.length === 0) throw new FeedError(NOT_A_FEED);
  return { ...feed, items };
}

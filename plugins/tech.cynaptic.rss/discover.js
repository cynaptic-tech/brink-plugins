/**
 * Adding a feed from what the user pastes: a feed's address, or a site's, whose page names its
 * feed in `<link rel="alternate">`. Brink fetches only over https, so an http address (typed, or
 * a page's link) is switched to https; if that doesn't work, the site doesn't offer its feed over
 * https, and the message says so. Tested in test/discover.test.mjs.
 */
import { decodeEntities } from './text.js';
import { FeedError, httpsURL, isHTTP, parseFeed, webURL } from './feed.js';
import { movedURL, noHTTPSMessage, request, statusMessage } from './fetching.js';

/** The `type`s of `<link rel="alternate">` that name feeds. Plain JSON comes last: WordPress names its API with it too. */
const FEED_TYPES = [
  'application/rss+xml', 'application/atom+xml', 'application/feed+json', 'application/rdf+xml', 'application/xml', 'text/xml',
];
const MAYBE_FEED_TYPES = ['application/json'];
/** How much of a page is searched for its feed links: they're in its `<head>`. */
const PAGE_SCAN_LIMIT = 512 * 1024;
/** How many of a page's feed links are tried before giving up. */
const CANDIDATE_LIMIT = 3;

/**
 * What the user typed, as a URL: `example.com` gets `https://`, and `feed:` URLs
 * (`feed://example.com/rss`, `feed:https://…`) lose their scheme. An http address stays one here;
 * `findFeed` fetches its https address. Throws a `FeedError` if it isn't a web address.
 */
export function normalizeInput(input) {
  let text = String(input ?? '').trim().replace(/^<(.*)>$/, '$1').replace(/^["'](.*)["']$/, '$1').trim();
  if (/^feed:\/\//i.test(text)) text = `https://${text.slice('feed://'.length)}`;
  else if (/^feed:/i.test(text)) text = text.slice('feed:'.length);
  if (!/^[a-z][a-z0-9+.-]*:/i.test(text)) text = `https://${text.replace(/^\/+/, '')}`;
  const url = webURL(text);
  if (!url || /\s/.test(text) || !new URL(url).hostname.includes('.')) {
    throw new FeedError('That isn’t a web address. Paste a feed’s address, or a site’s.');
  }
  return url;
}

/** The tags named `name` in some HTML, each as a Map of its attributes (names in lower case). */
function findTags(html, name) {
  const tags = [];
  const tag = new RegExp(`<${name}\\b((?:[^>"']|"[^"]*"|'[^']*')*)>`, 'gi');
  const attribute = /([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+)))?/g;
  for (const match of html.matchAll(tag)) {
    const attributes = new Map();
    for (const each of match[1].matchAll(attribute)) {
      attributes.set(each[1].toLowerCase(), decodeEntities(each[2] ?? each[3] ?? each[4] ?? ''));
    }
    tags.push(attributes);
  }
  return tags;
}

/**
 * The feeds a page links to with `<link rel="alternate" type="…">`, as `[{ url, title, type }]`,
 * resolved against the page's `<base>` or `pageURL`. Feeds of comments come after the others,
 * and plain JSON links (which may not be feeds) last.
 */
export function findFeedLinks(html, pageURL) {
  const head = html.slice(0, PAGE_SCAN_LIMIT).replace(/<!--[\s\S]*?-->/g, '');
  const baseHref = findTags(head, 'base').find((attributes) => attributes.has('href'))?.get('href');
  const base = webURL(baseHref, pageURL) ?? pageURL;
  const found = [];
  for (const attributes of findTags(head, 'link')) {
    const rel = (attributes.get('rel') ?? '').toLowerCase().split(/\s+/);
    const type = (attributes.get('type') ?? '').toLowerCase().split(';')[0].trim();
    if (!rel.includes('alternate') || rel.includes('stylesheet')) continue;
    if (!FEED_TYPES.includes(type) && !MAYBE_FEED_TYPES.includes(type)) continue;
    const url = webURL(attributes.get('href'), base);
    if (url && !found.some((feed) => feed.url === url)) found.push({ url, title: attributes.get('title') ?? '', type });
  }
  const rank = (feed) => (MAYBE_FEED_TYPES.includes(feed.type) ? 2 : /comment/i.test(`${feed.title} ${feed.url}`) ? 1 : 0);
  return found.map((feed, index) => ({ feed, index })).sort((a, b) => rank(a.feed) - rank(b.feed) || a.index - b.index)
    .map(({ feed }) => feed);
}

/** The feed in a response, or null if it isn't one. */
function readFeed(response, parseXML) {
  try {
    return parseFeed(response.text, { url: response.url, parseXML });
  } catch (error) {
    if (error instanceof FeedError) return null;
    throw error;
  }
}

/**
 * Fetches `url` for adding, at its https address; a status other than 200 is a `FeedError`. For
 * an http `url`, any failure is that the site doesn't offer the feed over https.
 */
async function fetchForAdding(fetch, url) {
  const address = httpsURL(url);
  let response;
  try {
    response = await request(fetch, address);
  } catch (error) {
    if (isHTTP(url) && error instanceof FeedError) throw new FeedError(noHTTPSMessage(address));
    throw error;
  }
  if (response.status !== 200) throw new FeedError(isHTTP(url) ? noHTTPSMessage(address) : statusMessage(response.status));
  return response;
}

/**
 * Finds the feed for what the user pasted: fetches it, and if it's a page rather than a feed,
 * the feeds it links to, in turn, until one reads. Resolves to `{ url, feed, response }`: `url`
 * is the address to subscribe to (https, where any permanent redirects led), `feed` what
 * parseFeed read, and `response` the feed's response (for its validators). Rejects with a
 * `FeedError` saying what went wrong.
 */
export async function findFeed(input, { fetch, parseXML }) {
  const url = normalizeInput(input);
  const page = await fetchForAdding(fetch, url);
  const direct = readFeed(page, parseXML);
  if (direct) return { url: movedURL(page.redirects) ?? httpsURL(url), feed: direct, response: page };

  const candidates = findFeedLinks(page.text, page.url).slice(0, CANDIDATE_LIMIT);
  if (candidates.length === 0) throw new FeedError(`No feed was found at ${new URL(page.url).hostname}.`);
  let problem = null;
  for (const candidate of candidates) {
    try {
      const response = await fetchForAdding(fetch, candidate.url);
      const feed = readFeed(response, parseXML);
      if (feed) return { url: movedURL(response.redirects) ?? httpsURL(candidate.url), feed, response };
    } catch (error) {
      if (!(error instanceof FeedError)) throw error;
      problem = error;
    }
  }
  throw problem ?? new FeedError('The page links to a feed Brink can’t read.');
}

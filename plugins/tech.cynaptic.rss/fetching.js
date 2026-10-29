/**
 * Fetching feeds with `brink.fetch`, given to these functions as `fetch` so tests can answer for
 * the network: the request (conditional, and asking for the bytes so a feed's own encoding
 * declaration can be honored), what each answer means, and the messages a feed's row shows.
 * Tested in test/fetching.test.mjs.
 *
 * Brink fetches only over https. A feed at an http address is fetched at its https one, and if
 * that doesn't work, the message says the site doesn't offer its feed over https.
 */
import { FeedError, httpsURL, isHTTP, parseFeed } from './feed.js';
import { afterFailure, afterGone, afterSuccess, retryAfterWait } from './schedule.js';

/** What a feed request accepts: feeds first, then XML and JSON, then a page (to find its feed). */
export const ACCEPT = 'application/rss+xml, application/atom+xml, application/feed+json, application/xml;q=0.9, ' +
  'text/xml;q=0.9, application/json;q=0.8, text/html;q=0.7, */*;q=0.5';

// MARK: - Bodies

/** Bytes from base64. */
function bytesFrom(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** The encoding a body's bytes declare: a byte order mark, an XML declaration's, or an HTML `<meta>`'s. */
function declaredEncoding(bytes) {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return 'utf-8';
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be';
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le';
  const start = new TextDecoder('windows-1252').decode(bytes.subarray(0, 1024));
  const xml = /^\s*<\?xml[^>]*\sencoding\s*=\s*["']([\w.:-]+)["']/i.exec(start);
  if (xml) return xml[1];
  const meta = /<meta[^>]+charset\s*=\s*["']?([\w.:-]+)/i.exec(start);
  return meta ? meta[1] : null;
}

/**
 * A body `brink.fetch` gave in base64, as text: in the charset its `Content-Type` names, else
 * the one the body declares, else UTF-8. JSON is always UTF-8.
 */
export function decodeBody(base64, contentType = '') {
  const bytes = bytesFrom(base64 ?? '');
  const named = /;\s*charset\s*=\s*"?([\w.:-]+)/i.exec(contentType)?.[1];
  const json = /json/i.test(contentType);
  const label = json ? 'utf-8' : named ?? declaredEncoding(bytes) ?? 'utf-8';
  let decoder;
  try {
    decoder = new TextDecoder(label);
  } catch {
    decoder = new TextDecoder('utf-8');
  }
  return decoder.decode(bytes);
}

// MARK: - Messages

/** A message for an HTTP status that isn't a success. */
export function statusMessage(status) {
  if (status === 401 || status === 403) return `The site refused access to the feed (${status}).`;
  if (status === 404) return 'The feed wasn’t found (404).';
  if (status === 410) return 'This feed is gone (410).';
  if (status === 429) return 'The site asked Brink to slow down (429).';
  if (status >= 500) return `The site had a problem (${status}).`;
  return `The site answered with an error (${status}).`;
}

/** The message for a feed at an http address whose https address doesn't work. */
export function noHTTPSMessage(url) {
  let site;
  try {
    site = new URL(url).hostname.replace(/^www\./, '');
  } catch {
    site = 'The site';
  }
  return `${site} doesn’t offer its feed over https, and Brink only reads feeds over https.`;
}

/** A message for a `brink.fetch` that failed, from its error's `code` (its `message` is for developers). */
export function failureMessage(error) {
  if (error instanceof FeedError) return error.message;
  switch (error?.code) {
    case 'timeout':
      return 'The site took too long to answer.';
    case 'too-large':
      return 'The feed is too large (over 5 MB).';
    case 'not-allowed':
      return 'Brink can’t fetch this address.';
    case 'invalid':
      return 'This isn’t a web address Brink can fetch.';
    default:
      return 'The site couldn’t be reached.';
  }
}

// MARK: - Requests

/**
 * Fetches `url`, asking for feeds, with any extra `headers` (`If-None-Match`, say). Resolves to
 * `brink.fetch`'s answer with the body as text (`text`); rejects with a `FeedError` if the
 * request fails.
 */
export async function request(fetch, url, headers = {}) {
  let response;
  try {
    response = await fetch(url, { headers: { Accept: ACCEPT, ...headers }, responseType: 'base64' });
  } catch (error) {
    throw new FeedError(failureMessage(error));
  }
  const text = response.status === 200 ? decodeBody(response.body, response.headers['content-type'] ?? '') : '';
  return { ...response, text };
}

/**
 * Where a feed has moved for good: the URL its permanent redirects (301 and 308) led to, from the
 * start of the chain; null if the first redirect wasn't permanent. A temporary redirect after
 * them stops there: the address it left from is the one to keep.
 */
export function movedURL(redirects) {
  let moved = null;
  for (const redirect of redirects ?? []) {
    if (redirect.status !== 301 && redirect.status !== 308) break;
    moved = redirect.url;
  }
  return moved;
}

// MARK: - Fetching a subscribed feed

/**
 * Fetches a subscribed feed, conditionally, and works out what happened. Never rejects; resolves
 * to `{ state, feed, url }`:
 *
 * - `state`: its new fetch state (schedule.js).
 * - `feed`: what parseFeed read, when there's something new (a 200); null otherwise.
 * - `url`: where the feed has moved for good, if it has and the new address answered; for a feed
 *   at an http address, its https address once that works; else null.
 *
 * A feed at an http address hasn't yet been fetched over https: whatever goes wrong with its
 * https address (410 included, as the http one may live on) is that the site doesn't offer it.
 */
export async function fetchFeed(subscription, previous, { fetch, parseXML, now, random = Math.random }) {
  const address = httpsURL(subscription.url);
  const switching = isHTTP(subscription.url);
  const headers = {};
  if (previous?.etag) headers['If-None-Match'] = previous.etag;
  if (previous?.modified) headers['If-Modified-Since'] = previous.modified;

  const failed = (message, time, retryAfter = null) => ({
    state: afterFailure(previous, { message: switching ? noHTTPSMessage(address) : message, retryAfter }, time, random),
    feed: null,
    url: null,
  });
  let response;
  try {
    response = await request(fetch, address, headers);
  } catch (error) {
    return failed(failureMessage(error), now());
  }
  const time = now();
  const { status } = response;
  const moved = movedURL(response.redirects) ?? (switching ? address : null);

  if (status === 410 && !switching) return { state: afterGone(previous, time), feed: null, url: null };
  if (status === 429 || status === 503) {
    return failed(statusMessage(status), time, retryAfterWait(response.headers['retry-after'], time));
  }
  if (status === 304) return { state: afterSuccess(previous, response, time, random), feed: null, url: moved };
  if (status !== 200) return failed(statusMessage(status), time);

  let feed;
  try {
    feed = parseFeed(response.text, { url: response.url, parseXML });
  } catch (error) {
    return failed(failureMessage(error), time);
  }
  return { state: afterSuccess(previous, response, time, random), feed, url: moved };
}

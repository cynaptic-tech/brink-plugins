/**
 * Tests for fetching feeds (fetching.js): decoding bodies, conditional requests, and what each
 * answer means for a feed, with a stand-in for brink.fetch.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeBody, failureMessage, fetchFeed, movedURL, noHTTPSMessage, statusMessage } from '../fetching.js';
import { afterSuccess, HOUR } from '../schedule.js';
import { fakeFetch, fixture } from './support/fakes.mjs';
import { parseXML } from './support/xml.mjs';

const now = () => Date.parse('2026-10-27T12:00:00Z');
const feed = { id: 'f1', url: 'https://garden.example.com/feed/' };
const rss = fixture('rss2.xml');

test('a body is decoded with the charset its Content-Type names', () => {
  const latin1 = Buffer.from('<a>café</a>', 'latin1').toString('base64');
  assert.equal(decodeBody(latin1, 'application/xml; charset=ISO-8859-1'), '<a>café</a>');
});

test('else with the encoding an XML declaration names', () => {
  const latin1 = Buffer.from('<?xml version="1.0" encoding="ISO-8859-1"?><a>café</a>', 'latin1').toString('base64');
  assert.equal(decodeBody(latin1, 'application/rss+xml'), '<?xml version="1.0" encoding="ISO-8859-1"?><a>café</a>');
});

test('else with a byte order mark or an HTML meta charset, else UTF-8', () => {
  const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('<a>é</a>', 'utf16le')]).toString('base64');
  assert.equal(decodeBody(utf16, ''), '<a>é</a>');
  // 0x93 is “ in Windows-1252.
  const page = Buffer.concat([Buffer.from('<html><head><meta charset="windows-1252"></head>'), Buffer.from([0x93])]);
  assert.equal(decodeBody(page.toString('base64'), 'text/html'), '<html><head><meta charset="windows-1252"></head>“');
  assert.equal(decodeBody(Buffer.from('<a>é</a>').toString('base64'), ''), '<a>é</a>');
});

test('JSON is UTF-8, and an unknown charset falls back to UTF-8', () => {
  const json = Buffer.from('{"title":"é"}').toString('base64');
  assert.equal(decodeBody(json, 'application/feed+json; charset=iso-8859-1'), '{"title":"é"}');
  assert.equal(decodeBody(json, 'text/plain; charset=nonsense'), '{"title":"é"}');
});

test('a feed has moved for good only through permanent redirects from the start', () => {
  assert.equal(movedURL([]), null);
  assert.equal(movedURL([{ status: 301, url: 'https://b/' }]), 'https://b/');
  assert.equal(movedURL([{ status: 301, url: 'https://b/' }, { status: 308, url: 'https://c/' }]), 'https://c/');
  assert.equal(movedURL([{ status: 301, url: 'https://b/' }, { status: 302, url: 'https://c/' }]), 'https://b/');
  assert.equal(movedURL([{ status: 302, url: 'https://b/' }, { status: 301, url: 'https://c/' }]), null);
  assert.equal(movedURL(undefined), null);
});

test('messages for statuses and failures', () => {
  assert.match(statusMessage(404), /wasn’t found \(404\)/);
  assert.match(statusMessage(403), /refused/);
  assert.match(statusMessage(502), /problem \(502\)/);
  assert.match(statusMessage(418), /error \(418\)/);
  assert.match(failureMessage({ code: 'timeout' }), /too long/);
  assert.match(failureMessage({ code: 'too-large' }), /5 MB/);
  assert.match(failureMessage({ code: 'network' }), /couldn’t be reached/);
  assert.match(failureMessage({ code: 'not-allowed' }), /can’t fetch/);
});

test('a 200: the feed, its validators, the next fetch after the interval or the server\'s wait', async () => {
  const headers = { etag: '"a"', 'cache-control': 'max-age=3600', 'content-type': 'application/rss+xml; charset=UTF-8' };
  const fetch = fakeFetch({ [feed.url]: { body: rss, headers } });
  const result = await fetchFeed(feed, null, { fetch, parseXML, now, random: () => 0 });
  assert.equal(result.feed.items.length, 3);
  assert.equal(result.url, null);
  assert.equal(result.state.etag, '"a"');
  assert.equal(result.state.wait, HOUR);
  assert.equal(result.state.failures, 0);
  assert.deepEqual(fetch.requests[0].options.headers.Accept.split(',')[0], 'application/rss+xml');
  assert.equal(fetch.requests[0].options.responseType, 'base64');
  assert.equal(fetch.requests[0].options.headers['If-None-Match'], undefined);
});

test('conditional requests, and a 304 keeps the validators', async () => {
  const previous = afterSuccess(null, { status: 200, headers: { etag: '"a"', 'last-modified': 'Mon, 26 Oct 2026 10:00:00 GMT' } }, now());
  const fetch = fakeFetch({ [feed.url]: { status: 304 } });
  const result = await fetchFeed(feed, previous, { fetch, parseXML, now });
  assert.deepEqual(fetch.requests[0].options.headers['If-None-Match'], '"a"');
  assert.deepEqual(fetch.requests[0].options.headers['If-Modified-Since'], 'Mon, 26 Oct 2026 10:00:00 GMT');
  assert.equal(result.feed, null);
  assert.equal(result.state.etag, '"a"');
  assert.equal(result.state.failures, 0);
});

test('a 301 or 308 moves the feed; a 302 doesn\'t', async () => {
  const to = (status, url) => ({ body: rss, url, redirects: [{ status, url }] });
  const moved = fakeFetch({ [feed.url]: to(301, 'https://new.example.com/feed') });
  assert.equal((await fetchFeed(feed, null, { fetch: moved, parseXML, now })).url, 'https://new.example.com/feed');
  const temporary = fakeFetch({ [feed.url]: to(302, 'https://cdn.example.com/feed') });
  assert.equal((await fetchFeed(feed, null, { fetch: temporary, parseXML, now })).url, null);
});

test('a permanent redirect to an error doesn\'t move the feed', async () => {
  const redirects = [{ status: 301, url: 'https://new.example.com/feed' }];
  const fetch = fakeFetch({ [feed.url]: { status: 404, url: 'https://new.example.com/feed', redirects } });
  const result = await fetchFeed(feed, null, { fetch, parseXML, now });
  assert.equal(result.url, null);
  assert.equal(result.state.failures, 1);
  assert.match(result.state.error, /404/);
});

test('410 Gone marks the feed', async () => {
  const result = await fetchFeed(feed, null, { fetch: fakeFetch({ [feed.url]: { status: 410 } }), parseXML, now });
  assert.equal(result.state.gone, true);
  assert.equal(result.feed, null);
});

test('429 and 503 wait out Retry-After', async () => {
  const fetch = fakeFetch({ [feed.url]: { status: 429, headers: { 'retry-after': '7200' } } });
  const result = await fetchFeed(feed, null, { fetch, parseXML, now });
  assert.equal(result.state.retryUntil, now() + 2 * HOUR);
  assert.equal(result.state.failures, 1);
  assert.match(result.state.error, /slow down/);
  const unavailable = await fetchFeed(feed, null, { fetch: fakeFetch({ [feed.url]: { status: 503 } }), parseXML, now });
  assert.equal(unavailable.state.retryUntil, null);
  assert.equal(unavailable.state.failures, 1);
});

test('a feed at an http address is fetched at its https one, and moves there once that works', async () => {
  const old = { id: 'f2', url: 'http://garden.example.com/feed/' };
  const fetch = fakeFetch({ [feed.url]: { body: rss } });
  const result = await fetchFeed(old, null, { fetch, parseXML, now });
  assert.deepEqual(fetch.requests.map((request) => request.url), [feed.url]);
  assert.equal(result.feed.items.length, 3);
  assert.equal(result.url, feed.url);
  // A 304 works too, and a permanent redirect from the https address wins.
  assert.equal((await fetchFeed(old, null, { fetch: fakeFetch({ [feed.url]: { status: 304 } }), parseXML, now })).url, feed.url);
  const moved = fakeFetch({ [feed.url]: { body: rss, url: 'https://new.example.com/feed', redirects: [{ status: 301, url: 'https://new.example.com/feed' }] } });
  assert.equal((await fetchFeed(old, null, { fetch: moved, parseXML, now })).url, 'https://new.example.com/feed');
});

test('a feed at an http address whose https one doesn\'t work: the site doesn\'t offer it over https', async () => {
  const old = { id: 'f2', url: 'http://www.garden.example.com/feed/' };
  const plain = 'garden.example.com doesn’t offer its feed over https, and Brink only reads feeds over https.';
  assert.equal(noHTTPSMessage('https://www.garden.example.com/feed/'), plain);
  const address = 'https://www.garden.example.com/feed/';
  const toHTTP = Object.assign(new Error('redirected to http'), { code: 'not-allowed' });
  for (const answer of [toHTTP, { status: 404 }, { status: 503 }, { body: '<!DOCTYPE html><html></html>' }, undefined]) {
    const result = await fetchFeed(old, null, { fetch: fakeFetch(answer ? { [address]: answer } : {}), parseXML, now });
    assert.equal(result.state.error, plain);
    assert.equal(result.state.failures, 1);
    assert.equal(result.url, null);
  }
  // 410 on the https address says nothing of the http one: the feed isn't marked gone.
  const gone = await fetchFeed(old, null, { fetch: fakeFetch({ [address]: { status: 410 } }), parseXML, now });
  assert.equal(gone.state.gone, false);
  assert.equal(gone.state.error, plain);
});

test('a network failure, and a page that isn\'t a feed, are failures with messages', async () => {
  const offline = await fetchFeed(feed, null, { fetch: fakeFetch({}), parseXML, now });
  assert.equal(offline.state.error, 'The site couldn’t be reached.');
  const timeout = Object.assign(new Error('took too long'), { code: 'timeout' });
  const slow = await fetchFeed(feed, null, { fetch: fakeFetch({ [feed.url]: timeout }), parseXML, now });
  assert.equal(slow.state.error, 'The site took too long to answer.');
  const page = await fetchFeed(feed, null, { fetch: fakeFetch({ [feed.url]: { body: '<!DOCTYPE html><html></html>' } }), parseXML, now });
  assert.equal(page.state.error, 'This isn’t a feed Brink can read.');
});

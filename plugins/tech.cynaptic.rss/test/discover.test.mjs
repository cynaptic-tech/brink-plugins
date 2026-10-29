/**
 * Tests for adding a feed from a pasted address (discover.js): normalizing it, finding a page's
 * feed links, and following them.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findFeed, findFeedLinks, normalizeInput } from '../discover.js';
import { FeedError } from '../feed.js';
import { fakeFetch, fixture } from './support/fakes.mjs';
import { parseXML } from './support/xml.mjs';

test('what the user pastes becomes a URL', () => {
  assert.equal(normalizeInput('example.com'), 'https://example.com/');
  assert.equal(normalizeInput('  https://example.com/feed.xml  '), 'https://example.com/feed.xml');
  assert.equal(normalizeInput('http://example.com/rss'), 'http://example.com/rss');
  assert.equal(normalizeInput('feed://example.com/rss'), 'https://example.com/rss');
  assert.equal(normalizeInput('feed:https://example.com/rss'), 'https://example.com/rss');
  assert.equal(normalizeInput('<https://example.com/a>'), 'https://example.com/a');
  assert.equal(normalizeInput('"example.com/blog"'), 'https://example.com/blog');
});

test('what isn\'t a web address is refused', () => {
  for (const input of ['', '   ', 'not a url', 'mailto:a@example.com', 'javascript:alert(1)', 'ftp://example.com/', 'localhost']) {
    assert.throws(() => normalizeInput(input), FeedError, input);
  }
});

test('a page\'s feed links: the feed first, comments after, plain JSON last', () => {
  const links = findFeedLinks(fixture('page.html'), 'https://garden.example.com/blog/');
  assert.deepEqual(links.map((link) => [link.url, link.type]), [
    ['https://garden.example.com/feed/', 'application/rss+xml'],
    ['https://garden.example.com/atom.xml?format=full&tag=all', 'application/atom+xml'],
    ['https://garden.example.com/comments/feed/', 'application/rss+xml'],
    ['https://garden.example.com/wp-json/wp/v2/pages/2', 'application/json'],
  ]);
  assert.equal(links[0].title, 'The Example Garden » Feed');
});

test('a page without feed links has none', () => {
  assert.deepEqual(findFeedLinks('<html><head><link rel="stylesheet" href="a.css"></head></html>', 'https://example.com/'), []);
  assert.deepEqual(findFeedLinks('', 'https://example.com/'), []);
});

test('a feed\'s address finds the feed itself', async () => {
  const fetch = fakeFetch({ 'https://garden.example.com/feed/': { body: fixture('rss2.xml') } });
  const found = await findFeed('garden.example.com/feed/', { fetch, parseXML });
  assert.equal(found.url, 'https://garden.example.com/feed/');
  assert.equal(found.feed.title, 'The Example Garden');
  assert.equal(fetch.requests.length, 1);
});

test('a site\'s address finds the feed its page links to', async () => {
  const fetch = fakeFetch({
    'https://garden.example.com/': { body: fixture('page.html'), headers: { 'content-type': 'text/html; charset=UTF-8' } },
    'https://garden.example.com/feed/': { body: fixture('rss2.xml') },
  });
  const found = await findFeed('https://garden.example.com', { fetch, parseXML });
  assert.equal(found.url, 'https://garden.example.com/feed/');
  assert.equal(found.feed.items.length, 3);
});

test('a link that doesn\'t lead to a feed is passed over for the next', async () => {
  const fetch = fakeFetch({
    'https://garden.example.com/': { body: fixture('page.html') },
    'https://garden.example.com/feed/': { status: 404 },
    'https://garden.example.com/atom.xml?format=full&tag=all': { body: fixture('atom.xml') },
  });
  const found = await findFeed('garden.example.com', { fetch, parseXML });
  assert.equal(found.url, 'https://garden.example.com/atom.xml?format=full&tag=all');
  assert.equal(found.feed.format, 'atom');
});

test('the address to subscribe to is where permanent redirects lead', async () => {
  const fetch = fakeFetch({
    'https://garden.example.com/feed': {
      body: fixture('rss2.xml'),
      url: 'https://garden.example.com/feed/',
      redirects: [{ status: 301, url: 'https://garden.example.com/feed' }, { status: 301, url: 'https://garden.example.com/feed/' }],
    },
    'https://kitchen.example.com/': { body: '<link rel="alternate" type="application/feed+json" href="/feed.json">' },
    'https://kitchen.example.com/feed.json': {
      body: fixture('feed.json'), url: 'https://cdn.example.com/feed.json', redirects: [{ status: 302, url: 'https://cdn.example.com/feed.json' }],
    },
  });
  assert.equal((await findFeed('http://garden.example.com/feed', { fetch, parseXML })).url, 'https://garden.example.com/feed/');
  assert.equal((await findFeed('kitchen.example.com', { fetch, parseXML })).url, 'https://kitchen.example.com/feed.json');
});

test('an http address is fetched, and subscribed to, at its https address', async () => {
  const fetch = fakeFetch({
    'https://garden.example.com/feed/': { body: fixture('rss2.xml') },
    'https://kitchen.example.com/': { body: '<link rel="alternate" type="application/feed+json" href="http://kitchen.example.com/feed.json">' },
    'https://kitchen.example.com/feed.json': { body: fixture('feed.json') },
  });
  assert.equal((await findFeed('http://garden.example.com/feed/', { fetch, parseXML })).url, 'https://garden.example.com/feed/');
  // A page's link to a feed over http too.
  assert.equal((await findFeed('http://kitchen.example.com', { fetch, parseXML })).url, 'https://kitchen.example.com/feed.json');
  assert.ok(fetch.requests.every((request) => request.url.startsWith('https:')));
});

test('when the https address doesn\'t work, the site doesn\'t offer its feed over https', async () => {
  const plain = 'radio.example.com doesn’t offer its feed over https, and Brink only reads feeds over https.';
  const toHTTP = Object.assign(new Error('redirected to http'), { code: 'not-allowed' });
  const fetch = fakeFetch({
    'https://www.radio.example.com/rss': toHTTP,
    'https://radio.example.com/rss': { status: 404 },
    'https://garden.example.com/': { body: '<link rel="alternate" type="application/rss+xml" href="http://radio.example.com/rss">' },
  });
  await assert.rejects(findFeed('http://www.radio.example.com/rss', { fetch, parseXML }), { name: 'FeedError', message: plain });
  await assert.rejects(findFeed('http://radio.example.com/rss', { fetch, parseXML }), { name: 'FeedError', message: plain });
  await assert.rejects(findFeed('http://radio.example.com/nothing-here', { fetch, parseXML }), { name: 'FeedError', message: plain });
  await assert.rejects(findFeed('garden.example.com', { fetch, parseXML }), { name: 'FeedError', message: plain });
  // An https address that fails says why, as before.
  await assert.rejects(findFeed('https://radio.example.com/rss', { fetch, parseXML }), { name: 'FeedError', message: /404/ });
});

test('what goes wrong is a FeedError saying so', async () => {
  const fetch = fakeFetch({
    'https://plain.example.com/': { body: '<html><head><title>No feeds</title></head></html>' },
    'https://missing.example.com/': { status: 404 },
    'https://broken.example.com/': { body: '<link rel="alternate" type="application/rss+xml" href="/rss">' },
    'https://broken.example.com/rss': { body: 'not a feed at all' },
  });
  await assert.rejects(findFeed('plain.example.com', { fetch, parseXML }), {
    name: 'FeedError', message: 'No feed was found at plain.example.com.',
  });
  await assert.rejects(findFeed('missing.example.com', { fetch, parseXML }), { name: 'FeedError', message: /404/ });
  await assert.rejects(findFeed('offline.example.com', { fetch, parseXML }), { name: 'FeedError', message: /couldn’t be reached/ });
  await assert.rejects(findFeed('broken.example.com', { fetch, parseXML }), { name: 'FeedError', message: /can’t read/ });
});

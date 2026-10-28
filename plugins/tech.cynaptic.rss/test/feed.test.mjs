/**
 * Tests for reading feeds (feed.js): RSS 2.0, RSS 1.0, Atom and JSON Feed, from the fixtures in
 * fixtures/ (made up, in the shape real feeds have), and what goes wrong with them.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FeedError, parseFeed, webURL } from '../feed.js';
import { fixture } from './support/fakes.mjs';
import { parseXML } from './support/xml.mjs';

const read = (text, url = 'https://example.com/feed') => parseFeed(text, { url, parseXML });
const at = (iso) => Date.parse(iso);

test('RSS 2.0, as WordPress writes it', () => {
  const feed = read(fixture('rss2.xml'), 'https://garden.example.com/feed/');
  assert.equal(feed.format, 'rss');
  assert.equal(feed.title, 'The Example Garden');
  assert.equal(feed.site, 'https://garden.example.com/');
  assert.equal(feed.items.length, 3);

  const [first, second, third] = feed.items;
  assert.deepEqual(first, {
    id: 'https://garden.example.com/?p=412',
    title: 'Tomatoes & the first frost',
    link: 'https://garden.example.com/2026/10/26/tomatoes-first-frost/',
    date: at('2026-10-26T18:30:12Z'),
    summary: first.summary,
  });
  // The description, not the full content, as plain text, cut to size.
  assert.match(first.summary, /^The forecast said frost by Thursday, so we picked .* forty green tomatoes… The post/);
  assert.ok(first.summary.length <= 240);
  assert.ok(!/[<>]/.test(first.summary));

  assert.equal(second.date, at('2026-10-20T11:05:00Z'));
  assert.equal(second.summary, 'Cloves go in pointy end up, about two inches deep. […]');

  // Escaped HTML in a title is text; a relative link is resolved; no guid means the link is the ID.
  assert.equal(third.title, 'Seed catalogs are here');
  assert.equal(third.link, 'https://garden.example.com/2026/10/12/seed-catalogs/');
  assert.equal(third.id, third.link);
});

test('RSS 1.0 (RDF), with its items beside the channel', () => {
  const feed = read(fixture('rdf.xml'));
  assert.equal(feed.format, 'rss');
  assert.equal(feed.title, 'Example Campus News');
  assert.equal(feed.site, 'https://news.example.edu/');
  assert.deepEqual(feed.items.map((item) => [item.title, item.link, item.date]), [
    ['Library opens late for exams', 'https://news.example.edu/story/1', at('2026-10-26T18:00:00Z')],
    ['New bike racks', 'https://news.example.edu/story/2', at('2026-10-24T00:00:00Z')],
  ]);
});

test('Atom, with xml:base and every kind of text', () => {
  const feed = read(fixture('atom.xml'), 'https://notes.example.org/atom.xml');
  assert.equal(feed.format, 'atom');
  assert.equal(feed.title, 'Example Notes');
  assert.equal(feed.site, 'https://notes.example.org/');

  const [first, second, third] = feed.items;
  assert.equal(first.id, 'tag:notes.example.org,2026-10-27:/posts/up-the-hill');
  // type="html" is HTML: one level of escaping is markup, the next is text.
  assert.equal(first.title, 'Up the hill & down again');
  assert.equal(first.link, 'https://notes.example.org/posts/up-the-hill/');
  assert.equal(first.date, at('2026-10-27T08:15:00Z'), 'published, before updated');
  assert.equal(first.summary, 'A short walk with a long view.');

  // type="text" (the default) is text, even when it looks like markup.
  assert.equal(second.title, 'Maps <and> compasses');
  assert.equal(second.link, 'https://notes.example.org/archive/maps/', 'the entry\'s own xml:base');
  assert.equal(second.date, at('2026-10-21T18:00:00Z'));
  assert.equal(second.summary, 'Paper maps never run out of battery.', 'xhtml content');

  assert.equal(third.title, 'A title across lines');
  assert.equal(third.link, 'https://elsewhere.example.net/walk', 'the alternate link, not the enclosure');
  assert.equal(third.summary, '');
});

test('JSON Feed', () => {
  const feed = read(fixture('feed.json'), 'https://kitchen.example.com/feed.json');
  assert.equal(feed.format, 'json');
  assert.equal(feed.title, 'Example Kitchen');
  assert.equal(feed.site, 'https://kitchen.example.com/');
  assert.deepEqual(feed.items.map((item) => [item.id, item.title, item.link, item.date, item.summary]), [
    ['https://kitchen.example.com/2026/10/soup', 'A soup for cold evenings', 'https://kitchen.example.com/2026/10/soup',
      at('2026-10-25T22:00:00Z'), 'Leeks, potatoes & a lot of pepper.'],
    ['1042', 'No title here, just a note that the bread came out well today.', 'https://kitchen.example.com/2026/10/bread',
      at('2026-10-23T08:30:00Z'), 'No title here, just a note that the bread came out well today.'],
    ['short-3', 'Someone else\'s pie', 'https://other.example.net/recipe', at('2026-10-20T12:00:00Z'), 'A link to a pie worth making.'],
  ]);
});

test('a malformed feed is repaired: blank lines first, bare &, HTML entities, a control character, an undeclared prefix', () => {
  const feed = read(fixture('malformed.xml'), 'http://radio.example.com/rss');
  assert.equal(feed.title, 'Example Radio & Friends');
  assert.deepEqual(feed.items.map((item) => item.title), ['Tonight: Jazz & Blues', 'Fund drive © 2026']);
  const [first] = feed.items;
  assert.equal(first.id, 'radio-2026-10-26');
  assert.equal(first.link, 'http://radio.example.com/shows/jazz?day=mon&hour=21');
  assert.equal(first.date, at('2026-10-27T05:00:00Z'));
  assert.equal(first.summary, 'Two hours of records — requests welcome. Smart quotes pasted from a word processor: done.');
});

test('a feed broken partway is read as far as it goes, without the item it stopped in', () => {
  const feed = read(fixture('truncated.xml'));
  assert.equal(feed.title, 'Example Status');
  assert.deepEqual(feed.items.map((item) => item.link), [
    'https://status.example.com/incidents/41',
    'https://status.example.com/incidents/40',
  ]);
});

test('a guid that isn\'t a permalink isn\'t a link; a permalink guid is', () => {
  const rss = (guid) => `<rss><channel><title>T</title><item><title>A</title>${guid}</item></channel></rss>`;
  assert.equal(read(rss('<guid isPermaLink="false">https://example.com/?p=1</guid>')).items[0].link, null);
  assert.equal(read(rss('<guid>https://example.com/post</guid>')).items[0].link, 'https://example.com/post');
  assert.equal(read(rss('<guid>not-a-url</guid>')).items[0].link, 'https://example.com/not-a-url');
});

test('only http and https links are kept', () => {
  const rss = '<rss><channel><title>T</title><link>javascript:alert(1)</link>' +
    '<item><title>A</title><link>javascript:alert(1)</link></item>' +
    '<item><title>B</title><link>data:text/html,hi</link></item></channel></rss>';
  const feed = read(rss);
  assert.equal(feed.site, null);
  assert.deepEqual(feed.items.map((item) => item.link), [null, null]);
});

test('atom:link in an RSS channel isn\'t taken for the site', () => {
  const rss = '<rss xmlns:atom="http://www.w3.org/2005/Atom"><channel><title>T</title>' +
    '<atom:link href="https://example.com/feed" rel="self"/><link>https://example.com/</link></channel></rss>';
  assert.equal(read(rss).site, 'https://example.com/');
});

test('items with the same ID are kept once', () => {
  const rss = '<rss><channel><title>T</title>' +
    '<item><guid>1</guid><title>First</title></item><item><guid>1</guid><title>Again</title></item></channel></rss>';
  assert.deepEqual(read(rss).items.map((item) => item.title), ['First']);
});

test('an item with no title borrows the start of its summary', () => {
  const rss = '<rss><channel><title>T</title><item><description>Just a short note about nothing in particular, ' +
    'which goes on for quite a while longer than a title would.</description></item></channel></rss>';
  const [item] = read(rss).items;
  assert.ok(item.title.startsWith('Just a short note'));
  assert.ok(item.title.length <= 80);
});

test('what isn\'t a feed is a FeedError', () => {
  for (const text of [
    '',
    'just text',
    '<!DOCTYPE html><html><head><title>A page</title></head><body></body></html>',
    '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"/>',
    '{"not": "a feed"}',
    '{ broken json',
    '<rss><channel><title>T</title><item><title>cut off',
  ]) {
    assert.throws(() => read(text), FeedError, JSON.stringify(text));
  }
});

test('web URLs: http and https, resolved, not too long', () => {
  assert.equal(webURL('/a', 'https://example.com/b/c'), 'https://example.com/a');
  assert.equal(webURL('  https://example.com  '), 'https://example.com/');
  assert.equal(webURL('mailto:someone@example.com'), null);
  assert.equal(webURL(''), null);
  assert.equal(webURL(null), null);
  assert.equal(webURL(`https://example.com/${'x'.repeat(3000)}`), null);
});

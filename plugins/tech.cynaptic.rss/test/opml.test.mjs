/**
 * Tests for OPML import and export (opml.js), and that one reads back what the other writes.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FeedError } from '../feed.js';
import { parseOPML, writeOPML } from '../opml.js';
import { addFeed, addFolder, emptySubscriptions, importFeeds } from '../subscriptions.js';
import { fixture } from './support/fakes.mjs';
import { parseXML } from './support/xml.mjs';

test('an OPML file\'s feeds, with their folders', () => {
  assert.deepEqual(parseOPML(fixture('subscriptions.opml'), { parseXML }), [
    { url: 'https://kitchen.example.com/feed.json', title: 'Example Kitchen', site: 'https://kitchen.example.com/', folder: 'Food & Drink' },
    { url: 'https://garden.example.com/feed/', title: 'The Example Garden', site: 'https://garden.example.com/', folder: 'Food & Drink' },
    { url: 'https://notes.example.org/atom.xml', title: 'Example Notes', site: null, folder: 'Walking' },
    { url: 'https://news.example.edu/rss', title: 'Example Campus News', site: null, folder: null },
  ]);
});

test('an OPML file with mistakes is repaired like a feed', () => {
  const text = '<opml><body><outline text="Tom & Jerry" xmlUrl="https://example.com/rss?a=1&b=2"/></body></opml>';
  assert.deepEqual(parseOPML(text, { parseXML }), [{ url: 'https://example.com/rss?a=1&b=2', title: 'Tom & Jerry', site: null, folder: null }]);
});

test('what isn\'t OPML is a FeedError', () => {
  for (const text of ['', 'text', '<rss><channel/></rss>', '<opml><head/></opml>']) {
    assert.throws(() => parseOPML(text, { parseXML }), FeedError, text);
  }
});

test('export writes folders around their feeds, then the rest, escaped', () => {
  let list = addFolder(emptySubscriptions(), 'f1', 'News & <Views>');
  list = addFolder(list, 'f2', 'Empty');
  list = addFeed(list, { url: 'https://example.com/a?x=1&y="2"', title: 'A "quoted" feed', site: 'https://example.com/', folder: 'f1' });
  list = addFeed(list, { url: 'https://example.org/b', title: '', folder: null });
  const opml = writeOPML(list, { date: new Date(Date.UTC(2026, 9, 27, 12)) });
  assert.equal(opml, [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<opml version="2.0">',
    '  <head>',
    '    <title>RSS Feeds from Brink</title>',
    '    <dateCreated>Tue, 27 Oct 2026 12:00:00 GMT</dateCreated>',
    '  </head>',
    '  <body>',
    '    <outline text="News &amp; &lt;Views&gt;" title="News &amp; &lt;Views&gt;">',
    '      <outline type="rss" text="A &quot;quoted&quot; feed" title="A &quot;quoted&quot; feed" ' +
      'xmlUrl="https://example.com/a?x=1&amp;y=&quot;2&quot;" htmlUrl="https://example.com/"/>',
    '    </outline>',
    '    <outline text="Empty" title="Empty"/>',
    '    <outline type="rss" text="example.org" title="example.org" xmlUrl="https://example.org/b"/>',
    '  </body>',
    '</opml>',
    '',
  ].join('\n'));
});

test('an exported file imports back to the same subscriptions', () => {
  let list = addFolder(emptySubscriptions(), 'f1', 'Food & Drink');
  list = addFeed(list, {
    url: 'https://kitchen.example.com/feed.json', title: 'Example Kitchen', site: 'https://kitchen.example.com/', folder: 'f1',
  });
  list = addFeed(list, { url: 'https://news.example.edu/rss', title: 'Campus\nNews', folder: null });
  const entries = parseOPML(writeOPML(list), { parseXML });
  let ids = 0;
  const { list: imported, added } = importFeeds(emptySubscriptions(), entries, () => `folder-${++ids}`);
  assert.equal(added, 2);
  assert.deepEqual(imported.folders.map((folder) => folder.name), ['Food & Drink']);
  assert.deepEqual(imported.feeds.map(({ url, title, site }) => ({ url, title, site })), [
    { url: 'https://kitchen.example.com/feed.json', title: 'Example Kitchen', site: 'https://kitchen.example.com/' },
    { url: 'https://news.example.edu/rss', title: 'Campus News', site: null },
  ]);
  assert.equal(imported.feeds[0].folder, 'folder-1');
  assert.deepEqual(imported.feeds.map((feed) => feed.id), list.feeds.map((feed) => feed.id), 'the same IDs, from the same URLs');
});

/**
 * Tests for reading and writing a browser's bookmarks file (bookmarks-file.js), with files
 * shaped like Chrome's, Firefox's and Safari's exports and some older tools' quirks (fixtures/).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { isBookmarksFile, parseBookmarksFile, writeBookmarksFile } from '../bookmarks-file.js';

const fixture = (name) => readFileSync(new URL(`fixtures/${name}`, import.meta.url), 'utf8');

/** A parse's nodes as nested [title, url or children] pairs, to compare shapes briefly. */
function shape(nodes) {
  return nodes.map((node) => (node.children ? [node.title, shape(node.children)] : [node.title, node.url]));
}

test('Chrome\'s export: the bar as a folder, then other bookmarks at the top', () => {
  const parsed = parseBookmarksFile(fixture('chrome.html'));
  assert.equal(parsed.title, 'Bookmarks');
  assert.deepEqual(shape(parsed.children), [
    ['Bookmarks bar', [
      ['Featured – Apple Developer Documentation', 'https://developer.apple.com/documentation/'],
      ['Reading', [
        ['Tom & Jerry\'s "Guide" <2024>', 'https://www.example.com/articles?id=42&ref=bar'],
        ['书签 - 维基百科', 'https://zh.wikipedia.org/wiki/%E4%B9%A6%E7%AD%BE'],
      ]],
    ]],
    ['Hacker News', 'https://news.ycombinator.com/'],
    ['Team stand-up', 'zoommtg://zoom.us/join?confno=1234567890'],
    ['Mobile bookmarks', []],
  ]);
  assert.equal(parsed.bookmarks, 5);
  assert.equal(parsed.folders, 3);
  assert.equal(parsed.skipped, 1); // the javascript: bookmarklet
  assert.equal(parsed.children[0].added, 1698765432000);
  assert.equal(parsed.children[1].added, 1698765800000);
});

test('Firefox\'s export: separators, descriptions and place: queries are passed over', () => {
  const parsed = parseBookmarksFile(fixture('firefox.html'));
  assert.equal(parsed.title, 'Bookmarks Menu');
  assert.deepEqual(shape(parsed.children), [
    ['Mozilla Firefox', [
      ['Get Help', 'https://support.mozilla.org/products/firefox'],
      ['About Us', 'https://www.mozilla.org/about/'],
    ]],
    ['Bookmarks Toolbar', [
      ['Getting Started', 'https://www.mozilla.org/firefox/central/'],
      ['Projects', [
        ['Brink', [['Brink ideas', 'obsidian://open?vault=Notes&file=Brink%20ideas']]],
      ]],
    ]],
    ['Other Bookmarks', [['Wikipedia', 'https://www.wikipedia.org/']]],
  ]);
  assert.equal(parsed.skipped, 3); // two place: queries and a file: address
  assert.equal(parsed.bookmarks, 5);
  assert.equal(parsed.folders, 5);
});

test('Safari\'s export: no list around the top, folded folders, the Reading List', () => {
  const parsed = parseBookmarksFile(fixture('safari.html'));
  assert.deepEqual(shape(parsed.children), [
    ['Favorites', [
      ['Apple', 'https://www.apple.com/'],
      ['iCloud', 'https://www.icloud.com/'],
      ['News', [
        ['BBC News', 'https://www.bbc.co.uk/news'],
        ['Le Monde.fr - Actualités et Infos en France et dans le monde', 'https://www.lemonde.fr/'],
      ]],
    ]],
    ['Bookmarks Menu', []],
    ['Reading List', [['A long read', 'https://example.org/long-read']]],
    ['Write to Hello', 'mailto:hello@example.com'],
  ]);
  assert.equal(parsed.children[0].added, null);
  assert.equal(parsed.skipped, 0);
});

test('older and hand-made files: lower case, unquoted, unclosed, odd dates', () => {
  const parsed = parseBookmarksFile(fixture('quirks.html'));
  assert.equal(parsed.title, 'My links');
  assert.deepEqual(shape(parsed.children), [
    ['Unquoted & tidy', 'https://example.com/unquoted'],
    ['Single quotes, milliseconds', 'https://example.com/single?a=1&copy=2'],
    ['Empty folder', []],
    ['Greater than in an attribute', 'https://example.com/gt'],
    ['Microseconds', [['Spread over lines', 'https://example.com/nested']]],
    ['No scheme', 'https://example.org/no-scheme'],
  ]);
  assert.equal(parsed.children[0].added, 1600000000000);
  assert.equal(parsed.children[1].added, 1600000000000);
  assert.equal(parsed.children[4].added, 1600000000000);
  assert.equal(parsed.skipped, 2); // a blank address and none
});

test('what isn\'t a bookmarks file has nothing in it', () => {
  assert.equal(isBookmarksFile(fixture('chrome.html')), true);
  assert.equal(isBookmarksFile(fixture('safari.html')), true);
  assert.equal(isBookmarksFile(fixture('quirks.html')), true);
  assert.equal(isBookmarksFile('<html><body><p>Hello</p></body></html>'), false);
  const parsed = parseBookmarksFile('<html><body><p>Hello</p></body></html>');
  assert.deepEqual(parsed.children, []);
  assert.equal(parsed.bookmarks + parsed.folders + parsed.skipped, 0);
  assert.deepEqual(parseBookmarksFile('').children, []);
});

test('a written file is what browsers write, and reads back the same', () => {
  const nodes = [
    { title: 'Work & play', added: 1700000000000, children: [
      { title: 'Tom & Jerry <"quoted">', url: 'https://example.com/?a=1&b=%222%22', added: 1700000001500 },
      { title: 'Empty', added: null, children: [] },
    ] },
    { title: '', url: 'mailto:hello@example.com', added: null },
    { title: '书签', url: 'obsidian://open?vault=Notes', added: 1700000002000 },
  ];
  const file = writeBookmarksFile(nodes);
  assert.ok(file.startsWith('<!DOCTYPE NETSCAPE-Bookmark-file-1>\n'));
  assert.match(file, /<META HTTP-EQUIV="Content-Type" CONTENT="text\/html; charset=UTF-8">/);
  assert.match(file, /\n {4}<DT><H3 ADD_DATE="1700000000">Work &amp; play<\/H3>\n {4}<DL><p>\n/);
  assert.match(file, /\n {8}<DT><A HREF="https:\/\/example.com\/\?a=1&amp;b=%222%22" ADD_DATE="1700000001">Tom &amp; Jerry &lt;"quoted"&gt;<\/A>\n/);
  // A bookmark without a name is written with its address as one.
  assert.match(file, /\n {4}<DT><A HREF="mailto:hello@example.com">mailto:hello@example.com<\/A>\n/);
  assert.ok(file.endsWith('</DL><p>\n'));
  assert.equal(isBookmarksFile(file), true);

  const read = parseBookmarksFile(file);
  assert.equal(read.title, 'Bookmarks');
  const named = nodes.map((node) => (node.url && node.title === '' ? { ...node, title: node.url } : node));
  assert.deepEqual(shape(read.children), shape(named));
  assert.equal(read.children[0].children[0].added, 1700000001000); // seconds, as browsers keep it
});

test('a browser\'s file survives being read and written again', () => {
  const first = parseBookmarksFile(fixture('firefox.html'));
  const again = parseBookmarksFile(writeBookmarksFile(first.children, { title: first.title }));
  assert.equal(again.title, 'Bookmarks Menu');
  assert.deepEqual(again.children, first.children);
});

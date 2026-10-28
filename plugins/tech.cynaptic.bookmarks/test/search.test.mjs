/**
 * Tests for matching bookmarks to a search (search.js).
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matchesWords, searchText, searchWords } from '../search.js';

test('search text ignores case, accents and punctuation', () => {
  assert.equal(searchText('São Paulo'), 'sao paulo');
  assert.equal(searchText('https://GitHub.com/cynaptic-tech'), 'https github com cynaptic tech');
  assert.equal(searchText('  Tom & Jerry’s  '), 'tom jerry s');
  assert.equal(searchText('书签 Ünïcödé'), '书签 unicode');
});

test('a search\'s words', () => {
  assert.deepEqual(searchWords('  GitHub.com  issues '), ['github', 'com', 'issues']);
  assert.deepEqual(searchWords(''), []);
  assert.deepEqual(searchWords('  ... '), []);
  assert.deepEqual(searchWords(null), []);
});

test('a bookmark matches when every word is in its title or address', () => {
  const bookmark = { title: 'Issues · cynaptic-tech/brink', url: 'https://github.com/cynaptic-tech/brink/issues' };
  assert.equal(matchesWords(bookmark, searchWords('github issues')), true);
  assert.equal(matchesWords(bookmark, searchWords('github.com')), true);
  assert.equal(matchesWords(bookmark, searchWords('BRINK iss')), true);
  assert.equal(matchesWords(bookmark, searchWords('github pulls')), false);
  assert.equal(matchesWords({ title: '', url: 'https://café.example/' }, searchWords('cafe')), true);
  assert.equal(matchesWords({ title: 'Café', url: 'https://x.example/' }, searchWords('café')), true);
});

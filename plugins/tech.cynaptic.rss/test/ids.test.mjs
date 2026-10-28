/**
 * Tests for feed and article IDs (ids.js).
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ID_LIMIT, articleId, feedId, hash, randomId } from '../ids.js';

test('the hash is FNV-1a, 64 bits, in base 36', () => {
  // FNV-1a's published test values: "" and "a".
  assert.equal(hash(''), 0xcbf29ce484222325n.toString(36));
  assert.equal(hash('a'), 0xaf63dc4c8601ec8cn.toString(36));
  assert.equal(hash('foobar'), 0x85944171f73967e8n.toString(36));
  assert.notEqual(hash('é'), hash('e'));
  assert.ok(hash('anything at all').length <= 13);
});

test('a feed\'s ID comes from its URL, the same everywhere', () => {
  assert.equal(feedId('https://example.com/feed.xml'), feedId('https://example.com/feed.xml'));
  assert.notEqual(feedId('https://example.com/feed.xml'), feedId('https://example.com/atom.xml'));
  assert.match(feedId('https://example.com/feed.xml'), /^[0-9a-z]+$/);
});

test('an article\'s ID is its guid, else its link', () => {
  assert.equal(articleId({ guid: ' tag:example.com,2026:1 ', link: 'https://example.com/1' }), 'tag:example.com,2026:1');
  assert.equal(articleId({ guid: '', link: 'https://example.com/1' }), 'https://example.com/1');
});

test('without either, it\'s a hash of the title and date', () => {
  const id = articleId({ title: 'Hello', dateText: 'Tue, 27 Oct 2026 10:00:00 GMT' });
  assert.match(id, /^#[0-9a-z]+$/);
  assert.equal(id, articleId({ title: 'Hello', dateText: 'Tue, 27 Oct 2026 10:00:00 GMT', summary: 'changed' }));
  assert.notEqual(id, articleId({ title: 'Hello', dateText: 'Wed, 28 Oct 2026 10:00:00 GMT' }));
});

test('without a title or date, it\'s a hash of the summary', () => {
  assert.notEqual(articleId({ summary: 'one' }), articleId({ summary: 'two' }));
});

test('a long ID is kept as a hash', () => {
  const guid = `https://example.com/${'x'.repeat(ID_LIMIT)}`;
  assert.match(articleId({ guid }), /^#[0-9a-z]+$/);
  assert.equal(articleId({ guid }), articleId({ guid }));
});

test('random IDs are 13 letters and digits, and differ', () => {
  const a = randomId();
  assert.match(a, /^[0-9a-z]{13}$/);
  assert.notEqual(a, randomId());
});

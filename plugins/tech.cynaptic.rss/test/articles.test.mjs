/**
 * Tests for a feed's kept articles (articles.js): merging a fetch in, dropping what's over 30
 * days old, the per-feed limit, and staying under the storage limit.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ARTICLE_LIMIT, RECORD_BUDGET, emptyRecord, fitRecord, mergeArticles, normalizeRecord, recordSize,
} from '../articles.js';
import { hash } from '../ids.js';

const DAY = 24 * 60 * 60 * 1000;
const now = Date.parse('2026-10-27T12:00:00Z');
const item = (id, daysAgo, extra = {}) => ({
  id, title: `Title ${id}`, link: `https://example.com/${id}`, date: daysAgo === null ? null : now - daysAgo * DAY, summary: '', ...extra,
});

test('a first fetch keeps every article, newest first, seen now', () => {
  const { record, changed } = mergeArticles(emptyRecord(), [item('b', 2), item('a', 1), item('c', null)], now);
  assert.equal(changed, true);
  assert.deepEqual(record.articles.map((article) => article.id), ['c', 'a', 'b']);
  assert.ok(record.articles.every((article) => article.seen === now));
  assert.deepEqual(record.retired, []);
});

test('a later fetch adds what\'s new and updates what changed, keeping when each was seen', () => {
  const first = mergeArticles(emptyRecord(), [item('a', 1)], now).record;
  const later = now + DAY;
  const { record, changed } = mergeArticles(first, [item('b', 0), item('a', 1, { title: 'Fixed typo' })], later);
  assert.equal(changed, true);
  assert.deepEqual(record.articles.map((article) => [article.id, article.title, article.seen]), [
    ['b', 'Title b', later],
    ['a', 'Fixed typo', now],
  ]);
});

test('nothing new: unchanged', () => {
  const first = mergeArticles(emptyRecord(), [item('a', 1)], now).record;
  const { record, changed } = mergeArticles(first, [item('a', 1)], now + 60_000);
  assert.equal(changed, false);
  assert.deepEqual(record, first);
});

test('articles older than 30 days aren\'t kept, and go when they get that old', () => {
  const { record } = mergeArticles(emptyRecord(), [item('new', 1), item('old', 31)], now);
  assert.deepEqual(record.articles.map((article) => article.id), ['new']);
  const later = mergeArticles(record, null, now + 30 * DAY);
  assert.equal(later.changed, true);
  assert.deepEqual(later.record.articles, []);
});

test('a date more than a day ahead is ignored', () => {
  const { record } = mergeArticles(emptyRecord(), [item('future', -3), item('soon', -0.5)], now);
  const byId = Object.fromEntries(record.articles.map((article) => [article.id, article]));
  assert.equal(byId.future.date, null);
  assert.equal(byId.soon.date, now + DAY / 2);
});

test('an undated article dropped for age doesn\'t come back while the feed lists it', () => {
  const first = mergeArticles(emptyRecord(), [item('undated', null)], now).record;
  const month = now + 31 * DAY;
  const aged = mergeArticles(first, [item('undated', null)], month);
  assert.deepEqual(aged.record.articles, []);
  assert.deepEqual(aged.record.retired, [hash('undated')]);
  const again = mergeArticles(aged.record, [item('undated', null), item('fresh', null)], month + DAY);
  assert.deepEqual(again.record.articles.map((article) => article.id), ['fresh']);
  // Once the feed stops listing it, it's forgotten.
  const gone = mergeArticles(again.record, [item('fresh', null)], month + 2 * DAY);
  assert.deepEqual(gone.record.retired, []);
});

test('a 304 retires undated articles it drops, as the feed may still list them', () => {
  const first = mergeArticles(emptyRecord(), [item('undated', null)], now).record;
  const { record } = mergeArticles(first, null, now + 31 * DAY);
  assert.deepEqual(record.retired, [hash('undated')]);
});

test('at most 200 articles per feed; those beyond are retired, not added again', () => {
  const items = Array.from({ length: ARTICLE_LIMIT + 50 }, (_, index) => item(`i${index}`, null));
  const { record } = mergeArticles(emptyRecord(), items, now);
  assert.equal(record.articles.length, ARTICLE_LIMIT);
  assert.equal(record.retired.length, 50);
  const again = mergeArticles(record, items, now + DAY);
  assert.equal(again.changed, false);
  assert.equal(again.record.articles.length, ARTICLE_LIMIT);
});

test('a record is kept under its byte budget', () => {
  const big = 'x'.repeat(2000);
  const items = Array.from({ length: 150 }, (_, index) => item(`i${index}`, index / 10, { summary: big, title: big }));
  const { record } = mergeArticles(emptyRecord(), items, now);
  assert.ok(recordSize(record) <= RECORD_BUDGET, `${recordSize(record)}`);
  assert.ok(record.articles.length < 150 && record.articles.length > 30);
  assert.equal(record.articles[0].id, 'i0', 'the newest are kept');
  const tight = fitRecord(record, 10_000);
  assert.ok(recordSize(tight) <= 10_000);
});

test('a stored record is read safely', () => {
  assert.deepEqual(normalizeRecord(null), emptyRecord());
  const record = normalizeRecord({
    articles: [
      { id: 'a', title: 'A', link: 'https://a/', date: now, seen: now, summary: 's' },
      { id: 'a', title: 'duplicate', seen: now },
      { id: 'b', seen: 'yesterday' },
      { id: 'c', title: 3, link: 4, date: 'x', seen: now - DAY },
    ],
    retired: ['k', 5],
  });
  assert.deepEqual(record, {
    articles: [
      { id: 'a', title: 'A', link: 'https://a/', date: now, seen: now, summary: 's' },
      { id: 'c', title: '', link: null, date: null, seen: now - DAY, summary: '' },
    ],
    retired: ['k'],
  });
});

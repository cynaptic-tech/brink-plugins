/**
 * Tests for views (views.js): the tab's state, which rows each view shows, unread counts, the
 * view menu and Mark All as Read.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyMarks, withMarks } from '../marks.js';
import { addFeed, addFolder, emptySubscriptions } from '../subscriptions.js';
import {
  ALL, UNREAD, menuChoices, parseViewState, resolveView, rowKey, rowsForView, statusText, unreadByFeed, unreadCounts,
  viewCount, viewFromValue, viewName, viewState, viewTitle, viewValue,
} from '../views.js';

const now = Date.parse('2026-10-27T12:00:00Z');
const HOUR = 60 * 60 * 1000;

function sample() {
  let list = addFolder(emptySubscriptions(), 'news', 'News');
  list = addFeed(list, { url: 'https://a.example.com/feed', title: 'Alpha', folder: 'news' });
  list = addFeed(list, { url: 'https://b.example.com/feed', title: 'Beta', folder: null });
  const [a, b] = list.feeds;
  const articles = new Map([
    [a.id, [{ id: 'a1', title: 'A1', date: now - HOUR, seen: now }, { id: 'a2', title: 'A2', date: now - 3 * HOUR, seen: now }]],
    [b.id, [{ id: 'b1', title: 'B1', date: now - 2 * HOUR, seen: now }, { id: 'b2', title: 'B2', date: null, seen: now - 4 * HOUR }]],
  ]);
  const marks = new Map([[a.id, withMarks(emptyMarks(), ['a2'], true, now)]]);
  return {
    list,
    a,
    b,
    articlesOf: (id) => articles.get(id) ?? [],
    marksOf: (id) => marks.get(id) ?? emptyMarks(),
  };
}

test('a tab\'s state names its view; anything else is All Unread', () => {
  assert.deepEqual(parseViewState(null), UNREAD);
  assert.deepEqual(parseViewState('{"view":"all"}'), ALL);
  assert.deepEqual(parseViewState('{"view":"folder","id":"news"}'), { kind: 'folder', id: 'news' });
  assert.deepEqual(parseViewState('{"view":"feed","id":"x"}'), { kind: 'feed', id: 'x' });
  for (const state of ['', 'nonsense', '[]', '{"view":"feed"}', '{"view":"stars"}']) assert.deepEqual(parseViewState(state), UNREAD, state);
});

test('views round-trip through the tab\'s state and the menu\'s values', () => {
  for (const view of [UNREAD, ALL, { kind: 'folder', id: 'news' }, { kind: 'feed', id: 'a:b' }]) {
    assert.deepEqual(parseViewState(viewState(view)), view);
    assert.deepEqual(viewFromValue(viewValue(view)), view);
  }
  assert.equal(viewState(UNREAD), '{"view":"unread"}');
  assert.equal(viewState({ kind: 'feed', id: 'x' }), '{"view":"feed","id":"x"}');
});

test('a view whose folder or feed is gone becomes All Unread', () => {
  const { list, a } = sample();
  assert.deepEqual(resolveView({ kind: 'feed', id: a.id }, list), { kind: 'feed', id: a.id });
  assert.deepEqual(resolveView({ kind: 'feed', id: 'gone' }, list), UNREAD);
  assert.deepEqual(resolveView({ kind: 'folder', id: 'gone' }, list), UNREAD);
});

test('views\' names and the tab\'s title', () => {
  const { list, a } = sample();
  assert.equal(viewName(UNREAD, list), 'All Unread');
  assert.equal(viewTitle(UNREAD, list), null);
  assert.equal(viewTitle(ALL, list), 'All Articles');
  assert.equal(viewTitle({ kind: 'folder', id: 'news' }, list), 'News');
  assert.equal(viewTitle({ kind: 'feed', id: a.id }, list), 'Alpha');
});

test('All Unread shows unread articles, newest first, undated ones by when they were seen', () => {
  const sampleData = sample();
  const rows = rowsForView(UNREAD, sampleData);
  assert.deepEqual(rows.map((row) => row.article.id), ['a1', 'b1', 'b2']);
  assert.equal(rows[0].key, rowKey(sampleData.a.id, 'a1'));
  assert.equal(rows[0].feed.title, 'Alpha');
});

test('All Unread keeps rows read while it shows', () => {
  const sampleData = sample();
  const keep = new Set([rowKey(sampleData.a.id, 'a2')]);
  const rows = rowsForView(UNREAD, { ...sampleData, keep });
  assert.deepEqual(rows.map((row) => [row.article.id, row.read]), [['a1', false], ['b1', false], ['a2', true], ['b2', false]]);
});

test('All Articles, a folder and a feed show read articles too', () => {
  const sampleData = sample();
  assert.deepEqual(rowsForView(ALL, sampleData).map((row) => row.article.id), ['a1', 'b1', 'a2', 'b2']);
  assert.deepEqual(rowsForView({ kind: 'folder', id: 'news' }, sampleData).map((row) => [row.article.id, row.read]), [['a1', false], ['a2', true]]);
  assert.deepEqual(rowsForView({ kind: 'feed', id: sampleData.b.id }, sampleData).map((row) => row.article.id), ['b1', 'b2']);
});

test('unread counts, by feed, folder and in all', () => {
  const sampleData = sample();
  const counts = unreadCounts(sampleData.list, sampleData);
  assert.equal(counts.all, 3);
  assert.equal(counts.feeds.get(sampleData.a.id), 1);
  assert.equal(counts.feeds.get(sampleData.b.id), 2);
  assert.equal(counts.folders.get('news'), 1);
  assert.equal(viewCount(UNREAD, counts), 3);
  assert.equal(viewCount({ kind: 'folder', id: 'news' }, counts), 1);
  assert.equal(viewCount({ kind: 'feed', id: sampleData.b.id }, counts), 2);
});

test('the view menu: All Unread and All Articles, each folder, then the other feeds', () => {
  const sampleData = sample();
  const counts = unreadCounts(sampleData.list, sampleData);
  const choices = menuChoices(sampleData.list, counts, { problem: (feed) => feed.id === sampleData.b.id });
  assert.deepEqual(choices, [
    { value: 'unread', label: 'All Unread (3)' },
    { value: 'all', label: 'All Articles' },
    { group: 'News', choices: [
      { value: 'folder:news', label: 'All in News (1)' },
      { value: `feed:${sampleData.a.id}`, label: 'Alpha (1)' },
    ] },
    { group: 'Other Feeds', choices: [{ value: `feed:${sampleData.b.id}`, label: 'Beta (2) ⚠︎' }] },
  ]);
});

test('with no folders, the feeds are just Feeds', () => {
  const list = addFeed(emptySubscriptions(), { url: 'https://a.example.com/feed', title: 'Alpha' });
  const counts = unreadCounts(list, { articlesOf: () => [], marksOf: () => emptyMarks() });
  assert.deepEqual(menuChoices(list, counts).at(-1), { group: 'Feeds', choices: [{ value: `feed:${list.feeds[0].id}`, label: 'Alpha' }] });
});

test('Mark All as Read marks the unread rows shown, by feed', () => {
  const sampleData = sample();
  const byFeed = unreadByFeed(rowsForView(ALL, sampleData));
  assert.deepEqual([...byFeed], [[sampleData.a.id, ['a1']], [sampleData.b.id, ['b1', 'b2']]]);
});

test('the status line', () => {
  assert.equal(statusText(0), 'No unread articles');
  assert.equal(statusText(1), '1 unread article');
  assert.equal(statusText(12), '12 unread articles');
});

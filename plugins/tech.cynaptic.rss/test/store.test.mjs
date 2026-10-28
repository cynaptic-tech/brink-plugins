/**
 * Tests for the storage layout (store.js): what goes where, in which area, and how tabs keep in
 * step, with storage areas kept in memory.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { feedId } from '../ids.js';
import { afterFailure, afterSuccess } from '../schedule.js';
import { KEY, createStore } from '../store.js';
import { fakeClock, memoryArea } from './support/fakes.mjs';

const DAY = 24 * 60 * 60 * 1000;
const start = Date.parse('2026-10-27T12:00:00Z');
const url = 'https://example.com/feed';
const id = feedId(url);
const item = (key, daysAgo = 1) => ({ id: key, title: key, link: `https://example.com/${key}`, date: start - daysAgo * DAY, summary: '' });
/** A quick wait, for reading back after writes. */
const quick = () => new Promise((resolve) => setTimeout(resolve, 1));
const fetched = (items, extra = {}) => ({
  state: afterSuccess(null, { status: 200, headers: { etag: '"1"' } }, start),
  feed: { format: 'rss', title: 'Example', site: 'https://example.com/', items },
  ...extra,
});

/** Two tabs' stores on the same storage, each told of the other's writes as Brink tells tabs. */
function twoTabs(clock = fakeClock(start)) {
  const synced = memoryArea();
  const local = memoryArea();
  const tabs = [];
  const area = (name, inner, self) => ({
    ...inner,
    get: inner.get,
    keys: inner.keys,
    async set(key, value) {
      await inner.set(key, value);
      for (const tab of tabs) if (tab !== self()) tab.handleStorage({ area: name, key, value: JSON.parse(JSON.stringify(value)) });
    },
    async remove(key) {
      await inner.remove(key);
      for (const tab of tabs) if (tab !== self()) tab.handleStorage({ area: name, key, value: null });
    },
  });
  for (let i = 0; i < 2; i++) {
    let store = null;
    store = createStore({ synced: area('synced', synced, () => store), local: area('local', local, () => store), now: clock.now, sleep: quick });
    tabs.push(store);
  }
  return { tabs, synced, local, clock };
}

test('adding a feed: the subscription synced, its articles and fetch state local', async () => {
  const synced = memoryArea();
  const local = memoryArea();
  const store = createStore({ synced, local, now: () => start, sleep: quick });
  await store.load();
  const added = await store.addFeed({ url, title: '', site: null, folder: null }, fetched([item('a'), item('b', 2)]));
  assert.equal(added, id);

  assert.deepEqual([...synced.map.keys()], [KEY.subscriptions]);
  const [subscription] = (await synced.get(KEY.subscriptions)).feeds;
  assert.deepEqual(subscription, { id, url, title: 'Example', site: 'https://example.com/', folder: null });
  assert.deepEqual([...local.map.keys()].sort(), [KEY.articles(id), KEY.fetch(id)]);
  assert.deepEqual((await local.get(KEY.articles(id))).articles.map((article) => article.id), ['a', 'b']);
  assert.equal((await local.get(KEY.fetch(id))).etag, '"1"');
  assert.deepEqual(store.articlesOf(id).map((article) => article.id), ['a', 'b']);
});

test('read marks are synced, one record per feed, keyed by article ID', async () => {
  const synced = memoryArea();
  const store = createStore({ synced, local: memoryArea(), now: () => start, sleep: quick });
  await store.load();
  await store.addFeed({ url }, fetched([item('a'), item('b')]));
  await store.setRead(id, ['a'], true);
  assert.deepEqual(await synced.get(KEY.read(id)), { url, read: { a: start } });
  assert.ok(store.marksOf(id).read.has('a'));
  await store.setRead(id, ['a'], false);
  assert.equal(await synced.get(KEY.read(id)), null, 'no marks, no record');
});

test('a mark for an article not fetched yet applies when it arrives', async () => {
  const synced = memoryArea();
  const local = memoryArea();
  const store = createStore({ synced, local, now: () => start, sleep: quick });
  await store.load();
  await store.addFeed({ url }, fetched([item('a')]));
  // Another Mac read article "later" before this one fetched it.
  await synced.set(KEY.read(id), { url, read: { later: start } });
  const fresh = createStore({ synced, local, now: () => start, sleep: quick });
  await fresh.load();
  await fresh.saveFetch(id, fetched([item('later', 0), item('a')], { url: null }));
  assert.ok(fresh.marksOf(id).read.has('later'));
  assert.deepEqual(fresh.articlesOf(id).map((article) => article.id), ['later', 'a']);
});

test('a fetch merges articles, records a move, and drops marks for articles gone', async () => {
  const clock = fakeClock(start);
  const synced = memoryArea();
  const local = memoryArea();
  const store = createStore({ synced, local, now: clock.now, sleep: quick });
  await store.load();
  await store.addFeed({ url }, fetched([item('old', 25), item('a')]));
  await store.setRead(id, ['old'], true);
  clock.advance(10 * DAY);
  await store.saveFetch(id, fetched([item('new', -9)], { url: 'https://example.com/moved' }));
  assert.equal(store.subscriptions.feeds[0].url, 'https://example.com/moved');
  assert.equal(store.subscriptions.feeds[0].id, id);
  assert.deepEqual(store.articlesOf(id).map((article) => article.id), ['new', 'a']);
  // "old" was read 10 days ago: its mark stays a while yet.
  assert.ok((await synced.get(KEY.read(id))).read.old);
  clock.advance(25 * DAY);
  await store.saveFetch(id, fetched([item('newer', -34)], { url: null }));
  assert.equal(await synced.get(KEY.read(id)), null);
});

test('a failed fetch keeps the articles and stores the error', async () => {
  const local = memoryArea();
  const store = createStore({ synced: memoryArea(), local, now: () => start, sleep: quick });
  await store.load();
  await store.addFeed({ url }, fetched([item('a')]));
  await store.saveFetch(id, { state: afterFailure(null, { message: 'Down.' }, start), feed: null, url: null });
  assert.deepEqual(store.articlesOf(id).map((article) => article.id), ['a']);
  assert.equal(store.stateOf(id).error, 'Down.');
});

test('removing a feed deletes everything kept for it', async () => {
  const synced = memoryArea();
  const local = memoryArea();
  const store = createStore({ synced, local, now: () => start, sleep: quick });
  await store.load();
  await store.addFeed({ url }, fetched([item('a')]));
  await store.setRead(id, ['a'], true);
  await store.removeFeed(id);
  assert.deepEqual((await synced.get(KEY.subscriptions)).feeds, []);
  assert.deepEqual([...synced.map.keys()], [KEY.subscriptions]);
  assert.deepEqual([...local.map.keys()], []);
});

test('folders, renaming and moving go through the synced list', async () => {
  const synced = memoryArea();
  const store = createStore({ synced, local: memoryArea(), now: () => start, sleep: quick });
  await store.load();
  await store.addFeed({ url }, fetched([]));
  const folder = await store.addFolder('News');
  await store.moveFeed(id, folder);
  await store.renameFeed(id, 'Renamed');
  await store.renameFolder(folder, 'Daily');
  const stored = await synced.get(KEY.subscriptions);
  assert.deepEqual(stored.folders, [{ id: folder, name: 'Daily' }]);
  assert.equal(stored.feeds[0].folder, folder);
  assert.equal(stored.feeds[0].title, 'Renamed');
  await store.removeFolder(folder);
  assert.equal((await synced.get(KEY.subscriptions)).feeds[0].folder, null);
});

test('the interval is a synced setting', async () => {
  const synced = memoryArea();
  const store = createStore({ synced, local: memoryArea(), now: () => start, sleep: quick });
  await store.load();
  assert.equal(store.interval, 30);
  await store.setInterval(5);
  assert.equal(store.interval, 15);
  assert.deepEqual(await synced.get(KEY.settings), { interval: 15 });
});

test('importing OPML entries', async () => {
  const store = createStore({ synced: memoryArea(), local: memoryArea(), now: () => start, sleep: quick });
  await store.load();
  await store.addFeed({ url }, fetched([]));
  const counts = await store.importFeeds([
    { url, title: 'dup', site: null, folder: null },
    { url: 'https://other.example.com/rss', title: 'Other', site: null, folder: 'News' },
  ]);
  assert.deepEqual(counts, { added: 1, skipped: 1 });
  assert.equal(store.subscriptions.folders[0].name, 'News');
});

test('two tabs keep in step through storage events, and don\'t undo each other', async () => {
  const { tabs: [a, b], synced } = twoTabs();
  await a.load();
  await b.load();
  await a.addFeed({ url }, fetched([item('x'), item('y')]));
  assert.equal(b.subscriptions.feeds.length, 1);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(b.articlesOf(id).map((article) => article.id), ['x', 'y']);

  // Each marks a different article; both marks are kept.
  await Promise.all([a.setRead(id, ['x'], true), b.setRead(id, ['y'], true)]);
  assert.deepEqual(Object.keys((await synced.get(KEY.read(id))).read).sort(), ['x', 'y']);
  assert.ok(a.marksOf(id).read.has('y') && b.marksOf(id).read.has('x'));

  // Folders made in each tab at once both survive.
  await Promise.all([a.addFolder('One'), b.addFolder('Two')]);
  assert.deepEqual((await synced.get(KEY.subscriptions)).folders.map((folder) => folder.name).sort(), ['One', 'Two']);

  await b.setInterval(60);
  assert.equal(a.interval, 60);
  await b.removeFeed(id);
  assert.deepEqual(a.subscriptions.feeds, []);
  assert.deepEqual(a.articlesOf(id), []);
});

test('garbage: caches of feeds no longer subscribed, and stale leases', async () => {
  const local = memoryArea();
  const store = createStore({ synced: memoryArea(), local, now: () => start, sleep: quick });
  await store.load();
  await store.addFeed({ url }, fetched([item('a')]));
  await local.set(KEY.articles('orphan'), { articles: [], retired: [] });
  await local.set(KEY.fetch('orphan'), { checked: start });
  await local.set(KEY.lease('old'), { tab: 't', until: start - 1 });
  await local.set(KEY.lease('live'), { tab: 't', until: start + 1000 });
  await store.collectGarbage();
  assert.deepEqual([...local.map.keys()].sort(), [KEY.articles(id), KEY.fetch(id), KEY.lease('live')].sort());
});

test('articles over 30 days old aren\'t shown, even before a fetch drops them', async () => {
  const clock = fakeClock(start);
  const store = createStore({ synced: memoryArea(), local: memoryArea(), now: clock.now, sleep: quick });
  await store.load();
  await store.addFeed({ url }, fetched([item('a', 20)]));
  clock.advance(11 * DAY);
  assert.deepEqual(store.articlesOf(id), []);
});

/**
 * Tests for refreshing (refresher.js): which feeds are fetched, four at a time, and that two tabs
 * don't fetch the same feed.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { feedId } from '../ids.js';
import { createRefresher } from '../refresher.js';
import { afterFailure, afterGone, afterSuccess, MINUTE } from '../schedule.js';
import { KEY, createStore } from '../store.js';
import { fakeClock, fakeFetch, memoryArea } from './support/fakes.mjs';
import { parseXML } from './support/xml.mjs';

const start = Date.parse('2026-10-27T12:00:00Z');
const quick = (ms) => new Promise((resolve) => setTimeout(resolve, Math.min(ms, 2)));
const rss = (title) => `<rss><channel><title>${title}</title><item><guid>${title}-1</guid><title>One</title>` +
  '<pubDate>Tue, 27 Oct 2026 10:00:00 GMT</pubDate></item></channel></rss>';
const urls = ['https://a.example.com/feed', 'https://b.example.com/feed', 'https://c.example.com/feed'];

/** A store with `urls` subscribed, fetched never (or with `states`), on `synced` and `local`. */
async function setUp({ synced = memoryArea(), local = memoryArea(), clock = fakeClock(start), states = {} } = {}) {
  await synced.set(KEY.subscriptions, {
    feeds: urls.map((url) => ({ id: feedId(url), url, title: '', site: null, folder: null })),
    folders: [],
  });
  for (const [url, state] of Object.entries(states)) {
    await local.set(KEY.fetch(feedId(url)), state);
    await local.set(KEY.articles(feedId(url)), { articles: [], retired: [] });
  }
  const store = createStore({ synced, local, now: clock.now, sleep: quick });
  await store.load();
  return { store, synced, local, clock };
}

const routes = () => Object.fromEntries(urls.map((url) => [url, { body: rss(new URL(url).hostname) }]));

test('feeds never fetched are fetched; their articles and states are kept', async () => {
  const { store, local, clock } = await setUp();
  const fetch = fakeFetch(routes());
  const refresher = createRefresher({ store, fetch, parseXML, local, tab: 't1', now: clock.now, sleep: quick, random: () => 0 });
  await refresher.refreshDue();
  assert.deepEqual(fetch.requests.map((request) => request.url).sort(), urls);
  for (const url of urls) {
    assert.equal(store.articlesOf(feedId(url)).length, 1);
    assert.equal(store.stateOf(feedId(url)).failures, 0);
  }
  assert.deepEqual(await local.keys('lease/'), [], 'leases are given back');
  assert.equal(refresher.pending, 0);
});

test('only due feeds are fetched; Refresh fetches the rest, but not gone or waiting ones', async () => {
  const fresh = afterSuccess(null, { status: 200, headers: {} }, start - MINUTE, () => 0);
  const gone = afterGone(null, start - 10 * MINUTE);
  const waiting = afterFailure(null, { message: 'slow down', retryAfter: 60 * MINUTE }, start - MINUTE, () => 0);
  const stale = afterSuccess(null, { status: 200, headers: {} }, start - 31 * MINUTE, () => 0);
  const { store, local, clock } = await setUp({ states: { [urls[0]]: fresh, [urls[1]]: gone } });
  // c is overdue; a was just fetched; b is gone.
  await local.set(KEY.fetch(feedId(urls[2])), stale);
  await store.load();
  const fetch = fakeFetch(routes());
  const refresher = createRefresher({ store, fetch, parseXML, local, tab: 't1', now: clock.now, sleep: quick });
  await refresher.refreshDue();
  assert.deepEqual(fetch.requests.map((request) => request.url), [urls[2]]);

  await local.set(KEY.fetch(feedId(urls[2])), waiting);
  await store.load();
  await refresher.refreshAll();
  assert.deepEqual(fetch.requests.map((request) => request.url), [urls[2], urls[0]]);
});

test('at most four fetches at once', async () => {
  const many = Array.from({ length: 9 }, (_, index) => `https://f${index}.example.com/feed`);
  const synced = memoryArea();
  await synced.set(KEY.subscriptions, { feeds: many.map((url) => ({ id: feedId(url), url, title: '', site: null, folder: null })), folders: [] });
  const local = memoryArea();
  const store = createStore({ synced, local, now: () => start, sleep: quick });
  await store.load();
  let running = 0;
  let most = 0;
  const fetch = async (url) => {
    running++;
    most = Math.max(most, running);
    await new Promise((resolve) => setTimeout(resolve, 5));
    running--;
    return { status: 200, url, headers: {}, body: Buffer.from(rss('x')).toString('base64'), redirects: [] };
  };
  const refresher = createRefresher({ store, fetch, parseXML, local, tab: 't1', now: () => start, sleep: quick });
  await refresher.refreshAll();
  assert.equal(most, 4);
  assert.ok(many.every((url) => store.stateOf(feedId(url))));
});

test('two tabs refreshing at once fetch each feed once', async () => {
  const synced = memoryArea();
  const local = memoryArea();
  const clock = fakeClock(start);
  const one = await setUp({ synced, local, clock });
  const store2 = createStore({ synced, local, now: clock.now, sleep: quick });
  await store2.load();
  const fetch = fakeFetch(routes());
  const make = (store, tab) => createRefresher({ store, fetch, parseXML, local, tab, now: clock.now, sleep: quick });
  await Promise.all([make(one.store, 'tab-a').refreshDue(), make(store2, 'tab-b').refreshDue()]);
  assert.deepEqual(fetch.requests.map((request) => request.url).sort(), urls);
});

test('a feed another tab has just fetched isn\'t fetched again', async () => {
  const { store, local, clock } = await setUp();
  // Another tab fetched a, after this tab loaded.
  await local.set(KEY.fetch(feedId(urls[0])), afterSuccess(null, { status: 200, headers: {} }, start, () => 0));
  const fetch = fakeFetch(routes());
  await createRefresher({ store, fetch, parseXML, local, tab: 't1', now: clock.now, sleep: quick }).refreshDue();
  assert.deepEqual(fetch.requests.map((request) => request.url).sort(), urls.slice(1));
});

test('a feed held by another tab\'s lease is left to it', async () => {
  const { store, local, clock } = await setUp();
  await local.set(KEY.lease(feedId(urls[1])), { tab: 'other', until: start + MINUTE });
  const fetch = fakeFetch(routes());
  await createRefresher({ store, fetch, parseXML, local, tab: 't1', now: clock.now, sleep: quick }).refreshDue();
  assert.ok(!fetch.requests.some((request) => request.url === urls[1]));
});

test('a permanent redirect updates the stored URL', async () => {
  const { store, synced, local, clock } = await setUp();
  const fetch = fakeFetch({
    ...routes(),
    [urls[0]]: { body: rss('a'), url: 'https://new.example.com/feed', redirects: [{ status: 301, url: 'https://new.example.com/feed' }] },
  });
  await createRefresher({ store, fetch, parseXML, local, tab: 't1', now: clock.now, sleep: quick }).refreshDue();
  const stored = await synced.get(KEY.subscriptions);
  assert.equal(stored.feeds[0].url, 'https://new.example.com/feed');
  assert.equal(stored.feeds[0].id, feedId(urls[0]));
});

test('a feed still at an http address moves to its https one once that works', async () => {
  const { store, synced, local, clock } = await setUp();
  const plain = 'http://d.example.com/feed';
  const nothing = 'http://e.example.com/feed';
  await store.importFeeds([{ url: plain, title: 'Dee', folder: null }, { url: nothing, title: 'Ee', folder: null }]);
  const fetch = fakeFetch({ ...routes(), 'https://d.example.com/feed': { body: rss('d') } });
  await createRefresher({ store, fetch, parseXML, local, tab: 't1', now: clock.now, sleep: quick }).refreshDue();
  assert.ok(fetch.requests.every((request) => request.url.startsWith('https:')));
  const stored = await synced.get(KEY.subscriptions);
  const moved = stored.feeds.find((feed) => feed.id === feedId(plain));
  assert.equal(moved.url, 'https://d.example.com/feed');
  assert.equal(store.articlesOf(feedId(plain)).length, 1);
  // The one whose https address doesn't answer stays as it was, saying why.
  assert.equal(stored.feeds.find((feed) => feed.id === feedId(nothing)).url, nothing);
  assert.equal(store.stateOf(feedId(nothing)).error, 'e.example.com doesn’t offer its feed over https, and Brink only reads feeds over https.');
});

test('with nothing kept for a feed, the request isn\'t conditional', async () => {
  const known = afterSuccess(null, { status: 200, headers: { etag: '"x"' } }, start - 60 * MINUTE, () => 0);
  const { store, local, clock } = await setUp({ states: { [urls[0]]: known } });
  await local.remove(KEY.articles(feedId(urls[0])));
  await store.load();
  const fetch = fakeFetch(routes());
  await createRefresher({ store, fetch, parseXML, local, tab: 't1', now: clock.now, sleep: quick }).refreshDue();
  const request = fetch.requests.find((each) => each.url === urls[0]);
  assert.equal(request.options.headers['If-None-Match'], undefined);
});

test('a failing feed shows its error and doesn\'t stop the others', async () => {
  const { store, local, clock } = await setUp();
  const fetch = fakeFetch({ ...routes(), [urls[1]]: { status: 500 } });
  await createRefresher({ store, fetch, parseXML, local, tab: 't1', now: clock.now, sleep: quick }).refreshDue();
  assert.match(store.stateOf(feedId(urls[1])).error, /500/);
  assert.equal(store.articlesOf(feedId(urls[0])).length, 1);
  assert.equal(store.articlesOf(feedId(urls[2])).length, 1);
});

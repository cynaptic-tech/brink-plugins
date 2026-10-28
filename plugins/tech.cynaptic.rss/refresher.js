/**
 * Refreshing: fetching the feeds that are due (or, for **Refresh**, every feed), at most four at
 * once, each after a little random jitter, and each only by the tab holding its lease (lease.js),
 * so two open tabs don't fetch the same feed. Feeds are fetched only while an RSS tab is open:
 * main.js asks for the due ones when a tab opens or is shown, and every minute. Tested in
 * test/refresher.test.mjs.
 */
import { fetchFeed } from './fetching.js';
import { releaseLease, takeLease } from './lease.js';
import { dueAt, normalizeState, shouldFetch } from './schedule.js';
import { KEY } from './store.js';
import { feedWithId } from './subscriptions.js';

/** How many feeds one tab fetches at once (Brink allows a plugin 4 requests at a time). */
export const CONCURRENT_FETCHES = 4;
/** Each fetch waits up to this long first, so a burst of them spreads out a little. */
export const START_JITTER = 750;

/**
 * A refresher for `store` (store.js). `fetch` is `brink.fetch`, `parseXML` reads XML, `local`
 * is `brink.storage.local` (for leases), and `tab` this tab's random ID. `onActivity()` is
 * called when fetching starts or a feed finishes; `now`, `random` and `sleep` are for tests.
 */
export function createRefresher({
  store, fetch, parseXML, local, tab, onActivity = () => {},
  now = () => Date.now(), random = Math.random, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}) {
  /** The feeds this tab is fetching, or waiting to. */
  const pending = new Set();
  /** Fetches waiting for one of the four places. */
  const waiting = [];
  let running = 0;

  function next() {
    while (running < CONCURRENT_FETCHES && waiting.length > 0) {
      const { task, resolve } = waiting.shift();
      running++;
      task().finally(() => {
        running--;
        resolve();
        next();
      });
    }
  }

  function enqueue(task) {
    return new Promise((resolve) => {
      waiting.push({ task, resolve });
      next();
    });
  }

  /** Fetches one feed, if this tab gets its lease and it still needs fetching. Never rejects. */
  async function refreshFeed(id, force) {
    try {
      await sleep(random() * START_JITTER);
      const lease = KEY.lease(id);
      if (!(await takeLease(local, lease, tab, { now, sleep }))) return;
      try {
        // Another tab may have fetched it a moment ago: go by the latest state.
        const state = normalizeState(await local.get(KEY.fetch(id)));
        const subscription = feedWithId(store.subscriptions, id);
        if (!subscription || !shouldFetch(state, { interval: store.interval, now: now(), force })) return;
        // With nothing kept for it (a new Mac, or a cleared cache), ask for everything, not just what changed.
        const previous = store.hasArticles(id) || !state ? state : { ...state, etag: null, modified: null };
        const result = await fetchFeed(subscription, previous, { fetch, parseXML, now, random });
        await store.saveFetch(id, result);
      } finally {
        await releaseLease(local, lease, tab);
      }
    } catch (error) {
      console.error('RSS: refreshing a feed failed.', error);
    } finally {
      pending.delete(id);
      onActivity();
    }
  }

  /** Fetches the feeds that are due (or all, with `force`), most overdue first. Resolves when they're done. */
  function refresh(force) {
    const time = now();
    const interval = store.interval;
    const feeds = store.subscriptions.feeds
      .filter((feed) => !pending.has(feed.id) && shouldFetch(store.stateOf(feed.id), { interval, now: time, force }))
      .sort((a, b) => dueAt(store.stateOf(a.id), interval) - dueAt(store.stateOf(b.id), interval));
    for (const feed of feeds) pending.add(feed.id);
    if (feeds.length > 0) onActivity();
    return Promise.all(feeds.map((feed) => enqueue(() => refreshFeed(feed.id, force))));
  }

  return {
    /** Fetches the feeds that are due. */
    refreshDue: () => refresh(false),
    /** **Refresh**: fetches every feed now, except those gone or waiting out a `Retry-After`. */
    refreshAll: () => refresh(true),
    /** How many feeds this tab is fetching or about to. */
    get pending() {
      return pending.size;
    },
  };
}

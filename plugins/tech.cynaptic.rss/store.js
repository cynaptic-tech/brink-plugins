/**
 * Everything the RSS tabs keep, in Brink's storage, and in memory while a tab is open. Tested in
 * test/store.test.mjs, with stand-ins for the two storage areas.
 *
 * `storage.synced`, on every Mac:
 *   subscriptions         the feeds and their folders (subscriptions.js)
 *   settings              { "interval": 30 }, the minutes between fetches (schedule.js)
 *   read/<feed ID>        the feed's read marks (marks.js)
 *
 * `storage.local`, this Mac's cache:
 *   articles/<feed ID>    the feed's articles (articles.js)
 *   fetch/<feed ID>       its fetch state: validators, timing, its error (schedule.js)
 *   lease/<feed ID>       which tab is fetching it (lease.js)
 *
 * Every tab loads it all and keeps up with other tabs through `storage` events. A change to a
 * shared value (the list, a feed's read marks) is made to the key's latest value, read just
 * before; a moment after writing, the tab reads it again and makes its change once more if
 * another tab's write undid it. Storage has no compare-and-swap, so this makes losing a change
 * unlikely rather than impossible. A tab's own writes to a key go one at a time.
 */
import { ARTICLE_AGE, RECORD_BUDGET, articleTime, fitRecord, mergeArticles, normalizeRecord } from './articles.js';
import { feedId, randomId } from './ids.js';
import { emptyMarks, marksForStorage, marksFromStorage, pruneMarks, withMarks } from './marks.js';
import { DEFAULT_INTERVAL, intervalMinutes, normalizeState } from './schedule.js';
import {
  addFeed, addFolder, describeFeed, emptySubscriptions, feedWithId, folderWithId, importFeeds, moveFeed,
  normalizeSubscriptions, removeFeed, removeFolder, renameFeed, renameFolder, setFeedURL,
} from './subscriptions.js';

export const KEY = Object.freeze({
  subscriptions: 'subscriptions',
  settings: 'settings',
  read: (id) => `read/${id}`,
  articles: (id) => `articles/${id}`,
  fetch: (id) => `fetch/${id}`,
  lease: (id) => `lease/${id}`,
});

/** The feed ID in a per-feed key (`read/1x2y3z`), or null for another key. */
function idIn(key, prefix) {
  return key.startsWith(prefix) ? key.slice(prefix.length) : null;
}

/** How long to wait after writing a shared value before reading it back. */
export const SETTLE_TIME = 120;
/** How many times a change to a shared value is written, at most, when other tabs keep undoing it. */
const WRITE_TRIES = 3;

/**
 * The store for the two storage areas (`brink.storage.synced` and `.local`, or stand-ins).
 * `now()` gives the time and `sleep(ms)` waits. Call `load()` first.
 */
export function createStore({
  synced, local, now = () => Date.now(), sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}) {
  let list = emptySubscriptions();
  let interval = DEFAULT_INTERVAL;
  /** By feed ID: articles records, read marks as last stored, and fetch states. */
  const records = new Map();
  const marks = new Map();
  const states = new Map();
  /** By feed ID: read and unread changes made here and not yet stored, each a function of the marks. */
  const pendingMarks = new Map();
  const listeners = new Set();
  /** The last write queued for each key, so a tab's writes to a key happen in order. */
  const queues = new Map();

  function notify() {
    for (const listener of listeners) listener();
  }

  function queued(key, task) {
    const next = (queues.get(key) ?? Promise.resolve()).then(task, task);
    const tail = next.catch(() => {});
    queues.set(key, tail);
    tail.then(() => {
      if (queues.get(key) === tail) queues.delete(key);
    });
    return next;
  }

  async function loadFeed(id) {
    const [read, record, state] = await Promise.all([
      synced.get(KEY.read(id)), local.get(KEY.articles(id)), local.get(KEY.fetch(id)),
    ]);
    marks.set(id, marksFromStorage(read));
    if (record) records.set(id, normalizeRecord(record));
    else records.delete(id);
    const fetchState = normalizeState(state);
    if (fetchState) states.set(id, fetchState);
    else states.delete(id);
  }

  /** Takes a new subscription list: loads what's kept for feeds new to this tab and forgets removed ones. */
  async function useList(next) {
    const known = new Set(list.feeds.map((feed) => feed.id));
    list = next;
    const ids = new Set(next.feeds.map((feed) => feed.id));
    for (const map of [records, marks, states, pendingMarks]) {
      for (const id of map.keys()) if (!ids.has(id)) map.delete(id);
    }
    notify();
    const added = next.feeds.filter((feed) => !known.has(feed.id));
    if (added.length > 0) {
      await Promise.all(added.map((feed) => loadFeed(feed.id)));
      notify();
    }
  }

  /**
   * Makes a change to a shared value in `synced`: `read(stored)` makes the stored value usable,
   * `change(latest)` returns the changed value (the same for no change, so it must be safe to
   * make twice), `write(value)` stores it and `same(a, b)` compares two values. Reads back after
   * writing, and makes the change again if another tab's write undid it. Resolves to the value
   * as last read or written.
   */
  async function changeShared(key, { read, change, write, same }) {
    let value = null;
    for (let attempt = 0; attempt < WRITE_TRIES; attempt++) {
      const latest = read(await synced.get(key));
      value = change(latest);
      if (same(value, latest)) return latest;
      await write(value);
      if (attempt < WRITE_TRIES - 1) await sleep(SETTLE_TIME);
    }
    return value;
  }

  const sameJSON = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  /** Changes the subscription list with `change(latest)`, which returns the new list (or the same one for no change). */
  function updateList(change) {
    return queued(KEY.subscriptions, async () => {
      const next = await changeShared(KEY.subscriptions, {
        read: normalizeSubscriptions,
        change,
        write: async (value) => {
          await synced.set(KEY.subscriptions, value);
          await useList(value);
        },
        same: sameJSON,
      });
      if (!sameJSON(next, list)) await useList(next);
      return next;
    });
  }

  /** The IDs of a feed's kept articles. */
  function keptIds(id) {
    return new Set((records.get(id)?.articles ?? []).map((article) => article.id));
  }

  /** Stores read marks for a feed, on top of the latest stored ones, with `change(marks)`, pruned as they go. */
  function updateMarks(id, change) {
    return queued(KEY.read(id), async () => {
      const feed = feedWithId(list, id);
      if (!feed) return;
      const stored = await changeShared(KEY.read(id), {
        read: (value) => ({ ...marksFromStorage(value), url: feed.url }),
        change: (latest) => pruneMarks(change(latest), keptIds(id), now()).marks,
        write: (value) => (value.read.size === 0 ? synced.remove(KEY.read(id)) : synced.set(KEY.read(id), marksForStorage(value))),
        same: (a, b) => sameJSON(marksForStorage(a), marksForStorage(b)),
      });
      if (feedWithId(list, id)) marks.set(id, stored);
    });
  }

  /** A feed's read marks: as stored, with this tab's changes not stored yet. */
  function marksOf(id) {
    return (pendingMarks.get(id) ?? []).reduce((current, change) => change(current), marks.get(id) ?? emptyMarks());
  }

  /** Stores a feed's articles; if they're too large for what's left, a quarter of them. */
  async function storeRecord(id, record) {
    try {
      await local.set(KEY.articles(id), record);
      return record;
    } catch (error) {
      if (error?.code !== 'too-large') throw error;
      const smaller = fitRecord(record, RECORD_BUDGET / 4);
      await local.set(KEY.articles(id), smaller);
      return smaller;
    }
  }

  /**
   * Keeps what fetching a feed got (`{ state, feed, url }`, as fetchFeed gives): its articles
   * merged in, its fetch state, where it moved, its site and title if it had none, and its read
   * marks without those for articles dropped.
   */
  function saveFetch(id, { state, feed, url }) {
    return queued(KEY.articles(id), async () => {
      if (!feedWithId(list, id)) return;
      const stored = normalizeRecord(await local.get(KEY.articles(id)));
      const { record, changed } = mergeArticles(stored, feed?.items ?? null, now());
      if (changed || !records.has(id)) records.set(id, await storeRecord(id, record));
      await local.set(KEY.fetch(id), state);
      states.set(id, state);
      notify();

      const subscription = feedWithId(list, id);
      if (!subscription) return;
      const describe = feed && ((subscription.site === null && feed.site) || (subscription.title === '' && feed.title));
      if ((url && url !== subscription.url) || describe) {
        await updateList((latest) => {
          let next = url ? setFeedURL(latest, id, url) : latest;
          if (describe) next = describeFeed(next, id, { title: feed.title, site: feed.site });
          return next;
        });
      }
      const { changed: prunable } = pruneMarks(marksOf(id), keptIds(id), now());
      if (prunable) await updateMarks(id, (stored) => stored);
    });
  }

  return {
    /** Reads everything from storage. */
    async load() {
      const [stored, settings] = await Promise.all([synced.get(KEY.subscriptions), synced.get(KEY.settings)]);
      list = normalizeSubscriptions(stored);
      interval = intervalMinutes(settings?.interval);
      await Promise.all(list.feeds.map((feed) => loadFeed(feed.id)));
      notify();
    },

    /** Calls `listener()` after anything changes; returns a function that stops it. */
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    get subscriptions() {
      return list;
    },
    /** The minutes between fetches. */
    get interval() {
      return interval;
    },
    /** A feed's articles younger than 30 days, newest first. */
    articlesOf(id) {
      const cutoff = now() - ARTICLE_AGE;
      return (records.get(id)?.articles ?? []).filter((article) => articleTime(article) >= cutoff);
    },
    /** Whether this Mac keeps articles for a feed (none yet, or the cache was cleared, if not). */
    hasArticles(id) {
      return records.has(id);
    },
    marksOf,
    stateOf(id) {
      return states.get(id) ?? null;
    },

    /** Takes in another tab's change (the `storage` event's detail). */
    handleStorage({ area, key, value }) {
      if (area === 'synced') {
        if (key === KEY.subscriptions) {
          useList(normalizeSubscriptions(value)).catch((error) => console.error('RSS: loading feeds failed.', error));
        } else if (key === KEY.settings) {
          interval = intervalMinutes(value?.interval);
          notify();
        } else if (idIn(key, 'read/') !== null && feedWithId(list, idIn(key, 'read/'))) {
          marks.set(idIn(key, 'read/'), marksFromStorage(value));
          notify();
        }
      } else if (area === 'local') {
        const articlesId = idIn(key, 'articles/');
        const fetchId = idIn(key, 'fetch/');
        if (articlesId !== null && feedWithId(list, articlesId)) {
          if (value) records.set(articlesId, normalizeRecord(value));
          else records.delete(articlesId);
          notify();
        } else if (fetchId !== null && feedWithId(list, fetchId)) {
          const state = normalizeState(value);
          if (state) states.set(fetchId, state);
          else states.delete(fetchId);
          notify();
        }
      }
    },

    // MARK: - Feeds and folders

    /**
     * Subscribes to a feed, `{ url, title, site, folder }`, with what its first fetch got
     * (`{ state, feed }`, as fetchFeed gives). Resolves to its ID.
     */
    async addFeed(subscription, fetched) {
      const id = feedId(subscription.url);
      await updateList((latest) => (feedWithId(latest, id) ? latest : addFeed(latest, subscription)));
      await saveFetch(id, { ...fetched, url: null });
      return id;
    },

    /** Adds an OPML file's feeds (opml.js), resolving to `{ added, skipped }`. */
    async importFeeds(entries) {
      let counts = null;
      await updateList((latest) => {
        const result = importFeeds(latest, entries, randomId);
        // Counted the first time; a second try (if another tab's write undid it) finds them added.
        counts ??= { added: result.added, skipped: result.skipped };
        return result.added > 0 ? result.list : latest;
      });
      return counts;
    },

    /** Unsubscribes, and deletes what was kept for the feed. */
    async removeFeed(id) {
      await updateList((latest) => removeFeed(latest, id));
      await Promise.all([synced.remove(KEY.read(id)), local.remove(KEY.articles(id)), local.remove(KEY.fetch(id))]);
    },

    renameFeed(id, title) {
      return updateList((latest) => renameFeed(latest, id, title));
    },
    moveFeed(id, folder) {
      return updateList((latest) => moveFeed(latest, id, folder));
    },
    /** Adds a folder named `name`, resolving to its ID. */
    async addFolder(name) {
      const id = randomId();
      await updateList((latest) => (folderWithId(latest, id) ? latest : addFolder(latest, id, name)));
      return id;
    },
    renameFolder(id, name) {
      return updateList((latest) => renameFolder(latest, id, name));
    },
    removeFolder(id) {
      return updateList((latest) => removeFolder(latest, id));
    },

    /** Sets the minutes between fetches, for every tab. */
    async setInterval(minutes) {
      interval = intervalMinutes(minutes);
      notify();
      await synced.set(KEY.settings, { interval });
    },

    // MARK: - Reading

    /** Marks a feed's articles read or unread. Shown at once; stored a moment later. */
    async setRead(id, articleIds, read) {
      if (!feedWithId(list, id) || articleIds.length === 0) return;
      const change = (current) => withMarks(current, articleIds, read, now());
      if (!pendingMarks.has(id)) pendingMarks.set(id, []);
      pendingMarks.get(id).push(change);
      notify();
      try {
        await updateMarks(id, change);
      } finally {
        const pending = pendingMarks.get(id) ?? [];
        pending.splice(pending.indexOf(change), 1);
        if (pending.length === 0) pendingMarks.delete(id);
        notify();
      }
    },

    // MARK: - Fetching

    saveFetch,

    /** Deletes this Mac's cache for feeds no longer subscribed, and leases left by closed tabs. */
    async collectGarbage() {
      const ids = new Set(list.feeds.map((feed) => feed.id));
      for (const prefix of ['articles/', 'fetch/']) {
        for (const key of await local.keys(prefix)) {
          if (!ids.has(idIn(key, prefix))) await local.remove(key);
        }
      }
      for (const key of await local.keys('lease/')) {
        const lease = await local.get(key);
        if (!lease || !(lease.until > now())) await local.remove(key);
      }
    },
  };
}


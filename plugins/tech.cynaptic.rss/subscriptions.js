/**
 * The subscription list: the feeds and their folders, shared by every RSS tab and kept in
 * `storage.synced` under `subscriptions` (store.js). Changes are pure functions returning a new
 * list. Tested in test/subscriptions.test.mjs.
 *
 *   {
 *     "feeds": [{ "id": "1x2y3z", "url": "https://example.com/feed.xml", "title": "Example",
 *                 "site": "https://example.com/", "folder": "k3j4h5" }],
 *     "folders": [{ "id": "k3j4h5", "name": "News" }]
 *   }
 *
 * - A feed's `id` is from the URL it was first added with (ids.js); `url` is where it's fetched
 *   now; `title` is the name it shows (the feed's own until it's renamed); `site` is its home
 *   page, for its icon; `folder` is a folder's ID, or null.
 * - Folders hold feeds, one level deep.
 * - Feeds are fetched over https only. A `url` that's still http (subscribed in 1.0.0, or
 *   imported from OPML) is fetched at its https address, and switched to it once that works
 *   (fetching.js); an http address and its https one are the same feed.
 */
import { httpsURL } from './feed.js';
import { feedId } from './ids.js';

/** A list with no feeds. */
export function emptySubscriptions() {
  return { feeds: [], folders: [] };
}

const isText = (value) => typeof value === 'string' && value.trim() !== '';

/** A stored list made safe to use: entries that aren't right dropped, duplicates removed, missing folders cleared. */
export function normalizeSubscriptions(value) {
  if (value === null || typeof value !== 'object') return emptySubscriptions();
  const folders = [];
  for (const folder of Array.isArray(value.folders) ? value.folders : []) {
    if (folder && isText(folder.id) && typeof folder.name === 'string' && !folders.some((each) => each.id === folder.id)) {
      folders.push({ id: folder.id, name: folder.name });
    }
  }
  const feeds = [];
  for (const feed of Array.isArray(value.feeds) ? value.feeds : []) {
    if (!feed || !isText(feed.id) || !isText(feed.url)) continue;
    if (feeds.some((each) => each.id === feed.id || each.url === feed.url)) continue;
    feeds.push({
      id: feed.id,
      url: feed.url,
      title: typeof feed.title === 'string' ? feed.title : '',
      site: isText(feed.site) ? feed.site : null,
      folder: folders.some((folder) => folder.id === feed.folder) ? feed.folder : null,
    });
  }
  return { feeds, folders };
}

/** The name a feed shows: its title, or its site's host name. */
export function feedName(feed) {
  if (feed.title.trim() !== '') return feed.title.trim();
  try {
    return new URL(feed.site ?? feed.url).hostname.replace(/^www\./, '');
  } catch {
    return feed.url;
  }
}

/**
 * A feed's icon: its site's `/favicon.ico` (its feed's host's, when it has no site), over https,
 * as a page's images load only over https.
 */
export function iconURL(feed) {
  try {
    return httpsURL(new URL('/favicon.ico', feed.site ?? feed.url).href);
  } catch {
    return null;
  }
}

/** The feed with `id`, or null. */
export function feedWithId(list, id) {
  return list.feeds.find((feed) => feed.id === id) ?? null;
}

/** The feed fetched from `url` (or from its https address, the same feed), or null. */
export function feedWithURL(list, url) {
  const wanted = httpsURL(url);
  return list.feeds.find((feed) => httpsURL(feed.url) === wanted) ?? null;
}

/** The folder with `id`, or null. */
export function folderWithId(list, id) {
  return list.folders.find((folder) => folder.id === id) ?? null;
}

/** The folder named `name` (in any case), or null. */
export function folderNamed(list, name) {
  const wanted = name.trim().toLocaleLowerCase();
  return list.folders.find((folder) => folder.name.trim().toLocaleLowerCase() === wanted) ?? null;
}

const byName = (a, b) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });

/** Folders, by name. */
export function sortedFolders(list) {
  return [...list.folders].sort((a, b) => byName(a.name, b.name));
}

/** The feeds in a folder (null: in none), by name. */
export function feedsInFolder(list, folderId) {
  return list.feeds.filter((feed) => feed.folder === folderId).sort((a, b) => byName(feedName(a), feedName(b)));
}

/** Every feed in the order lists show them: folder by folder, then those in none. */
export function sortedFeeds(list) {
  return [...sortedFolders(list).flatMap((folder) => feedsInFolder(list, folder.id)), ...feedsInFolder(list, null)];
}

// MARK: - Changes

/**
 * The list with a feed added: `{ url, title, site, folder }`. Its ID is from its URL. Throws if
 * a feed with that URL or ID is already there.
 */
export function addFeed(list, { url, title = '', site = null, folder = null }) {
  const id = feedId(url);
  if (feedWithURL(list, url) || feedWithId(list, id)) throw new Error(`Already subscribed to ${url}.`);
  const known = folderWithId(list, folder) ? folder : null;
  return { ...list, feeds: [...list.feeds, { id, url, title, site, folder: known }] };
}

/** The list with one feed changed by `change(feed)`. */
function changeFeed(list, id, change) {
  return { ...list, feeds: list.feeds.map((feed) => (feed.id === id ? { ...feed, ...change(feed) } : feed)) };
}

export function removeFeed(list, id) {
  return { ...list, feeds: list.feeds.filter((feed) => feed.id !== id) };
}

/** Renames a feed; an empty name goes back to its host name. */
export function renameFeed(list, id, title) {
  return changeFeed(list, id, () => ({ title: title.trim() }));
}

/** Moves a feed into a folder (null: none). */
export function moveFeed(list, id, folderId) {
  return changeFeed(list, id, () => ({ folder: folderWithId(list, folderId) ? folderId : null }));
}

/** Points a feed at the URL it moved to. If another feed already has that URL, the list is unchanged. */
export function setFeedURL(list, id, url) {
  if (list.feeds.some((feed) => feed.url === url && feed.id !== id)) return list;
  return changeFeed(list, id, () => ({ url }));
}

/** Gives a feed its site, and its title if it has none yet. */
export function describeFeed(list, id, { title, site }) {
  return changeFeed(list, id, (feed) => ({
    title: feed.title === '' && title ? title : feed.title,
    site: site ?? feed.site,
  }));
}

/** The list with a folder added, with `id` and `name`. */
export function addFolder(list, id, name) {
  return { ...list, folders: [...list.folders, { id, name: name.trim() }] };
}

export function renameFolder(list, id, name) {
  return { ...list, folders: list.folders.map((folder) => (folder.id === id ? { ...folder, name: name.trim() } : folder)) };
}

/** Removes a folder; its feeds stay, in no folder. */
export function removeFolder(list, id) {
  return {
    feeds: list.feeds.map((feed) => (feed.folder === id ? { ...feed, folder: null } : feed)),
    folders: list.folders.filter((folder) => folder.id !== id),
  };
}

/** A name for a new folder that no folder has: "New Folder", "New Folder 2"… */
export function newFolderName(list, base = 'New Folder') {
  for (let number = 1; ; number++) {
    const name = number === 1 ? base : `${base} ${number}`;
    if (!folderNamed(list, name)) return name;
  }
}

/**
 * The list with an OPML file's feeds added (`[{ url, title, site, folder }]`, `folder` a name),
 * making folders by name as needed with `makeId()`. Feeds already subscribed are skipped. Returns
 * `{ list, added, skipped }`, the counts of feeds.
 */
export function importFeeds(list, entries, makeId) {
  let result = list;
  let added = 0;
  let skipped = 0;
  for (const entry of entries) {
    if (feedWithURL(result, entry.url) || feedWithId(result, feedId(entry.url))) {
      skipped++;
      continue;
    }
    let folder = null;
    if (entry.folder) {
      folder = folderNamed(result, entry.folder)?.id ?? null;
      if (!folder) {
        folder = makeId();
        result = addFolder(result, folder, entry.folder);
      }
    }
    result = addFeed(result, { url: entry.url, title: entry.title ?? '', site: entry.site ?? null, folder });
    added++;
  }
  return { list: result, added, skipped };
}

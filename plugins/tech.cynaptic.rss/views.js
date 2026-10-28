/**
 * What a tab shows: its view (All Unread, All Articles, one folder or one feed), remembered in
 * the tab's state; the rows for it; unread counts; and the view menu's choices. Tested in
 * test/views.test.mjs.
 *
 * A tab's state is small JSON: `{"view":"unread"}`, `{"view":"all"}`,
 * `{"view":"folder","id":"k3j4h5"}` or `{"view":"feed","id":"1x2y3z"}`.
 */
import { newestFirst } from './articles.js';
import { isRead } from './marks.js';
import { feedName, feedWithId, feedsInFolder, folderWithId, sortedFolders } from './subscriptions.js';

export const UNREAD = Object.freeze({ kind: 'unread' });
export const ALL = Object.freeze({ kind: 'all' });

/** The view in a tab's state; All Unread for a new tab or a state that isn't one. */
export function parseViewState(state) {
  let saved = null;
  try {
    saved = typeof state === 'string' ? JSON.parse(state) : null;
  } catch {
    saved = null;
  }
  if (saved?.view === 'all') return ALL;
  if ((saved?.view === 'folder' || saved?.view === 'feed') && typeof saved.id === 'string' && saved.id !== '') {
    return { kind: saved.view, id: saved.id };
  }
  return UNREAD;
}

/** A view as a tab's state. */
export function viewState(view) {
  return JSON.stringify(view.id ? { view: view.kind, id: view.id } : { view: view.kind });
}

/** A view as a value in the view menu (`unread`, `all`, `folder:<id>`, `feed:<id>`), and back. */
export function viewValue(view) {
  return view.id ? `${view.kind}:${view.id}` : view.kind;
}

export function viewFromValue(value) {
  const [kind, ...rest] = String(value).split(':');
  if (kind === 'all') return ALL;
  if ((kind === 'folder' || kind === 'feed') && rest.length > 0) return { kind, id: rest.join(':') };
  return UNREAD;
}

/** The view, if its folder or feed is still there; All Unread if not. */
export function resolveView(view, list) {
  if (view.kind === 'folder') return folderWithId(list, view.id) ? view : UNREAD;
  if (view.kind === 'feed') return feedWithId(list, view.id) ? view : UNREAD;
  return view;
}

/** A view's name: "All Unread", "All Articles", or the folder's or feed's. */
export function viewName(view, list) {
  if (view.kind === 'folder') return folderWithId(list, view.id)?.name || 'Folder';
  if (view.kind === 'feed') {
    const feed = feedWithId(list, view.id);
    return feed ? feedName(feed) : 'Feed';
  }
  return view.kind === 'all' ? 'All Articles' : 'All Unread';
}

/** The tab's title for a view: null (the plugin's name, RSS Feeds) for All Unread, else the view's name. */
export function viewTitle(view, list) {
  return view.kind === 'unread' ? null : viewName(view, list);
}

/** The feeds a view takes its articles from. */
export function feedsInView(view, list) {
  if (view.kind === 'folder') return feedsInFolder(list, view.id);
  if (view.kind === 'feed') return list.feeds.filter((feed) => feed.id === view.id);
  return list.feeds;
}

/** A row's key: its feed's ID and its article's, which together name it. */
export function rowKey(feedId, articleId) {
  return `${feedId} ${articleId}`;
}

/**
 * The rows a view shows, newest first: `[{ key, feed, article, read }]`. `articlesOf(id)` and
 * `marksOf(id)` give a feed's articles and read marks. All Unread shows unread articles, and
 * those in `keep` (the keys of rows read while it was showing, so a row doesn't vanish from under
 * the pointer); the others show every article.
 */
export function rowsForView(view, { list, articlesOf, marksOf, keep = new Set() }) {
  const rows = [];
  for (const feed of feedsInView(view, list)) {
    const marks = marksOf(feed.id);
    for (const article of articlesOf(feed.id)) {
      const key = rowKey(feed.id, article.id);
      const read = isRead(marks, article.id);
      if (view.kind === 'unread' && read && !keep.has(key)) continue;
      rows.push({ key, feed, article, read });
    }
  }
  return rows.sort((a, b) => newestFirst(a.article, b.article) || (a.feed.id < b.feed.id ? -1 : 1));
}

/** Unread counts: `{ all, feeds, folders }`, the last two Maps by ID. */
export function unreadCounts(list, { articlesOf, marksOf }) {
  const feeds = new Map();
  const folders = new Map(list.folders.map((folder) => [folder.id, 0]));
  let all = 0;
  for (const feed of list.feeds) {
    const marks = marksOf(feed.id);
    const count = articlesOf(feed.id).filter((article) => !isRead(marks, article.id)).length;
    feeds.set(feed.id, count);
    if (feed.folder !== null && folders.has(feed.folder)) folders.set(feed.folder, folders.get(feed.folder) + count);
    all += count;
  }
  return { all, feeds, folders };
}

/** A view's unread count. */
export function viewCount(view, counts) {
  if (view.kind === 'folder') return counts.folders.get(view.id) ?? 0;
  if (view.kind === 'feed') return counts.feeds.get(view.id) ?? 0;
  return counts.all;
}

const withCount = (label, count) => (count > 0 ? `${label} (${count})` : label);

/**
 * The view menu's choices: All Unread and All Articles, then a group for each folder (all of it,
 * then each feed), then the feeds in no folder. `[{ value, label }]` or `{ group, choices }`.
 * `problem(feed)` says whether a feed's last fetch failed, which its choice shows.
 */
export function menuChoices(list, counts, { problem = () => false } = {}) {
  const feedChoice = (feed) => ({
    value: viewValue({ kind: 'feed', id: feed.id }),
    label: withCount(feedName(feed), counts.feeds.get(feed.id) ?? 0) + (problem(feed) ? ' ⚠︎' : ''),
  });
  const choices = [
    { value: 'unread', label: withCount('All Unread', counts.all) },
    { value: 'all', label: 'All Articles' },
  ];
  const folders = sortedFolders(list);
  for (const folder of folders) {
    const name = folder.name || 'Untitled Folder';
    choices.push({
      group: name,
      choices: [
        { value: viewValue({ kind: 'folder', id: folder.id }), label: withCount(`All in ${name}`, counts.folders.get(folder.id) ?? 0) },
        ...feedsInFolder(list, folder.id).map(feedChoice),
      ],
    });
  }
  const loose = feedsInFolder(list, null);
  if (loose.length > 0) choices.push({ group: folders.length > 0 ? 'Other Feeds' : 'Feeds', choices: loose.map(feedChoice) });
  return choices;
}

/** The unread rows' article IDs by feed ID: what **Mark All as Read** marks. */
export function unreadByFeed(rows) {
  const byFeed = new Map();
  for (const row of rows) {
    if (row.read) continue;
    if (!byFeed.has(row.feed.id)) byFeed.set(row.feed.id, []);
    byFeed.get(row.feed.id).push(row.article.id);
  }
  return byFeed;
}

/** The tab's status line for a view's unread count. */
export function statusText(count) {
  if (count === 0) return 'No unread articles';
  return count === 1 ? '1 unread article' : `${count.toLocaleString()} unread articles`;
}


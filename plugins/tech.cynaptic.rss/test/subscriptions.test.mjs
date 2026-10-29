/**
 * Tests for the subscription list (subscriptions.js): feeds, folders and their changes.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { feedId } from '../ids.js';
import {
  addFeed, addFolder, describeFeed, emptySubscriptions, feedName, feedWithURL, feedsInFolder, folderNamed, iconURL, importFeeds,
  moveFeed, newFolderName, normalizeSubscriptions, removeFeed, removeFolder, renameFeed, renameFolder, setFeedURL, sortedFeeds,
} from '../subscriptions.js';

const sample = () => {
  let list = addFolder(emptySubscriptions(), 'news', 'News');
  list = addFolder(list, 'fun', 'comics');
  list = addFeed(list, { url: 'https://b.example.com/feed', title: 'Beta', folder: 'news' });
  list = addFeed(list, { url: 'https://a.example.com/feed', title: 'alpha', folder: 'news' });
  list = addFeed(list, { url: 'https://c.example.com/feed', title: '', site: 'https://www.c.example.com/', folder: null });
  return list;
};

test('a feed added gets its ID from its URL', () => {
  const list = sample();
  assert.equal(list.feeds[0].id, feedId('https://b.example.com/feed'));
  assert.deepEqual(list.feeds[0], {
    id: feedId('https://b.example.com/feed'), url: 'https://b.example.com/feed', title: 'Beta', site: null, folder: 'news',
  });
});

test('a feed can\'t be added twice, nor at its http address', () => {
  assert.throws(() => addFeed(sample(), { url: 'https://a.example.com/feed' }));
  assert.throws(() => addFeed(sample(), { url: 'http://a.example.com/feed' }));
});

test('an http address and its https one are the same feed', () => {
  const list = addFeed(sample(), { url: 'http://old.example.com/rss' });
  assert.equal(feedWithURL(list, 'https://old.example.com/rss'), list.feeds[3]);
  assert.equal(feedWithURL(list, 'http://old.example.com/rss'), list.feeds[3]);
  assert.equal(feedWithURL(list, 'http://a.example.com/feed').title, 'alpha');
  assert.equal(feedWithURL(list, 'https://old.example.com/other'), null);
});

test('a feed added to a folder that isn\'t there is in none', () => {
  assert.equal(addFeed(emptySubscriptions(), { url: 'https://x.example/', folder: 'gone' }).feeds[0].folder, null);
});

test('a feed\'s name is its title, else its site\'s host', () => {
  const list = sample();
  assert.equal(feedName(list.feeds[0]), 'Beta');
  assert.equal(feedName(list.feeds[2]), 'c.example.com');
  assert.equal(feedName({ title: '  ', site: null, url: 'https://www.d.example.com/rss' }), 'd.example.com');
});

test('a feed\'s icon is its site\'s favicon', () => {
  assert.equal(iconURL({ site: 'https://www.example.com/blog/', url: 'https://feeds.example.net/x' }), 'https://www.example.com/favicon.ico');
  assert.equal(iconURL({ site: null, url: 'https://feeds.example.net/x' }), 'https://feeds.example.net/favicon.ico');
  assert.equal(iconURL({ site: null, url: 'not a url' }), null);
  // Over https, whatever the site's address: images load only over https.
  assert.equal(iconURL({ site: 'http://www.example.com/', url: 'http://feeds.example.net/x' }), 'https://www.example.com/favicon.ico');
  assert.equal(iconURL({ site: null, url: 'http://feeds.example.net:8080/x' }), 'https://feeds.example.net:8080/favicon.ico');
});

test('feeds are listed by folder name, then by name, then those in no folder', () => {
  assert.deepEqual(sortedFeeds(sample()).map(feedName), ['alpha', 'Beta', 'c.example.com']);
  assert.deepEqual(feedsInFolder(sample(), 'fun'), []);
});

test('renaming, moving and pointing a feed at a new URL', () => {
  const id = feedId('https://a.example.com/feed');
  let list = renameFeed(sample(), id, '  Alpha News ');
  assert.equal(list.feeds[1].title, 'Alpha News');
  list = moveFeed(list, id, 'fun');
  assert.equal(list.feeds[1].folder, 'fun');
  list = moveFeed(list, id, 'nowhere');
  assert.equal(list.feeds[1].folder, null);
  list = setFeedURL(list, id, 'https://a.example.com/new-feed');
  assert.equal(list.feeds[1].url, 'https://a.example.com/new-feed');
  assert.equal(list.feeds[1].id, id, 'the ID stays');
  assert.equal(setFeedURL(list, id, 'https://b.example.com/feed'), list, 'not onto another feed\'s URL');
});

test('describing a feed fills in its site, and its title only if it has none', () => {
  const list = sample();
  const named = describeFeed(list, list.feeds[0].id, { title: 'Other', site: 'https://b.example.com/' });
  assert.equal(named.feeds[0].title, 'Beta');
  assert.equal(named.feeds[0].site, 'https://b.example.com/');
  const unnamed = describeFeed(list, list.feeds[2].id, { title: 'Gamma', site: null });
  assert.equal(unnamed.feeds[2].title, 'Gamma');
  assert.equal(unnamed.feeds[2].site, 'https://www.c.example.com/');
});

test('folders: added, renamed, found by name, removed with their feeds kept', () => {
  let list = renameFolder(sample(), 'fun', ' Comics ');
  assert.equal(folderNamed(list, 'COMICS').id, 'fun');
  list = removeFolder(list, 'news');
  assert.deepEqual(list.folders.map((folder) => folder.id), ['fun']);
  assert.equal(list.feeds.length, 3);
  assert.ok(list.feeds.every((feed) => feed.folder === null));
});

test('new folders get names no folder has', () => {
  let list = emptySubscriptions();
  assert.equal(newFolderName(list), 'New Folder');
  list = addFolder(list, '1', 'New Folder');
  list = addFolder(list, '2', 'new folder 2');
  assert.equal(newFolderName(list), 'New Folder 3');
});

test('removing a feed', () => {
  const list = removeFeed(sample(), feedId('https://a.example.com/feed'));
  assert.deepEqual(list.feeds.map((feed) => feed.title), ['Beta', '']);
});

test('importing makes folders by name and skips feeds already there', () => {
  let made = 0;
  const { list, added, skipped } = importFeeds(sample(), [
    { url: 'https://a.example.com/feed', title: 'again', folder: 'News' },
    { url: 'https://d.example.com/feed', title: 'Delta', site: null, folder: 'news' },
    { url: 'https://e.example.com/feed', title: 'Epsilon', site: null, folder: 'Sports' },
    { url: 'https://f.example.com/feed', title: 'Zeta', site: null, folder: 'Sports' },
    { url: 'https://g.example.com/feed', title: '', site: null, folder: null },
  ], () => `made-${++made}`);
  assert.equal(added, 4);
  assert.equal(skipped, 1);
  assert.deepEqual(list.folders.map((folder) => [folder.id, folder.name]), [['news', 'News'], ['fun', 'comics'], ['made-1', 'Sports']]);
  assert.deepEqual(list.feeds.slice(3).map((feed) => feed.folder), ['news', 'made-1', 'made-1', null]);
});

test('importing keeps an http address, and skips one already subscribed at https', () => {
  const { list, added, skipped } = importFeeds(sample(), [
    { url: 'http://a.example.com/feed', title: 'again', folder: null },
    { url: 'http://h.example.com/feed', title: 'Eta', site: 'http://h.example.com/', folder: null },
  ], () => 'unused');
  assert.equal(added, 1);
  assert.equal(skipped, 1);
  assert.deepEqual(list.feeds.at(-1), {
    id: feedId('http://h.example.com/feed'), url: 'http://h.example.com/feed', title: 'Eta', site: 'http://h.example.com/', folder: null,
  });
});

test('a stored list is read safely', () => {
  assert.deepEqual(normalizeSubscriptions(null), emptySubscriptions());
  assert.deepEqual(normalizeSubscriptions('nonsense'), emptySubscriptions());
  const list = normalizeSubscriptions({
    folders: [{ id: 'a', name: 'A' }, { id: 'a', name: 'again' }, { id: '', name: 'no id' }, null],
    feeds: [
      { id: '1', url: 'https://one/', title: 'One', site: 'https://one/', folder: 'a' },
      { id: '1', url: 'https://other/', title: 'Same ID' },
      { id: '2', url: 'https://one/', title: 'Same URL' },
      { id: '3', url: 'https://three/', title: 7, folder: 'missing' },
      { url: 'https://no-id/' },
      'not a feed',
    ],
  });
  assert.deepEqual(list, {
    folders: [{ id: 'a', name: 'A' }],
    feeds: [
      { id: '1', url: 'https://one/', title: 'One', site: 'https://one/', folder: 'a' },
      { id: '3', url: 'https://three/', title: '', site: null, folder: null },
    ],
  });
});

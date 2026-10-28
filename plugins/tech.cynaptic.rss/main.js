/**
 * RSS Feeds: a feed aggregator in a tab. Articles link out to the browser; there's no reader.
 * Every RSS tab shares one subscription list and its read marks (store.js); each tab remembers
 * its own view (views.js). Feeds are fetched while any RSS tab is open (refresher.js). The
 * article list is in list.js and the Feeds sheet in manage.js; this module ties them together.
 */
import { formatWhen } from './dates.js';
import { randomId } from './ids.js';
import { createArticleList } from './list.js';
import { setUpManager } from './manage.js';
import { createRefresher } from './refresher.js';
import { dueAt } from './schedule.js';
import { createStore } from './store.js';
import { feedWithId } from './subscriptions.js';
import {
  menuChoices, parseViewState, resolveView, rowsForView, statusText, unreadByFeed, unreadCounts, viewCount, viewFromValue,
  viewName, viewState, viewTitle, viewValue,
} from './views.js';

const $ = (id) => document.getElementById(id);
/** How often the tab looks for feeds that have come due. */
const CHECK_EVERY = 60 * 1000;

/** Reads XML with the page's parser; it never runs scripts or loads anything. */
const parseXML = (text) => new DOMParser().parseFromString(text, 'application/xml');
const fetch = (url, options) => brink.fetch(url, options);

const store = createStore({ synced: brink.storage.synced, local: brink.storage.local });
const refresher = createRefresher({
  store, fetch, parseXML, local: brink.storage.local, tab: randomId(), onActivity: () => scheduleRender(),
});

let view = parseViewState(brink.tab.state);
let loaded = false;
/** In All Unread, the rows read while it's been showing, kept until the view changes or the tab is shown again. */
const keep = new Set();
/** The rows the list shows now. */
let rows = [];

const list = createArticleList($('articles'), {
  onOpen(row) {
    if (row.article.link) brink.open(row.article.link).catch((error) => console.error('RSS: opening a link failed.', error));
    if (!row.read) setRead(row, true);
  },
  onToggle(row) {
    setRead(row, !row.read);
  },
});

const manager = setUpManager({
  store,
  fetch,
  parseXML,
  currentFolder: () => (view.kind === 'folder' ? view.id : null),
  onAdded: () => refresher.refreshDue(),
});

function setRead(row, read) {
  if (view.kind === 'unread') keep.add(row.key);
  store.setRead(row.feed.id, [row.article.id], read).catch((error) => console.error('RSS: saving read marks failed.', error));
}

/** Shows another view, and remembers it in the tab's state. */
function changeView(next) {
  view = next;
  keep.clear();
  list.reset();
  brink.tab.saveState(viewState(view)).catch((error) => console.error('RSS: saving the tab failed.', error));
  render();
}

// MARK: - Drawing

/** The view menu as last drawn, so it's only rebuilt when it changes (rebuilding closes it). */
let drawnMenu = '';
/** Whether a drawing is waiting for the next frame. */
let renderQueued = false;
let sentTitle;
let sentStatus;

function drawMenu(choices) {
  const signature = JSON.stringify(choices);
  const menu = $('view');
  if (signature !== drawnMenu) {
    drawnMenu = signature;
    const option = ({ value, label }) => new Option(label, value);
    menu.replaceChildren(...choices.map((choice) => {
      if (!choice.group) return option(choice);
      const group = document.createElement('optgroup');
      group.label = choice.group;
      group.append(...choice.choices.map(option));
      return group;
    }));
  }
  menu.value = viewValue(view);
}

/** The notice above the list: what's wrong with the feed the tab shows. */
function drawNotice() {
  const notice = $('notice');
  const state = view.kind === 'feed' ? store.stateOf(view.id) : null;
  let text = '';
  if (state?.gone) text = 'This feed is gone: its site says it no longer exists (410), so it isn’t fetched anymore.';
  else if (state?.failures > 0 && state.error) {
    text = `${state.error} Trying again at ${formatWhen(Math.max(dueAt(state, store.interval), Date.now()), Date.now())}.`;
  }
  notice.textContent = text;
  notice.hidden = text === '';
}

function drawEmpty() {
  const noFeeds = store.subscriptions.feeds.length === 0;
  let text = '';
  if (!loaded) text = '';
  else if (noFeeds) text = 'No feeds yet.';
  else if (rows.length === 0 && refresher.pending > 0) text = 'Refreshing…';
  else if (rows.length === 0 && view.kind === 'unread') text = 'No unread articles.';
  else if (rows.length === 0) text = 'No articles from the last 30 days.';
  $('empty-text').textContent = text;
  $('empty').hidden = text === '';
  $('empty-add').hidden = !(loaded && noFeeds);
  $('articles').hidden = rows.length === 0;
}

function render() {
  renderQueued = false;
  const subscriptions = store.subscriptions;
  const resolved = resolveView(view, subscriptions);
  if (resolved !== view) {
    // Its folder or feed was removed (here or in another tab).
    changeView(resolved);
    return;
  }
  const counts = unreadCounts(subscriptions, store);
  rows = rowsForView(view, { list: subscriptions, articlesOf: store.articlesOf, marksOf: store.marksOf, keep });
  drawMenu(menuChoices(subscriptions, counts, { problem: (feed) => Boolean(store.stateOf(feed.id)?.failures) }));
  list.show(rows);
  drawNotice();
  drawEmpty();

  const refreshing = refresher.pending > 0;
  $('refresh').classList.toggle('spinning', refreshing);
  $('refresh').setAttribute('aria-label', refreshing ? 'Refreshing' : 'Refresh');
  $('mark-all').disabled = !rows.some((row) => !row.read);
  $('mark-all').title = `Mark All in ${viewName(view, subscriptions)} as Read`;

  $('articles').setAttribute('aria-label', viewName(view, subscriptions));
  const title = viewTitle(view, subscriptions);
  let status = refreshing ? 'Refreshing…' : statusText(viewCount(view, counts));
  if (subscriptions.feeds.length === 0) status = null;
  if (title !== sentTitle) brink.tab.setTitle(title);
  if (status !== sentStatus) brink.tab.setStatus(status);
  sentTitle = title;
  sentStatus = status;
}

/**
 * Draws once, soon, however many changes come in meanwhile. A timer rather than an animation
 * frame, which a hidden web view doesn't get, so the tab's status keeps up while it's hidden.
 */
function scheduleRender() {
  if (renderQueued || !loaded) return;
  renderQueued = true;
  setTimeout(render, 0);
}

// MARK: - Controls

$('view').addEventListener('change', () => changeView(viewFromValue($('view').value)));

$('mark-all').addEventListener('click', () => {
  for (const [feedId, ids] of unreadByFeed(rows)) {
    if (!feedWithId(store.subscriptions, feedId)) continue;
    store.setRead(feedId, ids, true).catch((error) => console.error('RSS: saving read marks failed.', error));
  }
  keep.clear();
  render();
});

$('refresh').addEventListener('click', () => {
  keep.clear();
  refresher.refreshAll();
  render();
});

$('manage').addEventListener('click', () => manager.open());
// A key pressed with nothing focused goes to the list.
document.addEventListener('keydown', (event) => {
  if (event.target === document.body && !$('feeds').open) list.takeKey(event);
});
$('empty-add').addEventListener('click', () => manager.open({ adding: true }));

// MARK: - Keeping up

store.onChange(scheduleRender);
brink.on('storage', (detail) => store.handleStorage(detail));

/** Back in view: rows read meanwhile can go, and feeds that came due are fetched. */
function shown() {
  keep.clear();
  scheduleRender();
  refresher.refreshDue();
}
brink.on('show', shown);
// The tab took the keyboard focus: the list gets it, so the arrow keys work at once.
brink.on('focus', () => {
  if (document.activeElement === document.body || document.activeElement === null) list.focus();
  refresher.refreshDue();
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') shown();
});
// While the tab is open, shown or not, feeds are fetched as they come due; dates move on too.
setInterval(() => {
  refresher.refreshDue();
  scheduleRender();
}, CHECK_EVERY);

async function start() {
  await store.load();
  loaded = true;
  render();
  store.collectGarbage().catch((error) => console.error('RSS: tidying storage failed.', error));
  refresher.refreshDue();
}

start().catch((error) => console.error('RSS: starting failed.', error));

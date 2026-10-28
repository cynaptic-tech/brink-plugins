/**
 * The article list: a list box of rows (title, the feed's name and icon, the date, and the
 * summary's first line, all as text). Focus stays on the list, the selected row is its active
 * descendant: ↑ and ↓ (and Page Up, Page Down, Home, End) move, Return opens, Space marks read or
 * unread. A click opens; a click on the unread dot marks read or unread. Long lists are drawn a
 * page at a time, as they're scrolled or moved through.
 */
import { formatFullDate, formatRowDate } from './dates.js';
import { feedName, iconURL } from './subscriptions.js';
import { articleTime } from './articles.js';

/** How many rows are drawn at a time. */
const PAGE = 100;
/** How far from the bottom (in pixels) scrolling draws the next page. */
const NEAR_END = 600;

/** Icons that didn't load, so they aren't asked for again on every redraw. */
const missingIcons = new Set();

/**
 * A feed's icon: its site's favicon as an image, or, if it has none, the first letter of its
 * name. Decorative: the row says the feed's name.
 */
export function feedIcon(feed) {
  const url = iconURL(feed);
  const letter = () => {
    const span = document.createElement('span');
    span.className = 'icon letter';
    span.setAttribute('aria-hidden', 'true');
    span.textContent = Array.from(feedName(feed))[0]?.toLocaleUpperCase() ?? '';
    return span;
  };
  if (!url || missingIcons.has(url)) return letter();
  const image = document.createElement('img');
  image.className = 'icon';
  image.alt = '';
  image.decoding = 'async';
  image.loading = 'lazy';
  image.referrerPolicy = 'no-referrer';
  image.addEventListener('error', () => {
    missingIcons.add(url);
    image.replaceWith(letter());
  }, { once: true });
  image.src = url;
  return image;
}

/**
 * Sets up the list in `element` (a `<ul role="listbox">`). `onOpen(row)` opens a row's article;
 * `onToggle(row)` marks it read or unread. Returns `{ show(rows), focus() }`.
 */
export function createArticleList(element, { onOpen, onToggle }) {
  let rows = [];
  /** The selected row's key, kept across redraws. */
  let selectedKey = null;
  let drawn = 0;

  const indexOfKey = (key) => rows.findIndex((row) => row.key === key);

  function makeRow(row, index, now) {
    const { feed, article } = row;
    const item = document.createElement('li');
    item.id = `article-${index}`;
    item.className = row.read ? 'row read' : 'row unread';
    item.setAttribute('role', 'option');
    item.setAttribute('aria-selected', String(row.key === selectedKey));
    item.dataset.index = String(index);
    if (row.key === selectedKey) item.classList.add('selected');

    const dot = document.createElement('span');
    dot.className = 'dot';
    dot.setAttribute('aria-hidden', 'true');
    dot.title = row.read ? 'Mark as Unread' : 'Mark as Read';

    const time = articleTime(article);
    const full = formatFullDate(time);
    const meta = document.createElement('div');
    meta.className = 'meta';
    const name = document.createElement('span');
    name.className = 'feed';
    name.textContent = feedName(feed);
    const date = document.createElement('time');
    date.className = 'date';
    date.dateTime = new Date(time).toISOString();
    date.title = full;
    date.textContent = formatRowDate(time, now);
    meta.append(feedIcon(feed), name, date);

    const title = document.createElement('div');
    title.className = 'title';
    title.textContent = article.title || 'Untitled';

    const body = document.createElement('div');
    body.className = 'body';
    body.append(meta, title);
    if (article.summary) {
      const summary = document.createElement('div');
      summary.className = 'summary';
      summary.id = `summary-${index}`;
      summary.textContent = article.summary;
      body.append(summary);
      item.setAttribute('aria-describedby', summary.id);
    }
    item.setAttribute('aria-label', `${row.read ? '' : 'Unread. '}${article.title || 'Untitled'}. ${feedName(feed)}, ${full}.`);
    if (!article.link) item.classList.add('no-link');
    item.append(dot, body);
    return item;
  }

  /** Draws rows up to `count` (at least a page), keeping the scroll position. */
  function draw(count) {
    const now = Date.now();
    const target = Math.min(rows.length, Math.max(count, PAGE));
    const scroll = element.scrollTop;
    element.replaceChildren(...rows.slice(0, target).map((row, index) => makeRow(row, index, now)));
    drawn = target;
    element.scrollTop = scroll;
    showSelection(false);
  }

  /** Draws the next page, if there's more. */
  function drawMore() {
    if (drawn >= rows.length) return;
    const now = Date.now();
    const next = Math.min(rows.length, drawn + PAGE);
    element.append(...rows.slice(drawn, next).map((row, index) => makeRow(row, drawn + index, now)));
    drawn = next;
  }

  /** Marks the selected row, for the eye and for screen readers, and scrolls to it if `reveal`. */
  function showSelection(reveal) {
    const index = indexOfKey(selectedKey);
    for (const row of element.querySelectorAll('.selected')) {
      row.classList.remove('selected');
      row.setAttribute('aria-selected', 'false');
    }
    if (index < 0) {
      element.removeAttribute('aria-activedescendant');
      return;
    }
    while (index >= drawn && drawn < rows.length) drawMore();
    const row = document.getElementById(`article-${index}`);
    if (!row) return;
    row.classList.add('selected');
    row.setAttribute('aria-selected', 'true');
    element.setAttribute('aria-activedescendant', row.id);
    if (reveal) row.scrollIntoView({ block: 'nearest' });
  }

  function select(index) {
    if (rows.length === 0) return;
    selectedKey = rows[Math.min(Math.max(index, 0), rows.length - 1)].key;
    showSelection(true);
  }

  /** How many rows fit in the list's height, for Page Up and Page Down. */
  function pageSize() {
    const row = element.querySelector('.row');
    return row ? Math.max(1, Math.floor(element.clientHeight / row.offsetHeight) - 1) : 10;
  }

  /** The list's keys. Returns whether `event` was one of them. */
  function handleKey(event) {
    if (event.metaKey || event.ctrlKey || event.altKey) return false;
    const index = indexOfKey(selectedKey);
    const moves = {
      ArrowDown: index + 1,
      ArrowUp: index < 0 ? 0 : index - 1,
      PageDown: index + pageSize(),
      PageUp: index - pageSize(),
      Home: 0,
      End: rows.length - 1,
    };
    if (event.key in moves) {
      select(moves[event.key]);
    } else if (event.key === 'Enter' && index >= 0) {
      onOpen(rows[index]);
    } else if (event.key === ' ' && index >= 0) {
      onToggle(rows[index]);
    } else {
      return false;
    }
    event.preventDefault();
    return true;
  }

  element.addEventListener('keydown', handleKey);

  // Focus on the list selects a row, so the keys have something to act on.
  element.addEventListener('focus', () => {
    if (indexOfKey(selectedKey) < 0 && rows.length > 0) select(0);
  });

  element.addEventListener('click', (event) => {
    const item = event.target instanceof Element ? event.target.closest('li[data-index]') : null;
    if (!item) return;
    const index = Number(item.dataset.index);
    select(index);
    if (event.target.closest('.dot')) onToggle(rows[index]);
    else onOpen(rows[index]);
  });

  element.addEventListener('scroll', () => {
    if (element.scrollTop + element.clientHeight > element.scrollHeight - NEAR_END) drawMore();
  }, { passive: true });

  return {
    /**
     * Shows `rows` (views.js's). The selected row stays selected if it's still there; if it
     * went (read, in All Unread), the row now in its place is selected.
     */
    show(next) {
      const previousIndex = indexOfKey(selectedKey);
      rows = next;
      if (selectedKey !== null && indexOfKey(selectedKey) < 0) {
        selectedKey = rows.length > 0 && previousIndex >= 0 ? rows[Math.min(previousIndex, rows.length - 1)].key : null;
      }
      draw(drawn);
    },
    /** Scrolls back to the top and forgets the selection, for a new view. */
    reset() {
      selectedKey = null;
      drawn = 0;
      element.scrollTop = 0;
    },
    focus() {
      element.focus();
    },
    /**
     * Takes a key pressed while nothing in the page had focus (the tab just took the keyboard, or
     * a click landed on the toolbar's background): the list takes focus, and the key.
     */
    takeKey(event) {
      if (rows.length === 0 || !['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', 'Enter', ' '].includes(event.key)) return;
      // Taking focus selects the first row if none was; then the key has done its work.
      const hadSelection = indexOfKey(selectedKey) >= 0;
      element.focus();
      if (hadSelection && event.key !== ' ' && event.key !== 'Enter') handleKey(event);
      else event.preventDefault();
    },
  };
}

/**
 * The Feeds sheet: adding a feed (by its address or a site's), renaming, moving into folders and
 * removing feeds, folders, OPML import and export, and the refresh interval. A modal `<dialog>`,
 * so Escape closes it and focus stays in it. Everything it changes goes through the store, so
 * every RSS tab sees it.
 */
import { formatWhen } from './dates.js';
import { findFeed, normalizeInput } from './discover.js';
import { FeedError } from './feed.js';
import { feedIcon } from './list.js';
import { parseOPML, writeOPML } from './opml.js';
import { INTERVALS, afterSuccess, dueAt } from './schedule.js';
import { feedName, feedWithURL, feedsInFolder, newFolderName, sortedFeeds, sortedFolders } from './subscriptions.js';

const $ = (id) => document.getElementById(id);

/** An interval's label: "15 minutes", "1 hour", "24 hours". */
function intervalLabel(minutes) {
  if (minutes < 60) return `${minutes} minutes`;
  const hours = minutes / 60;
  return hours === 1 ? '1 hour' : `${hours} hours`;
}

/** What a feed's row says about its last fetch: its error and when it's tried again; null if all's well. */
export function problemText(state, interval, now) {
  if (!state) return null;
  if (state.gone) return 'Gone (410): the site removed this feed, so Brink no longer fetches it.';
  if (!state.failures || !state.error) return null;
  return `${state.error} Trying again at ${formatWhen(Math.max(dueAt(state, interval), now), now)}.`;
}

/**
 * Sets up the sheet. `store` is the store, `fetch` and `parseXML` what finding a feed needs,
 * `currentFolder()` the folder the tab shows (new feeds go in it), `onAdded()` is called after
 * feeds are added. Returns `{ open() }`.
 */
export function setUpManager({ store, fetch, parseXML, currentFolder, onAdded }) {
  const sheet = $('feeds');
  const list = $('feed-list');
  const addForm = $('add-form');
  const addInput = $('add-url');
  const addButton = $('add-button');
  const addMessage = $('add-message');
  const importMessage = $('import-message');
  const interval = $('interval');
  /** Set while the list is being edited, so a change from elsewhere doesn't redraw it under the cursor. */
  let redrawLater = false;
  /** The folder whose name should be focused after the next drawing (one just made). */
  let focusFolder = null;

  for (const minutes of INTERVALS) {
    const option = document.createElement('option');
    option.value = String(minutes);
    option.textContent = intervalLabel(minutes);
    interval.append(option);
  }
  interval.addEventListener('change', () => {
    store.setInterval(Number(interval.value)).catch((error) => console.error('RSS: saving the interval failed.', error));
  });

  function say(element, text, kind = '') {
    element.textContent = text;
    element.className = `message ${kind}`.trim();
  }

  // MARK: - Adding

  addForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const input = addInput.value.trim();
    if (input === '') return;
    try {
      const typed = feedWithURL(store.subscriptions, normalizeInput(input));
      if (typed) {
        say(addMessage, `You already have ${feedName(typed)}.`);
        return;
      }
      addButton.disabled = true;
      addInput.setAttribute('aria-busy', 'true');
      say(addMessage, 'Looking for a feed…');
      const found = await findFeed(input, { fetch, parseXML });
      const existing = feedWithURL(store.subscriptions, found.url);
      if (existing) {
        say(addMessage, `You already have ${feedName(existing)}.`);
        return;
      }
      await store.addFeed(
        { url: found.url, title: found.feed.title, site: found.feed.site, folder: currentFolder() },
        { state: afterSuccess(null, found.response, Date.now()), feed: found.feed },
      );
      addInput.value = '';
      say(addMessage, `Added ${found.feed.title || new URL(found.url).hostname}.`, 'done');
      onAdded();
    } catch (error) {
      if (!(error instanceof FeedError)) console.error('RSS: adding a feed failed.', error);
      say(addMessage, error instanceof FeedError ? error.message : 'The feed couldn’t be added.', 'problem');
    } finally {
      addButton.disabled = false;
      addInput.removeAttribute('aria-busy');
    }
  });

  // MARK: - The list of feeds

  function folderSelect(feed) {
    const select = document.createElement('select');
    select.className = 'feed-folder';
    select.setAttribute('aria-label', `Folder for ${feedName(feed)}`);
    const none = new Option('No Folder', '');
    select.append(none);
    for (const folder of sortedFolders(store.subscriptions)) select.append(new Option(folder.name || 'Untitled Folder', folder.id));
    select.value = feed.folder ?? '';
    select.addEventListener('change', () => {
      store.moveFeed(feed.id, select.value || null).catch((error) => console.error('RSS: moving a feed failed.', error));
    });
    return select;
  }

  /** A text field that saves on Return or on leaving it; Escape puts back what it was. */
  function nameField(value, label, save, placeholder = '') {
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'name-field';
    input.value = value;
    input.placeholder = placeholder;
    input.spellcheck = false;
    input.setAttribute('aria-label', label);
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        input.blur();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        input.value = value;
        input.blur();
      }
    });
    input.addEventListener('change', () => {
      if (input.value.trim() !== value.trim()) save(input.value).catch((error) => console.error('RSS: renaming failed.', error));
    });
    return input;
  }

  /** A Remove button that asks once: the first click turns it into Confirm. */
  function removeButton(feed) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'remove';
    const reset = () => {
      button.textContent = 'Remove';
      button.setAttribute('aria-label', `Remove ${feedName(feed)}`);
      button.classList.remove('confirming');
    };
    reset();
    button.addEventListener('click', () => {
      if (!button.classList.contains('confirming')) {
        button.textContent = 'Confirm';
        button.setAttribute('aria-label', `Confirm removing ${feedName(feed)}`);
        button.classList.add('confirming');
        return;
      }
      store.removeFeed(feed.id).catch((error) => console.error('RSS: removing a feed failed.', error));
    });
    button.addEventListener('blur', reset);
    return button;
  }

  function feedRow(feed) {
    const row = document.createElement('div');
    row.className = 'feed-row';
    row.setAttribute('role', 'listitem');
    const main = document.createElement('div');
    main.className = 'feed-main';
    const address = document.createElement('div');
    address.className = 'feed-url';
    address.textContent = feed.url.replace(/^https?:\/\//, '');
    address.title = feed.url;
    main.append(nameField(feed.title, `Name of ${feedName(feed)}`, (title) => store.renameFeed(feed.id, title), feedName(feed)), address);
    const problem = problemText(store.stateOf(feed.id), store.interval, Date.now());
    if (problem) {
      const note = document.createElement('div');
      note.className = store.stateOf(feed.id)?.gone ? 'feed-problem gone' : 'feed-problem';
      note.textContent = problem;
      main.append(note);
      row.classList.add('has-problem');
    }
    row.append(feedIcon(feed), main, folderSelect(feed), removeButton(feed));
    return row;
  }

  function folderGroup(folder) {
    const group = document.createElement('section');
    group.className = 'folder-group';
    const header = document.createElement('div');
    header.className = 'folder-row';
    const field = nameField(folder.name, 'Folder name', (name) => store.renameFolder(folder.id, name), 'Untitled Folder');
    field.dataset.folder = folder.id;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'remove';
    remove.textContent = 'Delete Folder';
    remove.title = 'Its feeds stay, in no folder';
    remove.setAttribute('aria-label', `Delete the folder ${folder.name || 'Untitled Folder'}; its feeds stay`);
    remove.addEventListener('click', () => {
      store.removeFolder(folder.id).catch((error) => console.error('RSS: deleting a folder failed.', error));
    });
    header.append(field, remove);
    const feeds = document.createElement('div');
    feeds.setAttribute('role', 'list');
    feeds.setAttribute('aria-label', folder.name || 'Untitled Folder');
    feeds.append(...feedsInFolder(store.subscriptions, folder.id).map(feedRow));
    if (!feeds.hasChildNodes()) {
      const empty = document.createElement('p');
      empty.className = 'folder-empty';
      empty.textContent = 'No feeds. Move one here with its folder menu.';
      feeds.append(empty);
    }
    group.append(header, feeds);
    return group;
  }

  function draw() {
    if (!sheet.open) return;
    if (list.contains(document.activeElement) && document.activeElement.matches('input')) {
      redrawLater = true;
      return;
    }
    redrawLater = false;
    const subscriptions = store.subscriptions;
    const groups = sortedFolders(subscriptions).map(folderGroup);
    const loose = feedsInFolder(subscriptions, null);
    if (loose.length > 0) {
      const group = document.createElement('section');
      group.className = 'folder-group loose';
      const feeds = document.createElement('div');
      feeds.setAttribute('role', 'list');
      feeds.setAttribute('aria-label', subscriptions.folders.length > 0 ? 'Feeds in no folder' : 'Feeds');
      feeds.append(...loose.map(feedRow));
      group.append(feeds);
      groups.push(group);
    }
    if (subscriptions.feeds.length === 0 && subscriptions.folders.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'folder-empty';
      empty.textContent = 'No feeds yet. Add one above, or import an OPML file from another reader.';
      groups.push(empty);
    }
    list.replaceChildren(...groups);
    interval.value = String(INTERVALS.includes(store.interval) ? store.interval : 30);
    $('export-opml').disabled = subscriptions.feeds.length === 0;
    if (focusFolder) {
      const field = list.querySelector(`input[data-folder="${CSS.escape(focusFolder)}"]`);
      focusFolder = null;
      field?.focus();
      field?.select();
    }
  }

  // Once editing ends, catch up with what changed meanwhile.
  list.addEventListener('focusout', () => {
    setTimeout(() => {
      if (redrawLater) draw();
    }, 0);
  });
  store.onChange(draw);

  $('new-folder').addEventListener('click', async () => {
    try {
      focusFolder = await store.addFolder(newFolderName(store.subscriptions));
      draw();
    } catch (error) {
      console.error('RSS: adding a folder failed.', error);
    }
  });

  // MARK: - OPML

  $('import-opml').addEventListener('click', () => $('import-file').click());
  $('import-file').addEventListener('change', async () => {
    const file = $('import-file').files[0];
    $('import-file').value = '';
    if (!file) return;
    try {
      const entries = parseOPML(await file.text(), { parseXML });
      if (entries.length === 0) {
        say(importMessage, 'That file has no feeds in it.', 'problem');
        return;
      }
      const { added, skipped } = await store.importFeeds(entries);
      const feeds = (count) => (count === 1 ? '1 feed' : `${count} feeds`);
      say(importMessage, `Imported ${feeds(added)}${skipped > 0 ? `; you already had ${feeds(skipped)}` : ''}.`, 'done');
      if (added > 0) onAdded();
    } catch (error) {
      if (!(error instanceof FeedError)) console.error('RSS: importing failed.', error);
      say(importMessage, error instanceof FeedError ? error.message : 'That file couldn’t be imported.', 'problem');
    }
  });

  $('export-opml').addEventListener('click', () => {
    const subscriptions = store.subscriptions;
    const opml = writeOPML({ feeds: sortedFeeds(subscriptions), folders: sortedFolders(subscriptions) });
    const url = URL.createObjectURL(new Blob([opml], { type: 'text/x-opml' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'RSS Feeds.opml';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60 * 1000);
  });

  // MARK: - Opening and closing

  $('feeds-done').addEventListener('click', () => sheet.close());
  // A click on the backdrop (outside the sheet's box) closes it, as clicking outside a popover does.
  sheet.addEventListener('click', (event) => {
    if (event.target !== sheet) return;
    const box = sheet.getBoundingClientRect();
    const inside = event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
    if (!inside) sheet.close();
  });

  return {
    /** Opens the sheet, with the add field focused when `adding`. */
    open({ adding = false } = {}) {
      say(addMessage, '');
      say(importMessage, '');
      sheet.showModal();
      draw();
      if (adding || store.subscriptions.feeds.length === 0) addInput.focus();
      else $('feeds-done').focus();
    },
  };
}

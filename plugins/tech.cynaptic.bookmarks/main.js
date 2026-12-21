/**
 * Bookmarks: a tab of bookmarked sites, in folders. Each tab has its own bookmarks, a set named
 * in its state (state.js) and kept in synced storage (store.js), so they're on each of the user's
 * Macs. The logic is in modules that tests run in Node: the tree and its changes (tree.js), undo
 * (history.js), where drags land (drop.js), addresses (address.js), titles (title.js) and the
 * bookmarks file browsers import and export (bookmarks-file.js). The outline is drawn by
 * outline.js, dragging is in drag.js and menus in menu.js; this module holds the tab together.
 */
import { addressesIn, displayAddress, isWebAddress, parseAddress } from './address.js';
import { isBookmarksFile, parseBookmarksFile, writeBookmarksFile } from './bookmarks-file.js';
import { setUpDragging } from './drag.js';
import { History } from './history.js';
import { commandKey, onMac, shortcuts } from './keys.js';
import { createMenu } from './menu.js';
import { createOutline } from './outline.js';
import { makeSetId, parseState, stateFor } from './state.js';
import { SetStore } from './store.js';
import { fetchTitle } from './title.js';
import { ROOT, Tree, isFolder, updatesOf, withFetchedTitle } from './tree.js';

const $ = (id) => document.getElementById(id);
const NOTICE_TIME = 6000;

// The page's hints are written for the Mac; a PC's keyboard has Ctrl in place of ⌘.
$('new-folder').title = `New Folder (${shortcuts.newFolder})`;
$('empty-hint').textContent = `Drag a link here, or copy one and paste it with ${shortcuts.paste}.`;

// MARK: - The tab's set

const saved = parseState(brink.tab.state);
const set = saved.set ?? makeSetId();
/** The folders that are open, oldest opened first (the state keeps the newest when it's full). */
const open = new Set(saved.open);
const store = new SetStore(brink.storage.synced, set);
let tree = new Tree(await store.load());
const history = new History();

/** The selected entry's ID, or null; the search; the row being edited, `{ id, field }`, or null. */
let selected = null;
let query = '';
let editing = null;

/** Saves the tab's set and open folders with Brink's session. A new tab names its set at once. */
function saveState() {
  for (const id of open) if (!tree.isFolder(id) || id === ROOT) open.delete(id);
  brink.tab.saveState(stateFor({ set, open: [...open] }))
    .catch((error) => console.error('Bookmarks: saving the tab failed.', error));
}
if (saved.set === null) saveState();

// MARK: - Saving

let busyTimer = null;
let busy = false;

/** Writes folders to storage, and says so if that fails. */
function save(updates) {
  if (!updates || updates.size === 0) return;
  store.save(updates).catch((error) => {
    console.error('Bookmarks: saving failed.', error);
    notify(error?.code === 'too-large'
      ? 'Couldn’t save: there’s no room left for more bookmarks.'
      : 'Couldn’t save the bookmarks. They’re here until the tab closes.');
  });
  watchSaving();
}

/** While saving takes more than a moment (a big import), closing the tab asks first. */
function watchSaving() {
  if (busyTimer !== null) return;
  const check = () => {
    if (store.saving) {
      if (!busy) brink.tab.setBusy('Bookmarks are still being saved.');
      busy = true;
      busyTimer = setTimeout(check, 250);
    } else {
      if (busy) brink.tab.setBusy(null);
      busy = false;
      busyTimer = null;
    }
  };
  busyTimer = setTimeout(check, 500);
}

// MARK: - Changing the bookmarks

/** Makes a change the user can undo: records it, saves it, and shows it. */
function commit(change, { selecting = true } = {}) {
  if (!change) return null;
  history.record(change);
  save(updatesOf(change));
  if (selecting && change.ids.length > 0) selected = change.ids[0];
  render();
  return change;
}

function undo() {
  const change = history.takeUndo();
  if (change) restored(change, tree.restore(change, 'before'));
}

function redo() {
  const change = history.takeRedo();
  if (change) restored(change, tree.restore(change, 'after'));
}

/** After undo or redo: saves, and shows what it was about, if it's still there. */
function restored(change, updates) {
  editing = null;
  save(updates);
  const id = change.ids.find((each) => tree.has(each));
  if (id !== undefined) reveal(id);
  else render();
}

/** Adds bookmarks for addresses, where new things go (or at `place`), and fetches their titles. */
function addAddresses(addresses, place = tree.insertionPoint(selected)) {
  clearSearch();
  const change = commit(tree.addBookmarks(place.parent, place.index, addresses.map((url) => ({ url }))));
  if (!change) return;
  reveal(change.ids[0]);
  for (const id of change.ids) fetchTitleFor(id);
}

/** Adds what was dragged in from another tab's set. */
function addNodes(nodes, place) {
  const usable = (list) => list.flatMap((node) => {
    if (Array.isArray(node?.children)) return [{ title: String(node.title ?? ''), added: node.added, children: usable(node.children) }];
    const url = parseAddress(node?.url);
    return url ? [{ title: String(node.title ?? ''), url, added: node.added }] : [];
  });
  clearSearch();
  const change = commit(tree.addNodes(place.parent, place.index, usable(nodes)));
  if (change) reveal(change.ids[0]);
}

/** Fetches a new bookmark's page once, for its title; until then, or if it fails, the address shows. */
async function fetchTitleFor(id) {
  const entry = tree.get(id);
  if (!entry || isFolder(entry) || !isWebAddress(entry.url)) return;
  let title = null;
  try {
    title = await fetchTitle(entry.url, (url, options) => brink.fetch(url, options));
  } catch (error) {
    console.info(`Bookmarks: no title for ${entry.url} (${error?.code ?? error?.message}).`);
  }
  if (!title) return;
  // In the undo list too, so undoing and redoing the add keeps the title.
  const patch = withFetchedTitle(id, entry.url, title);
  history.patch(patch);
  const updates = tree.patch(patch);
  if (updates) {
    save(updates);
    render();
  }
}

/** Adds a folder where new things go, and starts naming it. */
function newFolder(place = tree.insertionPoint(selected)) {
  clearSearch();
  const change = commit(tree.addFolder(place.parent, place.index));
  if (!change) return;
  reveal(change.ids[0]);
  startEditing(change.ids[0], 'title');
}

function move(id, place) {
  if (commit(tree.move(id, place.parent, place.index))) reveal(id);
}

/** Moves a row by the keyboard: "up", "down", "out" of its folder, or "in" the folder before it. */
function moveByKey(how, id) {
  const moves = {
    up: () => tree.shift(id, -1),
    down: () => tree.shift(id, 1),
    out: () => tree.moveOut(id),
    in: () => tree.moveIntoPrevious(id),
  };
  if (commit(moves[how]())) reveal(id);
}

/** Deletes a bookmark or folder, asking first for a folder with something in it. */
async function remove(id) {
  const entry = tree.get(id);
  if (!entry) return;
  if (isFolder(entry)) {
    const count = tree.count(id);
    if (count.bookmarks + count.folders > 0 && !(await confirmDelete(entry, count))) return;
  }
  const next = neighbor(id);
  if (commit(tree.remove(id), { selecting: false })) {
    selected = next;
    render();
    if (next) $('tree').focus();
  }
}

/** What to select once a row is gone: the row after it and what's in it, or else the one before. */
function neighbor(id) {
  const rows = currentRows();
  const index = rows.findIndex((row) => row.id === id);
  if (index < 0) return null;
  const after = rows.slice(index + 1).find((row) => row.depth <= rows[index].depth);
  return after?.id ?? rows[index - 1]?.id ?? null;
}

// MARK: - Opening

/** A click or Return: opens a bookmark, or opens or closes a folder. */
function activate(id) {
  const entry = tree.get(id);
  if (!entry) return;
  if (isFolder(entry)) {
    setOpen(id, !open.has(id));
    return;
  }
  brink.open(entry.url).catch((error) => {
    console.warn('Bookmarks: opening failed.', error);
    notify(`Brink can’t open ${displayAddress(entry.url)}.`);
  });
}

function setOpen(id, isOpen) {
  if (!tree.isFolder(id) || open.has(id) === isOpen) return;
  if (isOpen) {
    open.add(id);
  } else {
    open.delete(id);
    // The selection doesn't stay hidden in a closed folder.
    if (selected !== null && selected !== id && tree.isWithin(selected, id)) selected = id;
  }
  saveState();
  render();
}

/** Opens the folders an entry is in, selects it and scrolls to it. */
function reveal(id) {
  if (!tree.has(id)) return;
  let opened = false;
  for (const folder of tree.ancestors(id)) {
    if (!open.has(folder)) {
      open.add(folder);
      opened = true;
    }
  }
  if (opened) saveState();
  selected = id;
  render();
  outline.reveal(id);
}

// MARK: - Editing

function startEditing(id, field) {
  if (!tree.has(id)) return;
  editing = { id, field };
  selected = id;
  render();
  outline.reveal(id);
}

/**
 * The field in a row was finished with (Return, or the focus left it). Returns false to keep it
 * open: an address that isn't one, after Return.
 */
function commitEdit(id, field, value, { leaving }) {
  const entry = tree.get(id);
  const url = field === 'url' ? parseAddress(value) : null;
  if (field === 'url' && url === null) {
    notify(value.trim() === '' ? 'A bookmark needs an address.' : `“${value.trim()}” isn’t an address.`);
    if (!leaving) return false;
  }
  editing = null;
  if (entry && url !== null) {
    const change = commit(tree.setAddress(id, url));
    // A bookmark still showing its address gets the new page's title.
    if (change && entry.title === '') fetchTitleFor(id);
  } else if (entry && field === 'title') {
    // A folder keeps its name rather than having none; a bookmark without one shows its address.
    const title = value.trim();
    if (title !== '' || !isFolder(entry)) commit(tree.rename(id, title));
  }
  render();
  if (!leaving) $('tree').focus();
  return true;
}

function cancelEdit() {
  editing = null;
  render();
  $('tree').focus();
}

// MARK: - Searching

/** The rows of a search: its matches, flat, each with the titles of the folders it's in. */
function searchRows() {
  return tree.search(query).map(({ id, entry, path, parent, index }) => ({
    id, entry, path, parent, index, folder: false, depth: 0, size: 0, open: false, empty: false,
  }));
}

function currentRows() {
  return query.trim() === '' ? tree.rows(open) : searchRows();
}

$('search').addEventListener('input', () => {
  query = $('search').value;
  editing = null;
  // The first match is selected, so Return opens it.
  const rows = currentRows();
  if (query.trim() !== '' || !rows.some((row) => row.id === selected)) selected = rows[0]?.id ?? null;
  render(rows);
});

$('search').addEventListener('keydown', (event) => {
  if (event.key === 'ArrowDown' && currentRows().length > 0) {
    event.preventDefault();
    $('tree').focus();
  } else if (event.key === 'Enter') {
    event.preventDefault();
    if (selected !== null) activate(selected);
  } else if (event.key === 'Escape') {
    event.preventDefault();
    const found = query.trim() !== '' ? selected : null;
    clearSearch();
    if (found) reveal(found);
    $('tree').focus();
  }
});

/** Empties the search, showing the tree again. */
function clearSearch() {
  if (query === '' && $('search').value === '') return;
  query = '';
  $('search').value = '';
  render();
}

// MARK: - Drawing

const outline = createOutline($('tree'), {
  select(id) {
    selected = id;
    outline.select(id);
  },
  activate,
  setOpen,
  remove,
  move: moveByKey,
  menu: showContextMenu,
  commitEdit,
  cancelEdit,
  toSearch: () => $('search').focus(),
});

let sentStatus;

/** Draws the outline (`rows` when they're already made) and the tab's status line. */
function render(rows = currentRows()) {
  const searching = query.trim() !== '';
  if (selected !== null && !rows.some((row) => row.id === selected)) selected = null;
  outline.render(rows, { selected, editing, searching });
  $('empty').hidden = searching || tree.children(ROOT).length > 0;
  $('no-results').hidden = !searching || rows.length > 0;
  if (searching && rows.length === 0) $('no-results').textContent = `No bookmarks match “${query.trim()}”.`;

  // The tab's status line: how many there are, or how many match.
  const { bookmarks, folders } = tree.count();
  let status = null;
  if (searching) status = `${rows.length} of ${plural(bookmarks, 'bookmark')}`;
  else if (folders > 0) status = `${plural(bookmarks, 'bookmark')}, ${plural(folders, 'folder')}`;
  else if (bookmarks > 0) status = plural(bookmarks, 'bookmark');
  if (status !== sentStatus) brink.tab.setStatus(status);
  sentStatus = status;
}

function plural(count, noun) {
  return `${count.toLocaleString()} ${noun}${count === 1 ? '' : 's'}`;
}

// MARK: - Notices and asking

let noticeTimer = null;

/** Says what just happened, below the outline, for a few seconds. */
function notify(text) {
  const notice = $('notice');
  notice.textContent = text;
  notice.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => {
    notice.hidden = true;
  }, NOTICE_TIME);
}

/** Asks before deleting a folder with things in it. Resolves to whether to go ahead. */
function confirmDelete(folder, { bookmarks, folders }) {
  const dialog = $('confirm');
  const what = [bookmarks > 0 ? plural(bookmarks, 'bookmark') : null, folders > 0 ? plural(folders, 'folder') : null]
    .filter(Boolean)
    .join(' and ');
  $('confirm-title').textContent = `Delete “${folder.title || 'Untitled Folder'}”?`;
  $('confirm-message').textContent = `It holds ${what}. You can bring it back with ${shortcuts.undo}.`;
  return new Promise((resolve) => {
    const listening = new AbortController();
    const finish = (answer) => {
      listening.abort();
      if (dialog.open) dialog.close();
      resolve(answer);
    };
    $('confirm-ok').addEventListener('click', () => finish(true), { signal: listening.signal });
    $('confirm-cancel').addEventListener('click', () => finish(false), { signal: listening.signal });
    dialog.addEventListener('close', () => finish(false), { signal: listening.signal });
    dialog.showModal();
    $('confirm-ok').focus();
  });
}

// MARK: - Menus

const menu = createMenu($('menu'));

function showContextMenu(id, x, y) {
  const entry = id ? tree.get(id) : null;
  const searching = query.trim() !== '';
  let items;
  if (!entry) {
    items = [
      { label: 'New Folder', shortcut: shortcuts.newFolder, action: () => newFolder(tree.insertionPoint(null)) },
      '-',
      ...fileItems(),
    ];
  } else if (isFolder(entry)) {
    items = [
      { label: open.has(id) ? 'Collapse' : 'Expand', shortcut: shortcuts.open, action: () => activate(id) },
      '-',
      { label: 'Rename', action: () => startEditing(id, 'title') },
      { label: 'New Folder Inside', shortcut: shortcuts.newFolder, action: () => newFolder(tree.insertionPoint(id)) },
      '-',
      { label: 'Delete Folder', shortcut: shortcuts.delete, action: () => remove(id) },
    ];
  } else {
    items = [
      { label: 'Open', shortcut: shortcuts.open, action: () => activate(id) },
      { label: 'Copy Address', shortcut: shortcuts.copy, action: () => copyAddress(id) },
      ...(searching ? [{ label: 'Show in Folder', action: () => showInFolder(id) }] : []),
      '-',
      // Rows are renamed and readdressed in place, as Finder renames, so no ellipses.
      { label: 'Rename', action: () => startEditing(id, 'title') },
      { label: 'Edit Address', action: () => startEditing(id, 'url') },
      ...(searching ? [] : [{ label: 'New Folder', shortcut: shortcuts.newFolder, action: () => newFolder(tree.insertionPoint(id)) }]),
      '-',
      { label: 'Delete Bookmark', shortcut: shortcuts.delete, action: () => remove(id) },
    ];
  }
  menu.show(items, { x, y });
}

function fileItems() {
  return [
    { label: 'Import Bookmarks…', action: () => $('file').click() },
    { label: 'Export Bookmarks…', disabled: tree.children(ROOT).length === 0, action: exportFile },
  ];
}

$('more').addEventListener('click', () => menu.show(fileItems(), { anchor: $('more') }));
$('new-folder').addEventListener('click', () => newFolder());

/** Leaves the search and shows a result where it is in the tree. */
function showInFolder(id) {
  clearSearch();
  reveal(id);
  $('tree').focus();
}

function copyAddress(id) {
  const entry = tree.get(id);
  if (!entry || isFolder(entry)) return;
  navigator.clipboard.writeText(entry.url).catch(() => notify('Couldn’t copy the address.'));
}

// MARK: - Import and export

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

$('file').addEventListener('change', () => {
  const [file] = $('file').files;
  $('file').value = '';
  if (file) importFile(file);
});
$('import-button').addEventListener('click', () => $('file').click());

/** Imports a browser's bookmarks file into a new folder at the end, keeping its folders. */
async function importFile(file) {
  let text;
  try {
    text = await file.text();
  } catch {
    notify(`Couldn’t read “${file.name}”.`);
    return;
  }
  const parsed = parseBookmarksFile(text);
  if (!isBookmarksFile(text) || parsed.bookmarks + parsed.folders === 0) {
    notify(`“${file.name}” isn’t a bookmarks file a browser exported.`);
    return;
  }
  clearSearch();
  const node = { title: `Imported ${dateFormat.format(new Date())}`, added: Date.now(), children: parsed.children };
  const change = commit(tree.addNodes(ROOT, tree.children(ROOT).length, [node], 'Import'));
  if (!change) return;
  const [folder] = change.ids;
  open.add(folder);
  saveState();
  reveal(folder);
  $('tree').focus();
  const inFolders = parsed.folders > 0 ? ` in ${plural(parsed.folders, 'folder')}` : '';
  const left = parsed.skipped > 0 ? ` Left out ${plural(parsed.skipped, 'link')} Brink can’t open.` : '';
  notify(`Imported ${plural(parsed.bookmarks, 'bookmark')}${inFolders}.${left}`);
}

/** Exports every bookmark as a bookmarks file, through a download (Brink shows a save panel). */
function exportFile() {
  const blob = new Blob([writeBookmarksFile(tree.toNodes(ROOT))], { type: 'text/html' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = 'Bookmarks.html';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

// MARK: - Keys, paste and copy

/** Whether an element takes typing: the search field, a row's field, the paste catcher. */
function isTextField(target) {
  return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;
}

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && query !== '' && event.target === $('tree')) {
    // Out of a search, to where the selected result is in the tree.
    event.preventDefault();
    const found = selected;
    clearSearch();
    if (found) reveal(found);
    return;
  }
  if (!commandKey(event)) return;
  const key = event.key.toLowerCase();
  if (key === 'f') {
    event.preventDefault();
    $('search').focus();
    $('search').select();
  } else if (key === 'n' && event.shiftKey) {
    event.preventDefault();
    newFolder();
  } else if (isTextField(event.target) || $('confirm').open) {
    // Text fields undo, copy and paste their own text.
  } else if (key === 'z') {
    event.preventDefault();
    if (event.shiftKey) redo();
    else undo();
  } else if (key === 'y' && !onMac && !event.shiftKey) {
    event.preventDefault();
    redo();
  } else if (key === 'c' && selected !== null && !isFolder(tree.get(selected))) {
    event.preventDefault();
    copyAddress(selected);
  } else if (key === 'v' && onMac) {
    catchPaste();
  }
});

/**
 * ⌘V with nothing editable focused: Safari's engine sends a page no paste event then, so the
 * paste goes into a hidden text field for a moment, which gets one. The focus goes back after.
 */
let returnFocus = null;

function catchPaste() {
  returnFocus = document.activeElement;
  $('paste-catcher').value = '';
  $('paste-catcher').focus();
  setTimeout(endPaste, 100);
}

function endPaste() {
  if (document.activeElement === $('paste-catcher')) (returnFocus ?? $('tree')).focus();
  returnFocus = null;
}

document.addEventListener('paste', (event) => {
  if (isTextField(event.target) && event.target !== $('paste-catcher')) return;
  event.preventDefault();
  const data = event.clipboardData;
  const fromList = addressesIn(data?.getData('text/uri-list') ?? '');
  const addresses = fromList.length > 0 ? fromList : addressesIn(data?.getData('text/plain') ?? '');
  endPaste();
  if (addresses.length === 0) notify('There’s no address on the clipboard to bookmark.');
  else addAddresses(addresses);
});

// The engine Brink uses enables Paste where nothing is editable when the page asks for it.
document.addEventListener('beforepaste', (event) => {
  if (!isTextField(event.target)) event.preventDefault();
});

// MARK: - Clicks around the rows, dragging, and other tabs

$('scroller').addEventListener('click', (event) => {
  if (event.target === $('scroller') || event.target === $('tree')) {
    selected = null;
    outline.select(null);
  }
});

$('scroller').addEventListener('contextmenu', (event) => {
  event.preventDefault();
  selected = null;
  outline.select(null);
  showContextMenu(null, event.clientX, event.clientY);
});

setUpDragging({
  scroller: $('scroller'),
  treeElement: $('tree'),
  line: $('drop-line'),
  outline,
  current: () => ({ tree, set, searching: query.trim() !== '' }),
  actions: { move, addAddresses, addNodes, importFile, setOpen, notify },
});

// Another tab showing this set changed it: read it again. (A tab isn't told of its own changes.)
let reloadTimer = null;
brink.on('storage', ({ area, key }) => {
  if (area !== 'synced' || !store.owns(key)) return;
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(async () => {
    tree = new Tree(await store.load());
    history.clear();
    if (editing && !tree.has(editing.id)) editing = null;
    render();
  }, 150);
});

// The tab took the keyboard focus: the outline has it, so the keys work at once.
brink.on('focus', () => {
  if (document.activeElement === document.body || document.activeElement === null) $('tree').focus();
});

render();

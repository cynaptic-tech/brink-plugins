/**
 * A tab's bookmarks as a tree: folders nested to any depth, each holding bookmarks and folders in
 * order. It's kept as storage keeps it (store.js), a map from each folder's ID to its entries:
 *
 *   root      → [ { id: "k2x9f0q1", folder: true, title: "Work", added: 1761550000000 },
 *                 { id: "a1b2c3d4", url: "https://example.com/", title: "Example", added: … } ]
 *   k2x9f0q1  → [ … ]
 *
 * A bookmark is `{ id, url, title, added }` (an empty title until its page's is known, and the
 * address shows); a folder is `{ id, folder: true, title, added }`, its entries under its own ID.
 * `added` is milliseconds since 1970. Entries and the folders' lists are frozen and never changed
 * in place: each change makes new lists for the folders it touches, so a change can keep the
 * lists from before and after it, which is how ⌘Z undoes it (history.js) and what storage writes.
 *
 * Every change returns `{ label, ids, folders }`, or null when nothing changed: `ids` are the
 * entries it acted on, and `folders` maps each folder it touched to `{ before, after }`, its
 * entries before and after the change (null for a folder that didn't exist, or no longer does).
 * Tested in test/tree.test.mjs.
 */
import { matchesWords, searchWords } from './search.js';

/** The ID of the top folder, which every tree has and which can't be renamed, moved or deleted. */
export const ROOT = 'root';

/** What an entry's ID looks like: short, and safe in a storage key. */
const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const ID_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
const NO_ENTRIES = Object.freeze([]);

/** A random ID of lower-case letters and digits, for entries, folders and sets. */
export function makeId(length = 8) {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (byte) => ID_ALPHABET[byte % ID_ALPHABET.length]).join('');
}

/** Whether an entry is a folder. */
export function isFolder(entry) {
  return entry !== null && typeof entry === 'object' && entry.folder === true;
}

/**
 * An entry as storage gave it, checked: frozen, with a title, or null if it isn't one. Fields
 * this version doesn't know are kept, so a newer version's on another Mac aren't lost.
 */
function cleanEntry(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  if (typeof value.id !== 'string' || !ID_PATTERN.test(value.id) || value.id === ROOT) return null;
  const title = typeof value.title === 'string' ? value.title : '';
  if (value.folder !== true && (typeof value.url !== 'string' || value.url === '')) return null;
  return Object.freeze({ ...value, title });
}

/** `index` kept within a list of `length` entries, for inserting. */
function clampIndex(index, length) {
  return Number.isInteger(index) ? Math.min(Math.max(index, 0), length) : length;
}

/** `added` for a new entry, when it's a time. */
function addedField(added) {
  return Number.isFinite(added) && added > 0 ? { added } : {};
}

/**
 * The folders a change wrote, as storage saves them: folder ID → entries, or null for a folder to
 * delete. `side` is "after" for the change as made (or redone), "before" for it undone.
 */
export function updatesOf(change, side = 'after') {
  const updates = new Map();
  if (change) for (const [id, sides] of change.folders) updates.set(id, sides[side]);
  return updates;
}

/**
 * A function for `History.patch` and `Tree.patch` that gives the bookmark `id` at `url` the title
 * its page turned out to have, wherever it still has none.
 */
export function withFetchedTitle(id, url, title) {
  return (entry) => (entry.id === id && entry.url === url && entry.title === '' ? Object.freeze({ ...entry, title }) : entry);
}

/** `entries` with `patch` applied to each, or the same list if it changed none. */
export function patchEntries(entries, patch) {
  if (entries === null) return null;
  const patched = entries.map(patch);
  return patched.some((entry, index) => entry !== entries[index]) ? Object.freeze(patched) : entries;
}

export class Tree {
  /** Folder ID → its entries, for every folder in the tree (and only those). */
  #folders = new Map();
  /** Entry ID → the ID of the folder it's in, and entry ID → the entry; made again after each change. */
  #parents = new Map();
  #entries = new Map();
  #makeId;

  /**
   * A tree from its folders' entries, as storage holds them: a map from folder ID to a list.
   * Only what the root reaches counts. What doesn't make sense is left out: an entry that isn't
   * one, an ID that's already in the tree (an entry written to two folders by a save that stopped
   * partway), and a folder inside itself. `makeId` makes new entries' IDs (tests pass their own).
   */
  constructor(folders = new Map(), { makeId: idMaker = makeId } = {}) {
    this.#makeId = idMaker;
    const seen = new Set([ROOT]);
    const visit = (folderId) => {
      const stored = folders.get(folderId);
      const entries = [];
      for (const value of Array.isArray(stored) ? stored : []) {
        const entry = cleanEntry(value);
        if (entry === null || seen.has(entry.id)) continue;
        seen.add(entry.id);
        entries.push(entry);
      }
      this.#folders.set(folderId, Object.freeze(entries));
      for (const entry of entries) if (isFolder(entry)) visit(entry.id);
    };
    visit(ROOT);
    this.#reindex();
  }

  #reindex() {
    this.#parents.clear();
    this.#entries.clear();
    const walk = (folderId) => {
      for (const entry of this.#folders.get(folderId) ?? NO_ENTRIES) {
        this.#parents.set(entry.id, folderId);
        this.#entries.set(entry.id, entry);
        if (isFolder(entry)) walk(entry.id);
      }
    };
    walk(ROOT);
  }

  // MARK: - Reading

  /** Whether there's an entry (or the root) with this ID. */
  has(id) {
    return id === ROOT || this.#entries.has(id);
  }

  /** The entry with this ID, or null. */
  get(id) {
    return this.#entries.get(id) ?? null;
  }

  /** Whether `id` is a folder (the root is one). */
  isFolder(id) {
    return id === ROOT || isFolder(this.get(id));
  }

  /** The ID of the folder an entry is in, or null for the root or an entry that isn't there. */
  parentOf(id) {
    return this.#parents.get(id) ?? null;
  }

  /** Where an entry is in its folder, or -1. */
  indexOf(id) {
    const parent = this.parentOf(id);
    return parent === null ? -1 : this.children(parent).findIndex((entry) => entry.id === id);
  }

  /** A folder's entries, in order; none for anything that isn't a folder. */
  children(folderId = ROOT) {
    return this.#folders.get(folderId) ?? NO_ENTRIES;
  }

  /** Whether `id` is `folderId` or anywhere inside it. */
  isWithin(id, folderId) {
    for (let at = id; at !== null; at = this.parentOf(at)) {
      if (at === folderId) return true;
    }
    return false;
  }

  /** The IDs of the folders an entry is in, outermost first, not counting the root. */
  ancestors(id) {
    const folders = [];
    for (let at = this.parentOf(id); at !== null && at !== ROOT; at = this.parentOf(at)) folders.unshift(at);
    return folders;
  }

  /** The titles of the folders an entry is in, outermost first: where it is. */
  path(id) {
    return this.ancestors(id).map((folderId) => this.get(folderId).title);
  }

  /** How many bookmarks and folders a folder holds, at any depth. */
  count(folderId = ROOT) {
    let bookmarks = 0;
    let folders = 0;
    for (const id of this.#foldersWithin(folderId)) {
      for (const entry of this.children(id)) {
        if (isFolder(entry)) folders++;
        else bookmarks++;
      }
    }
    return { bookmarks, folders };
  }

  /** A folder's ID and those of every folder inside it, at any depth. */
  #foldersWithin(folderId) {
    const ids = [folderId];
    for (let i = 0; i < ids.length; i++) {
      for (const entry of this.children(ids[i])) if (isFolder(entry)) ids.push(entry.id);
    }
    return ids;
  }

  /**
   * The rows an outline shows when the folders in `open` (a set of IDs) are open: every entry of
   * the root, and of each open folder under its folder's row, depth first. Each row is `{ id,
   * entry, folder, depth, parent, index, size, open, empty }`: `index` is where the entry is in its
   * folder `parent`, of `size` entries; `open` and `empty` are a folder's.
   */
  rows(open) {
    const rows = [];
    const walk = (folderId, depth) => {
      const entries = this.children(folderId);
      entries.forEach((entry, index) => {
        const folder = isFolder(entry);
        const isOpen = folder && open.has(entry.id);
        rows.push({
          id: entry.id, entry, folder, depth, parent: folderId, index, size: entries.length,
          open: isOpen, empty: folder && this.children(entry.id).length === 0,
        });
        if (isOpen) walk(entry.id, depth + 1);
      });
    };
    walk(ROOT, 0);
    return rows;
  }

  /**
   * The bookmarks matching a search, in the tree's order, each `{ id, entry, path, parent, index
   * }` with `path` the titles of the folders it's in, and `parent` and `index` where it is. None
   * for an empty search.
   */
  search(query) {
    const words = searchWords(query);
    const results = [];
    if (words.length === 0) return results;
    const walk = (folderId, path) => {
      this.children(folderId).forEach((entry, index) => {
        if (isFolder(entry)) walk(entry.id, [...path, entry.title]);
        else if (matchesWords(entry, words)) results.push({ id: entry.id, entry, path, parent: folderId, index });
      });
    };
    walk(ROOT, []);
    return results;
  }

  /**
   * Where something new goes, given what's selected: at the end of a selected folder, after a
   * selected bookmark, or at the end of the root when nothing is. `{ parent, index }`.
   */
  insertionPoint(selectedId) {
    if (selectedId && selectedId !== ROOT && this.has(selectedId)) {
      if (this.isFolder(selectedId)) return { parent: selectedId, index: this.children(selectedId).length };
      return { parent: this.parentOf(selectedId), index: this.indexOf(selectedId) + 1 };
    }
    return { parent: ROOT, index: this.children(ROOT).length };
  }

  /**
   * A folder's contents as nodes, as the bookmarks file has them (bookmarks-file.js): a bookmark
   * `{ title, url, added }`, a folder `{ title, added, children }`.
   */
  toNodes(folderId = ROOT) {
    return this.children(folderId).map((entry) => (isFolder(entry)
      ? { title: entry.title, added: entry.added ?? null, children: this.toNodes(entry.id) }
      : { title: entry.title, url: entry.url, added: entry.added ?? null }));
  }

  // MARK: - Changing

  /** A new ID, not one in the tree or in `taken` (which it's added to). */
  #newId(taken) {
    let id;
    do {
      id = this.#makeId();
    } while (id === ROOT || this.#entries.has(id) || this.#folders.has(id) || taken.has(id));
    taken.add(id);
    return id;
  }

  /** Makes a change: sets each folder in `updates` to its new entries (null deletes it). */
  #commit(label, ids, updates) {
    const folders = new Map();
    for (const [id, after] of updates) {
      folders.set(id, { before: this.#folders.get(id) ?? null, after: after === null ? null : Object.freeze(after) });
    }
    this.#write(folders, 'after');
    return { label, ids, folders };
  }

  #write(folders, side) {
    for (const [id, sides] of folders) {
      if (sides[side] === null) this.#folders.delete(id);
      else this.#folders.set(id, sides[side]);
    }
    this.#reindex();
  }

  /**
   * Puts the folders a change touched back as they were before it (`side` "before", to undo it)
   * or after it (`side` "after", to redo it). Returns what to save.
   */
  restore(change, side) {
    this.#write(change.folders, side);
    return updatesOf(change, side);
  }

  /** `entries` with `entry` put in at `index`. */
  #inserting(entries, index, ...added) {
    const list = [...entries];
    list.splice(clampIndex(index, list.length), 0, ...added);
    return list;
  }

  /**
   * Adds bookmarks (`{ url, title, added }`; the title can be empty) to a folder at `index`
   * (the end when left out), in order.
   */
  addBookmarks(parentId, index, bookmarks, now = Date.now()) {
    if (!this.isFolder(parentId) || bookmarks.length === 0) return null;
    const taken = new Set();
    const entries = bookmarks.map(({ url, title = '', added = now }) => Object.freeze({
      id: this.#newId(taken), url, title, ...addedField(added),
    }));
    const label = entries.length === 1 ? 'Add Bookmark' : 'Add Bookmarks';
    return this.#commit(label, entries.map((entry) => entry.id), new Map([
      [parentId, this.#inserting(this.children(parentId), index, ...entries)],
    ]));
  }

  /** Adds an empty folder to a folder at `index`. */
  addFolder(parentId, index, title = 'New Folder', now = Date.now()) {
    if (!this.isFolder(parentId)) return null;
    const entry = Object.freeze({ id: this.#newId(new Set()), folder: true, title, ...addedField(now) });
    return this.#commit('New Folder', [entry.id], new Map([
      [parentId, this.#inserting(this.children(parentId), index, entry)],
      [entry.id, []],
    ]));
  }

  /**
   * Adds nodes (bookmarks `{ title, url, added }` and folders `{ title, added, children }`, as a
   * bookmarks file holds them) to a folder at `index`, with new IDs: an import, or bookmarks
   * dragged in from another tab's set.
   */
  addNodes(parentId, index, nodes, label = 'Add') {
    if (!this.isFolder(parentId) || nodes.length === 0) return null;
    const updates = new Map();
    const taken = new Set();
    const usable = (node) => node !== null && typeof node === 'object' && (Array.isArray(node.children) || typeof node.url === 'string');
    const build = (list) => list.filter(usable).map((node) => {
      const id = this.#newId(taken);
      const title = typeof node.title === 'string' ? node.title : '';
      if (Array.isArray(node.children)) {
        updates.set(id, build(node.children));
        return Object.freeze({ id, folder: true, title, ...addedField(node.added) });
      }
      return Object.freeze({ id, url: node.url, title, ...addedField(node.added) });
    });
    const entries = build(nodes);
    if (entries.length === 0) return null;
    updates.set(parentId, this.#inserting(this.children(parentId), index, ...entries));
    return this.#commit(label, entries.map((entry) => entry.id), updates);
  }

  /** Puts an entry in place of the one with its ID. */
  #replace(entry, label) {
    const parentId = this.parentOf(entry.id);
    const entries = this.children(parentId).map((old) => (old.id === entry.id ? Object.freeze(entry) : old));
    return this.#commit(label, [entry.id], new Map([[parentId, entries]]));
  }

  /** Renames a bookmark or folder. */
  rename(id, title) {
    const entry = this.get(id);
    if (entry === null || entry.title === title) return null;
    return this.#replace({ ...entry, title }, isFolder(entry) ? 'Rename Folder' : 'Rename Bookmark');
  }

  /** Changes a bookmark's address. */
  setAddress(id, url) {
    const entry = this.get(id);
    if (entry === null || isFolder(entry) || entry.url === url) return null;
    return this.#replace({ ...entry, url }, 'Change Address');
  }

  /**
   * Applies `patch` (an entry → the entry, or a new one) to every entry, outside the undo list:
   * a fetched title arriving (`withFetchedTitle`). Returns what to save, or null if nothing changed.
   */
  patch(patch) {
    const updates = new Map();
    for (const [id, entries] of this.#folders) {
      const patched = patchEntries(entries, patch);
      if (patched !== entries) updates.set(id, patched);
    }
    if (updates.size === 0) return null;
    return updatesOf(this.#commit('Patch', [], updates));
  }

  /**
   * Moves an entry to a folder, to go before what's at `index` there now (the end when it's past
   * the last). Null if it's already there, or if a folder would go inside itself.
   */
  move(id, parentId, index) {
    const entry = this.get(id);
    if (entry === null || !this.isFolder(parentId)) return null;
    if (isFolder(entry) && this.isWithin(parentId, id)) return null;
    const fromId = this.parentOf(id);
    const from = this.children(fromId);
    const fromIndex = from.indexOf(entry);
    const without = from.filter((other) => other !== entry);
    if (fromId === parentId) {
      let to = clampIndex(index, from.length);
      if (to > fromIndex) to -= 1;
      if (to === fromIndex) return null;
      return this.#commit('Move', [id], new Map([[fromId, this.#inserting(without, to, entry)]]));
    }
    return this.#commit('Move', [id], new Map([
      [parentId, this.#inserting(this.children(parentId), index, entry)],
      [fromId, without],
    ]));
  }

  /** Moves an entry one place up (`by` −1) or down (1) in its folder; null at the end. */
  shift(id, by) {
    const parentId = this.parentOf(id);
    const index = this.indexOf(id);
    if (parentId === null || index + by < 0 || index + by >= this.children(parentId).length) return null;
    return this.move(id, parentId, by > 0 ? index + 2 : index - 1);
  }

  /** Moves an entry out of its folder, to just after the folder; null in the root. */
  moveOut(id) {
    const parentId = this.parentOf(id);
    if (parentId === null || parentId === ROOT) return null;
    return this.move(id, this.parentOf(parentId), this.indexOf(parentId) + 1);
  }

  /** Moves an entry into the folder just before it, at the end; null if what's before isn't a folder. */
  moveIntoPrevious(id) {
    const index = this.indexOf(id);
    if (index <= 0) return null;
    const previous = this.children(this.parentOf(id))[index - 1];
    if (!isFolder(previous)) return null;
    return this.move(id, previous.id, this.children(previous.id).length);
  }

  /** Deletes a bookmark, or a folder with everything in it. */
  remove(id) {
    const entry = this.get(id);
    if (entry === null) return null;
    const parentId = this.parentOf(id);
    const updates = new Map([[parentId, this.children(parentId).filter((other) => other.id !== id)]]);
    if (isFolder(entry)) {
      for (const folderId of this.#foldersWithin(id)) updates.set(folderId, null);
    }
    return this.#commit(isFolder(entry) ? 'Delete Folder' : 'Delete Bookmark', [id], updates);
  }
}

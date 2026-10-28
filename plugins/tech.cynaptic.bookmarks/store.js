/**
 * Where a tab's bookmarks are kept: in `brink.storage.synced`, so they're on each of the user's
 * Macs, under a prefix for the tab's set (its state names the set: state.js). Each folder is a
 * key holding its entries in order (tree.js), so a change writes only the folders it touched:
 *
 *   sets/k2x9f0q1ab/folders/root        { "children": [ … ] }
 *   sets/k2x9f0q1ab/folders/a1b2c3d4    { "children": [ … ], "parts": 2 }
 *   sets/k2x9f0q1ab/folders/a1b2c3d4/1  { "children": [ … ] }
 *
 * Brink takes values of up to 256 KB, so a folder too big for one (a few thousand bookmarks) is
 * split into parts: the first says how many there are. Keys are short (Brink's limit is 1 KB),
 * and a set can grow until the plugin's 20 MB is used. Tested in test/store.test.mjs.
 */

/** The most JSON a part holds, well under Brink's 256 KB per value. */
export const PART_LIMIT = 200 * 1024;

const encoder = new TextEncoder();
const byteLength = (text) => encoder.encode(text).length;

/** The prefix of every key of a set. */
export function setPrefix(set) {
  return `sets/${set}/`;
}

/** The key holding part `part` of a folder's entries. */
export function folderKey(set, folder, part = 0) {
  const key = `sets/${set}/folders/${folder}`;
  return part === 0 ? key : `${key}/${part}`;
}

/** The folder and part a key holds (`{ folder, part }`), or null for a key that isn't a set's folder. */
export function readFolderKey(set, key) {
  const prefix = `sets/${set}/folders/`;
  if (!key.startsWith(prefix)) return null;
  const [folder, part, ...rest] = key.slice(prefix.length).split('/');
  if (folder === '' || rest.length > 0) return null;
  if (part === undefined) return { folder, part: 0 };
  return /^[1-9]\d{0,5}$/.test(part) ? { folder, part: Number(part) } : null;
}

/**
 * A folder's entries as the values of its keys: one `{ children }`, or, past `limit` bytes of
 * JSON, several, the first `{ children, parts }`.
 */
export function encodeFolder(entries, limit = PART_LIMIT) {
  const parts = [[]];
  let size = 0;
  for (const entry of entries) {
    const entrySize = byteLength(JSON.stringify(entry)) + 1;
    if (size + entrySize > limit && parts[parts.length - 1].length > 0) {
      parts.push([]);
      size = 0;
    }
    parts[parts.length - 1].push(entry);
    size += entrySize;
  }
  return parts.map((children, index) => (index === 0 && parts.length > 1 ? { children, parts: parts.length } : { children }));
}

/** How many parts a folder's first value says it has. */
function partCount(first) {
  return Number.isInteger(first?.parts) && first.parts > 1 ? first.parts : 1;
}

/**
 * A folder's entries from its parts' values, in order (missing parts are skipped), or null if
 * the first isn't a folder's value.
 */
export function decodeFolder(values) {
  const first = values[0];
  if (first === null || typeof first !== 'object' || !Array.isArray(first.children)) return null;
  const entries = [...first.children];
  for (let part = 1; part < partCount(first); part++) {
    const value = values[part];
    if (value !== null && typeof value === 'object' && Array.isArray(value.children)) entries.push(...value.children);
  }
  return entries;
}

/**
 * One set's folders in a storage area (`brink.storage.synced`, or a stand-in in tests). It
 * remembers how many parts each folder has stored and how many entries, to write in a safe order
 * and to remove parts a folder no longer needs.
 */
export class SetStore {
  #area;
  #set;
  /** Folder ID → how many keys it has stored (its parts, including any left over). */
  #parts = new Map();
  /** Folder ID → how many entries it has stored. */
  #sizes = new Map();
  #queue = Promise.resolve();
  #waiting = 0;

  constructor(area, set) {
    this.#area = area;
    this.#set = set;
  }

  get set() {
    return this.#set;
  }

  /** Whether writes are still going on. */
  get saving() {
    return this.#waiting > 0;
  }

  /** Whether a storage key is one of this set's (another tab of the set changed it). */
  owns(key) {
    return key.startsWith(setPrefix(this.#set));
  }

  /** Reads the set: a map from folder ID to its entries, for `new Tree(…)`. A new set has none. */
  async load() {
    const keys = await this.#area.keys(`sets/${this.#set}/folders/`);
    this.#parts.clear();
    this.#sizes.clear();
    for (const key of keys) {
      const found = readFolderKey(this.#set, key);
      if (found) this.#parts.set(found.folder, Math.max(this.#parts.get(found.folder) ?? 0, found.part + 1));
    }
    const folders = new Map();
    await Promise.all([...this.#parts.keys()].map(async (folder) => {
      const first = await this.#area.get(folderKey(this.#set, folder));
      const rest = await Promise.all(Array.from({ length: partCount(first) - 1 }, (_, i) => this.#area.get(folderKey(this.#set, folder, i + 1))));
      const entries = decodeFolder([first, ...rest]);
      if (entries === null) return;
      folders.set(folder, entries);
      this.#sizes.set(folder, entries.length);
    }));
    return folders;
  }

  /**
   * Saves folders (folder ID → entries, or null to delete the folder), after any saves still
   * going on. Resolves when they're written; rejects as the storage area does (`too-large` when
   * the plugin's storage is full).
   */
  save(updates) {
    this.#waiting++;
    const run = this.#queue.then(() => this.#write(updates)).finally(() => {
      this.#waiting--;
    });
    this.#queue = run.catch(() => {});
    return run;
  }

  /**
   * Writes new folders first, each before the new folder holding it (nothing points at them yet),
   * then the folders already stored that gain entries, then those that lose them, then deletes.
   * If Brink stops partway, a moved entry is then in two folders (and the tree keeps the first it
   * meets) rather than in none, and a folder never points at one that was never written.
   */
  async #write(updates) {
    const fresh = new Map();
    const stored = [];
    const deleted = [];
    for (const [folder, entries] of updates) {
      if (entries === null) deleted.push(folder);
      else if (this.#parts.has(folder)) stored.push([folder, entries]);
      else fresh.set(folder, entries);
    }
    const holdsFresh = (entries) => entries.some((entry) => entry?.folder === true && fresh.has(entry.id));
    while (fresh.size > 0) {
      // The new folders that hold no other new folder still to write, together.
      let ready = [...fresh].filter(([, entries]) => !holdsFresh(entries));
      if (ready.length === 0) ready = [...fresh]; // Only a folder inside itself could do this; write them anyway.
      await Promise.all(ready.map(([folder, entries]) => this.#writeFolder(folder, entries)));
      for (const [folder] of ready) fresh.delete(folder);
    }
    const gain = ([folder, entries]) => entries.length - (this.#sizes.get(folder) ?? 0);
    stored.sort((a, b) => gain(b) - gain(a));
    for (const [folder, entries] of stored) await this.#writeFolder(folder, entries);
    await Promise.all(deleted.map((folder) => this.#removeFolder(folder)));
  }

  /** Writes a folder's parts, the first last (it says how many there are), then removes any left over. */
  async #writeFolder(folder, entries) {
    const values = encodeFolder(entries);
    for (let part = values.length - 1; part >= 0; part--) {
      await this.#area.set(folderKey(this.#set, folder, part), values[part]);
    }
    // Until the extra parts are gone, they're still counted, so a failed remove is tried again next time.
    const had = this.#parts.get(folder) ?? 0;
    this.#parts.set(folder, Math.max(had, values.length));
    for (let part = values.length; part < had; part++) await this.#area.remove(folderKey(this.#set, folder, part));
    this.#parts.set(folder, values.length);
    this.#sizes.set(folder, entries.length);
  }

  async #removeFolder(folder) {
    const had = this.#parts.get(folder) ?? 1;
    for (let part = had - 1; part >= 0; part--) await this.#area.remove(folderKey(this.#set, folder, part));
    this.#parts.delete(folder);
    this.#sizes.delete(folder);
  }
}

/**
 * Read marks: which articles have been read, kept in `storage.synced` so they follow the user to
 * their other Macs, one record per feed under `read/<feed ID>` (store.js):
 *
 *   { "url": "https://example.com/feed.xml", "read": { "<article ID>": 1792857600000 } }
 *
 * A mark names its article by the article's ID (ids.js), with when it was read, not by anything
 * stored with the article: articles stay on each Mac, so a mark can arrive before its article
 * does, and applies when it's fetched. In memory, `read` is a Map. Tested in test/marks.test.mjs.
 */

const DAY = 24 * 60 * 60 * 1000;

/** A mark goes once it's this old and its article is no longer kept. */
export const MARK_AGE = 30 * DAY;
/** At most this many marks are kept per feed; the oldest go first. */
export const MARK_LIMIT = 1000;

export function emptyMarks(url = '') {
  return { url, read: new Map() };
}

/** A stored record as marks in memory. Anything that isn't a mark is dropped. */
export function marksFromStorage(value) {
  if (value === null || typeof value !== 'object') return emptyMarks();
  const read = new Map();
  if (value.read !== null && typeof value.read === 'object') {
    for (const [id, time] of Object.entries(value.read)) {
      if (typeof time === 'number' && Number.isFinite(time)) read.set(id, time);
    }
  }
  return { url: typeof value.url === 'string' ? value.url : '', read };
}

/** Marks as stored. (`Object.fromEntries` makes own properties, so an article with the ID `__proto__` is safe.) */
export function marksForStorage(marks) {
  return { url: marks.url, read: Object.fromEntries(marks.read) };
}

export function isRead(marks, id) {
  return Boolean(marks?.read.has(id));
}

/** Marks with `ids` marked read (at `now`) or unread. Already-read articles keep when they were read. */
export function withMarks(marks, ids, read, now) {
  const next = new Map(marks.read);
  for (const id of ids) {
    if (!read) next.delete(id);
    else if (!next.has(id)) next.set(id, now);
  }
  return { ...marks, read: next };
}

/**
 * Marks without those whose articles were dropped: a mark goes when it's over 30 days old and
 * its article isn't in `kept` (a Set of the IDs of the articles this Mac keeps). Beyond 1,000,
 * the oldest go, those whose articles aren't kept first. Returns `{ marks, changed }`.
 */
export function pruneMarks(marks, kept, now) {
  const cutoff = now - MARK_AGE;
  let entries = [...marks.read].filter(([id, time]) => kept.has(id) || time >= cutoff);
  if (entries.length > MARK_LIMIT) {
    entries.sort(([idA, timeA], [idB, timeB]) => Number(kept.has(idB)) - Number(kept.has(idA)) || timeB - timeA);
    entries = entries.slice(0, MARK_LIMIT);
  }
  if (entries.length === marks.read.size) return { marks, changed: false };
  return { marks: { ...marks, read: new Map(entries) }, changed: true };
}

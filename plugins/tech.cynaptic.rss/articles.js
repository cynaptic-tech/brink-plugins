/**
 * A feed's articles as this Mac keeps them, in `storage.local` under `articles/<feed ID>`
 * (store.js): what was fetched, merged with what was there, without anything over 30 days old,
 * and small enough to store. Tested in test/articles.test.mjs.
 *
 *   { "articles": [{ "id", "title", "link", "date", "seen", "summary" }], "retired": ["2k4j…"] }
 *
 * - `date` is the feed's date for the article, or null; `seen` is when it was first fetched. An
 *   article's time is its date, or when it was seen if it has none.
 * - `retired` holds hashes of the IDs of articles dropped (for age, or to keep to the limit)
 *   while the feed still lists them, so the next fetch doesn't bring them back as new. A hash
 *   leaves the list once the feed stops listing its article.
 */
import { hash } from './ids.js';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/** Articles older than this are dropped. */
export const ARTICLE_AGE = 30 * DAY;
/** At most this many articles are kept per feed, the newest. */
export const ARTICLE_LIMIT = 200;
/** A feed's record is kept under this many bytes of JSON (a stored value can be 256 KB). */
export const RECORD_BUDGET = 192 * 1024;
/** At most this many retired hashes are kept per feed. */
export const RETIRED_LIMIT = 4000;

const encoder = new TextEncoder();

export function emptyRecord() {
  return { articles: [], retired: [] };
}

/** When an article is from: its date, else when it was first seen. */
export function articleTime(article) {
  return article.date ?? article.seen;
}

/** Newest first; ties by ID, so the order is stable. */
export function newestFirst(a, b) {
  return articleTime(b) - articleTime(a) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

const isTime = (value) => typeof value === 'number' && Number.isFinite(value);
const textOr = (value, fallback) => (typeof value === 'string' ? value : fallback);

/** A stored record made safe to use: articles that aren't right dropped. */
export function normalizeRecord(value) {
  if (value === null || typeof value !== 'object') return emptyRecord();
  const articles = [];
  const ids = new Set();
  for (const article of Array.isArray(value.articles) ? value.articles : []) {
    if (!article || typeof article.id !== 'string' || ids.has(article.id) || !isTime(article.seen)) continue;
    ids.add(article.id);
    articles.push({
      id: article.id,
      title: textOr(article.title, ''),
      link: textOr(article.link, null),
      date: isTime(article.date) ? article.date : null,
      seen: article.seen,
      summary: textOr(article.summary, ''),
    });
  }
  const retired = (Array.isArray(value.retired) ? value.retired : []).filter((each) => typeof each === 'string');
  return { articles: articles.sort(newestFirst), retired };
}

/** A record's size as stored, in bytes of JSON. */
export function recordSize(record) {
  return encoder.encode(JSON.stringify(record)).length;
}

/**
 * A record under `budget` bytes: the oldest articles dropped (and retired) until it fits, then,
 * if it must, the oldest retired hashes.
 */
export function fitRecord(record, budget = RECORD_BUDGET) {
  let { articles, retired } = record;
  let size = recordSize(record);
  while (size > budget && articles.length > 0) {
    // Drop about as many as the excess needs, at least one, then measure again.
    const each = size / (articles.length + retired.length / 4 + 1);
    const count = Math.max(1, Math.min(articles.length, Math.ceil((size - budget) / each)));
    retired = [...retired, ...articles.slice(-count).map((article) => hash(article.id))];
    articles = articles.slice(0, -count);
    size = recordSize({ articles, retired });
  }
  while (size > budget && retired.length > 0) {
    retired = retired.slice(Math.ceil(retired.length / 4));
    size = recordSize({ articles, retired });
  }
  return { articles, retired };
}

/**
 * A feed's record after a fetch: `items` (parseFeed's) merged in, or, with `items` null (a 304,
 * or a failure), just the old articles dropped. Returns `{ record, changed }`.
 *
 * - A new article is kept with `seen` now; one already kept gets the feed's latest title, link,
 *   date and summary, and keeps its `seen`.
 * - A date more than a day ahead (a feed's clock or time zone wrong) is ignored.
 * - Articles older than 30 days are dropped, and so are the oldest beyond 200.
 */
export function mergeArticles(record, items, now) {
  const cutoff = now - ARTICLE_AGE;
  const retired = new Set(record.retired);
  const kept = new Map(record.articles.map((article) => [article.id, article]));
  let changed = false;

  for (const item of items ?? []) {
    if (retired.has(hash(item.id))) continue;
    const date = item.date !== null && item.date > now + DAY ? null : item.date;
    if (date !== null && date < cutoff) continue;
    const old = kept.get(item.id);
    const article = { id: item.id, title: item.title, link: item.link, date, seen: old?.seen ?? now, summary: item.summary };
    if (!old || old.title !== article.title || old.link !== article.link || old.date !== article.date || old.summary !== article.summary) {
      kept.set(item.id, article);
      changed = true;
    }
  }

  // What the feed lists now, when it was fetched: the retired articles it no longer lists can be forgotten.
  const listed = items ? new Set(items.map((item) => hash(item.id))) : null;
  const sorted = [...kept.values()].sort(newestFirst);
  const young = sorted.filter((article) => articleTime(article) >= cutoff);
  const articles = young.slice(0, ARTICLE_LIMIT);
  // Undated articles dropped for age, and anything dropped for the limit, would come back while the feed lists them.
  const dropped = [...sorted.filter((article) => articleTime(article) < cutoff && article.date === null), ...young.slice(ARTICLE_LIMIT)];
  for (const article of dropped) {
    const key = hash(article.id);
    if (!listed || listed.has(key)) retired.add(key);
  }
  let retiredList = [...retired];
  if (listed) retiredList = retiredList.filter((key) => listed.has(key));
  retiredList = retiredList.slice(-RETIRED_LIMIT);

  changed ||= articles.length !== record.articles.length ||
    retiredList.length !== record.retired.length || retiredList.some((key, index) => key !== record.retired[index]);
  const fitted = fitRecord({ articles, retired: retiredList });
  return { record: fitted, changed: changed || fitted.articles.length !== articles.length };
}

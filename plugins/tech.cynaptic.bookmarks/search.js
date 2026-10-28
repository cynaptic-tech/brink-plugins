/**
 * Searching bookmarks by typing: a bookmark matches when every word typed is in its title or its
 * address, ignoring case, accents and punctuation ("sao paulo" finds "São Paulo", "github com"
 * and "github.com" both find https://github.com/). The tree walks the bookmarks (tree.js); this
 * is the matching. Tested in test/search.test.mjs.
 */

/** `text` folded for searching: lower case, without accents, punctuation as spaces. */
export function searchText(text) {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** The words of a search, folded; none for an empty search. */
export function searchWords(query) {
  const text = searchText(query ?? '');
  return text === '' ? [] : text.split(' ');
}

/** Each bookmark's folded text, kept while the bookmark is (the tree never changes one in place). */
const folded = new WeakMap();

/** Whether a bookmark (`{ title, url }`) matches every word of a search. */
export function matchesWords(bookmark, words) {
  let text = folded.get(bookmark);
  if (text === undefined) {
    text = searchText(`${bookmark.title ?? ''} ${bookmark.url ?? ''}`);
    folded.set(bookmark, text);
  }
  return words.every((word) => text.includes(word));
}

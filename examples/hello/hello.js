/**
 * Hello's logic, apart from the page so that tests can run it in Node (test/hello.test.mjs).
 */

/** The tab's title for a count: "Hello" until the first click, then "Hello (3)". */
export function titleFor(count) {
  return count > 0 ? `Hello (${count})` : 'Hello';
}

/** A count as read from storage: a whole number from 0 up; anything else (nothing stored yet) is 0. */
export function countFrom(value) {
  return Number.isInteger(value) && value >= 0 ? value : 0;
}

/** A tab state as the page shows it. */
export function describeState(state) {
  return state === null ? 'none (a new tab)' : JSON.stringify(state);
}

/** The newest `limit` entries of a list, after adding `entry`: the page's event list. */
export function appendRecent(list, entry, limit = 8) {
  return [...list, entry].slice(-limit);
}

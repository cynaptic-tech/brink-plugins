/**
 * A bookmarks tab's state (`brink.tab.state`), a small JSON string: the set of bookmarks the tab
 * shows (made when the tab first opens; the bookmarks themselves are in storage: store.js) and
 * which of its folders are open, oldest opened first:
 *
 *   {"set":"k2x9f0q1ab","open":["a1b2c3d4","e5f6g7h8"]}
 *
 * Tested in test/state.test.mjs.
 */
import { makeId } from './tree.js';

/** Brink keeps up to 4 KB of state for a tab. */
export const STATE_LIMIT = 4096;

const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const encoder = new TextEncoder();

/** A new set's ID. */
export function makeSetId() {
  return makeId(10);
}

/**
 * The set and open folders in a tab's state: `{ set, open }`. A new tab (null), and a state that
 * isn't one, have no set (`set` null) and nothing open.
 */
export function parseState(state) {
  let saved = null;
  if (typeof state === 'string') {
    try {
      saved = JSON.parse(state);
    } catch {
      saved = null;
    }
  }
  if (saved === null || typeof saved !== 'object' || Array.isArray(saved)) return { set: null, open: [] };
  const isId = (value) => typeof value === 'string' && ID_PATTERN.test(value);
  return {
    set: isId(saved.set) ? saved.set : null,
    open: Array.isArray(saved.open) ? [...new Set(saved.open.filter(isId))] : [],
  };
}

/**
 * A tab's state, within Brink's 4 KB: when too many folders are open to fit, the ones opened
 * longest ago are left out (they show closed next time).
 */
export function stateFor({ set, open }) {
  let kept = [...open];
  let state = JSON.stringify({ set, open: kept });
  while (encoder.encode(state).length > STATE_LIMIT && kept.length > 0) {
    kept = kept.slice(1);
    state = JSON.stringify({ set, open: kept });
  }
  return state;
}

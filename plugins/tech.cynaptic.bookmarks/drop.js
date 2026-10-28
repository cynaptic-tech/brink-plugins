/**
 * Where something dragged over the outline lands: before or after the row under the pointer, or
 * into a folder. Over a bookmark's row, its top half means before it and its bottom half after
 * it; over a folder's, the top quarter means before, the bottom quarter after (or, for an open
 * folder with something in it, first inside), and the middle into it, at the end. Below the rows
 * is the end of the root. Kept apart from the page so tests run it (test/drop.test.mjs).
 */
import { ROOT } from './tree.js';

/**
 * The drop for a pointer over the outline. `rows` are the outline's rows (`tree.rows(open)`);
 * `over` is `{ row, fraction }`, the index of the row under the pointer (-1 for the space below
 * the rows) and how far down it the pointer is, from 0 to 1. `dragged` is the ID of the entry
 * being moved, or null for links from elsewhere.
 *
 * Returns null where it can't go (a folder into itself), or `{ parent, index }`, where in the
 * tree it goes, with either `line: { row, edge, depth }`, where to draw the line (at the "top" or
 * "bottom" edge of that row, indented for `depth`), or `into`, the row of the folder to highlight.
 */
export function dropTarget(tree, rows, over, dragged) {
  const target = placeFor(tree, rows, over);
  if (dragged !== null && dragged !== undefined) {
    if (!tree.has(dragged) || dragged === ROOT) return null;
    if (tree.isFolder(dragged) && tree.isWithin(target.parent, dragged)) return null;
  }
  return target;
}

function placeFor(tree, rows, { row: index, fraction }) {
  if (index < 0 || index >= rows.length) {
    const line = rows.length > 0 ? { row: rows.length - 1, edge: 'bottom', depth: 0 } : null;
    return { parent: ROOT, index: tree.children(ROOT).length, line };
  }
  const row = rows[index];
  const before = { parent: row.parent, index: row.index, line: { row: index, edge: 'top', depth: row.depth } };
  const after = { parent: row.parent, index: row.index + 1, line: { row: index, edge: 'bottom', depth: row.depth } };
  if (!row.folder) return fraction < 0.5 ? before : after;
  if (fraction < 0.25) return before;
  if (fraction > 0.75) {
    if (row.open && !row.empty) return { parent: row.id, index: 0, line: { row: index, edge: 'bottom', depth: row.depth + 1 } };
    return after;
  }
  return { parent: row.id, index: tree.children(row.id).length, into: index };
}

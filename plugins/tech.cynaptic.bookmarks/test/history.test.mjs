/**
 * Tests for undo and redo (history.js) with the tree's changes.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { History } from '../history.js';
import { ROOT, Tree, withFetchedTitle } from '../tree.js';

function setUp() {
  let next = 0;
  const tree = new Tree(new Map([
    [ROOT, [{ id: 'f', folder: true, title: 'Folder' }, { id: 'b', url: 'https://b.example/', title: 'B' }]],
    ['f', [{ id: 'c', url: 'https://c.example/', title: 'C' }]],
  ]), { makeId: () => `n${++next}` });
  return { tree, history: new History() };
}

/** Undoes or redoes the next change, as the page does. */
function undo(tree, history) {
  const change = history.takeUndo();
  return change ? tree.restore(change, 'before') : null;
}
function redo(tree, history) {
  const change = history.takeRedo();
  return change ? tree.restore(change, 'after') : null;
}

test('undo and redo walk back and forth through changes', () => {
  const { tree, history } = setUp();
  const start = tree.toNodes();
  history.record(tree.addFolder(ROOT, 0, 'New'));
  history.record(tree.move('b', 'f', 0));
  history.record(tree.rename('c', 'See'));
  const end = tree.toNodes();
  assert.equal(history.canUndo, true);
  assert.equal(history.canRedo, false);

  undo(tree, history);
  assert.equal(tree.get('c').title, 'C');
  undo(tree, history);
  assert.equal(tree.parentOf('b'), ROOT);
  undo(tree, history);
  assert.deepEqual(tree.toNodes(), start);
  assert.equal(history.canUndo, false);
  assert.equal(undo(tree, history), null);

  redo(tree, history);
  redo(tree, history);
  redo(tree, history);
  assert.deepEqual(tree.toNodes(), end);
  assert.equal(redo(tree, history), null);
});

test('deleting a folder with things in it, and bringing it all back', () => {
  const { tree, history } = setUp();
  const before = tree.toNodes();
  history.record(tree.remove('f'));
  assert.equal(tree.has('c'), false);
  const saved = undo(tree, history);
  assert.deepEqual(tree.toNodes(), before);
  assert.deepEqual(saved.get('f').map((entry) => entry.id), ['c'], 'the folder\'s own key is written again');
});

test('a new change drops what was undone, and nulls aren\'t recorded', () => {
  const { tree, history } = setUp();
  history.record(tree.rename('b', 'Bee'));
  undo(tree, history);
  assert.equal(history.canRedo, true);
  history.record(tree.rename('b', 'Be'));
  assert.equal(history.canRedo, false);
  history.record(null);
  undo(tree, history);
  assert.equal(history.canUndo, false);
  assert.equal(tree.get('b').title, 'B');
});

test('only the last changes are kept', () => {
  const { tree } = setUp();
  const history = new History(3);
  for (const title of ['1', '2', '3', '4', '5']) history.record(tree.rename('b', title));
  let undone = 0;
  while (history.takeUndo()) undone++;
  assert.equal(undone, 3);
});

test('a title fetched after its bookmark was added is kept through undo and redo', () => {
  const { tree, history } = setUp();
  const add = tree.addBookmarks(ROOT, 0, [{ url: 'https://new.example/' }]);
  history.record(add);
  const [id] = add.ids;
  history.record(tree.move(id, 'f', 0));
  // The title arrives.
  const patch = withFetchedTitle(id, 'https://new.example/', 'New Page');
  tree.patch(patch);
  history.patch(patch);
  undo(tree, history);
  assert.equal(tree.get(id).title, 'New Page');
  undo(tree, history);
  assert.equal(tree.has(id), false);
  redo(tree, history);
  assert.equal(tree.get(id).title, 'New Page');
  redo(tree, history);
  assert.equal(tree.parentOf(id), 'f');
});

test('clearing forgets everything', () => {
  const { tree, history } = setUp();
  history.record(tree.rename('b', 'Bee'));
  history.clear();
  assert.equal(history.canUndo, false);
  assert.equal(history.canRedo, false);
});

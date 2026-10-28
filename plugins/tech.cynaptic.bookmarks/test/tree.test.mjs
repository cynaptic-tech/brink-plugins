/**
 * Tests for the bookmarks tree (tree.js): loading what storage holds, the outline's rows, adding,
 * renaming, moving and deleting, with each change's before and after for undo, and search with
 * folder paths.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ROOT, Tree, isFolder, makeId, patchEntries, updatesOf, withFetchedTitle } from '../tree.js';

/** IDs id1, id2, … so tests can name what they add. */
function counter() {
  let next = 0;
  return () => `id${++next}`;
}

/** A tree from a nested outline: strings are folder names with lists after them, objects bookmarks. */
function sample() {
  // root: Work [ Docs [ spec ], board ], news, Empty []
  return new Tree(new Map([
    [ROOT, [
      { id: 'work', folder: true, title: 'Work', added: 1 },
      { id: 'news', url: 'https://news.example/', title: 'News', added: 2 },
      { id: 'empty', folder: true, title: 'Empty', added: 3 },
    ]],
    ['work', [
      { id: 'docs', folder: true, title: 'Docs', added: 4 },
      { id: 'board', url: 'https://board.example/', title: 'Board', added: 5 },
    ]],
    ['docs', [{ id: 'spec', url: 'https://spec.example/', title: 'The Spec', added: 6 }]],
    ['empty', []],
  ]), { makeId: counter() });
}

/** A folder's entry IDs. */
const ids = (tree, folder = ROOT) => tree.children(folder).map((entry) => entry.id);

test('a new tree is an empty root', () => {
  const tree = new Tree();
  assert.deepEqual(tree.children(ROOT), []);
  assert.equal(tree.has(ROOT), true);
  assert.equal(tree.isFolder(ROOT), true);
  assert.deepEqual(tree.rows(new Set()), []);
  assert.deepEqual(tree.count(), { bookmarks: 0, folders: 0 });
});

test('reading the tree', () => {
  const tree = sample();
  assert.deepEqual(ids(tree), ['work', 'news', 'empty']);
  assert.equal(tree.get('spec').title, 'The Spec');
  assert.equal(tree.get('missing'), null);
  assert.equal(tree.parentOf('spec'), 'docs');
  assert.equal(tree.parentOf(ROOT), null);
  assert.equal(tree.indexOf('board'), 1);
  assert.equal(tree.isFolder('docs'), true);
  assert.equal(tree.isFolder('spec'), false);
  assert.deepEqual(tree.ancestors('spec'), ['work', 'docs']);
  assert.deepEqual(tree.path('spec'), ['Work', 'Docs']);
  assert.deepEqual(tree.path('news'), []);
  assert.equal(tree.isWithin('spec', 'work'), true);
  assert.equal(tree.isWithin('work', 'work'), true);
  assert.equal(tree.isWithin('news', 'work'), false);
  assert.equal(tree.isWithin('spec', ROOT), true);
  assert.deepEqual(tree.count(), { bookmarks: 3, folders: 3 });
  assert.deepEqual(tree.count('work'), { bookmarks: 2, folders: 1 });
  assert.ok(Object.isFrozen(tree.children(ROOT)) && Object.isFrozen(tree.get('news')));
});

test('loading leaves out what doesn\'t make sense', () => {
  const tree = new Tree(new Map([
    [ROOT, [
      { id: 'a', url: 'https://a.example/', title: 'A' },
      { id: 'a', url: 'https://duplicate.example/', title: 'Same ID' },
      { id: 'f', folder: true, title: 'F' },
      { id: 'bad id!', url: 'https://x.example/' },
      { id: 'nourl', title: 'No address' },
      'not an entry',
      null,
      { id: 'notitle', url: 'https://t.example/', extra: 'kept' },
      { id: 'missing', folder: true, title: 'Never stored' },
    ]],
    ['f', [{ id: 'f', folder: true, title: 'Inside itself' }, { id: 'b', url: 'https://b.example/', title: 'B' }]],
    ['orphan', [{ id: 'o', url: 'https://o.example/', title: 'Unreachable' }]],
    ['missing-is-fine', 'not a list'],
  ]));
  assert.deepEqual(ids(tree), ['a', 'f', 'notitle', 'missing']);
  assert.deepEqual(ids(tree, 'f'), ['b']);
  assert.deepEqual(ids(tree, 'missing'), []);
  assert.equal(tree.get('notitle').title, '');
  assert.equal(tree.get('notitle').extra, 'kept');
  assert.equal(tree.has('o'), false);
});

test('rows follow which folders are open', () => {
  const tree = sample();
  const brief = (rows) => rows.map((row) => `${'  '.repeat(row.depth)}${row.id}${row.folder ? (row.open ? '-' : '+') : ''}`);
  assert.deepEqual(brief(tree.rows(new Set())), ['work+', 'news', 'empty+']);
  assert.deepEqual(brief(tree.rows(new Set(['work']))), ['work-', '  docs+', '  board', 'news', 'empty+']);
  assert.deepEqual(brief(tree.rows(new Set(['work', 'docs', 'empty']))), ['work-', '  docs-', '    spec', '  board', 'news', 'empty-']);
  // A folder inside a closed one stays hidden, open or not.
  assert.deepEqual(brief(tree.rows(new Set(['docs']))), ['work+', 'news', 'empty+']);
  const board = tree.rows(new Set(['work'])).find((row) => row.id === 'board');
  assert.deepEqual({ ...board, entry: undefined }, {
    id: 'board', entry: undefined, folder: false, depth: 1, parent: 'work', index: 1, size: 2, open: false, empty: false,
  });
  assert.equal(tree.rows(new Set()).find((row) => row.id === 'empty').empty, true);
});

test('adding bookmarks, with each change\'s before and after', () => {
  const tree = sample();
  const change = tree.addBookmarks('work', 1, [{ url: 'https://new.example/' }, { url: 'mailto:a@b.example', title: 'Mail' }], 1000);
  assert.equal(change.label, 'Add Bookmarks');
  assert.deepEqual(change.ids, ['id1', 'id2']);
  assert.deepEqual(ids(tree, 'work'), ['docs', 'id1', 'id2', 'board']);
  assert.deepEqual(tree.get('id1'), { id: 'id1', url: 'https://new.example/', title: '', added: 1000 });
  assert.deepEqual([...change.folders.keys()], ['work']);
  assert.deepEqual(change.folders.get('work').before.map((entry) => entry.id), ['docs', 'board']);
  assert.deepEqual(change.folders.get('work').after.map((entry) => entry.id), ['docs', 'id1', 'id2', 'board']);
  assert.equal(tree.addBookmarks('news', 0, [{ url: 'https://x.example/' }]), null, 'not a folder');
  assert.equal(tree.addBookmarks(ROOT, 0, []), null);
  // An index past the end is the end.
  tree.addBookmarks(ROOT, 99, [{ url: 'https://end.example/' }]);
  assert.equal(ids(tree).at(-1), 'id3');
});

test('a new folder is empty, and stored as a folder of its own', () => {
  const tree = sample();
  const change = tree.addFolder(ROOT, 0, 'Fresh', 7);
  assert.equal(change.label, 'New Folder');
  assert.deepEqual(ids(tree), ['id1', 'work', 'news', 'empty']);
  assert.deepEqual(tree.get('id1'), { id: 'id1', folder: true, title: 'Fresh', added: 7 });
  assert.deepEqual(change.folders.get('id1'), { before: null, after: [] });
  assert.equal(isFolder(tree.get('id1')), true);
});

test('adding nodes from a bookmarks file, as one folder', () => {
  const tree = sample();
  const nodes = [{ title: 'Imported', added: 9, children: [
    { title: 'A', url: 'https://a.example/', added: null },
    { title: 'Sub', added: null, children: [{ title: 'B', url: 'https://b.example/' }] },
    { title: 'Not a node' },
  ] }];
  const change = tree.addNodes(ROOT, 3, nodes, 'Import');
  assert.equal(change.label, 'Import');
  const [imported] = change.ids;
  assert.deepEqual(tree.toNodes(imported), [
    { title: 'A', url: 'https://a.example/', added: null },
    { title: 'Sub', added: null, children: [{ title: 'B', url: 'https://b.example/', added: null }] },
  ]);
  assert.equal(tree.get(imported).added, 9);
  assert.equal(change.folders.size, 3); // the root, the new folder and its subfolder
  assert.equal(tree.addNodes(ROOT, 0, [{ title: 'Nothing usable' }]), null);
});

test('renaming and changing an address', () => {
  const tree = sample();
  const rename = tree.rename('docs', 'Documents');
  assert.equal(rename.label, 'Rename Folder');
  assert.equal(tree.get('docs').title, 'Documents');
  assert.deepEqual([...rename.folders.keys()], ['work'], 'a folder\'s name is in its parent');
  assert.equal(tree.rename('docs', 'Documents'), null, 'no change');
  assert.equal(tree.rename(ROOT, 'Top'), null);
  const address = tree.setAddress('news', 'https://news.example/today');
  assert.equal(address.label, 'Change Address');
  assert.equal(tree.get('news').url, 'https://news.example/today');
  assert.equal(tree.setAddress('work', 'https://x.example/'), null, 'folders have no address');
  assert.equal(tree.rename('spec', 'Spec').label, 'Rename Bookmark');
});

test('moving within a folder, between folders, and refusing a folder into itself', () => {
  const tree = sample();
  // Down within the root: before what's at index 3 (the end).
  tree.move('work', ROOT, 3);
  assert.deepEqual(ids(tree), ['news', 'empty', 'work']);
  // Up within the root.
  tree.move('work', ROOT, 0);
  assert.deepEqual(ids(tree), ['work', 'news', 'empty']);
  assert.equal(tree.move('work', ROOT, 0), null, 'already there');
  assert.equal(tree.move('work', ROOT, 1), null, 'before the next one is where it is');
  // Into another folder.
  const change = tree.move('spec', 'empty', 0);
  assert.deepEqual(ids(tree, 'docs'), []);
  assert.deepEqual(ids(tree, 'empty'), ['spec']);
  assert.deepEqual([...change.folders.keys()].sort(), ['docs', 'empty']);
  assert.equal(tree.parentOf('spec'), 'empty');
  // A folder moves with everything in it, and only its old and new folders change.
  const folderMove = tree.move('work', 'empty', 1);
  assert.deepEqual([...folderMove.folders.keys()].sort(), ['empty', ROOT].sort());
  assert.deepEqual(tree.path('board'), ['Empty', 'Work']);
  // Not into itself or anything inside it.
  assert.equal(tree.move('empty', 'empty', 0), null);
  assert.equal(tree.move('empty', 'docs', 0), null);
  assert.equal(tree.move(ROOT, 'empty', 0), null);
  assert.equal(tree.move('news', 'nowhere', 0), null);
});

test('moving by the keyboard: up and down, out of a folder, into the one before', () => {
  const tree = sample();
  assert.equal(tree.shift('work', -1), null);
  tree.shift('work', 1);
  assert.deepEqual(ids(tree), ['news', 'work', 'empty']);
  tree.shift('work', -1);
  assert.deepEqual(ids(tree), ['work', 'news', 'empty']);
  assert.equal(tree.shift('empty', 1), null);

  tree.moveOut('spec');
  assert.deepEqual(ids(tree, 'work'), ['docs', 'spec', 'board']);
  tree.moveOut('spec');
  assert.deepEqual(ids(tree), ['work', 'spec', 'news', 'empty']);
  assert.equal(tree.moveOut('spec'), null, 'already at the top');

  tree.moveIntoPrevious('spec');
  assert.deepEqual(ids(tree, 'work'), ['docs', 'board', 'spec']);
  assert.equal(tree.moveIntoPrevious('empty'), null, 'what\'s before it is a bookmark');
  assert.equal(tree.moveIntoPrevious('work'), null, 'nothing before it');
});

test('deleting a folder deletes everything in it, and the change keeps it all', () => {
  const tree = sample();
  const change = tree.remove('work');
  assert.equal(change.label, 'Delete Folder');
  assert.deepEqual(ids(tree), ['news', 'empty']);
  assert.equal(tree.has('spec'), false);
  assert.deepEqual(updatesOf(change), new Map([[ROOT, change.folders.get(ROOT).after], ['work', null], ['docs', null]]));
  assert.deepEqual(change.folders.get('docs').before.map((entry) => entry.id), ['spec']);
  assert.equal(tree.remove('work'), null);
  assert.equal(tree.remove(ROOT), null);
  assert.equal(tree.remove('news').label, 'Delete Bookmark');
});

test('restoring a change undoes it, and restoring its after redoes it', () => {
  const tree = sample();
  const before = tree.toNodes();
  const change = tree.remove('work');
  const undo = tree.restore(change, 'before');
  assert.deepEqual(tree.toNodes(), before);
  assert.deepEqual(tree.path('spec'), ['Work', 'Docs']);
  assert.deepEqual([...undo.keys()].sort(), ['docs', ROOT, 'work'].sort());
  assert.ok(undo.get('docs').length === 1);
  tree.restore(change, 'after');
  assert.equal(tree.has('work'), false);
});

test('search: matches across all folders, flat, with their paths', () => {
  const tree = sample();
  tree.addBookmarks('docs', 1, [{ url: 'https://example.com/spec-two', title: '' }]);
  const results = tree.search('spec');
  assert.deepEqual(results.map((result) => [result.id, result.path]), [
    ['spec', ['Work', 'Docs']],
    ['id1', ['Work', 'Docs']],
  ]);
  assert.deepEqual(tree.search('board example').map((result) => [result.id, result.parent, result.index]), [['board', 'work', 1]]);
  assert.deepEqual(tree.search('NEWS').map((result) => result.path), [[]]);
  assert.deepEqual(tree.search('work'), [], 'folders\' names aren\'t matched');
  assert.deepEqual(tree.search('   '), []);
});

test('where new things go', () => {
  const tree = sample();
  assert.deepEqual(tree.insertionPoint(null), { parent: ROOT, index: 3 });
  assert.deepEqual(tree.insertionPoint('work'), { parent: 'work', index: 2 });
  assert.deepEqual(tree.insertionPoint('spec'), { parent: 'docs', index: 1 });
  assert.deepEqual(tree.insertionPoint('news'), { parent: ROOT, index: 2 });
  assert.deepEqual(tree.insertionPoint('gone'), { parent: ROOT, index: 3 });
});

test('a fetched title is patched in where the bookmark still has none', () => {
  const tree = sample();
  const { ids: [id] } = tree.addBookmarks(ROOT, 0, [{ url: 'https://new.example/' }]);
  const saved = tree.patch(withFetchedTitle(id, 'https://new.example/', 'New Page'));
  assert.equal(tree.get(id).title, 'New Page');
  assert.deepEqual([...saved.keys()], [ROOT]);
  // Not again, not for another address, and not over a title.
  assert.equal(tree.patch(withFetchedTitle(id, 'https://new.example/', 'Other')), null);
  const { ids: [other] } = tree.addBookmarks(ROOT, 0, [{ url: 'https://other.example/' }]);
  assert.equal(tree.patch(withFetchedTitle(other, 'https://moved.example/', 'Other')), null);
  const list = tree.children(ROOT);
  assert.equal(patchEntries(list, (entry) => entry), list, 'unchanged lists stay the same list');
  assert.equal(patchEntries(null, (entry) => entry), null);
});

test('IDs are short, random and safe in keys', () => {
  assert.match(makeId(), /^[a-z0-9]{8}$/);
  assert.match(makeId(12), /^[a-z0-9]{12}$/);
  // A tree never hands out an ID it has, even when the maker repeats itself.
  const repeats = ['work', 'work', ROOT, 'fresh'];
  const tree = new Tree(new Map([[ROOT, [{ id: 'work', folder: true, title: 'Work' }]]]), { makeId: () => repeats.shift() });
  assert.deepEqual(tree.addFolder(ROOT, 0, 'New').ids, ['fresh']);
});

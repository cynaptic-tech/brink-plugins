/**
 * Tests for where a drag lands in the outline (drop.js).
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dropTarget } from '../drop.js';
import { ROOT, Tree } from '../tree.js';

// root: Work [ Docs [ spec ], board ], news, Empty []; Work open.
const tree = new Tree(new Map([
  [ROOT, [
    { id: 'work', folder: true, title: 'Work' },
    { id: 'news', url: 'https://news.example/', title: 'News' },
    { id: 'empty', folder: true, title: 'Empty' },
  ]],
  ['work', [{ id: 'docs', folder: true, title: 'Docs' }, { id: 'board', url: 'https://board.example/', title: 'Board' }]],
  ['docs', [{ id: 'spec', url: 'https://spec.example/', title: 'Spec' }]],
  ['empty', []],
]));
const rows = tree.rows(new Set(['work', 'empty']));
const row = (id) => rows.findIndex((each) => each.id === id);

test('over a bookmark: its top half is before it, its bottom half after', () => {
  assert.deepEqual(dropTarget(tree, rows, { row: row('board'), fraction: 0.2 }, null), {
    parent: 'work', index: 1, line: { row: row('board'), edge: 'top', depth: 1 },
  });
  assert.deepEqual(dropTarget(tree, rows, { row: row('board'), fraction: 0.8 }, null), {
    parent: 'work', index: 2, line: { row: row('board'), edge: 'bottom', depth: 1 },
  });
});

test('over a folder: before, into, or after (first inside, when it\'s open with things in it)', () => {
  assert.deepEqual(dropTarget(tree, rows, { row: row('docs'), fraction: 0.1 }, null), {
    parent: 'work', index: 0, line: { row: row('docs'), edge: 'top', depth: 1 },
  });
  assert.deepEqual(dropTarget(tree, rows, { row: row('docs'), fraction: 0.5 }, null), { parent: 'docs', index: 1, into: row('docs') });
  // Docs is closed: its bottom quarter is after it.
  assert.deepEqual(dropTarget(tree, rows, { row: row('docs'), fraction: 0.9 }, null), {
    parent: 'work', index: 1, line: { row: row('docs'), edge: 'bottom', depth: 1 },
  });
  // Work is open with things in it: its bottom quarter is first inside.
  assert.deepEqual(dropTarget(tree, rows, { row: row('work'), fraction: 0.9 }, null), {
    parent: 'work', index: 0, line: { row: row('work'), edge: 'bottom', depth: 1 },
  });
  // Empty is open but empty: its bottom quarter is after it.
  assert.deepEqual(dropTarget(tree, rows, { row: row('empty'), fraction: 0.9 }, null), {
    parent: ROOT, index: 3, line: { row: row('empty'), edge: 'bottom', depth: 0 },
  });
});

test('below the rows is the end of the root', () => {
  assert.deepEqual(dropTarget(tree, rows, { row: -1, fraction: 0 }, null), {
    parent: ROOT, index: 3, line: { row: rows.length - 1, edge: 'bottom', depth: 0 },
  });
  const empty = new Tree();
  assert.deepEqual(dropTarget(empty, [], { row: -1, fraction: 0 }, null), { parent: ROOT, index: 0, line: null });
});

test('a folder can\'t go into itself or anything inside it', () => {
  assert.equal(dropTarget(tree, rows, { row: row('work'), fraction: 0.5 }, 'work'), null);
  assert.equal(dropTarget(tree, rows, { row: row('board'), fraction: 0.2 }, 'work'), null);
  assert.equal(dropTarget(tree, rows, { row: row('docs'), fraction: 0.5 }, 'work'), null);
  // Beside itself is fine (it stays where it is).
  assert.deepEqual(dropTarget(tree, rows, { row: row('work'), fraction: 0.1 }, 'work').parent, ROOT);
  // A bookmark can go anywhere, a folder anywhere outside itself.
  assert.equal(dropTarget(tree, rows, { row: row('docs'), fraction: 0.5 }, 'news').parent, 'docs');
  assert.equal(dropTarget(tree, rows, { row: row('empty'), fraction: 0.5 }, 'work').parent, 'empty');
  assert.equal(dropTarget(tree, rows, { row: row('news'), fraction: 0.5 }, 'gone'), null);
});

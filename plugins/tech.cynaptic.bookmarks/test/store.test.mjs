/**
 * Tests for how a set is kept in storage (store.js), with a stand-in for a brink.storage area
 * that keeps Brink's limits.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PART_LIMIT, SetStore, decodeFolder, encodeFolder, folderKey, readFolderKey, setPrefix } from '../store.js';
import { ROOT, Tree } from '../tree.js';

const byteLength = (text) => Buffer.byteLength(text, 'utf8');

/** A storage area like brink.storage.synced: JSON values, Brink's limits, and a log of writes. */
function fakeArea() {
  const data = new Map();
  const log = [];
  const tooLarge = (message) => Object.assign(new Error(message), { code: 'too-large' });
  return {
    data,
    log,
    async get(key) {
      return data.has(key) ? JSON.parse(data.get(key)) : null;
    },
    async set(key, value) {
      if (byteLength(key) > 1024) throw Object.assign(new Error('key too long'), { code: 'invalid' });
      const json = JSON.stringify(value);
      if (byteLength(json) > 256 * 1024) throw tooLarge('value over 256 KB');
      data.set(key, json);
      log.push(`set ${key}`);
    },
    async remove(key) {
      data.delete(key);
      log.push(`remove ${key}`);
    },
    async keys(prefix = '') {
      return [...data.keys()].filter((key) => key.startsWith(prefix)).sort();
    },
  };
}

/** `count` bookmarks with long addresses, so a folder of them is big. */
function manyBookmarks(count) {
  return Array.from({ length: count }, (_, i) => ({
    id: `b${i}`, url: `https://example.com/${'path/'.repeat(30)}${i}`, title: `Bookmark number ${i}`, added: 1700000000000 + i,
  }));
}

test('keys: a prefix per set, a key per folder, more for its parts', () => {
  assert.equal(setPrefix('k2x9f0q1ab'), 'sets/k2x9f0q1ab/');
  assert.equal(folderKey('k2x9f0q1ab', ROOT), 'sets/k2x9f0q1ab/folders/root');
  assert.equal(folderKey('k2x9f0q1ab', 'a1b2c3d4', 2), 'sets/k2x9f0q1ab/folders/a1b2c3d4/2');
  assert.deepEqual(readFolderKey('k2x9f0q1ab', 'sets/k2x9f0q1ab/folders/root'), { folder: ROOT, part: 0 });
  assert.deepEqual(readFolderKey('k2x9f0q1ab', 'sets/k2x9f0q1ab/folders/a1b2/3'), { folder: 'a1b2', part: 3 });
  for (const key of ['sets/other/folders/root', 'sets/k2x9f0q1ab/folders/', 'sets/k2x9f0q1ab/folders/a/0', 'sets/k2x9f0q1ab/folders/a/b/1', 'sets/k2x9f0q1ab/meta']) {
    assert.equal(readFolderKey('k2x9f0q1ab', key), null, key);
  }
});

test('a small folder is one value; a big one is split into parts under the limit', () => {
  assert.deepEqual(encodeFolder([]), [{ children: [] }]);
  const small = manyBookmarks(3);
  assert.deepEqual(encodeFolder(small), [{ children: small }]);

  const big = manyBookmarks(2000);
  const values = encodeFolder(big);
  assert.ok(values.length > 1);
  assert.equal(values[0].parts, values.length);
  for (const value of values) assert.ok(byteLength(JSON.stringify(value)) < PART_LIMIT + 100);
  assert.deepEqual(decodeFolder(values), big);
});

test('decoding skips missing parts and refuses what isn\'t a folder', () => {
  const values = encodeFolder(manyBookmarks(10), 1000);
  assert.ok(values.length >= 3);
  const withoutSecond = [values[0], null, ...values.slice(2)];
  assert.equal(decodeFolder(withoutSecond).length, 10 - values[1].children.length);
  assert.equal(decodeFolder([null]), null);
  assert.equal(decodeFolder([{ entries: [] }]), null);
  assert.deepEqual(decodeFolder([{ children: [1], parts: 'two' }, { children: [2] }]), [1]);
});

test('a new set loads empty, and saved folders load back', async () => {
  const area = fakeArea();
  const store = new SetStore(area, 'set1');
  assert.deepEqual(await store.load(), new Map());

  const tree = new Tree(await store.load(), { makeId: (() => { let n = 0; return () => `id${++n}`; })() });
  const add = tree.addFolder(ROOT, 0, 'Work');
  await store.save(new Map([...add.folders].map(([id, sides]) => [id, sides.after])));
  assert.deepEqual([...area.data.keys()].sort(), ['sets/set1/folders/id1', 'sets/set1/folders/root']);
  // The new folder is written before the root that points at it.
  assert.deepEqual(area.log, ['set sets/set1/folders/id1', 'set sets/set1/folders/root']);

  const loaded = await new SetStore(area, 'set1').load();
  assert.deepEqual(new Tree(loaded).toNodes(), tree.toNodes());
  // Another set's keys are its own.
  assert.deepEqual(await new SetStore(area, 'set2').load(), new Map());
});

test('a move writes the folder that gains before the one that loses', async () => {
  const area = fakeArea();
  const store = new SetStore(area, 's');
  const tree = new Tree(new Map([
    [ROOT, [{ id: 'a', folder: true, title: 'A' }, { id: 'z', folder: true, title: 'Z' }]],
    ['a', [{ id: 'x', url: 'https://x.example/', title: 'X' }]],
    ['z', []],
  ]));
  await store.save(new Map([[ROOT, tree.children(ROOT)], ['a', tree.children('a')], ['z', tree.children('z')]]));
  await store.load();
  area.log.length = 0;
  const move = tree.move('x', 'z', 0);
  await store.save(new Map([...move.folders].map(([id, sides]) => [id, sides.after])));
  assert.deepEqual(area.log, ['set sets/s/folders/z', 'set sets/s/folders/a']);
});

test('a deleted folder\'s keys go, parts and all, after the folder that pointed at it', async () => {
  const area = fakeArea();
  const store = new SetStore(area, 's');
  const big = manyBookmarks(2000);
  await store.save(new Map([[ROOT, [{ id: 'big', folder: true, title: 'Big' }]], ['big', big]]));
  const parts = encodeFolder(big).length;
  assert.equal((await area.keys('sets/s/folders/big')).length, parts);
  // Parts are written last to first, so the first (which says how many) lands last.
  assert.equal(area.log.filter((line) => line.includes('/big')).at(-1), 'set sets/s/folders/big');

  const loaded = await new SetStore(area, 's').load();
  assert.deepEqual(loaded.get('big'), big);

  area.log.length = 0;
  await store.save(new Map([[ROOT, []], ['big', null]]));
  assert.deepEqual(await area.keys('sets/s/'), ['sets/s/folders/root']);
  assert.equal(area.log[0], 'set sets/s/folders/root');
});

test('a folder that shrinks drops the parts it no longer needs, and stray parts go too', async () => {
  const area = fakeArea();
  // A part left over from an earlier, bigger folder.
  area.data.set('sets/s/folders/root/4', JSON.stringify({ children: [] }));
  const store = new SetStore(area, 's');
  await store.load();
  await store.save(new Map([[ROOT, manyBookmarks(2000)]]));
  await store.save(new Map([[ROOT, manyBookmarks(5)]]));
  assert.deepEqual(await area.keys('sets/s/'), ['sets/s/folders/root']);
  assert.equal((await new SetStore(area, 's').load()).get(ROOT).length, 5);
});

test('saves run one after another, and a failed one doesn\'t stop the next', async () => {
  const area = fakeArea();
  const store = new SetStore(area, 's');
  const first = store.save(new Map([[ROOT, [{ id: 'a', url: 'https://a.example/', title: 'A' }]]]));
  const failing = store.save(new Map([[ROOT, [{ id: 'b', url: 'https://b.example/', title: 'x'.repeat(300 * 1024) }]]]));
  const last = store.save(new Map([[ROOT, [{ id: 'c', url: 'https://c.example/', title: 'C' }]]]));
  assert.equal(store.saving, true);
  await first;
  await assert.rejects(failing, { code: 'too-large' });
  await last;
  assert.equal(store.saving, false);
  assert.deepEqual((await store.load()).get(ROOT).map((entry) => entry.id), ['c']);
});

test('a store knows its own keys', () => {
  const store = new SetStore(fakeArea(), 'set1');
  assert.equal(store.set, 'set1');
  assert.equal(store.owns('sets/set1/folders/root'), true);
  assert.equal(store.owns('sets/set10/folders/root'), false);
  assert.equal(store.owns('sets/set2/folders/root'), false);
});

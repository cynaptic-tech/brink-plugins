/**
 * Tests for tools/lib/zip.mjs: what it writes reads back the same, the same files always make
 * the same bytes, and (where the machine has it) Info-ZIP's unzip reads it too.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { crc32, readZip, sameFiles, writeZip } from '../lib/zip.mjs';

const temporary = await mkdtemp(path.join(os.tmpdir(), 'brink-zip-'));
after(() => rm(temporary, { recursive: true, force: true }));

const FILES = [
  { path: 'manifest.json', data: Buffer.from('{ "id": "com.example.weather" }\n') },
  { path: 'main.js', data: Buffer.from(`${'export const forecast = [];\n'.repeat(200)}`) },
  { path: 'icons/sun.svg', data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>') },
  { path: 'empty.txt', data: Buffer.alloc(0) },
  { path: 'notes/café.md', data: Buffer.from('Ünïcödé\n') },
  { path: 'sounds/bell.mp3', data: Buffer.from(Array.from({ length: 64 }, (_, i) => (i * 37) % 256)) },
];

/** The central directory's records, as fields. */
function directory(zip) {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  let position = zip.readUInt32LE(end + 16);
  const records = [];
  for (let i = 0; i < zip.readUInt16LE(end + 10); i++) {
    const nameLength = zip.readUInt16LE(position + 28);
    records.push({
      method: zip.readUInt16LE(position + 10),
      time: zip.readUInt16LE(position + 12),
      date: zip.readUInt16LE(position + 14),
      attributes: zip.readUInt32LE(position + 38),
      flags: zip.readUInt16LE(position + 8),
      path: zip.subarray(position + 46, position + 46 + nameLength).toString('utf8'),
    });
    position += 46 + nameLength + zip.readUInt16LE(position + 30) + zip.readUInt16LE(position + 32);
  }
  return records;
}

describe('zip', () => {
  test('CRC-32 is the standard one', () => {
    assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926);
    assert.equal(crc32(Buffer.alloc(0)), 0);
  });

  test('what it writes reads back the same, sorted by path', () => {
    const files = readZip(writeZip(FILES));
    assert.deepEqual(files.map((file) => file.path), FILES.map((file) => file.path).sort());
    assert.ok(sameFiles(files, FILES));
  });

  test('the same files make the same bytes, in any order', () => {
    assert.ok(writeZip(FILES).equals(writeZip([...FILES].reverse())));
  });

  test('every entry has the same time, permissions and UTF-8 flag; small files are stored, others deflated', () => {
    const records = directory(writeZip(FILES));
    for (const record of records) {
      assert.equal(record.time, 0);
      assert.equal(record.date, (1 << 5) | 1, '1980-01-01');
      assert.equal(record.attributes >>> 16, 0o100644);
      assert.equal(record.flags, 0x0800);
    }
    const method = (name) => records.find((record) => record.path === name).method;
    assert.equal(method('main.js'), 8);
    assert.equal(method('empty.txt'), 0);
    assert.equal(method('sounds/bell.mp3'), 0);
  });

  test('refuses paths a zip entry can\'t have, and a path twice', () => {
    for (const bad of ['', '/etc/passwd', '../outside.js', 'a//b.js', './a.js', 'a\\b.js']) {
      assert.throws(() => writeZip([{ path: bad, data: Buffer.from('x') }]), /isn't a path/, bad);
    }
    assert.throws(() => writeZip([FILES[0], FILES[0]]), /twice/);
  });

  test('reading finds damage and things that aren\'t zips', () => {
    const zip = writeZip([{ path: 'a.txt', data: Buffer.from('hello') }]);
    const damaged = Buffer.from(zip);
    damaged[30 + 'a.txt'.length] ^= 0xff;
    assert.throws(() => readZip(damaged), /damaged/);
    assert.throws(() => readZip(Buffer.from('not a zip')), /isn't a zip/);
  });

  test('sameFiles compares paths and bytes', () => {
    const one = [{ path: 'a.txt', data: Buffer.from('a') }];
    assert.ok(sameFiles(one, [{ path: 'a.txt', data: Buffer.from('a') }]));
    assert.ok(!sameFiles(one, [{ path: 'a.txt', data: Buffer.from('b') }]));
    assert.ok(!sameFiles(one, [{ path: 'b.txt', data: Buffer.from('a') }]));
    assert.ok(!sameFiles(one, [...one, { path: 'b.txt', data: Buffer.from('a') }]));
  });

  const hasUnzip = spawnSync('unzip', ['-v']).status === 0;
  test('Info-ZIP\'s unzip reads it', { skip: !hasUnzip && 'unzip isn\'t installed' }, async () => {
    const file = path.join(temporary, 'test.zip');
    await writeFile(file, writeZip(FILES));
    const check = spawnSync('unzip', ['-tq', file], { encoding: 'utf8' });
    assert.equal(check.status, 0, check.stdout + check.stderr);
    for (const { path: name, data } of FILES) {
      const read = spawnSync('unzip', ['-p', file, name]);
      assert.equal(read.status, 0, `${name}: ${read.stderr}`);
      assert.ok(read.stdout.equals(data), name);
    }
  });
});

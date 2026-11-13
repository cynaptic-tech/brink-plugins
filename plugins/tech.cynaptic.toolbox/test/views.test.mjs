/**
 * Tests for the views' data (views.js): the hex dump, image types, sizes and cutting text. The
 * rendering itself is checked in the harness.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DUMP_LIMIT, cutText, formatSize, hexDump, imageType, payloadLines, plural, saveName } from '../views.js';

test('a hex dump: offset, 16 bytes, their ASCII', () => {
  const bytes = new Uint8Array([...new TextEncoder().encode('Hello, world!\n'), 0, 0xff, 0x41]);
  assert.equal(hexDump(bytes),
    '00000000  48 65 6c 6c 6f 2c 20 77  6f 72 6c 64 21 0a 00 ff  Hello, world!...\n' +
    '00000010  41                                                A');
  assert.equal(hexDump(new Uint8Array()), '');
});

test('the dump stops at 4 KB', () => {
  const lines = hexDump(new Uint8Array(10000)).split('\n');
  assert.equal(lines.length, DUMP_LIMIT / 16);
  assert.match(lines.at(-1), /^00000ff0 /);
});

test('images by their first bytes', () => {
  assert.equal(imageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])), 'image/png');
  assert.equal(imageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg');
  assert.equal(imageType(new TextEncoder().encode('GIF89a')), 'image/gif');
  assert.equal(imageType(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 ')), 'image/webp');
  assert.equal(imageType(new TextEncoder().encode('RIFF\0\0\0\0WAVEfmt ')), null);
  assert.equal(imageType(new Uint8Array([1, 2, 3])), null);
  assert.equal(saveName(new Uint8Array([0xff, 0xd8, 0xff])), 'decoded.jpg');
  assert.equal(saveName(new Uint8Array([1])), 'decoded.bin');
  assert.equal(saveName(new TextEncoder().encode('%PDF-1.7\n')), 'decoded.pdf');
  assert.equal(imageType(new TextEncoder().encode('%PDF-1.7\n')), null);
});

test('sizes and counts as people read them', () => {
  assert.equal(formatSize(1), '1 byte');
  assert.equal(formatSize(812), '812 bytes');
  assert.equal(formatSize(186_000), '182 KB');
  assert.equal(formatSize(3.4 * 1024 * 1024), '3.4 MB');
  assert.equal(formatSize(10 * 1024 * 1024), '10 MB');
  assert.equal(plural(1, 'character'), '1 character');
  assert.equal(plural(1204, 'character'), '1,204 characters');
});

test('cutting text doesn\'t split a surrogate pair', () => {
  assert.equal(cutText('abc', 5), 'abc');
  assert.equal(cutText('abcdef', 3), 'abc');
  assert.equal(cutText('ab😀', 3), 'ab');
});

test('a payload\'s top-level time claims are found on their lines', () => {
  const claims = [{ name: 'exp' }];
  const lines = payloadLines('{\n  "exp": 1,\n  "nested": {\n    "exp": 2\n  }\n}', claims);
  assert.deepEqual(lines.map((line) => line.claim?.name ?? null), [null, 'exp', null, null, null, null]);
});

/**
 * Tests for the gzip + Base64 tool (tools/gzip.js): every format round-trips, formats are told by
 * their first bytes, what isn't compressed, and a zip bomb stopped at 10 MB.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SIZE_LIMIT, base64FromBytes, bytesFromBase64, utf8Bytes, utf8Text } from '../bytes.js';
import gzip, { compress, decompress, sniffFormat } from '../tools/gzip.js';
import { CORPUS, optionCombinations } from './corpus.mjs';

test('every format round-trips the corpus', async () => {
  for (const options of optionCombinations(gzip.options.encode)) {
    for (const [name, text] of Object.entries(CORPUS)) {
      const encoded = (await gzip.encode(text, options)).text;
      const decoded = await gzip.decode(encoded, {});
      assert.equal(utf8Text(decoded.bytes), text, `${name} ${options.format}`);
      assert.deepEqual(decoded.notes, []);
    }
  }
});

test('each format starts as it should, and is told by it', async () => {
  const gzipped = bytesFromBase64((await gzip.encode('hello', { format: 'gzip' })).text);
  assert.deepEqual([...gzipped.subarray(0, 2)], [0x1f, 0x8b]);
  assert.equal(sniffFormat(gzipped), 'gzip');
  assert.match((await gzip.encode('hello', { format: 'gzip' })).text, /^H4sI/);
  const zlib = await compress(utf8Bytes('hello'), 'zlib');
  assert.equal(zlib[0], 0x78);
  assert.equal(sniffFormat(zlib), 'zlib');
  assert.equal(sniffFormat(await compress(utf8Bytes('hello'), 'deflate')), 'deflate');
});

test('known data from elsewhere decodes', async () => {
  // `printf 'hello hello hello' | python3 -c "import zlib,sys,base64; print(base64.b64encode(zlib.compress(sys.stdin.buffer.read())))"`
  assert.equal(utf8Text((await gzip.decode('eJzLSM3JyVfIQJAAOi4GfQ==', {})).bytes), 'hello hello hello');
  assert.equal(utf8Text((await gzip.decode('y0jNyclXyECQAA', {})).bytes), 'hello hello hello');
});

test('a file\'s bytes compress as they are, and binary comes back as bytes', async () => {
  const bytes = new Uint8Array([0, 1, 2, 0xff, 0xfe]);
  const encoded = (await gzip.encode(bytes, { format: 'gzip' })).text;
  const decoded = await gzip.decode(encoded, {});
  assert.deepEqual(decoded.bytes, bytes);
});

test('what isn\'t compressed, or isn\'t Base64, is an error', async () => {
  await assert.rejects(gzip.decode(base64FromBytes(utf8Bytes('just text, not compressed')), {}), {
    message: 'Not gzip, zlib or deflate data',
  });
  await assert.rejects(gzip.decode('', {}), { message: 'Not gzip, zlib or deflate data' });
  const truncated = (await gzip.encode('hello hello hello', { format: 'gzip' })).text.slice(0, 16);
  await assert.rejects(gzip.decode(truncated, {}), { message: 'Not gzip, zlib or deflate data' });
  await assert.rejects(gzip.decode('H4sI#', {}), { message: 'Not Base64: “#”', position: 5 });
});

test('a zip bomb (about 20 KB to 20 MB) stops at 10 MB, and says so', async () => {
  const bomb = await compress(new Uint8Array(20 * 1024 * 1024), 'gzip');
  assert.ok(bomb.length < 25 * 1024, `${bomb.length} bytes`);
  const direct = await decompress(bomb);
  assert.equal(direct.bytes.length, SIZE_LIMIT);
  assert.equal(direct.cut, true);
  const result = await gzip.decode(base64FromBytes(bomb), {});
  assert.equal(result.bytes.length, SIZE_LIMIT);
  assert.deepEqual(result.notes, [{ text: 'Output cut at 10 MB.' }]);
});

test('exactly the limit isn\'t cut', async () => {
  const data = await compress(new Uint8Array(1000), 'gzip');
  const result = await decompress(data, 1000);
  assert.equal(result.bytes.length, 1000);
  assert.equal(result.cut, false);
});

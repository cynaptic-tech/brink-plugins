/**
 * Tests for the hex tool (tools/hex.js): every option round-trips, what decoding tolerates, and
 * its errors with their positions.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { utf8Text } from '../bytes.js';
import hex, { decodeBytes, encodeBytes } from '../tools/hex.js';
import { CORPUS, optionCombinations } from './corpus.mjs';

test('every option round-trips the corpus', async () => {
  for (const options of optionCombinations(hex.options.encode)) {
    for (const [name, text] of Object.entries(CORPUS)) {
      const encoded = (await hex.encode(text, options)).text;
      const decoded = await hex.decode(encoded, { radix: options.radix });
      assert.equal(utf8Text(decoded.bytes), text, `${name} ${JSON.stringify(options)}`);
    }
  }
});

test('bytes in each radix, separator and case', () => {
  const bytes = new Uint8Array([0x00, 0x7f, 0xff]);
  assert.equal(encodeBytes(bytes), '00 7f ff');
  assert.equal(encodeBytes(bytes, { separator: 'colon', upper: true }), '00:7F:FF');
  assert.equal(encodeBytes(bytes, { separator: 'none' }), '007fff');
  assert.equal(encodeBytes(bytes, { radix: 'binary' }), '00000000 01111111 11111111');
  assert.equal(encodeBytes(bytes, { radix: 'octal', separator: 'none' }), '000177377');
});

test('a file\'s bytes encode as they are', async () => {
  const result = await hex.encode(new Uint8Array([0xde, 0xad]), { radix: 'hex', separator: 'none', case: 'upper' });
  assert.equal(result.text, 'DEAD');
});

test('decoding tolerates whitespace, 0x prefixes, colons and commas', () => {
  const expected = new Uint8Array([0xde, 0xad, 0xbe, 0xef]);
  for (const text of ['deadbeef', 'DE AD BE EF', 'de:ad:be:ef', '0xde, 0xad, 0xbe, 0xef', '0xDEADBEEF', 'dead\nbeef\n']) {
    assert.deepEqual(decodeBytes(text), expected, text);
  }
  assert.deepEqual(decodeBytes('0x1, 0xA'), new Uint8Array([1, 10]));
  assert.deepEqual(decodeBytes('0b1 0b101', 'binary'), new Uint8Array([1, 5]));
  assert.deepEqual(decodeBytes('0101000001000010', 'binary'), new Uint8Array([0x50, 0x42]));
  assert.deepEqual(decodeBytes('7, 0o10, 377', 'octal'), new Uint8Array([7, 8, 255]));
  assert.deepEqual(decodeBytes('', 'hex'), new Uint8Array([]));
});

test('a character that isn\'t a digit of the radix is an error with its position', () => {
  assert.throws(() => decodeBytes('de ad bg'), { message: 'Not hex: “g”', position: 8 });
  assert.throws(() => decodeBytes('0101 0121', 'binary'), { message: 'Not binary: “2”', position: 8 });
  assert.throws(() => decodeBytes('17 18', 'octal'), { message: 'Not octal: “8”', position: 5 });
  assert.throws(() => decodeBytes('😀 ab'), { message: 'Not hex: “😀”', position: 1 });
});

test('hex with an odd number of digits, and bytes past 255, are errors', () => {
  assert.throws(() => decodeBytes('abc'), { message: 'Hex needs 2 digits a byte; this has 3 digits' });
  assert.throws(() => decodeBytes('0101', 'binary'), { message: 'Binary needs 8 digits a byte; this has 4 digits' });
  assert.throws(() => decodeBytes('400', 'octal'), { message: 'Not a byte: “400”', position: 1 });
  assert.throws(() => decodeBytes('1 777', 'octal'), { message: 'Not a byte: “777”', position: 3 });
  assert.throws(() => decodeBytes('1 101010101', 'binary'), { message: 'Not a byte: “101010101”', position: 3 });
});

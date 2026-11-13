/**
 * Tests for what the tools share (bytes.js): errors, characters, UTF-8, Base64 and hex.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ToolError, base64FromBytes, bytesFromBase64, characterAt, countCharacters, decodeCharset, errorText, hexFromBytes,
  quoteCharacter, utf8Bytes, utf8Length, utf8Text,
} from '../bytes.js';
import { CORPUS } from './corpus.mjs';

test('an error says where it is, if it knows', () => {
  assert.equal(errorText(new ToolError('Not Base64: “#”', 41)), 'Not Base64: “#” at character 41');
  assert.equal(errorText(new ToolError('Not gzip, zlib or deflate data')), 'Not gzip, zlib or deflate data');
});

test('positions count characters, not UTF-16 units, from 1', () => {
  assert.equal(characterAt('abc', 0), 1);
  assert.equal(characterAt('abc', 2), 3);
  assert.equal(characterAt('😀😀x', 4), 3);
  assert.equal(characterAt('😀x', 2), 2);
  assert.equal(countCharacters(''), 0);
  assert.equal(countCharacters('a😀é'), 3);
});

test('UTF-8 lengths match the encoder, a lone surrogate counting as U+FFFD', () => {
  for (const [name, text] of Object.entries(CORPUS)) assert.equal(utf8Length(text), utf8Bytes(text).length, name);
  assert.equal(utf8Length('\ud800'), 3);
  assert.equal(utf8Length('a\udc00b'), 5);
});

test('UTF-8 that isn\'t is null, and a byte order mark is kept', () => {
  assert.equal(utf8Text(new Uint8Array([0xc3, 0xa9])), 'é');
  assert.equal(utf8Text(new Uint8Array([0xc3, 0x28])), null);
  assert.equal(utf8Text(new Uint8Array([0xff])), null);
  assert.equal(utf8Text(new Uint8Array([0xef, 0xbb, 0xbf, 0x41])), '﻿A');
});

test('charsets: ISO-8859-1 is each byte its code point; others as TextDecoder reads them', () => {
  const bytes = new Uint8Array([0x63, 0xe9, 0x80]);
  assert.equal(decodeCharset(bytes, 'ISO-8859-1'), 'cé\u0080');
  assert.equal(decodeCharset(bytes, 'windows-1252'), 'cé€');
  assert.equal(decodeCharset(new Uint8Array([0xc3, 0xa9]), 'UTF-8'), 'é');
  assert.equal(decodeCharset(new Uint8Array([0xff]), 'utf-8'), '�');
  assert.equal(decodeCharset(bytes, 'klingon'), null);
});

test('RFC 4648\'s Base64 and Base16 test vectors', () => {
  const vectors = [
    ['', '', ''], ['f', 'Zg==', '66'], ['fo', 'Zm8=', '666F'], ['foo', 'Zm9v', '666F6F'], ['foob', 'Zm9vYg==', '666F6F62'],
    ['fooba', 'Zm9vYmE=', '666F6F6261'], ['foobar', 'Zm9vYmFy', '666F6F626172'],
  ];
  for (const [text, base64, base16] of vectors) {
    assert.equal(base64FromBytes(utf8Bytes(text)), base64);
    assert.equal(utf8Text(bytesFromBase64(base64)), text);
    assert.equal(utf8Text(bytesFromBase64(base64.replace(/=+$/, ''))), text);
    assert.equal(hexFromBytes(utf8Bytes(text), { upper: true }), base16);
  }
});

test('Base64 in either alphabet, padded or not, wrapped or not', () => {
  const bytes = new Uint8Array([0xfb, 0xff, 0xbf, 0x00]);
  assert.equal(base64FromBytes(bytes), '+/+/AA==');
  assert.equal(base64FromBytes(bytes, { urlSafe: true }), '-_-_AA==');
  assert.equal(base64FromBytes(bytes, { urlSafe: true, padding: false }), '-_-_AA');
  assert.deepEqual(bytesFromBase64('-_-_AA'), bytes);
  assert.deepEqual(bytesFromBase64('+/-_AA=='), bytes);
  const long = base64FromBytes(new Uint8Array(100), { wrap: 76 });
  assert.deepEqual(long.split('\n').map((line) => line.length), [76, 60]);
  assert.deepEqual(bytesFromBase64(long), new Uint8Array(100));
});

test('Base64 of more than one chunk, as btoa takes it', () => {
  const bytes = new Uint8Array(200_000).map((_, i) => (i * 7) % 256);
  assert.equal(base64FromBytes(bytes), Buffer.from(bytes).toString('base64'));
});

test('Base64 decoding ignores whitespace and line breaks', () => {
  assert.equal(utf8Text(bytesFromBase64('  Zm9v\r\nYmFy \t\n')), 'foobar');
});

test('Base64 errors say what and where', () => {
  assert.throws(() => bytesFromBase64('Zm9v#mFy'), { message: 'Not Base64: “#”', position: 5 });
  assert.throws(() => bytesFromBase64('😀Zm9v'), { message: 'Not Base64: “😀”', position: 1 });
  assert.throws(() => bytesFromBase64('Zm9v​YmFy'), { message: 'Not Base64: U+200B', position: 5 });
  assert.throws(() => bytesFromBase64('Zg==Zm8='), { message: 'Not Base64: “=” before the end', position: 3 });
  assert.throws(() => bytesFromBase64('Zm9vY'), { message: 'Not Base64: 5 characters is a length Base64 can’t have', position: null });
  assert.throws(() => bytesFromBase64('Zm9vY'), ToolError);
});

test('a character for a message: quoted, or its U+ when it can\'t be seen', () => {
  assert.equal(quoteCharacter('#'), '“#”');
  assert.equal(quoteCharacter(' '), 'U+0020');
  assert.equal(quoteCharacter('\0'), 'U+0000');
});

test('hex, separated or not, in either case', () => {
  assert.equal(hexFromBytes(new Uint8Array([0, 0xab, 0xff])), '00abff');
  assert.equal(hexFromBytes(new Uint8Array([0, 0xab, 0xff]), { separator: ':', upper: true }), '00:AB:FF');
});

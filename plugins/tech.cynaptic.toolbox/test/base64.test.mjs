/**
 * Tests for the Base64 tool (tools/base64.js): round trips with every option, PEM armor and
 * `data:` URLs, and its errors.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { utf8Text } from '../bytes.js';
import base64, { findBase64 } from '../tools/base64.js';
import { CORPUS, optionCombinations } from './corpus.mjs';

test('every option round-trips the corpus', async () => {
  for (const options of optionCombinations(base64.options.encode)) {
    for (const [name, text] of Object.entries(CORPUS)) {
      const encoded = (await base64.encode(text, options)).text;
      const decoded = await base64.decode(encoded, {});
      assert.equal(decoded.kind, 'bytes');
      assert.equal(utf8Text(decoded.bytes), text, `${name} ${JSON.stringify(options)}`);
    }
  }
});

test('the options shape the output', async () => {
  const encode = (text, options) => base64.encode(text, { alphabet: 'standard', padding: true, wrap: 0, ...options });
  assert.equal((await encode('foob?>')).text, 'Zm9vYj8+');
  assert.equal((await encode('foob?>', { alphabet: 'url' })).text, 'Zm9vYj8-');
  assert.equal((await encode('f')).text, 'Zg==');
  assert.equal((await encode('f', { padding: false })).text, 'Zg');
  const wrapped = (await encode('x'.repeat(100), { wrap: 64 })).text;
  assert.deepEqual(wrapped.split('\n').map((line) => line.length), [64, 64, 8]);
});

test('padding follows the alphabet: on for standard, off for URL-safe', () => {
  const padding = base64.options.encode.find((option) => option.id === 'padding');
  assert.deepEqual(padding.follows, { option: 'alphabet', values: { standard: true, url: false } });
});

test('a file\'s bytes encode as they are', async () => {
  const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0xff, 0x00]);
  assert.equal((await base64.encode(bytes, { alphabet: 'standard', padding: true, wrap: 0 })).text, 'iVBOR/8A');
});

test('decoding binary gives the bytes, for the page to show', async () => {
  const result = await base64.decode('iVBOR/8A', {});
  assert.deepEqual(result.bytes, new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0xff, 0x00]));
});

const PEM = `-----BEGIN CERTIFICATE-----
Zm9v
YmFy
-----END CERTIFICATE-----
`;

test('PEM armor is stripped and its label shown', async () => {
  const result = await base64.decode(PEM, {});
  assert.equal(utf8Text(result.bytes), 'foobar');
  assert.equal(result.heading, 'CERTIFICATE');
  assert.deepEqual(result.notes, []);
  const withText = await base64.decode(`Here it is:\n${PEM}Thanks`, {});
  assert.equal(utf8Text(withText.bytes), 'foobar');
});

test('an encrypted PEM key\'s headers are skipped, and only the first of several blocks is read', async () => {
  const encrypted = '-----BEGIN RSA PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,ABC\n\nZm9v\n-----END RSA PRIVATE KEY-----';
  const result = await base64.decode(encrypted, {});
  assert.equal(utf8Text(result.bytes), 'foo');
  assert.equal(result.heading, 'RSA PRIVATE KEY');
  const two = await base64.decode(`${PEM}-----BEGIN CERTIFICATE-----\nYmFy\n-----END CERTIFICATE-----\n`, {});
  assert.equal(utf8Text(two.bytes), 'foobar');
  assert.deepEqual(two.notes, [{ text: 'Showing the first of 2 PEM blocks.' }]);
});

test('a data: URL\'s start is stripped and its type shown', async () => {
  const result = await base64.decode('data:text/plain;charset=utf-8;base64,Y2Fmw6k=', {});
  assert.equal(utf8Text(result.bytes), 'café');
  assert.equal(result.heading, 'data:text/plain;charset=utf-8');
  assert.deepEqual(findBase64('  DATA:;base64,Zg=='), { start: 15, end: 19, heading: 'data:', notes: [] });
});

test('errors say what and where, in the input as pasted', async () => {
  await assert.rejects(base64.decode('Zm9v Ym#y', {}), { message: 'Not Base64: “#”', position: 8 });
  await assert.rejects(base64.decode(`-----BEGIN X-----\nZm9v!\n-----END X-----`, {}), { message: 'Not Base64: “!”', position: 23 });
  await assert.rejects(base64.decode('Zm9vY', {}), { message: /length Base64 can’t have/ });
});

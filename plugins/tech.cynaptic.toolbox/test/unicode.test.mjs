/**
 * Tests for the Unicode tool (tools/unicode.js): every form round-trips, each is written as its
 * languages write it, decoding mixed text, the breakdown, and lone surrogates.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import unicode, { BREAKDOWN_LIMIT, breakdown, decodeUnicode, encodeUnicode } from '../tools/unicode.js';
import { CORPUS, optionCombinations } from './corpus.mjs';

test('every form round-trips the corpus', async () => {
  for (const options of optionCombinations(unicode.options.encode)) {
    for (const [name, text] of Object.entries(CORPUS)) {
      const encoded = (await unicode.encode(text, options)).data.text;
      assert.equal((await unicode.decode(encoded, {})).data.text, text, `${name} ${options.form}`);
    }
  }
});

test('each form as it\'s written', () => {
  assert.equal(encodeUnicode('Hé😀', 'codePoints'), 'U+0048 U+00E9 U+1F600');
  assert.equal(encodeUnicode('Hé😀', 'escapes'), '\\u0048\\u00E9\\uD83D\\uDE00');
  assert.equal(encodeUnicode('Hé😀', 'braces'), '\\u{48}\\u{E9}\\u{1F600}');
  assert.equal(encodeUnicode('Hé😀', 'utf8'), '48 C3 A9 F0 9F 98 80');
  assert.equal(encodeUnicode('Hé😀', 'utf16'), '0048 00E9 D83D DE00');
});

test('decoding any form mixed with literal text', () => {
  assert.equal(decodeUnicode('caf\\u00e9 U+1F600 \\u{1F600} \\uD83D\\uDE00!'), 'café 😀 😀 😀!');
  assert.equal(decodeUnicode('U+0048 U+0069'), 'Hi');
  assert.equal(decodeUnicode('U+0048  U+0069'), 'Hi');
  assert.equal(decodeUnicode('Say U+0048 now'), 'Say H now');
  assert.equal(decodeUnicode('C3 A9'), 'é');
  assert.equal(decodeUnicode(' 00E9 d83d de00 '), 'é😀');
  assert.equal(decodeUnicode('plain text'), 'plain text');
});

test('a lone surrogate is an error with its position', () => {
  assert.throws(() => decodeUnicode('ab\\uD83Dc'), { message: 'A lone surrogate', position: 3 });
  assert.throws(() => decodeUnicode('\\uDE00'), { message: 'A lone surrogate', position: 1 });
  assert.throws(() => decodeUnicode('x U+D800'), { message: 'A lone surrogate', position: 3 });
  assert.throws(() => decodeUnicode('\\u{DFFF}'), { message: 'A lone surrogate', position: 1 });
  assert.throws(() => decodeUnicode('0041 D83D 0042'), { message: 'A lone surrogate', position: 6 });
});

test('other errors: past the last code point, bytes that aren\'t UTF-8', () => {
  assert.throws(() => decodeUnicode('😀 U+110000'), { message: 'U+110000 is past U+10FFFF, the last code point', position: 3 });
  assert.throws(() => decodeUnicode('41 C3 28'), { message: 'Not UTF-8: byte “28”', position: 7 });
});

test('the breakdown: a row per character, invisible ones by their U+', () => {
  assert.deepEqual(breakdown('é😀'), [
    { character: 'é', invisible: false, codePoint: 'U+00E9', utf8: 'C3 A9', utf16: '00E9' },
    { character: '😀', invisible: false, codePoint: 'U+1F600', utf8: 'F0 9F 98 80', utf16: 'D83D DE00' },
  ]);
  const invisible = breakdown(' ‍️\0\t ­').map((row) => [row.character, row.invisible]);
  assert.deepEqual(invisible, [
    ['U+0020', true], ['U+200D', true], ['U+FE0F', true], ['U+0000', true], ['U+0009', true], ['U+00A0', true], ['U+00AD', true],
  ]);
  assert.equal(breakdown('é')[1].character, '◌́');
});

test('the breakdown stops at its limit, and says how many there are', async () => {
  const result = await unicode.encode('x'.repeat(BREAKDOWN_LIMIT + 20), { form: 'codePoints' });
  assert.equal(result.data.rows.length, BREAKDOWN_LIMIT);
  assert.equal(result.data.characters, BREAKDOWN_LIMIT + 20);
});

/**
 * Tests for the URL tool (tools/url.js): round trips with every option, decoding, the query
 * table, and errors with their positions.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import url, { findQuery, loneSurrogate, percentDecode, queryParameters } from '../tools/url.js';
import { CORPUS, optionCombinations, resultText } from './corpus.mjs';

test('every option round-trips the corpus', async () => {
  for (const options of optionCombinations(url.options.encode)) {
    for (const [name, text] of Object.entries(CORPUS)) {
      // A whole URL keeps its + as it is, so with spaces as + only text without one comes back.
      if (options.part === 'url' && options.plus && text.includes('+')) continue;
      const encoded = (await url.encode(text, options)).text;
      const decoded = await url.decode(encoded, { plus: options.plus });
      assert.equal(resultText(decoded), text, `${name} ${JSON.stringify(options)}`);
    }
  }
});

test('a component or a whole URL, with spaces as + if asked', async () => {
  const encode = (text, options) => url.encode(text, { part: 'component', plus: false, ...options });
  assert.equal((await encode('a b&c=d/é')).text, 'a%20b%26c%3Dd%2F%C3%A9');
  assert.equal((await encode('a b&c=d/é', { plus: true })).text, 'a+b%26c%3Dd%2F%C3%A9');
  assert.equal((await encode('https://example.com/a b?q=é#x', { part: 'url' })).text, 'https://example.com/a%20b?q=%C3%A9#x');
});

test('decoding, with + as a space if asked', () => {
  assert.equal(percentDecode('caf%C3%A9+au+lait'), 'café+au+lait');
  assert.equal(percentDecode('caf%c3%a9+au+lait', true), 'café au lait');
  assert.equal(percentDecode('100%25'), '100%');
});

test('a malformed % sequence is an error with its position', async () => {
  await assert.rejects(url.decode('abc%zz', { plus: false }), { message: 'Not URL-encoded: “%zz”', position: 4 });
  await assert.rejects(url.decode('😀 100%', { plus: false }), { message: 'Not URL-encoded: “%”', position: 6 });
  await assert.rejects(url.decode('ab%C3%28', { plus: false }), { message: 'Not UTF-8: “%C3%28”', position: 3 });
  await assert.rejects(url.decode('%E2%82', { plus: false }), { message: 'Not UTF-8: “%E2%82”', position: 1 });
});

test('a lone surrogate can\'t be encoded', async () => {
  assert.equal(loneSurrogate('a😀b'), -1);
  assert.equal(loneSurrogate('ab\ud83d'), 2);
  await assert.rejects(url.encode('ab\ud83dc', { part: 'component', plus: false }), { position: 3 });
});

test('a query string gets a table of its keys and values, repeated keys in order', async () => {
  const result = await url.decode('https://example.com/search?q=caf%C3%A9+au+lait&tag=a&tag=b&empty=#top', { plus: false });
  assert.equal(result.kind, 'view');
  assert.equal(result.view, 'query');
  assert.equal(result.data.text, 'https://example.com/search?q=café+au+lait&tag=a&tag=b&empty=#top');
  assert.deepEqual(result.data.parameters, [['q', 'café au lait'], ['tag', 'a'], ['tag', 'b'], ['empty', '']]);
  const bare = await url.decode('a=1&b=x%20y', { plus: false });
  assert.deepEqual(bare.data.parameters, [['a', '1'], ['b', 'x y']]);
});

test('what has a query string, and what doesn\'t', () => {
  assert.equal(findQuery('?a=1'), 'a=1');
  assert.equal(findQuery('a=1&b'), 'a=1&b');
  assert.equal(findQuery('https://example.com/?x=1#y=2'), 'x=1');
  assert.equal(findQuery('https://example.com/?flag'), null);
  assert.equal(findQuery('one plus one = two'), null);
  assert.equal(findQuery('café'), null);
  assert.deepEqual(queryParameters('a=1&a=2'), [['a', '1'], ['a', '2']]);
});

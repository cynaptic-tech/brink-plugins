/**
 * Tests for the HTML entities tool (tools/entities.js): round trips with both options, escaping,
 * and Decode Again. Decoding here uses the stand-in in corpus.mjs; the page's own decoder, the
 * browser's parser, is checked in the harness.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import entities, { ENTITY, escapeHtml } from '../tools/entities.js';
import { CORPUS, optionCombinations, testEnv } from './corpus.mjs';

test('both options round-trip the corpus', async () => {
  for (const options of optionCombinations(entities.options.encode)) {
    for (const [name, text] of Object.entries(CORPUS)) {
      const encoded = (await entities.encode(text, options)).text;
      assert.equal((await entities.decode(encoded, {}, testEnv())).text, text, `${name} ${JSON.stringify(options)}`);
    }
  }
});

test('only what HTML needs, or every non-ASCII character too', () => {
  assert.equal(escapeHtml('<a href="x">Tom & Jerry\'s</a>'), '&lt;a href=&quot;x&quot;&gt;Tom &amp; Jerry&#39;s&lt;/a&gt;');
  assert.equal(escapeHtml('café 😀 <', true), 'caf&#xE9; &#x1F600; &lt;');
  assert.equal(escapeHtml('café'), 'café');
});

test('decoding is once per pass: what\'s left gets Decode Again', async () => {
  const once = await entities.decode('&amp;lt;b&amp;gt;', {}, testEnv());
  assert.equal(once.text, '&lt;b&gt;');
  assert.deepEqual(once.notes, [{ text: 'Still has entities.', action: 'again', label: 'Decode Again' }]);
  const twice = await entities.decode(once.text, {}, testEnv());
  assert.equal(twice.text, '<b>');
  assert.deepEqual(twice.notes, []);
});

test('the decoder is the one the page gives', async () => {
  const result = await entities.decode('x', {}, { decodeEntities: (text) => `[${text}]` });
  assert.equal(result.text, '[x]');
});

test('what counts as an entity left over', () => {
  for (const text of ['&lt;', '&#123;', '&#x7B;', '&eacute;']) assert.ok(ENTITY.test(text), text);
  for (const text of ['Tom & Jerry', '&;', 'a&b;c', '& lt;']) assert.ok(!ENTITY.test(text), text);
});

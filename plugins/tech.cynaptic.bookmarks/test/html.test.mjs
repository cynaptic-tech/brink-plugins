/**
 * Tests for the shared HTML helpers (html.js): character references, attributes, white space
 * and escaping.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { collapseWhitespace, decodeEntities, escapeAttribute, escapeHTML, parseAttributes } from '../html.js';

test('named, decimal and hexadecimal references are decoded', () => {
  assert.equal(decodeEntities('Tom &amp; Jerry'), 'Tom & Jerry');
  assert.equal(decodeEntities('&lt;b&gt; &quot;quoted&quot; &apos;single&apos;'), '<b> "quoted" \'single\'');
  assert.equal(decodeEntities('It&#8217;s &#x2014; &#X201C;fine&#x201d;'), 'It’s — “fine”');
  assert.equal(decodeEntities('Caf&eacute; &Uuml;ber &ntilde; &Aring;'), 'Café Über ñ Å');
  assert.equal(decodeEntities('A&nbsp;B'), 'A B');
  assert.equal(decodeEntities('&#128278; bookmarks'), '🔖 bookmarks');
});

test('a missing semicolon is allowed, and unknown names stay', () => {
  assert.equal(decodeEntities('Fish &amp chips'), 'Fish & chips');
  assert.equal(decodeEntities('AT&T and &unknown; and &'), 'AT&T and &unknown; and &');
  assert.equal(decodeEntities('no references'), 'no references');
});

test('references to nothing, surrogates or past Unicode become the replacement character', () => {
  assert.equal(decodeEntities('&#0;&#xD800;&#x110000;'), '���');
});

test('in an attribute, a name without its semicolon before = stays', () => {
  assert.equal(decodeEntities('?a=1&copy=2', { attribute: true }), '?a=1&copy=2');
  assert.equal(decodeEntities('?a=1&amp;copy=2', { attribute: true }), '?a=1&copy=2');
  assert.equal(decodeEntities('?a=1&copy=2'), '?a=1©=2');
});

test('attributes in any quoting, names in lower case, the first of a name counting', () => {
  const attributes = parseAttributes(' HREF="https://a.example/?x=1&amp;y=2" add_date=1700000000 title=\'a > b\' FOLDED href="second"');
  assert.equal(attributes.get('href'), 'https://a.example/?x=1&y=2');
  assert.equal(attributes.get('add_date'), '1700000000');
  assert.equal(attributes.get('title'), 'a > b');
  assert.equal(attributes.get('folded'), '');
  assert.equal(attributes.size, 4);
});

test('white space collapses to single spaces', () => {
  assert.equal(collapseWhitespace('  A\n\t long \r\n  title  '), 'A long title');
  assert.equal(collapseWhitespace(''), '');
});

test('escaping for content and for attributes', () => {
  assert.equal(escapeHTML('Tom & Jerry <3 "quotes"'), 'Tom &amp; Jerry &lt;3 "quotes"');
  assert.equal(escapeAttribute('https://a.example/?q="x"&y=<z>'), 'https://a.example/?q=&quot;x&quot;&amp;y=&lt;z&gt;');
  assert.equal(decodeEntities(escapeAttribute('a & "b" <c>')), 'a & "b" <c>');
});

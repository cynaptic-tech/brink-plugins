/**
 * Tests for reading XML and repairing what feeds get wrong (xml.js), with the stand-in parser in
 * support/xml.mjs, which fails where WebKit's DOMParser does.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { childElements, childText, findChild, hasParseError, readXML, repairXML } from '../xml.js';
import { parseXML } from './support/xml.mjs';

test('the stand-in parser fails where DOMParser does', () => {
  for (const text of [
    '<a>Tom & Jerry</a>',
    '<a>&nbsp;</a>',
    '<a>\u000b</a>',
    '\n<?xml version="1.0"?><a/>',
    '<a><dc:b/></a>',
    '<a><b></a>',
    '<a>',
    'text<a/>',
  ]) {
    assert.ok(hasParseError(parseXML(text)), JSON.stringify(text));
  }
  assert.ok(!hasParseError(parseXML('<?xml version="1.0"?><a x="1">&amp;&#8217;<![CDATA[&nbsp;]]></a>')));
});

test('an error before the root is caught too (Chromium makes it <html><body><parsererror>)', () => {
  const document = parseXML('\n<?xml version="1.0"?><rss/>');
  assert.equal(document.documentElement.localName, 'html');
  assert.ok(hasParseError(document));
});

test('a broken document keeps what came before the error', () => {
  const { documentElement } = parseXML('<list><item>one</item><item>two</item><item>three & four</item></list>');
  assert.equal(documentElement.localName, 'list');
  assert.equal(documentElement.children[0].localName, 'parsererror');
  assert.deepEqual(childElements(documentElement).map((item) => item.textContent), ['one', 'two', 'three ']);
});

test('repairs: a bare &, HTML\'s names, numbers XML doesn\'t allow', () => {
  assert.equal(repairXML('<a>Tom & Jerry &amp; &copy; &nbsp;&bogus; &#8217; &#1; &#x0B;</a>'),
    '<a>Tom &amp; Jerry &amp; &#169; &#160;&amp;bogus; &#8217;  </a>');
});

test('repairs leave CDATA sections alone', () => {
  assert.equal(repairXML('<a><![CDATA[Tom & Jerry &nbsp;]]> & </a>'), '<a><![CDATA[Tom & Jerry &nbsp;]]> &amp; </a>');
});

test('repairs: what comes before the XML declaration, and characters XML doesn\'t allow', () => {
  assert.equal(repairXML('﻿\n\n<?xml version="1.0"?><a>b\u000bc</a>'), '<?xml version="1.0"?><a>bc</a>');
  assert.equal(repairXML('Warning: something<br />\n<?xml version="1.0"?><a/>'), '<?xml version="1.0"?><a/>');
  assert.equal(repairXML('  <a/>'), '<a/>');
});

test('repairs declare prefixes nobody declared', () => {
  const repaired = repairXML('<?xml version="1.0"?><rss><item><dc:creator>Pat</dc:creator><foo:bar/></item></rss>');
  assert.match(repaired, /^<\?xml version="1.0"\?><rss xmlns:dc="http:\/\/purl.org\/dc\/elements\/1.1\/" xmlns:foo="urn:x-undeclared:foo">/);
  assert.ok(!hasParseError(parseXML(repaired)));
});

test('nothing to repair: the same text', () => {
  const text = '<?xml version="1.0"?><rss xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:x/></rss>';
  assert.equal(repairXML(text), text);
});

test('readXML repairs and reads again, or gives what it could', () => {
  assert.deepEqual(
    (({ root, broken }) => ({ name: root.localName, broken }))(readXML('<a>Tom & Jerry</a>', parseXML)),
    { name: 'a', broken: false },
  );
  const { root, broken } = readXML('<a><b>one</b><b>two</c></a>', parseXML);
  assert.equal(broken, true);
  assert.deepEqual(childElements(root).map((b) => b.textContent), ['one', 'two']);
});

test('finding children by name and namespace', () => {
  const { root } = readXML('<r xmlns:x="urn:x"><t>  </t><t> one </t><x:t>two</x:t></r>', parseXML);
  assert.equal(childText(root, 't', [null]), 'one');
  assert.equal(childText(root, 'T', ['urn:x']), 'two');
  assert.equal(findChild(root, 'missing', [null]), null);
  assert.equal(childText(null, 't', [null]), '');
});

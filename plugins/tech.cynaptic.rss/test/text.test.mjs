/**
 * Tests for turning feed text into plain text (text.js).
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clip, collapseSpace, decodeEntities, htmlToText } from '../text.js';

test('character references are decoded: named, decimal and hex', () => {
  assert.equal(decodeEntities('Fish &amp; chips &mdash; &eacute;t&eacute;'), 'Fish & chips — été');
  assert.equal(decodeEntities('It&#8217;s &#x2019;quoted&#X2019;'), 'It’s ’quoted’');
  assert.equal(decodeEntities('&lt;b&gt; &quot;x&quot; &apos;y&apos; &nbsp;'), '<b> "x" \'y\'  ');
  assert.equal(decodeEntities('&Alpha;&omega;&euro;&hellip;'), 'Αω€…');
});

test('numeric references to C1 controls read as Windows-1252, as HTML has them', () => {
  assert.equal(decodeEntities('don&#146;t &#147;quote&#148; &#151;'), 'don’t “quote” —');
  assert.equal(decodeEntities('&#0;&#xD800;&#x110000;'), '���');
});

test('unknown names and references without a semicolon stay as written', () => {
  assert.equal(decodeEntities('&notaname; &amp &copy=2'), '&notaname; &amp &copy=2');
  assert.equal(decodeEntities('a=1&b=2'), 'a=1&b=2');
});

test('HTML becomes one line of text', () => {
  assert.equal(htmlToText('<p>One</p><p>Two&nbsp;words</p><br>Three'), 'One Two words Three');
  assert.equal(htmlToText('<ul><li>a</li><li>b</li></ul>'), 'a b');
  assert.equal(htmlToText('Some <b>bold</b> and <a href="https://example.com/?a=1&amp;b=2">a link</a>.'), 'Some bold and a link.');
  assert.equal(htmlToText('  lots \n of \t space  '), 'lots of space');
});

test('scripts, styles and comments aren\'t text', () => {
  assert.equal(htmlToText('<style>p { color: red }</style><p>Shown</p><script>alert("no")</script><!-- hidden -->'), 'Shown');
  assert.equal(htmlToText('<svg><title>icon</title><path d="M0 0"/></svg>Text'), 'Text');
});

test('an attribute holding > doesn\'t end its tag early', () => {
  assert.equal(htmlToText('<img alt="a > b" src="x.png">After'), 'After');
});

test('a < that doesn\'t start a tag is kept', () => {
  assert.equal(htmlToText('1 < 2 and 3 > 2'), '1 < 2 and 3 > 2');
  assert.equal(htmlToText('a &lt;b&gt; c'), 'a <b> c');
});

test('decoded markup isn\'t taken as tags again', () => {
  assert.equal(htmlToText('&lt;script&gt;alert(1)&lt;/script&gt;'), '<script>alert(1)</script>');
});

test('nothing in, nothing out', () => {
  assert.equal(htmlToText(''), '');
  assert.equal(htmlToText(null), '');
  assert.equal(htmlToText(undefined), '');
});

test('only the start of a long summary is looked at', () => {
  const long = `<p>${'word '.repeat(20000)}</p>`;
  assert.ok(htmlToText(long).length < 33 * 1024);
});

test('space collapses, non-breaking space too', () => {
  assert.equal(collapseSpace(' a  b \n c​'), 'a b c');
});

test('text is clipped at a word, with an ellipsis', () => {
  assert.equal(clip('short', 10), 'short');
  assert.equal(clip('exactly ten', 11), 'exactly ten');
  assert.equal(clip('The quick brown fox jumps over the lazy dog', 20), 'The quick brown fox…');
  assert.equal(clip('abcdefghijklmnopqrstuvwxyz', 10), 'abcdefghi…');
  assert.ok(clip('The quick brown fox jumps', 20).length <= 20);
});

test('clipping never splits a surrogate pair', () => {
  const clipped = clip(`${'a'.repeat(8)}😀😀😀`, 10);
  assert.ok(!/[\ud800-\udbff]…$/.test(clipped), clipped);
});

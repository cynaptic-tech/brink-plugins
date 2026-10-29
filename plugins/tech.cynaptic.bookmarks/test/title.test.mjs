/**
 * Tests for a new bookmark's title (title.js): finding it in a page, decoding the page, and
 * fetching it with a stand-in for brink.fetch.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  TITLE_LIMIT, bytesFromBase64, charsetFromContentType, charsetFromMeta, decodePage, extractTitle, fetchTitle, limitTitle,
} from '../title.js';

const base64 = (bytes) => Buffer.from(bytes).toString('base64');

test('the title is the <title>, decoded, with its white space collapsed', () => {
  assert.equal(extractTitle('<html><head><title>Example Domain</title></head></html>'), 'Example Domain');
  assert.equal(extractTitle('<TITLE lang="en">\n  Tom &amp; Jerry &#8212;\n  the  show </TITLE>'), 'Tom & Jerry — the show');
  assert.equal(extractTitle('<!doctype html><meta charset=utf-8><title>书签 · 维基百科</title>'), '书签 · 维基百科');
});

test('a <title> in an SVG, a script or a comment isn\'t the page\'s', () => {
  const page = `<html><head>
    <!-- <title>Old title</title> -->
    <script>const t = "<title>In a script</title>";</script>
    </head><body><svg><title>Search icon</title></svg></body></html>`;
  assert.equal(extractTitle(page), null);
  assert.equal(extractTitle(`${page.replace('</head>', '<title>The real one</title></head>')}`), 'The real one');
});

test('without a title, the page\'s og:title or twitter:title counts', () => {
  assert.equal(extractTitle('<head><title> </title><meta content="Shared &amp; named" property="og:title"></head>'), 'Shared & named');
  assert.equal(extractTitle('<meta name="twitter:title" content="Tweeted">'), 'Tweeted');
  assert.equal(extractTitle('<html><body>No title at all</body></html>'), null);
  assert.equal(extractTitle(''), null);
});

test('long titles are cut, without splitting a character', () => {
  const long = '🔖'.repeat(TITLE_LIMIT + 10);
  const title = extractTitle(`<title>${long}</title>`);
  assert.equal(Array.from(title).length, TITLE_LIMIT);
  assert.ok(title.endsWith('🔖…'));
  assert.equal(limitTitle('short'), 'short');
});

test('the charset comes from the Content-Type, a <meta>, or a byte order mark', () => {
  assert.equal(charsetFromContentType('text/html; charset=Shift_JIS'), 'shift_jis');
  assert.equal(charsetFromContentType('text/html;charset="ISO-8859-1"'), 'iso-8859-1');
  assert.equal(charsetFromContentType('text/html'), null);
  assert.equal(charsetFromContentType(undefined), null);
  const ascii = (text) => new TextEncoder().encode(text);
  assert.equal(charsetFromMeta(ascii('<html><head><meta charset="windows-1252">')), 'windows-1252');
  assert.equal(charsetFromMeta(ascii('<meta http-equiv="Content-Type" content="text/html; charset=EUC-JP">')), 'euc-jp');
  assert.equal(charsetFromMeta(ascii('<meta charset="UTF-16">')), 'utf-8');
  assert.equal(charsetFromMeta(ascii('<!-- <meta charset="koi8-r"> --><title>x</title>')), null);
});

test('a page in an older encoding is decoded as browsers do', () => {
  // "Café" in Windows-1252, its é one byte.
  const latin = Uint8Array.from([...Buffer.from('<meta charset="windows-1252"><title>Caf'), 0xe9, ...Buffer.from('</title>')]);
  assert.equal(extractTitle(decodePage(latin, 'text/html')), 'Café');
  // The Content-Type wins over the <meta>.
  const utf8 = new TextEncoder().encode('<meta charset="windows-1252"><title>Café</title>');
  assert.equal(extractTitle(decodePage(utf8, 'text/html; charset=utf-8')), 'Café');
  // A byte order mark wins over both.
  const bom = Uint8Array.from([0xef, 0xbb, 0xbf, ...utf8]);
  assert.equal(extractTitle(decodePage(bom, 'text/html; charset=windows-1252')), 'Café');
  // A charset no one knows falls back to UTF-8.
  assert.equal(extractTitle(decodePage(utf8, 'text/html; charset=nonsense-8')), 'Café');
  // Shift_JIS, as an older Japanese page might be.
  const japanese = Uint8Array.from([...Buffer.from('<title>'), 0x93, 0xfa, 0x96, 0x7b, ...Buffer.from('</title>')]);
  assert.equal(extractTitle(decodePage(japanese, 'text/html; charset=Shift_JIS')), '日本');
});

test('base64 bodies become bytes', () => {
  assert.deepEqual([...bytesFromBase64(base64([0, 1, 254, 255]))], [0, 1, 254, 255]);
  assert.deepEqual([...bytesFromBase64('')], []);
});

/** A stand-in for brink.fetch that answers with `response` and records what it was asked. It refuses http, as Brink does. */
function fakeFetch(response) {
  const calls = [];
  const fetch = async (url, options) => {
    calls.push({ url, options });
    if (url.startsWith('http:')) throw Object.assign(new Error('brink.fetch only goes to https URLs, not http:'), { code: 'not-allowed' });
    if (response instanceof Error) throw response;
    return { status: 200, url, headers: {}, redirects: [], ...response };
  };
  return { fetch, calls };
}

test('the title is fetched as bytes and read from the page', async () => {
  const { fetch, calls } = fakeFetch({
    headers: { 'content-type': 'text/html; charset=utf-8' },
    body: base64(new TextEncoder().encode('<html><head><title>Fetched – Title</title></head></html>')),
  });
  assert.equal(await fetchTitle('https://example.com/', fetch), 'Fetched – Title');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://example.com/');
  assert.equal(calls[0].options.responseType, 'base64');
  assert.match(calls[0].options.headers.Accept, /text\/html/);
});

test('no title from an error status, a page that isn\'t HTML, or an address that isn\'t a web page', async () => {
  const page = base64(new TextEncoder().encode('<title>Nope</title>'));
  assert.equal(await fetchTitle('https://example.com/', fakeFetch({ status: 404, body: page }).fetch), null);
  assert.equal(await fetchTitle('https://example.com/a.pdf', fakeFetch({ headers: { 'content-type': 'application/pdf' }, body: page }).fetch), null);
  assert.equal(await fetchTitle('https://example.com/', fakeFetch({ headers: { 'content-type': 'application/xhtml+xml' }, body: page }).fetch), 'Nope');
  assert.equal(await fetchTitle('https://example.com/', fakeFetch({ body: page }).fetch), 'Nope');
  const { fetch, calls } = fakeFetch({ body: page });
  assert.equal(await fetchTitle('mailto:a@b.example', fetch), null);
  assert.equal(calls.length, 0);
});

test('an http bookmark\'s title is fetched from its https address', async () => {
  const { fetch, calls } = fakeFetch({ body: base64(new TextEncoder().encode('<title>Over https</title>')) });
  assert.equal(await fetchTitle('http://example.com/page?q=1', fetch), 'Over https');
  assert.equal(await fetchTitle('http://example.com:8080/', fetch), 'Over https');
  assert.deepEqual(calls.map((call) => call.url), ['https://example.com/page?q=1', 'https://example.com:8080/']);
  // With no https there, the request fails as brink.fetch's does, and there's no title.
  const refused = Object.assign(new Error('no https'), { code: 'network' });
  await assert.rejects(fetchTitle('http://plain.example.com/', fakeFetch(refused).fetch), { code: 'network' });
});

test('a failed request rejects, as brink.fetch does', async () => {
  const error = Object.assign(new Error('offline'), { code: 'network' });
  await assert.rejects(fetchTitle('https://example.com/', fakeFetch(error).fetch), { code: 'network' });
});

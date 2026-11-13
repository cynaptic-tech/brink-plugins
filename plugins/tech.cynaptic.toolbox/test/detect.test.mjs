/**
 * Tests for detection (detect.js): each detector's match and look-alikes that aren't, the order
 * they run in, and when a suggestion shows.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DETECTORS, detectAll, suggest } from '../detect.js';

const RFC_TOKEN = 'eyJ0eXAiOiJKV1QiLA0KICJhbGciOiJIUzI1NiJ9' +
  '.eyJpc3MiOiJqb2UiLA0KICJleHAiOjEzMDA4MTkzODAsDQogImh0dHA6Ly9leGFtcGxlLmNvbS9pc19yb290Ijp0cnVlfQ' +
  '.dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';

/** The first detector to match: its tool and what it calls the input. */
const first = (input) => {
  const [match] = detectAll(input);
  return match ? `${match.tool}: ${match.what}` : null;
};

test('the detectors run in the design\'s order', () => {
  assert.deepEqual(DETECTORS.map((detector) => detector.what), [
    'a JWT', 'gzip + Base64', 'PEM', 'Punycode', 'quoted-printable', 'URL-encoded text', 'HTML entities', 'Unicode escapes',
    'hex', 'Base64', 'a file in Base64',
  ]);
});

test('a JWT, with or without Bearer or quotes; not three dotted words', () => {
  assert.equal(first(RFC_TOKEN), 'jwt: a JWT');
  assert.equal(first(`Bearer ${RFC_TOKEN}\n`), 'jwt: a JWT');
  assert.equal(first(`"${RFC_TOKEN}"`), 'jwt: a JWT');
  assert.equal(first('www.example.com'), null);
  // JSON, but no alg.
  assert.equal(first('eyJ0eXAiOiJKV1QifQ.e30.sig'), null);
});

test('gzip + Base64; not text that only starts H4sI', () => {
  assert.equal(first('H4sIAAAAAAAAE0tOTDu8EgC1Qq2YBQAAAA=='), 'gzip: gzip + Base64');
  assert.equal(first('H4sI!'), null);
  assert.equal(first('H4s'), null);
});

test('PEM, anywhere in the text', () => {
  assert.equal(first('Here:\n-----BEGIN CERTIFICATE-----\nZm9v\n-----END CERTIFICATE-----'), 'base64: PEM');
  assert.equal(first('----- section -----'), null);
});

test('Punycode: a label starting xn--', () => {
  assert.equal(first('https://xn--bcher-kva.example/'), 'punycode: Punycode');
  assert.equal(first('fooxn--bar'), null);
});

test('quoted-printable: encoded-words, or =XX with soft breaks', () => {
  assert.equal(first('Subject: =?UTF-8?Q?caf=C3=A9?='), 'qp: quoted-printable');
  assert.equal(first('caf=C3=A9 and a long line that goes on=\nand on'), 'qp: quoted-printable');
  assert.equal(first('x=1, y=2'), null);
});

test('URL-encoded: a %XX and nothing encodeURIComponent would have encoded', () => {
  assert.equal(first('caf%C3%A9%20au%20lait'), 'url: URL-encoded text');
  // A URL with no escapes, and text with a % sign.
  assert.equal(first('https://example.com/path?q=1'), null);
  assert.equal(first('100% sure'), null);
  assert.equal(first('https://example.com/caf%C3%A9'), null);
});

test('HTML entities; not an English sentence with & in it', () => {
  assert.equal(first('&lt;b&gt;Hi&lt;/b&gt;'), 'entities: HTML entities');
  assert.equal(first('caf&#233; &#x7B;'), 'entities: HTML entities');
  assert.equal(first('Tom & Jerry; Bonnie & Clyde.'), null);
});

test('Unicode escapes', () => {
  assert.equal(first('caf\\u00e9'), 'unicode: Unicode escapes');
  assert.equal(first('\\u{1F600}'), 'unicode: Unicode escapes');
  assert.equal(first('Smile U+1F600'), 'unicode: Unicode escapes');
  assert.equal(first('C:\\users\\me'), null);
});

test('hex: an even number of digits, at least 8; not a number or a short word', () => {
  assert.equal(first('deadbeef'), 'hex: hex');
  assert.equal(first('DE:AD:BE:EF:00'), 'hex: hex');
  assert.equal(first('0xde, 0xad, 0xbe, 0xef'), 'hex: hex');
  assert.equal(first('12345678'), null);
  assert.equal(first('cafe'), null);
  assert.equal(first('deadbee'), null);
});

test('Base64: at least 16 characters, decoding to text', () => {
  assert.equal(first('SGVsbG8sIHdvcmxkIQ=='), 'base64: Base64');
  assert.equal(first('SGVsbG8sIHdvcmxkIQ'), 'base64: Base64');
  assert.equal(first('SGVsbG8s\nIHdvcmxk\nIQ=='), 'base64: Base64');
  assert.equal(first('Y2Fmw6kgYXUgbGFpdA'), 'base64: Base64');
  // A word that's Base64 but decodes to binary; too short; both alphabets.
  assert.equal(first('Configuration123'), null);
  assert.equal(first('SGVsbG8='), null);
  assert.equal(first('SGVsbG8+-_/IHdvcmxkIQ'), null);
});

test('Base64 of a known file type: PNG, JPEG, GIF, WebP and PDF, by their first bytes; not other binary', () => {
  const base64 = (bytes) => Buffer.from(bytes).toString('base64');
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52];
  assert.equal(first(base64(png)), 'base64: a PNG image in Base64');
  assert.equal(first(base64([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1])), 'base64: a JPEG image in Base64');
  assert.equal(first(base64(Buffer.from('GIF89a\x01\0\x01\0\x80\0\0'))), 'base64: a GIF image in Base64');
  assert.equal(first(base64(Buffer.from('RIFF\x24\0\0\0WEBPVP8 '))), 'base64: a WebP image in Base64');
  assert.equal(first('JVBERi0xLjcKJeLjz9MK'), 'base64: a PDF in Base64');
  // Wrapped, and URL-safe.
  assert.equal(first(base64(png).replace(/(.{8})/g, '$1\n')), 'base64: a PNG image in Base64');
  assert.equal(first(Buffer.from([0xff, 0xd8, 0xff, 0xfe, 0xfb, 0xff, 0, 0, 0, 0, 0, 0]).toString('base64url')), 'base64: a JPEG image in Base64');
  // Binary that isn't a known type; a known type's start, too short.
  assert.equal(first(base64([0, 1, 2, 3, 0xfe, 0xff, 4, 5, 6, 7, 8, 9])), null);
  assert.equal(first(base64(png.slice(0, 8))), null);
  // A PNG suggests Base64 decode unless that's what's shown.
  assert.deepEqual(suggest(base64(png), { tool: 'base64', direction: 'encode' }), { tool: 'base64', direction: 'decode', what: 'a PNG image in Base64' });
  assert.equal(suggest(base64(png), { tool: 'base64', direction: 'decode' }), null);
});

test('the order decides: a JWT isn\'t Base64, a hex word that\'s also Base64 is hex, gzip isn\'t Base64', () => {
  assert.deepEqual(detectAll(RFC_TOKEN).map((match) => match.tool), ['jwt']);
  assert.equal(first('deadbeefcafebabe0123456789abcdef'), 'hex: hex');
  assert.equal(first('H4sIAAAAAAAAE0tOTDu8EgC1Qq2YBQAAAA=='), 'gzip: gzip + Base64');
});

test('plain text suggests nothing', () => {
  for (const text of ['', '   ', 'Hello, world!', 'Just a sentence about café.', '{"json": true}']) assert.equal(first(text), null, text);
});

test('the suggestion: the first match, decoding; nothing when the current tool and direction match', () => {
  assert.deepEqual(suggest(RFC_TOKEN, { tool: 'base64', direction: 'decode' }), { tool: 'jwt', direction: 'decode', what: 'a JWT' });
  assert.equal(suggest(RFC_TOKEN, { tool: 'jwt', direction: 'decode' }), null);
  assert.deepEqual(suggest('SGVsbG8sIHdvcmxkIQ==', { tool: 'base64', direction: 'encode' }), {
    tool: 'base64', direction: 'decode', what: 'Base64',
  });
  assert.equal(suggest('SGVsbG8sIHdvcmxkIQ==', { tool: 'base64', direction: 'decode' }), null);
  // PEM is Base64's too.
  assert.equal(suggest('-----BEGIN X-----\nZm9v\n-----END X-----', { tool: 'base64', direction: 'decode' }), null);
  assert.equal(suggest('Hello', { tool: 'url', direction: 'decode' }), null);
});

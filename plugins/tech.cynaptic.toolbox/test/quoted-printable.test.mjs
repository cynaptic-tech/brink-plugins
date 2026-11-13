/**
 * Tests for the quoted-printable tool (tools/quoted-printable.js): round trips, RFC 2045's rules
 * and example, RFC 2047's encoded-words, charsets, and what's left as it is.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import qp, { LINE_LIMIT, decodeQuotedPrintable, encodeQuotedPrintable } from '../tools/quoted-printable.js';
import { CORPUS } from './corpus.mjs';

test('the corpus round-trips', async () => {
  for (const [name, text] of Object.entries(CORPUS)) {
    const encoded = (await qp.encode(text, {})).text;
    assert.equal((await qp.decode(encoded, { charset: 'utf-8' })).text, text, name);
  }
});

test('encoding: =XX for what needs it, in UTF-8', () => {
  assert.equal(encodeQuotedPrintable('café = 1€'), 'caf=C3=A9 =3D 1=E2=82=AC');
  assert.equal(encodeQuotedPrintable('tab\tin'), 'tab\tin');
  // Space and tab at a line's end are encoded, so they survive mail.
  assert.equal(encodeQuotedPrintable('end \nend\t'), 'end=20\nend=09');
  assert.equal(encodeQuotedPrintable('a\r\nb'), 'a\r\nb');
  assert.equal(encodeQuotedPrintable('lone\rCR'), 'lone=0DCR');
});

test('lines are at most 76 characters, with soft breaks', () => {
  const encoded = encodeQuotedPrintable('x'.repeat(200));
  const lines = encoded.split('\n');
  assert.ok(lines.every((line) => line.length <= LINE_LIMIT));
  assert.deepEqual(lines.map((line) => line.length), [76, 76, 50]);
  assert.ok(lines.slice(0, -1).every((line) => line.endsWith('=')));
  // An =XX isn't split by a soft break.
  const escapes = encodeQuotedPrintable('é'.repeat(40)).split('\n');
  assert.ok(escapes.every((line) => line.length <= LINE_LIMIT && /^(=[0-9A-F]{2})*=?$/.test(line)));
  // CRLF soft breaks when the text has CRLF.
  assert.match(encodeQuotedPrintable(`${'x'.repeat(100)}\r\n`), /^x{75}=\r\nx{25}\r\n$/);
  // A line of exactly 76 needs no soft break.
  assert.equal(encodeQuotedPrintable('x'.repeat(76)), 'x'.repeat(76));
});

test('RFC 2045\'s soft-break example', () => {
  const text = 'Now\'s the time =\r\nfor all folk to come=\r\n to the aid of their country.';
  assert.equal(decodeQuotedPrintable(text).text, 'Now\'s the time for all folk to come to the aid of their country.');
  assert.equal(decodeQuotedPrintable(text.replaceAll('\r\n', '\n')).text, 'Now\'s the time for all folk to come to the aid of their country.');
});

test('decoding tolerates lower-case hex and space before a soft break', () => {
  assert.equal(decodeQuotedPrintable('caf=c3=a9').text, 'café');
  assert.equal(decodeQuotedPrintable('split=  \nhere').text, 'splithere');
  assert.equal(decodeQuotedPrintable('=C3=\r\n=A9').text, 'é');
});

test('a bad = sequence is left as it is, with a note', () => {
  assert.deepEqual(decodeQuotedPrintable('a=ZZb'), {
    text: 'a=ZZb', notes: [{ text: 'Left an “=” that isn’t quoted-printable as it is.' }],
  });
  assert.equal(decodeQuotedPrintable('1=2 and x=').notes[0].text, 'Left 2 “=”s that aren’t quoted-printable as they are.');
});

test('the charset option reads the bytes', async () => {
  assert.equal((await qp.decode('caf=E9 =80', { charset: 'iso-8859-1' })).text, 'café \u0080');
  assert.equal((await qp.decode('caf=E9 =80', { charset: 'windows-1252' })).text, 'café €');
  const wrong = await qp.decode('caf=E9', { charset: 'utf-8' });
  assert.equal(wrong.text, 'caf�');
  assert.deepEqual(wrong.notes, [{ text: 'Some bytes aren’t UTF-8; another charset may read them.' }]);
});

test('RFC 2047\'s encoded-words, each in its own charset', () => {
  const decode = (text) => decodeQuotedPrintable(text).text;
  assert.equal(decode('Subject: =?UTF-8?Q?caf=C3=A9?='), 'Subject: café');
  assert.equal(decode('=?UTF-8?B?Y2Fmw6k=?='), 'café');
  assert.equal(decode('From: =?US-ASCII?Q?Keith_Moore?= <moore@cs.utk.edu>'), 'From: Keith Moore <moore@cs.utk.edu>');
  assert.equal(decode('To: =?ISO-8859-1?Q?Keld_J=F8rn_Simonsen?= <keld@dkuug.dk>'), 'To: Keld Jørn Simonsen <keld@dkuug.dk>');
  assert.equal(decode('=?ISO-8859-1?B?SWYgeW91IGNhbiByZWFkIHRoaXMgeW8=?= =?ISO-8859-2?B?dSB1bmRlcnN0YW5kIHRoZSBleGFtcGxlLg==?='),
    'If you can read this you understand the example.');
  assert.equal(decode('(=?ISO-8859-1?Q?a?= =?ISO-8859-1?Q?b?=)'), '(ab)');
  assert.equal(decode('(=?ISO-8859-1?Q?a?=  \r\n  =?ISO-8859-1?Q?b?=)'), '(ab)');
  assert.equal(decode('(=?ISO-8859-1?Q?a?= b)'), '(a b)');
  assert.equal(decode('=?UTF-8*en?Q?hi?='), 'hi');
});

test('an encoded-word in a charset no one knows is left, with a note', () => {
  assert.deepEqual(decodeQuotedPrintable('=?X-KLINGON?Q?abc?='), {
    text: '=?X-KLINGON?Q?abc?=', notes: [{ text: 'Left encoded-words in a charset Toolbox doesn’t know as they are.' }],
  });
});

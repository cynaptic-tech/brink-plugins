/**
 * Tests for the Punycode tool (tools/punycode.js): RFC 3492's samples, round trips, domains in
 * URLs and email addresses, and invalid labels.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import punycode, { decodeLabels, hostToASCII, punycodeDecode, punycodeEncode } from '../tools/punycode.js';
import { SMALL_CORPUS } from './corpus.mjs';

/** RFC 3492, 7.1. (I)'s capital D is a mixed-case annotation, which decoding ignores and encoding doesn't add. */
const SAMPLES = [
  ['ليهمابتكلموشعربي؟', 'egbpdaj6bu4bxfgehfvwxn'],
  ['他们为什么不说中文', 'ihqwcrb4cv8a8dqg056pqjye'],
  ['他們爲什麽不說中文', 'ihqwctvzc91f659drss3x8bo0yb'],
  ['Pročprostěnemluvíčesky', 'Proprostnemluvesky-uyb24dma41a'],
  ['למההםפשוטלאמדבריםעברית', '4dbcagdahymbxekheh6e0a7fei0b'],
  [
    'यहलोगहिन्दीक्योंनहीं' +
      'बोलसकतेहैं',
    'i1baa7eci9glrd9b2ae1bj0hfcgg6iyaf8o0a1dig0cd',
  ],
  ['なぜみんな日本語を話してくれないのか', 'n8jok5ay5dzabd5bym9f0cm5685rrjetr6pdxa'],
  ['세계의모든사람들이한국어를이해한다면얼마나좋을까', '989aomsvi5e83db1d2a355cv1e0vak1dwrv93d5xbh15a0dt30a5jpsd879ccm6fea98c'],
  ['почемужеонинеговорятпорусски', 'b1abfaaepdrnnbgefbaDotcwatmq2g4l'],
  ['PorquénopuedensimplementehablarenEspañol', 'PorqunopuedensimplementehablarenEspaol-fmd56a'],
  ['TạisaohọkhôngthểchỉnóitiếngViệt', 'TisaohkhngthchnitingVit-kjcr8268qyxafd2f1b9g'],
  ['3年B組金八先生', '3B-ww4c5e180e575a65lsy2b'],
  ['安室奈美恵-with-SUPER-MONKEYS', '-with-SUPER-MONKEYS-pc58ag80a8qai00g7n9n'],
  ['Hello-Another-Way-それぞれの場所', 'Hello-Another-Way--fc4qua05auwb3674vfr0b'],
  ['ひとつ屋根の下2', '2-u9tlzr9756bt3uc0v'],
  ['MajiでKoiする5秒前', 'MajiKoi5-783gue6qz075azm5e'],
  ['パフィーdeルンバ', 'de-jg4avhby1noc0d'],
  ['そのスピードで', 'd9juau41awczczp'],
  ['-> $1.00 <-', '-> $1.00 <--'],
];

test('RFC 3492\'s samples encode and decode', () => {
  for (const [unicode, encoded] of SAMPLES) {
    assert.equal(punycodeDecode(encoded), unicode, encoded);
    assert.equal(punycodeEncode(unicode), encoded.replace('D', 'd'), encoded);
  }
});

test('Punycode round-trips the corpus', () => {
  for (const [name, text] of Object.entries(SMALL_CORPUS)) {
    assert.equal(punycodeDecode(punycodeEncode(text)), text, name);
  }
});

test('domain names round-trip, in URLs and email addresses too', async () => {
  const names = [
    'bücher.example', 'café.fr', '例え.テスト', 'münchen.de', 'президент.рф', 'example.com',
    'https://bücher.example:8443/pfad?q=ü#teil', 'http://user:pw@münchen.de/', 'jürgen@müller.example', 'one.example\nzwei.bücher.example\n', '',
  ];
  for (const name of names) {
    const encoded = (await punycode.encode(name, {})).text;
    assert.equal((await punycode.decode(encoded, {})).text, name, name);
  }
});

test('encoding converts only the host, as a browser does', async () => {
  const encode = async (text) => (await punycode.encode(text, {})).text;
  assert.equal(await encode('bücher.example'), 'xn--bcher-kva.example');
  assert.equal(await encode('  BÜCHER.example  '), '  xn--bcher-kva.example  ');
  assert.equal(await encode('https://bücher.example:8443/bücher?q=ü'), 'https://xn--bcher-kva.example:8443/bücher?q=ü');
  assert.equal(await encode('jürgen@müller.example'), 'jürgen@xn--mller-kva.example');
  assert.equal(await encode('https://[::1]:80/'), 'https://[::1]:80/');
  assert.equal(hostToASCII('ﬀ.example'), 'ff.example');
});

test('decoding turns each xn-- label into Unicode and leaves the rest', () => {
  assert.equal(decodeLabels('https://xn--bcher-kva.example/'), 'https://bücher.example/');
  assert.equal(decodeLabels('xn--ls8h.la, xn--bcher-kva.example'), '💩.la, bücher.example');
  assert.equal(decodeLabels('Mail XN--MLLER-KVA.example now'), 'Mail müller.example now');
  assert.equal(decodeLabels('no labels here, abcxn--d'), 'no labels here, abcxn--d');
});

test('an invalid label or domain is an error saying which', async () => {
  await assert.rejects(punycode.decode('ok.example xn--zz.example', {}), { message: 'Not a valid Punycode label: “xn--zz”', position: 12 });
  await assert.rejects(punycode.decode('xn--99999999999.example', {}), { message: 'Not a valid Punycode label: “xn--99999999999”', position: 1 });
  await assert.rejects(punycode.decode('a xn--', {}), { message: 'Not a valid Punycode label: “xn--”', position: 3 });
  await assert.rejects(punycode.encode('good.example\nbad domain', {}), { message: 'Not a domain name: “bad domain”', position: 14 });
  await assert.rejects(punycode.encode('a%b.example', {}), { message: 'Not a domain name: “a%b.example”', position: 1 });
});

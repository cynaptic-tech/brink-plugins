/**
 * Tests for addresses (address.js): reading them from text, showing them, and their icons.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ADDRESS_LIMIT, addressesIn, displayAddress, faviconURL, httpsAddress, iconKind, isWebAddress, parseAddress,
} from '../address.js';

test('web addresses are read as URLs', () => {
  assert.equal(parseAddress('https://example.com'), 'https://example.com/');
  assert.equal(parseAddress('  http://Example.COM/Path?q=1#top \n'), 'http://example.com/Path?q=1#top');
  assert.equal(parseAddress('https://münchen.de/'), 'https://xn--mnchen-3ya.de/');
});

test('any scheme Brink opens is taken', () => {
  assert.equal(parseAddress('mailto:hello@example.com'), 'mailto:hello@example.com');
  assert.equal(parseAddress('zoommtg://zoom.us/join?confno=123'), 'zoommtg://zoom.us/join?confno=123');
  assert.equal(parseAddress('obsidian://open?vault=Notes&file=Ideas'), 'obsidian://open?vault=Notes&file=Ideas');
  assert.equal(parseAddress('tel:5551234'), 'tel:5551234');
  assert.equal(parseAddress('x-apple.systempreferences:com.apple.preference.security'), 'x-apple.systempreferences:com.apple.preference.security');
});

test('a web address without its scheme gets https, an email address mailto', () => {
  assert.equal(parseAddress('example.com'), 'https://example.com/');
  assert.equal(parseAddress('www.example.co.uk/page?q=1'), 'https://www.example.co.uk/page?q=1');
  assert.equal(parseAddress('localhost:3000/app'), 'https://localhost:3000/app');
  assert.equal(parseAddress('example.com:8443'), 'https://example.com:8443/');
  assert.equal(parseAddress('192.168.1.1'), 'https://192.168.1.1/');
  assert.equal(parseAddress('someone@example.com'), 'mailto:someone@example.com');
});

test('what Brink never opens, and what isn\'t an address, is refused', () => {
  for (const text of [
    'javascript:alert(1)', 'data:text/html,hi', 'blob:https://a.example/1', 'file:///etc/hosts', 'about:blank',
    'place:sort=8', 'just some words', 'Check this: https://example.com', '', '   ', 'e.g.', 'README',
    'https:example.com', 'https://', 'http:// spaced.example',
  ]) {
    assert.equal(parseAddress(text), null, text);
  }
  assert.equal(parseAddress(null), null);
  assert.equal(parseAddress(`https://example.com/${'a'.repeat(ADDRESS_LIMIT)}`), null);
});

test('several addresses, one per line, as a uri-list or pasted list holds them', () => {
  const text = '# a comment\r\nhttps://one.example/\n\nnot an address\nexample.org\nhttps://one.example/\nmailto:x@y.example';
  assert.deepEqual(addressesIn(text), ['https://one.example/', 'https://example.org/', 'mailto:x@y.example']);
  assert.deepEqual(addressesIn(''), []);
  assert.deepEqual(addressesIn(undefined), []);
});

test('an address shows without its scheme until its title is known', () => {
  assert.equal(displayAddress('https://example.com/'), 'example.com');
  assert.equal(displayAddress('https://www.example.com/docs/?q=1#a'), 'www.example.com/docs/?q=1#a');
  assert.equal(displayAddress('https://example.com/a%20b'), 'example.com/a b');
  assert.equal(displayAddress('https://example.com/%E4%B9%A6'), 'example.com/书');
  assert.equal(displayAddress('https://example.com/100%'), 'example.com/100%');
  assert.equal(displayAddress('mailto:hello@example.com'), 'hello@example.com');
  assert.equal(displayAddress('zoommtg://zoom.us/join?confno=1'), 'zoommtg://zoom.us/join?confno=1');
  assert.equal(displayAddress('not a url'), 'not a url');
});

test('a site\'s icon is its favicon.ico, always over https', () => {
  assert.equal(faviconURL('https://example.com/some/page?q=1'), 'https://example.com/favicon.ico');
  assert.equal(faviconURL('http://example.com/page'), 'https://example.com/favicon.ico');
  assert.equal(faviconURL('http://example.com:8080/page'), 'https://example.com:8080/favicon.ico');
  assert.equal(faviconURL('https://example.com:8443/page'), 'https://example.com:8443/favicon.ico');
  assert.equal(faviconURL('mailto:a@b.example'), null);
  assert.equal(faviconURL('obsidian://open'), null);
});

test('a web page\'s https address: an http one switched, the rest as it is', () => {
  assert.equal(httpsAddress('http://example.com/a?b=c#d'), 'https://example.com/a?b=c#d');
  assert.equal(httpsAddress('HTTP://Example.com'), 'https://example.com/');
  assert.equal(httpsAddress('http://example.com:8080/x'), 'https://example.com:8080/x');
  // Port 80 is http's own, so it goes: https's own is 443.
  assert.equal(httpsAddress('http://example.com:80/x'), 'https://example.com/x');
  assert.equal(httpsAddress('https://example.com/x'), 'https://example.com/x');
  assert.equal(httpsAddress('mailto:a@b.example'), null);
  assert.equal(httpsAddress('nonsense'), null);
});

test('which generic icon an address gets', () => {
  assert.equal(iconKind('https://example.com/'), 'web');
  assert.equal(iconKind('mailto:a@b.example'), 'mail');
  assert.equal(iconKind('zoommtg://zoom.us/'), 'link');
  assert.equal(isWebAddress('http://example.com/'), true);
  assert.equal(isWebAddress('mailto:a@b.example'), false);
  assert.equal(isWebAddress('nonsense'), false);
});

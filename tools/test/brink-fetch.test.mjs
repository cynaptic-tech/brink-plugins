/**
 * Tests for tools/lib/brink-fetch.mjs: `brink.fetch`'s rules, and requests made to a local test
 * server (allowed here by replacing the local-address check and allowing http, both of which the
 * real one refuses).
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, test } from 'node:test';
import zlib from 'node:zlib';
import {
  BrinkFetchError,
  checkFetchRequest,
  createLimiter,
  decodeText,
  isLocalAddress,
  isLocalHostname,
  performFetch,
} from '../lib/brink-fetch.mjs';

describe('addresses', () => {
  test('local and non-public addresses are refused', () => {
    for (const address of ['127.0.0.1', '127.8.9.10', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254',
      '100.64.0.1', '0.0.0.0', '224.0.0.251', '255.255.255.255', '::1', '::', 'fe80::1', 'fd12:3456::1', 'ff02::fb',
      '::ffff:192.168.0.1', '::ffff:7f00:1']) {
      assert.equal(isLocalAddress(address), true, address);
    }
  });

  test('public addresses are allowed', () => {
    for (const address of ['93.184.215.14', '8.8.8.8', '172.32.0.1', '192.169.0.1', '2606:4700::6810:84e5', '::ffff:8.8.8.8']) {
      assert.equal(isLocalAddress(address), false, address);
    }
  });

  test('localhost and Bonjour names are refused by name', () => {
    for (const name of ['localhost', 'LOCALHOST', 'app.localhost', 'printer.local', 'Printer.Local.', 'local']) {
      assert.equal(isLocalHostname(name), true, name);
    }
    for (const name of ['example.com', 'localexample.com', 'local.example.com', 'brinkbar.com']) {
      assert.equal(isLocalHostname(name), false, name);
    }
  });
});

describe('checking a call', () => {
  const allowed = { network: true };

  function refusedWith(code, pattern, url, options, context = allowed) {
    assert.throws(() => checkFetchRequest(url, options, context), (error) => {
      assert.ok(error instanceof BrinkFetchError);
      assert.equal(error.code, code);
      assert.match(error.message, pattern);
      return true;
    });
  }

  test('a plain GET', () => {
    const request = checkFetchRequest('https://example.com/feed.xml', undefined, allowed);
    assert.equal(request.url.href, 'https://example.com/feed.xml');
    assert.equal(request.method, 'GET');
    assert.deepEqual(request.headers, {});
    assert.equal(request.body, null);
    assert.equal(request.responseType, 'text');
  });

  test('a POST with allowed headers, in any case', () => {
    const request = checkFetchRequest('https://example.com/api', {
      method: 'post',
      headers: { 'Content-Type': 'application/json', ACCEPT: 'application/json', 'If-None-Match': '"abc"', 'if-modified-since': 'x' },
      body: '{"a":1}',
      responseType: 'base64',
    }, allowed);
    assert.equal(request.method, 'POST');
    assert.deepEqual(Object.keys(request.headers).sort(), ['accept', 'content-type', 'if-modified-since', 'if-none-match']);
    assert.equal(request.body.toString(), '{"a":1}');
    assert.equal(request.responseType, 'base64');
  });

  test('it needs network: true', () => {
    refusedWith('not-allowed', /"network": true/, 'https://example.com/', undefined, { network: false });
    refusedWith('not-allowed', /"network": true/, 'https://example.com/', undefined, {});
  });

  test('only full https URLs', () => {
    refusedWith('invalid', /full URL/, '/feed.xml');
    refusedWith('invalid', /must be a string/, 42);
    refusedWith('not-allowed', /only goes to https URLs, not http:/, 'http://example.com/feed.xml');
    refusedWith('not-allowed', /only goes to https URLs, not http:/, 'HTTP://example.com/');
    refusedWith('not-allowed', /only goes to https URLs, not ftp:/, 'ftp://example.com/');
    refusedWith('not-allowed', /only goes to https URLs/, 'file:///etc/hosts');
    refusedWith('not-allowed', /user name or password/, 'https://me:secret@example.com/');
  });

  test('no local network', () => {
    refusedWith('not-allowed', /local network/, 'https://127.0.0.1:8080/');
    refusedWith('not-allowed', /local network/, 'https://[::1]/');
    refusedWith('not-allowed', /local network/, 'https://2130706433/'); // 127.0.0.1, written as a number
    refusedWith('not-allowed', /local network/, 'https://192.168.1.1/');
    refusedWith('not-allowed', /local network/, 'https://localhost:3000/');
    refusedWith('not-allowed', /local network/, 'https://printer.local/');
  });

  test('only GET, HEAD and POST', () => {
    refusedWith('invalid', /GET, HEAD, POST/, 'https://example.com/', { method: 'PUT' });
    refusedWith('invalid', /GET, HEAD, POST/, 'https://example.com/', { method: 7 });
  });

  test('only four request headers', () => {
    refusedWith('not-allowed', /can't set the header "Cookie"/, 'https://example.com/', { headers: { Cookie: 'a=b' } });
    refusedWith('not-allowed', /can't set the header "User-Agent"/, 'https://example.com/', { headers: { 'User-Agent': 'x' } });
    refusedWith('invalid', /on one line/, 'https://example.com/', { headers: { Accept: 'a\r\nCookie: b' } });
    refusedWith('invalid', /on one line/, 'https://example.com/', { headers: { Accept: 3 } });
    refusedWith('invalid', /object of names/, 'https://example.com/', { headers: [['Accept', 'x']] });
  });

  test('a body only with POST, as a string, up to 1 MB', () => {
    refusedWith('invalid', /Only a POST/, 'https://example.com/', { body: 'x' });
    refusedWith('invalid', /must be a string/, 'https://example.com/', { method: 'POST', body: { a: 1 } });
    refusedWith('invalid', /at most 1 MB/, 'https://example.com/', { method: 'POST', body: 'x'.repeat(1024 * 1024 + 1) });
  });

  test('unknown options and response types are refused', () => {
    refusedWith('invalid', /no option "signal"/, 'https://example.com/', { signal: null });
    refusedWith('invalid', /"text" or "base64"/, 'https://example.com/', { responseType: 'json' });
  });
});

describe('making requests', () => {
  let server;
  let base;
  const received = [];
  const context = { network: true, isRefusedAddress: () => false, allowsHTTP: true };
  const options = { isRefusedAddress: () => false, allowsHTTP: true, pluginId: 'com.example.test', brinkVersion: '0.2.0' };

  before(async () => {
    server = http.createServer((req, res) => {
      const chunks = [];
      req.on('data', (chunk) => chunks.push(chunk));
      req.on('end', () => {
        received.push({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks).toString() });
        route(req, res);
      });
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  });
  after(() => new Promise((resolve) => server.close(resolve)));

  function route(req, res) {
    const url = new URL(req.url, base);
    switch (url.pathname) {
      case '/text':
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', ETag: '"v1"' });
        return res.end('Grüße');
      case '/latin1':
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=iso-8859-1' });
        return res.end(Buffer.from([0x63, 0x61, 0x66, 0xe9])); // "café"
      case '/gzip':
        res.writeHead(200, { 'Content-Type': 'text/plain', 'Content-Encoding': 'gzip' });
        return res.end(zlib.gzipSync('squeezed'));
      case '/moved':
        res.writeHead(301, { Location: '/text' });
        return res.end();
      case '/see-other':
        res.writeHead(303, { Location: '/echo' });
        return res.end();
      case '/temporary':
        res.writeHead(307, { Location: '/echo' });
        return res.end();
      case '/loop':
        res.writeHead(302, { Location: '/loop' });
        return res.end();
      case '/to-localhost':
        res.writeHead(302, { Location: `http://localhost:${server.address().port}/text` });
        return res.end();
      case '/to-plain':
        res.writeHead(301, { Location: `http://127.0.0.1:${server.address().port}/text` });
        return res.end();
      case '/echo':
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ method: req.method, body: received.at(-1).body }));
      case '/big':
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        return res.end('x'.repeat(2000));
      case '/slow':
        setTimeout(() => {
          res.writeHead(200);
          res.end('late');
        }, 500);
        return;
      default:
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        return res.end('Not here');
    }
  }

  const fetchFrom = (path, fetchOptions, extra = {}) =>
    performFetch(checkFetchRequest(`${base}${path}`, fetchOptions, context), { ...options, ...extra });

  test('a GET returns status, URL, lower-case headers and text', async () => {
    const response = await fetchFrom('/text', { headers: { 'If-None-Match': '"v0"' } });
    assert.equal(response.status, 200);
    assert.equal(response.url, `${base}/text`);
    assert.equal(response.headers.etag, '"v1"');
    assert.equal(response.body, 'Grüße');
    assert.deepEqual(response.redirects, []);
    const sent = received.at(-1).headers;
    assert.equal(sent['user-agent'], 'Brink/0.2.0 (com.example.test)');
    assert.equal(sent['if-none-match'], '"v0"');
    assert.equal(sent.cookie, undefined);
  });

  test('text is decoded with the response\'s charset', async () => {
    assert.equal((await fetchFrom('/latin1')).body, 'café');
    assert.equal(decodeText(Buffer.from('ok'), 'text/plain; charset=no-such-charset'), 'ok');
  });

  test('base64 keeps the bytes', async () => {
    const response = await fetchFrom('/latin1', { responseType: 'base64' });
    assert.deepEqual([...Buffer.from(response.body, 'base64')], [0x63, 0x61, 0x66, 0xe9]);
  });

  test('compressed responses are decompressed; HEAD has no body', async () => {
    assert.equal((await fetchFrom('/gzip')).body, 'squeezed');
    const head = await fetchFrom('/gzip', { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(head.body, '');
  });

  test('an HTTP error status is a response, not a failure', async () => {
    const response = await fetchFrom('/nothing');
    assert.equal(response.status, 404);
    assert.equal(response.body, 'Not here');
  });

  test('redirects are followed and listed', async () => {
    const response = await fetchFrom('/moved');
    assert.equal(response.status, 200);
    assert.equal(response.url, `${base}/text`);
    assert.deepEqual(response.redirects, [{ status: 301, url: `${base}/text` }]);
  });

  test('303 continues with a GET; 307 keeps the POST and its body', async () => {
    const post = { method: 'POST', body: 'hello', headers: { 'Content-Type': 'text/plain' } };
    assert.deepEqual(JSON.parse((await fetchFrom('/see-other', post)).body), { method: 'GET', body: '' });
    assert.deepEqual(JSON.parse((await fetchFrom('/temporary', post)).body), { method: 'POST', body: 'hello' });
  });

  test('at most 10 redirects', async () => {
    await assert.rejects(fetchFrom('/loop'), { code: 'network', message: /more than 10 times/ });
  });

  test('a redirect into the local network is refused', async () => {
    await assert.rejects(fetchFrom('/to-localhost'), { code: 'not-allowed', message: /local network/ });
  });

  test('a redirect to http is refused', async () => {
    // As Brink refuses it: the first request is checked before it's made (checkFetchRequest), and
    // the server's own address is http only because it's a test's.
    const request = { url: new URL(`${base}/to-plain`), method: 'GET', headers: {}, body: null, responseType: 'text' };
    await assert.rejects(performFetch(request, { ...options, allowsHTTP: false }), {
      code: 'not-allowed', message: /redirected to http:\/\/127\.0\.0\.1:\d+\/text, and brink\.fetch only goes to https URLs/,
    });
  });

  test('a response over the limit fails', async () => {
    await assert.rejects(fetchFrom('/big', undefined, { limits: { maxResponseBytes: 1000 } }), { code: 'too-large' });
  });

  test('a request over the time limit fails', async () => {
    await assert.rejects(fetchFrom('/slow', undefined, { limits: { timeoutMs: 100 } }), { code: 'timeout' });
  });

  test('names that resolve to local addresses are refused when connecting', async () => {
    // A name checkFetchRequest would let through by name is still checked by what it resolves
    // to. "localhost" stands in for one here, as it resolves without the network.
    const request = { url: new URL(`http://localhost:${server.address().port}/text`), method: 'GET', headers: {}, body: null, responseType: 'text' };
    await assert.rejects(performFetch(request), { code: 'not-allowed', message: /and localhost \((127\.0\.0\.1|::1)\) is on it/ });
  });

  test('a connection that\'s refused fails as a network error', async () => {
    const closed = http.createServer();
    await new Promise((resolve) => closed.listen(0, '127.0.0.1', resolve));
    const port = closed.address().port;
    await new Promise((resolve) => closed.close(resolve));
    const request = checkFetchRequest(`http://127.0.0.1:${port}/`, undefined, context);
    await assert.rejects(performFetch(request, options), { code: 'network', message: /refused the connection/ });
  });
});

describe('queueing', () => {
  test('at most the limit run at once, and every task finishes', async () => {
    const limiter = createLimiter(4);
    let running = 0;
    let most = 0;
    const tasks = Array.from({ length: 10 }, (_, i) => limiter.run(async () => {
      running++;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, 10));
      running--;
      return i;
    }));
    assert.deepEqual(await Promise.all(tasks), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    assert.equal(most, 4);
  });

  test('a failing task doesn\'t hold its place', async () => {
    const limiter = createLimiter(1);
    await assert.rejects(limiter.run(async () => {
      throw new Error('no');
    }));
    assert.equal(await limiter.run(async () => 'next'), 'next');
    assert.equal(limiter.running, 0);
  });
});

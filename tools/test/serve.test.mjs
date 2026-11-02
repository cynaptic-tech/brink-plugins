/**
 * Tests for tools/serve.mjs: what the harness server serves, with which headers, and its
 * `brink.fetch` endpoint, against packages made in a temporary folder.
 */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { CONTENT_SECURITY_POLICY } from '../lib/rules.mjs';
import { createHarnessServer, injectStub } from '../serve.mjs';

const temporary = await mkdtemp(path.join(os.tmpdir(), 'brink-serve-'));
after(() => rm(temporary, { recursive: true, force: true }));

/** Writes a package with `network` as given; returns its folder. */
async function makePackage(name, network) {
  const dir = path.join(temporary, name);
  const files = {
    'manifest.json': JSON.stringify({
      id: 'com.example.served', name: 'Served', version: '1.2.3', summary: 'A test package.', author: 'Example',
      symbol: 'star', brinkAPI: 1, minimumBrink: '0.2.0', network, ageRating: '4+',
    }),
    'index.html': '<!doctype html>\n<html>\n<head>\n<title>Served</title>\n<script type="module" src="main.js"></script>\n</head>\n<body></body>\n</html>\n',
    'main.js': network ? 'await brink.fetch("https://example.com/");\n' : 'brink.tab.setTitle("Served");\n',
    'notes.xml': '<notes/>',
    '.secret.txt': 'hidden',
    'test/main.test.mjs': '// not shipped\n',
  };
  for (const [file, contents] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, file)), { recursive: true });
    await writeFile(path.join(dir, file), contents);
  }
  await writeFile(path.join(temporary, 'outside.txt'), 'outside the package');
  return dir;
}

/** Starts a server for `packageDir` on a free port; returns its base URL and a way to stop it. */
async function start(packageDir, fetchOptions) {
  const server = createHarnessServer({ packageDir, fetchOptions });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, stop: () => new Promise((resolve) => server.close(resolve)) };
}

/** A raw GET, for paths fetch() would tidy up (like /../) and Host headers it won't send. */
function rawGet(base, pathname, host) {
  return new Promise((resolve, reject) => {
    http.get(`${base}${pathname}`, host ? { headers: { host } } : {}, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    }).on('error', reject);
  });
}

describe('serving a package', () => {
  let base;
  let stop;
  before(async () => ({ base, stop } = await start(await makePackage('plain', false))));
  after(() => stop());

  test('/ goes to the harness page', async () => {
    const response = await fetch(`${base}/`, { redirect: 'manual' });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), '/__brink/');
    const page = await fetch(`${base}/__brink/`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /Brink plugin harness/);
  });

  test('pages come with Brink\'s Content Security Policy and the stub first in the head', async () => {
    const response = await fetch(`${base}/index.html`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-security-policy'), CONTENT_SECURITY_POLICY);
    assert.equal(response.headers.get('content-type'), 'text/html; charset=utf-8');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const html = await response.text();
    assert.match(html, /<head><script src="\/__brink\/brink-stub.js" data-plugin-id="com.example.served" data-plugin-version="1.2.3"><\/script>\n<title>/);
  });

  test('the package\'s other files are served as they are', async () => {
    const script = await fetch(`${base}/main.js`);
    assert.equal(script.headers.get('content-type'), 'text/javascript; charset=utf-8');
    assert.equal(script.headers.get('content-security-policy'), CONTENT_SECURITY_POLICY);
    assert.equal(await script.text(), 'brink.tab.setTitle("Served");\n');
    assert.equal((await fetch(`${base}/manifest.json`)).status, 200);
  });

  test('the stub and the harness\'s files are served', async () => {
    const stub = await fetch(`${base}/__brink/brink-stub.js`);
    assert.equal(stub.status, 200);
    assert.match(await stub.text(), /window\.brink|'brink'/);
    assert.equal((await fetch(`${base}/__brink/harness.js`)).status, 200);
    assert.equal((await fetch(`${base}/__brink/harness.css`)).status, 200);
    assert.equal((await fetch(`${base}/__brink/../serve.mjs`)).status, 404);
  });

  test('what Brink wouldn\'t serve isn\'t served', async () => {
    assert.equal((await fetch(`${base}/test/main.test.mjs`)).status, 404);
    assert.equal((await fetch(`${base}/.secret.txt`)).status, 404);
    assert.equal((await fetch(`${base}/notes.xml`)).status, 404);
    assert.equal((await fetch(`${base}/missing.js`)).status, 404);
    assert.equal(await rawGet(base, '/../outside.txt'), 404);
    assert.equal(await rawGet(base, '/%2e%2e/outside.txt'), 404);
    assert.equal(await rawGet(base, '/..%2foutside.txt'), 404);
  });

  test('only requests addressed to 127.0.0.1 or localhost are answered (no DNS rebinding)', async () => {
    const port = new URL(base).port;
    assert.equal(await rawGet(base, '/index.html', `localhost:${port}`), 200);
    assert.equal(await rawGet(base, '/index.html', `rebound.example:${port}`), 403);
    assert.equal(await rawGet(base, '/__brink/info', `rebound.example:${port}`), 403);
    assert.equal(await rawGet(base, '/index.html', '127.0.0.1'), 403);
  });

  test('info has the manifest and what the validator finds', async () => {
    const info = await (await fetch(`${base}/__brink/info`)).json();
    assert.equal(info.manifest.id, 'com.example.served');
    assert.equal(info.entry, 'index.html');
    assert.equal(info.contentSecurityPolicy, CONTENT_SECURITY_POLICY);
    assert.ok(info.errors.some((error) => error.file === 'notes.xml'));
    assert.ok(info.errors.some((error) => error.file === '.secret.txt'));
  });

  test('brink.fetch answers only the harness\'s own pages', async () => {
    const call = { url: 'https://example.com/' };
    const noOrigin = await fetch(`${base}/__brink/fetch`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(call) });
    assert.equal(noOrigin.status, 403);
    const elsewhere = await fetch(`${base}/__brink/fetch`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://example.com' }, body: JSON.stringify(call),
    });
    assert.equal(elsewhere.status, 403);
    const notJSON = await fetch(`${base}/__brink/fetch`, {
      method: 'POST', headers: { 'Content-Type': 'text/plain', Origin: base }, body: JSON.stringify(call),
    });
    assert.equal(notJSON.status, 415);
  });

  test('brink.fetch is refused without network: true', async () => {
    const answer = await (await fetch(`${base}/__brink/fetch`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ url: 'https://example.com/' }),
    })).json();
    assert.deepEqual(answer, { ok: false, error: { code: 'not-allowed', message: 'brink.fetch needs "network": true in the plugin\'s manifest.json.' } });
  });
});

describe('brink.fetch through the server', () => {
  let base;
  let stop;
  let site;
  let siteURL;
  before(async () => {
    // A local site stands in for the web; the local-address check is replaced to reach it.
    site = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ userAgent: req.headers['user-agent'], accept: req.headers.accept }));
    });
    await new Promise((resolve) => site.listen(0, '127.0.0.1', resolve));
    siteURL = `http://127.0.0.1:${site.address().port}/`;
    ({ base, stop } = await start(await makePackage('networked', true), { isRefusedAddress: () => false, allowsHTTP: true }));
  });
  after(async () => {
    await stop();
    await new Promise((resolve) => site.close(resolve));
  });

  test('a request goes out as the plugin and comes back whole', async () => {
    const answer = await (await fetch(`${base}/__brink/fetch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ url: siteURL, options: { headers: { Accept: 'application/json' } } }),
    })).json();
    assert.equal(answer.ok, true);
    assert.equal(answer.response.status, 200);
    assert.equal(answer.response.url, siteURL);
    assert.deepEqual(answer.response.redirects, []);
    assert.deepEqual(JSON.parse(answer.response.body), { userAgent: 'Brink/harness (com.example.served)', accept: 'application/json' });
  });

  test('the rules still apply', async () => {
    const answer = await (await fetch(`${base}/__brink/fetch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ url: siteURL, options: { headers: { Authorization: 'Bearer x' } } }),
    })).json();
    assert.equal(answer.ok, false);
    assert.equal(answer.error.code, 'not-allowed');
  });

  test('http is refused, as Brink refuses it', async () => {
    const strict = await start(path.join(temporary, 'networked'), { isRefusedAddress: () => false });
    try {
      const answer = await (await fetch(`${strict.base}/__brink/fetch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: strict.base },
        body: JSON.stringify({ url: siteURL }),
      })).json();
      assert.deepEqual(answer, { ok: false, error: { code: 'not-allowed', message: 'brink.fetch only goes to https URLs, not http:' } });
    } finally {
      await strict.stop();
    }
  });
});

describe('injecting the stub', () => {
  const ids = { id: 'com.example.x', version: '1.0.0' };
  const tag = '<script src="/__brink/brink-stub.js" data-plugin-id="com.example.x" data-plugin-version="1.0.0"></script>';

  test('it goes first in the head, or as early as the document allows', () => {
    assert.equal(injectStub('<html><head lang="en"><title>x</title></head></html>', ids), `<html><head lang="en">${tag}<title>x</title></head></html>`);
    assert.equal(injectStub('<!DOCTYPE html><html lang="en"><body></body></html>', ids), `<!DOCTYPE html><html lang="en">${tag}<body></body></html>`);
    assert.equal(injectStub('<!doctype html><p>x', ids), `<!doctype html>${tag}<p>x`);
    assert.equal(injectStub('<p>x', ids), `${tag}<p>x`);
  });

  test('the plugin\'s ID is escaped', () => {
    assert.match(injectStub('<head>', { id: '"><script>', version: '1' }), /data-plugin-id="&quot;>&lt;script>"/);
  });
});

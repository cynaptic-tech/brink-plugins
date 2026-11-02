/**
 * Tests for tools/publish.mjs, publishing small packages made in a temporary folder into a
 * temporary brink-www checkout, with small page templates and a throwaway key made for each test.
 * Nothing here asks for a key or touches the real brink-www.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { PUBLIC_KEY, generateKeyPair, publicKeyFromRaw, verify } from '../keys.mjs';
import { readZip, sameFiles } from '../lib/zip.mjs';
import { PublishError, SITE, main, publish } from '../publish.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const temporary = await mkdtemp(path.join(os.tmpdir(), 'brink-publish-'));
after(() => rm(temporary, { recursive: true, force: true }));
let made = 0;

const NOW = new Date('2026-10-28T09:30:00.250Z');
const LATER = new Date('2026-11-02T17:05:09Z');

const INDEX_TEMPLATE = `{{! The listing. }}
<ul>
  {{#plugins}}
  <li><a href="{{path}}">{{name}}</a> {{version}}{{#pulled}} pulled: {{reason}}{{/pulled}}</li>
  {{/plugins}}
</ul>
<p>Updated {{updated}}</p>
`;

const PLUGIN_TEMPLATE = `<link rel="canonical" href="{{page}}">
<h1>{{name}}</h1>
<p>{{summary}}</p>
<p>{{author}} · {{version}} · {{sizeText}} · {{#network}}network{{/network}}{{^network}}no network{{/network}}</p>
<p><a href="{{download}}">{{zip}}</a> {{sha256}}</p>
`;

const HTML = '<!doctype html>\n<html lang="en">\n<head><meta charset="utf-8"><script type="module" src="main.js"></script></head>\n' +
  '<body></body>\n</html>\n';

/** A manifest for `id`, with `fields` laid over it. */
function manifestFor(id, fields = {}) {
  return {
    id,
    name: id.split('.').pop().replace(/^./, (c) => c.toUpperCase()),
    version: '1.0.0',
    summary: 'Rain & shine, <today>.',
    author: 'Example',
    symbol: 'cloud.sun',
    entry: 'index.html',
    brinkAPI: 1,
    minimumBrink: '0.2.0',
    network: false,
    ageRating: '4+',
    ...fields,
  };
}

/**
 * A setup to publish from and into: a plugins folder with `packages` (id → { manifest, files },
 * files as path → contents, null leaving one out), a brink-www checkout with the templates, a
 * key pair, and pulled.json's path (not written).
 */
async function setUp(packages = { 'com.example.weather': {} }) {
  const root = path.join(temporary, `setup-${++made}`);
  const setup = {
    root,
    plugins: path.join(root, 'plugins'),
    www: path.join(root, 'www'),
    pulledFile: path.join(root, 'pulled.json'),
    keys: generateKeyPair(),
  };
  for (const [id, { manifest = {}, files = {} }] of Object.entries(packages)) {
    await writePackage(setup, id, manifest, files);
  }
  await mkdir(path.join(setup.www, 'public'), { recursive: true });
  await writeTemplates(setup);
  return setup;
}

async function writePackage(setup, id, manifest = {}, files = {}) {
  const all = {
    'manifest.json': `${JSON.stringify(manifestFor(id, manifest), null, 2)}\n`,
    'index.html': HTML,
    'main.js': 'brink.tab.setTitle(\'Weather\');\n',
    'icons/sun.svg': '<svg xmlns="http://www.w3.org/2000/svg"></svg>\n',
    'test/main.test.mjs': 'import "node:test";\n',
    '.DS_Store': 'Finder',
    ...files,
  };
  for (const [file, contents] of Object.entries(all)) {
    if (contents === null) continue;
    const target = path.join(setup.plugins, id, file);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, contents);
  }
}

async function writeTemplates(setup, { index = INDEX_TEMPLATE, plugin = PLUGIN_TEMPLATE } = {}) {
  await mkdir(path.join(setup.www, 'templates', 'plugins'), { recursive: true });
  await writeFile(path.join(setup.www, 'templates', 'plugins', 'index.html'), index);
  await writeFile(path.join(setup.www, 'templates', 'plugins', 'plugin.html'), plugin);
}

/** Publishes the setup, with its key, at `now`; `options` are laid over. */
function run(setup, options = {}) {
  return publish({
    www: setup.www,
    plugins: setup.plugins,
    pulledFile: setup.pulledFile,
    readKey: () => setup.keys.privateKey,
    publicKey: setup.keys.publicKey,
    now: NOW,
    ...options,
  });
}

/** Every file under `dir`, as relative path → bytes. */
async function snapshot(dir) {
  const files = new Map();
  async function walk(relative) {
    let entries;
    try {
      entries = await readdir(path.join(dir, relative), { withFileTypes: true });
    } catch (problem) {
      if (problem.code === 'ENOENT') return;
      throw problem;
    }
    for (const entry of entries) {
      const file = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await walk(file);
      else files.set(file, await readFile(path.join(dir, file)));
    }
  }
  await walk('');
  return files;
}

function assertSameFiles(before, after) {
  assert.deepEqual([...after.keys()].sort(), [...before.keys()].sort());
  for (const [file, data] of before) assert.ok(after.get(file).equals(data), `${file} changed`);
}

/** Expects publishing to refuse with `pattern` in its message or problems, and to write nothing. */
async function assertRefuses(setup, pattern, options = {}) {
  const before = await snapshot(setup.www);
  await assert.rejects(run(setup, options), (error) => {
    assert.ok(error instanceof PublishError, error.stack);
    const text = [error.message, ...error.problems].join('\n');
    assert.match(text, pattern);
    return true;
  });
  assertSameFiles(before, await snapshot(setup.www));
}

const out = (setup, ...parts) => path.join(setup.www, 'public', 'plugins', ...parts);
const readIndex = async (setup) => JSON.parse(await readFile(out(setup, 'index.json'), 'utf8'));
const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');

describe('publishing', () => {
  test('writes the signed index, the zips and the pages', async () => {
    const setup = await setUp({
      'com.example.weather': {},
      'com.example.feeds': { manifest: { network: true }, files: { 'main.js': 'await brink.fetch(\'https://example.com/\');\n' } },
    });
    const result = await run(setup);

    const json = await readFile(out(setup, 'index.json'));
    const signature = (await readFile(out(setup, 'index.json.sig'), 'utf8'));
    assert.match(signature, /^[A-Za-z0-9+/]{86}==\n$/);
    assert.ok(verify(json, signature.trim(), publicKeyFromRaw(setup.keys.publicKey)), 'the signature verifies');

    const index = JSON.parse(json);
    assert.deepEqual(Object.keys(index), ['format', 'generated', 'plugins']);
    assert.equal(index.format, 1);
    assert.equal(index.generated, '2026-10-28T09:30:00Z');
    assert.deepEqual(index.plugins.map((entry) => entry.id), ['com.example.feeds', 'com.example.weather']);

    for (const entry of index.plugins) {
      const manifest = JSON.parse(await readFile(path.join(setup.plugins, entry.id, 'manifest.json'), 'utf8'));
      const name = `${entry.id}-1.0.0.zip`;
      const zip = await readFile(out(setup, entry.id, name));
      assert.deepEqual(entry, {
        ...manifest,
        url: `${SITE}${entry.id}/`,
        download: `${SITE}${entry.id}/${name}`,
        sha256: sha256(zip),
        size: zip.length,
        pulled: null,
      });
      assert.deepEqual(Object.keys(entry), [...Object.keys(manifest), 'url', 'download', 'sha256', 'size', 'pulled']);
      const files = readZip(zip);
      assert.deepEqual(files.map((file) => file.path), ['icons/sun.svg', 'index.html', 'main.js', 'manifest.json']);
      for (const file of files) assert.ok(file.data.equals(await readFile(path.join(setup.plugins, entry.id, file.path))), file.path);
    }
    assert.equal(SITE, 'https://brinkbar.com/plugins/');

    const page = await readFile(out(setup, 'com.example.weather', 'index.html'), 'utf8');
    assert.match(page, /^<link rel="canonical" href="https:\/\/www\.brinkbar\.com\/plugins\/com\.example\.weather\/">\n<h1>Weather<\/h1>\n<p>Rain &amp; shine, &lt;today&gt;\.<\/p>\n<p>Example · 1\.0\.0 · \d+ bytes · no network<\/p>/);
    const zipLink = `<a href="${SITE}com.example.weather/com.example.weather-1.0.0.zip">com.example.weather-1.0.0.zip</a>`;
    assert.ok(page.includes(zipLink), page);
    assert.match(page, /<\/a> [0-9a-f]{64}<\/p>\n$/);
    assert.match(await readFile(out(setup, 'com.example.feeds', 'index.html'), 'utf8'), / · network<\/p>/);
    assert.equal(await readFile(out(setup, 'index.html'), 'utf8'), '<ul>\n' +
      '  <li><a href="/plugins/com.example.feeds/">Feeds</a> 1.0.0</li>\n' +
      '  <li><a href="/plugins/com.example.weather/">Weather</a> 1.0.0</li>\n' +
      '</ul>\n<p>Updated 28 October 2026</p>\n');

    assert.deepEqual(result.changes, ['com.example.feeds 1.0.0: new', 'com.example.weather 1.0.0: new']);
    assert.deepEqual(result.written.sort(), [
      'public/plugins/com.example.feeds/com.example.feeds-1.0.0.zip',
      'public/plugins/com.example.feeds/index.html',
      'public/plugins/com.example.weather/com.example.weather-1.0.0.zip',
      'public/plugins/com.example.weather/index.html',
      'public/plugins/index.html',
      'public/plugins/index.json',
      'public/plugins/index.json.sig',
    ]);
  });

  test('publishing again with nothing changed changes nothing, the index\'s date included', async () => {
    const setup = await setUp();
    await run(setup);
    const before = await snapshot(setup.www);
    const result = await run(setup, { now: LATER });
    assert.deepEqual(result, { changes: [], written: [], warnings: [] });
    assertSameFiles(before, await snapshot(setup.www));
  });

  test('a new template rewrites the pages, and only them', async () => {
    const setup = await setUp();
    await run(setup);
    await writeTemplates(setup, { plugin: `${PLUGIN_TEMPLATE}<footer></footer>\n` });
    const result = await run(setup, { now: LATER });
    assert.deepEqual(result.written, ['public/plugins/com.example.weather/index.html']);
    assert.equal((await readIndex(setup)).generated, '2026-10-28T09:30:00Z');
  });

  test('refuses a published version whose files have changed, writing nothing', async () => {
    const setup = await setUp();
    await run(setup);
    await writeFile(path.join(setup.plugins, 'com.example.weather', 'main.js'), 'brink.tab.setTitle(\'Rain\');\n');
    await assertRefuses(setup, /com\.example\.weather 1\.0\.0 is already published, with other files\. Raise its version/);
  });

  test('a raised version adds its zip, keeps the old one, and dates the index', async () => {
    const setup = await setUp();
    await run(setup);
    const old = await readFile(out(setup, 'com.example.weather', 'com.example.weather-1.0.0.zip'));
    await writePackage(setup, 'com.example.weather', { version: '1.1.0' }, { 'main.js': 'brink.tab.setTitle(\'Rain\');\n' });
    const result = await run(setup, { now: LATER });

    assert.deepEqual(result.changes, ['com.example.weather: 1.0.0 → 1.1.0']);
    assert.ok(result.written.includes('public/plugins/com.example.weather/com.example.weather-1.1.0.zip'));
    assert.ok((await readFile(out(setup, 'com.example.weather', 'com.example.weather-1.0.0.zip'))).equals(old), 'the old zip stays');
    const index = await readIndex(setup);
    assert.equal(index.generated, '2026-11-02T17:05:09Z');
    assert.equal(index.plugins[0].version, '1.1.0');
    assert.equal(index.plugins[0].download, `${SITE}com.example.weather/com.example.weather-1.1.0.zip`);
  });

  test('refuses to date a changed index before the published one (a clock set back)', async () => {
    const setup = await setUp();
    await run(setup, { now: LATER });
    await writePackage(setup, 'com.example.weather', { version: '1.1.0' });
    await assertRefuses(setup, /clock says 2026-10-28T09:30:00Z, before the published index's date, 2026-11-02T17:05:09Z/);
  });

  test('refuses a version lower than the published one', async () => {
    const setup = await setUp({ 'com.example.weather': { manifest: { version: '1.2.0' } } });
    await run(setup);
    await writePackage(setup, 'com.example.weather', { version: '1.1.9' });
    await assertRefuses(setup, /com\.example\.weather is 1\.1\.9 here, lower than the published 1\.2\.0/);
  });

  test('keeps a published zip that holds the same files in other bytes', async () => {
    const setup = await setUp();
    await run(setup);
    // A zip comment changes the bytes but not the files, as another zlib's deflating would.
    const file = out(setup, 'com.example.weather', 'com.example.weather-1.0.0.zip');
    const zip = await readFile(file);
    const comment = Buffer.from('made elsewhere');
    zip.writeUInt16LE(comment.length, zip.length - 2);
    const other = Buffer.concat([zip, comment]);
    await writeFile(file, other);

    const result = await run(setup, { now: LATER });
    assert.ok((await readFile(file)).equals(other), 'the published zip stays as it is');
    assert.equal((await readIndex(setup)).plugins[0].sha256, sha256(other));
    assert.deepEqual(result.written.sort(), ['public/plugins/com.example.weather/index.html', 'public/plugins/index.html',
      'public/plugins/index.json', 'public/plugins/index.json.sig']);
  });

  test('refuses when a version\'s zip is missing and the index has other files for it', async () => {
    const setup = await setUp();
    await run(setup);
    await rm(out(setup, 'com.example.weather', 'com.example.weather-1.0.0.zip'));
    await writeFile(path.join(setup.plugins, 'com.example.weather', 'main.js'), 'brink.tab.setTitle(\'Rain\');\n');
    await assertRefuses(setup, /is in the published index with other files, and its zip is missing/);
  });

  test('pulled.json pulls a plugin, with its reason, and taking it out restores it', async () => {
    const setup = await setUp({ 'com.example.weather': {}, 'com.example.feeds': {} });
    await run(setup);
    await writeFile(setup.pulledFile, JSON.stringify({ 'com.example.feeds': ' It sent your feeds to a server. ' }));
    let result = await run(setup, { now: LATER });
    assert.deepEqual(result.changes, ['com.example.feeds 1.0.0: pulled ("It sent your feeds to a server.")']);
    const index = await readIndex(setup);
    assert.deepEqual(index.plugins.map((entry) => entry.pulled), [{ reason: 'It sent your feeds to a server.' }, null]);
    assert.match(await readFile(out(setup, 'index.html'), 'utf8'), /Feeds<\/a> 1\.0\.0 pulled: It sent your feeds to a server\.<\/li>/);
    assert.ok(result.written.every((file) => !file.endsWith('.zip')), 'the zips stay as they are');

    await writeFile(setup.pulledFile, '{}\n');
    result = await run(setup, { now: LATER });
    assert.deepEqual(result.changes, ['com.example.feeds 1.0.0: no longer pulled']);
    assert.equal((await readIndex(setup)).plugins[0].pulled, null);
  });

  test('refuses pulled.json naming a plugin that isn\'t here, or without a reason', async () => {
    const setup = await setUp();
    await writeFile(setup.pulledFile, JSON.stringify({ 'com.example.gone': 'Gone.', 'com.example.weather': ' ' }));
    await assertRefuses(setup, /"com\.example\.gone" isn't a package in plugins\/\.\n"com\.example\.weather" needs a reason/);
    await writeFile(setup.pulledFile, '["com.example.weather"]');
    await assertRefuses(setup, /pulled\.json must hold an object/);
    await writeFile(setup.pulledFile, '{ "com.example.weather": ');
    await assertRefuses(setup, /pulled\.json isn't valid JSON/);
  });

  test('refuses packages the validator finds errors in, without reading the key', async () => {
    const setup = await setUp({ 'com.example.weather': {}, 'com.example.broken': { manifest: { name: '' } } });
    let read = false;
    await assertRefuses(setup, /the validator found errors[\s\S]*com\.example\.broken: manifest\.json: "name" must be a non-empty string/, {
      readKey: () => {
        read = true;
        return setup.keys.privateKey;
      },
    });
    assert.equal(read, false);
  });

  test('refuses when a published plugin\'s package is gone: pull it instead', async () => {
    const setup = await setUp({ 'com.example.weather': {}, 'com.example.feeds': {} });
    await run(setup);
    await rm(path.join(setup.plugins, 'com.example.feeds'), { recursive: true });
    await assertRefuses(setup, /com\.example\.feeds is published, but its package isn't in plugins\/\. Put it back and pull it/);
  });

  test('refuses a key that isn\'t the one Brink holds, writing nothing', async () => {
    const setup = await setUp();
    await assertRefuses(setup, /That signing key isn't the one Brink holds/, { publicKey: generateKeyPair().publicKey });
    await assertRefuses(setup, /Cancelled\. Nothing was published\./, {
      readKey: async () => {
        throw new Error('Cancelled.');
      },
    });
    await assertRefuses(setup, /That isn't a private key/, { readKey: async () => 'not a key' });
  });

  test('refuses a folder that isn\'t a brink-www checkout', async () => {
    const setup = await setUp();
    await rm(path.join(setup.www, 'templates'), { recursive: true });
    await assertRefuses(setup, /isn't a brink-www checkout with the plugin page templates/);
  });

  test('a mistake in a template stops it before anything is written', async () => {
    const setup = await setUp();
    await writeTemplates(setup, { plugin: '<h1>{{title}}</h1>\n' });
    await assertRefuses(setup, /templates\/plugins\/plugin\.html:1: \{\{title\}\} isn't one of the values/);
  });

  test('the repository\'s own packages publish, and their zips hold what the validator checked', async () => {
    const setup = await setUp({});
    const plugins = path.join(repoRoot, 'plugins');
    const { written } = await run(setup, { plugins, pulledFile: path.join(repoRoot, 'pulled.json') });
    assert.ok(written.includes('public/plugins/index.json'));
    for (const entry of (await readIndex(setup)).plugins) {
      const files = readZip(await readFile(out(setup, entry.id, `${entry.id}-${entry.version}.zip`)));
      assert.ok(files.length > 0);
      assert.ok(files.every((file) => !file.path.startsWith('test/')), entry.id);
      assert.ok(files.every((file) => !file.path.split('/').some((part) => part.startsWith('.'))), entry.id);
      const contents = [];
      for (const file of files) contents.push({ path: file.path, data: await readFile(path.join(plugins, entry.id, file.path)) });
      assert.ok(sameFiles(files, contents), entry.id);
    }
  });

  test('the public key Brink holds is a raw Ed25519 key', () => {
    assert.equal(Buffer.from(PUBLIC_KEY, 'base64').length, 32);
    assert.equal(publicKeyFromRaw(PUBLIC_KEY).asymmetricKeyType, 'ed25519');
  });
});

describe('the command line', () => {
  test('prints what changed and says to commit and push brink-www', async () => {
    const setup = await setUp();
    const lines = [];
    const options = {
      log: (line) => lines.push(line),
      plugins: setup.plugins,
      pulledFile: setup.pulledFile,
      readKey: () => setup.keys.privateKey,
      publicKey: setup.keys.publicKey,
      now: NOW,
    };
    assert.equal(await main([setup.www], options), 0);
    const text = lines.join('\n');
    assert.match(text, /Plugins:\n {2}com\.example\.weather 1\.0\.0: new\n/);
    assert.match(text, /public\/plugins\/index\.json\.sig\n/);
    assert.match(text, /commit and push brink-www to publish\.$/);

    lines.length = 0;
    assert.equal(await main([setup.www], options), 0);
    assert.match(lines.join('\n'), /^Nothing changed/);
  });

  test('says what\'s wrong and exits with 1 when it refuses, and 2 for bad arguments', async () => {
    const setup = await setUp({ 'com.example.broken': { manifest: { version: '1.0' } } });
    const lines = [];
    const log = (line) => lines.push(line);
    assert.equal(await main([setup.www], { log, plugins: setup.plugins, pulledFile: setup.pulledFile }), 1);
    assert.match(lines.join('\n'), /^Nothing was published[^\n]*\n {2}\S*com\.example\.broken: manifest\.json: "version" must be/);
    assert.equal(await main([], { log }), 2);
    assert.equal(await main(['--key', 'x'], { log }), 2);
  });
});

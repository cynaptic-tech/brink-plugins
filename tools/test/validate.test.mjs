/**
 * Tests for tools/validate.mjs: the manifest's rules, and the package checks run on small
 * packages made in a temporary folder.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { blankComments, checkManifest, checkPackage, compareVersions, findImports, main, resolveReference } from '../validate.mjs';

const VALID_MANIFEST = {
  id: 'com.example.weather',
  name: 'Weather',
  version: '1.0.0',
  summary: 'Today\'s weather.',
  author: 'Example',
  symbol: 'cloud.sun',
  entry: 'index.html',
  brinkAPI: 1,
  minimumBrink: '0.2.0',
  network: false,
  ageRating: '4+',
};

const VALID_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <link rel="stylesheet" href="style.css">
  <script type="module" src="main.js"></script>
</head>
<body></body>
</html>
`;

const temporary = await mkdtemp(path.join(os.tmpdir(), 'brink-validate-'));
after(() => rm(temporary, { recursive: true, force: true }));
let made = 0;

/**
 * Makes a package: a valid one, with `files` (path → contents; null leaves a file out) and
 * `manifest` fields laid over it. Returns its folder.
 */
async function makePackage({ files = {}, manifest = {}, folder } = {}) {
  const dir = path.join(temporary, folder ?? `package-${++made}`);
  const all = {
    'manifest.json': JSON.stringify({ ...VALID_MANIFEST, ...manifest }, null, 2),
    'index.html': VALID_HTML,
    'style.css': 'body { color: var(--brink-text); }\n',
    'main.js': 'brink.tab.setTitle(\'Weather\');\n',
    ...files,
  };
  for (const [file, contents] of Object.entries(all)) {
    if (contents === null) continue;
    await mkdir(path.dirname(path.join(dir, file)), { recursive: true });
    await writeFile(path.join(dir, file), contents);
  }
  return dir;
}

/** The messages of a package's errors (or warnings), each as `file: message`. */
function messages(items) {
  return items.map((item) => `${item.file}: ${item.message}`);
}

function assertProblem(items, pattern) {
  assert.ok(messages(items).some((message) => pattern.test(message)), `expected ${pattern} in:\n${messages(items).join('\n')}`);
}

describe('the manifest', () => {
  test('a valid manifest has no problems', () => {
    assert.deepEqual(checkManifest(VALID_MANIFEST, { folderName: 'com.example.weather' }), []);
  });

  test('entry may be left out', () => {
    const { entry, ...rest } = VALID_MANIFEST;
    assert.deepEqual(checkManifest(rest), []);
  });

  test('it must be an object', () => {
    assert.deepEqual(checkManifest([]), ['must hold a JSON object.']);
    assert.deepEqual(checkManifest(null), ['must hold a JSON object.']);
  });

  test('every required field must be there, and nothing else', () => {
    const problems = checkManifest({ id: 'com.example.weather', netwrok: true });
    for (const field of ['name', 'version', 'summary', 'author', 'symbol', 'brinkAPI', 'minimumBrink', 'network', 'ageRating']) {
      assert.ok(problems.includes(`"${field}" is missing.`), field);
    }
    assert.ok(problems.some((problem) => problem.startsWith('"netwrok" isn\'t a manifest field')));
  });

  const cases = [
    ['id', 'Weather', /reverse-DNS/],
    ['id', 'com.example', /reverse-DNS/],
    ['id', 'com.Example.weather', /reverse-DNS/],
    ['id', 'com.example.2weather', /reverse-DNS/],
    ['id', 'tech.cynaptic.brink.weather', /bundled plugins/],
    ['name', '', /non-empty/],
    ['name', 'A name that goes on for far too long to fit a tab', /at most 40/],
    ['version', '1.0', /major.minor.patch/],
    ['version', '1.0.0-beta', /major.minor.patch/],
    ['version', '01.0.0', /major.minor.patch/],
    ['summary', 42, /non-empty string/],
    ['symbol', 'Cloud Sun', /SF Symbol/],
    ['symbol', 'cloud..sun', /SF Symbol/],
    ['entry', '../index.html', /inside the package/],
    ['entry', '/index.html', /inside the package/],
    ['entry', 'index.htm', /HTML file/],
    ['entry', 'test/index.html', /isn't shipped/],
    ['brinkAPI', 2, /"brinkAPI" must be 1/],
    ['brinkAPI', '1', /"brinkAPI" must be 1/],
    ['minimumBrink', '0.1.9', /can't be lower than "0.2.0"/],
    ['minimumBrink', 'latest', /must be a version/],
    ['network', 'yes', /true or false/],
    ['ageRating', '9+', /"4\+"/],
  ];
  for (const [field, value, pattern] of cases) {
    test(`${field} ${JSON.stringify(value)} is refused`, () => {
      const problems = checkManifest({ ...VALID_MANIFEST, [field]: value });
      assert.ok(problems.some((problem) => pattern.test(problem)), problems.join('\n'));
    });
  }

  test('the ID must be the folder\'s name, when there is one', () => {
    const problems = checkManifest(VALID_MANIFEST, { folderName: 'weather' });
    assert.deepEqual(problems, ['"id" is "com.example.weather", but the package\'s folder is "weather". They must be the same.']);
  });

  test('versions compare by number', () => {
    assert.ok(compareVersions('0.10.0', '0.2.0') > 0);
    assert.ok(compareVersions('1.0.0', '1.0.1') < 0);
    assert.equal(compareVersions('2.3.4', '2.3.4'), 0);
  });
});

describe('source scanning', () => {
  test('comments are blanked; strings and regular expressions stay', () => {
    const source = 'const a = "http://x"; // gone\nconst r = /\\/\\//g; /* gone\ntoo */ const b = a / 2;';
    const blanked = blankComments(source);
    assert.equal(blanked.split('\n').length, 3);
    assert.ok(blanked.includes('"http://x"'));
    assert.ok(blanked.includes('/\\/\\//g'));
    assert.ok(!blanked.includes('gone'));
    assert.ok(blanked.includes('const b = a / 2;'));
  });

  test('imports are found in every form, with their lines', () => {
    const source = [
      'import a from "./a.js";',
      'import { b,',
      '  c as d } from \'./b.js\';',
      'import * as e from "./e.js";',
      'import "./side-effect.js";',
      'export { f } from "./f.js";',
      'export * from "./g.js";',
      'const h = await import("./h.js");',
      '// import "./commented.js";',
      "$('empty-import').addEventListener('click', go);",
      "const label = 'reimport'; x.import('./not-a-module.js');",
    ].join('\n');
    assert.deepEqual(findImports(source), [
      { specifier: './a.js', line: 1 },
      { specifier: './b.js', line: 2 },
      { specifier: './e.js', line: 4 },
      { specifier: './side-effect.js', line: 5 },
      { specifier: './f.js', line: 6 },
      { specifier: './g.js', line: 7 },
      { specifier: './h.js', line: 8 },
    ]);
  });

  test('references resolve inside the package or say where they lead', () => {
    assert.deepEqual(resolveReference('lib/x.js', 'ui/main.js'), { file: 'ui/lib/x.js' });
    assert.deepEqual(resolveReference('../lib/x.js?v=2', 'ui/main.js'), { file: 'lib/x.js' });
    assert.deepEqual(resolveReference('/lib/x.js', 'ui/main.js'), { file: 'lib/x.js' });
    assert.match(resolveReference('../x.js', 'main.js').outside, /outside the package/);
    assert.match(resolveReference('https://cdn.example.com/x.js', 'main.js').outside, /on the web/);
    assert.match(resolveReference('//cdn.example.com/x.js', 'main.js').outside, /protocol-relative/);
    assert.match(resolveReference('data:text/javascript,1', 'main.js').outside, /data: URL/);
  });
});

describe('packages', () => {
  test('a valid package passes', async () => {
    const dir = await makePackage({ folder: 'com.example.weather' });
    const { manifest, errors, warnings } = await checkPackage(dir, { folderName: 'com.example.weather' });
    assert.equal(manifest.id, 'com.example.weather');
    assert.deepEqual(errors, []);
    assert.deepEqual(warnings, []);
  });

  test('the manifest must be there and be JSON', async () => {
    assertProblem((await checkPackage(await makePackage({ files: { 'manifest.json': null } }))).errors, /manifest.json: is missing/);
    assertProblem((await checkPackage(await makePackage({ files: { 'manifest.json': '{ "id": ' } }))).errors, /isn't valid JSON/);
  });

  test('the entry must exist', async () => {
    const dir = await makePackage({ manifest: { entry: 'app.html' } });
    assertProblem((await checkPackage(dir)).errors, /"entry" names app.html, which isn't in the package/);
  });

  test('scripts and stylesheets from the web are refused', async () => {
    const html = VALID_HTML
      .replace('</head>', '<script src="https://cdn.example.com/lib.js"></script>\n<link rel="stylesheet" href="//fonts.example.com/f.css">\n</head>');
    const { errors } = await checkPackage(await makePackage({ files: { 'index.html': html } }));
    assertProblem(errors, /index.html: <script src> "https:\/\/cdn.example.com\/lib.js" is on the web/);
    assertProblem(errors, /index.html: <link href> "\/\/fonts.example.com\/f.css" is on the web/);
  });

  test('files that aren\'t in the package are refused', async () => {
    const html = VALID_HTML.replace('</head>', '<script src="missing.js"></script>\n</head>');
    assertProblem((await checkPackage(await makePackage({ files: { 'index.html': html } }))).errors, /"missing.js" isn't in the package/);
  });

  test('imports must stay in the package and use paths', async () => {
    const dir = await makePackage({
      files: {
        'main.js': 'import { a } from "./lib/a.js";\nimport x from "../../outside.js";\nimport _ from "lodash";\nimport y from "https://esm.sh/y";\n',
        'lib/a.js': 'import { b } from "../lib/b.js";\nexport const a = 1;\n',
        'lib/b.js': 'export const b = 2;\n',
      },
    });
    const { errors } = await checkPackage(dir);
    assertProblem(errors, /main.js: import "..\/..\/outside.js" points outside the package/);
    assertProblem(errors, /main.js: imports "lodash", a package name/);
    assertProblem(errors, /main.js: import "https:\/\/esm.sh\/y" is on the web/);
    assert.ok(!messages(errors).some((message) => message.startsWith('lib/')), messages(errors).join('\n'));
    assert.deepEqual(errors.map((error) => error.line), [2, 3, 4]);
  });

  test('CSS imports and fonts must come from the package', async () => {
    const css = '@import url("https://fonts.example.com/css");\n@font-face { font-family: X; src: url(https://fonts.example.com/x.woff2); }\n' +
      '@font-face { font-family: Y; src: url(fonts/y.woff2); }\n';
    const { errors } = await checkPackage(await makePackage({ files: { 'style.css': css, 'fonts/y.woff2': 'font' } }));
    assertProblem(errors, /style.css: @import "https:\/\/fonts.example.com\/css" is on the web/);
    assertProblem(errors, /style.css: @font-face "https:\/\/fonts.example.com\/x.woff2" is on the web/);
    assert.equal(errors.length, 2);
  });

  test('inline scripts, event handlers and frames are refused', async () => {
    const html = VALID_HTML.replace('<body></body>',
      '<body>\n<script>alert(1)</script>\n<script type="application/json">{"data": true}</script>\n' +
      '<button onclick="go()">Go</button>\n<a href="javascript:void(0)">x</a>\n<iframe src="x.html"></iframe>\n</body>');
    const { errors } = await checkPackage(await makePackage({ files: { 'index.html': html } }));
    assertProblem(errors, /has an inline <script>/);
    assertProblem(errors, /<button onclick=…> is an inline event handler/);
    assertProblem(errors, /javascript:…/);
    assertProblem(errors, /has an <iframe>/);
    assert.equal(errors.length, 4, messages(errors).join('\n'));
  });

  test('commented-out HTML doesn\'t count', async () => {
    const html = VALID_HTML.replace('</head>', '<!-- <script src="https://cdn.example.com/x.js"></script> -->\n</head>');
    assert.deepEqual((await checkPackage(await makePackage({ files: { 'index.html': html } }))).errors, []);
  });

  test('only the allowed file types, and no hidden files or links', async () => {
    const dir = await makePackage({
      files: { 'data/feed.xml': '<rss/>', 'tool.exe': 'MZ', '.env': 'SECRET=1', '.DS_Store': 'finder', 'images/icon.PNG': 'png' },
    });
    await symlink('/etc/hosts', path.join(dir, 'hosts.txt'));
    const { errors } = await checkPackage(dir);
    assertProblem(errors, /data\/feed.xml: isn't a file type packages can hold/);
    assertProblem(errors, /tool.exe: isn't a file type/);
    assertProblem(errors, /\.env: is hidden/);
    assertProblem(errors, /hosts.txt: is a symbolic link/);
    assert.equal(errors.length, 4, messages(errors).join('\n'));
  });

  test('test/ isn\'t part of the package', async () => {
    const dir = await makePackage({ files: { 'test/feeds/real.xml': '<rss/>', 'test/main.test.mjs': 'import x from "node:test";\n' } });
    assert.deepEqual((await checkPackage(dir)).errors, []);
  });

  test('a package can be at most 5 MB', async () => {
    const dir = await makePackage({ files: { 'sounds/long.mp3': Buffer.alloc(5 * 1024 * 1024) }, manifest: { minimumBrink: '1.0.0' } });
    const { errors } = await checkPackage(dir);
    assertProblem(errors, /The package is 5\.\d+ MB; it can be at most 5\.00 MB/);
    assert.equal(errors.length, 1, messages(errors).join('\n'));
  });

  test('test/ doesn\'t count toward the size', async () => {
    const dir = await makePackage({
      files: { 'sounds/long.mp3': Buffer.alloc(4 * 1024 * 1024), 'test/sounds/long.mp3': Buffer.alloc(4 * 1024 * 1024) },
      manifest: { minimumBrink: '1.0.0' },
    });
    assert.deepEqual((await checkPackage(dir)).errors, []);
  });

  describe('a package over 2 MB needs Brink 1.0', () => {
    const large = { 'sounds/long.mp3': Buffer.alloc(3 * 1024 * 1024) };

    test('with an earlier minimumBrink, it\'s refused', async () => {
      const { errors } = await checkPackage(await makePackage({ files: large }));
      assertProblem(errors, /manifest.json: "minimumBrink" must be "1\.0\.0" or later for a package over 2\.00 MB \(this one is 3\.\d+ MB\)/);
      assert.equal(errors.length, 1, messages(errors).join('\n'));
    });

    test('with minimumBrink 1.0.0 or later, it\'s fine', async () => {
      for (const minimumBrink of ['1.0.0', '1.2.0', '2.0.0']) {
        assert.deepEqual((await checkPackage(await makePackage({ files: large, manifest: { minimumBrink } }))).errors, [], minimumBrink);
      }
    });

    test('up to 2 MB, any minimumBrink will do', async () => {
      const files = { 'sounds/short.mp3': Buffer.alloc(2 * 1024 * 1024 - 8 * 1024) };
      assert.deepEqual((await checkPackage(await makePackage({ files }))).errors, []);
    });

    test('a minimumBrink that isn\'t a version is reported once, by the manifest\'s check', async () => {
      const { errors } = await checkPackage(await makePackage({ files: large, manifest: { minimumBrink: 'latest' } }));
      assertProblem(errors, /"minimumBrink" must be a version/);
      assert.equal(errors.length, 1, messages(errors).join('\n'));
    });
  });

  test('minified code is refused', async () => {
    const line = `const a=${'1+'.repeat(400)}1;`;
    const { errors } = await checkPackage(await makePackage({ files: { 'main.js': `// fine\n${line}\n` } }));
    assertProblem(errors, /main.js: is \d+ characters long, which looks like minified code/);
    assert.equal(errors[0].line, 2);
  });

  describe('a vendored library (the owner\'s exception to rule 6)', () => {
    const minified = `export const a=${'1+'.repeat(400)}1;\n`;
    const sha = (text) => createHash('sha256').update(text).digest('hex');
    const library = { plugin: 'com.example.weather', folder: 'lib', library: 'lib', version: '1.0.0', tool: 'tools/vendor-lib.mjs' };
    const files = (extra = {}) => ({
      'lib/lib.min.mjs': minified,
      'lib/chunks/a.mjs': minified,
      'lib/SHA256SUMS.txt': `${sha(minified)}  lib.min.mjs\n${sha(minified)}  chunks/a.mjs\n`,
      'main.js': 'import { a } from \'./lib/lib.min.mjs\';\nbrink.tab.setTitle(String(a));\n',
      ...extra,
    });
    const check = async (extra, options = { vendored: [library] }) =>
      checkPackage(await makePackage({ files: files(extra) }), options);

    test('its minified files pass when they match its SHA256SUMS.txt', async () => {
      assert.deepEqual((await check()).errors, []);
    });

    test('only for the plugin and folder named in rules.mjs', async () => {
      assertProblem((await check({}, { vendored: [] })).errors, /lib\/lib.min.mjs: is \d+ characters long/);
      assertProblem((await check({}, { vendored: [{ ...library, plugin: 'com.example.other' }] })).errors, /looks like minified code/);
    });

    test('a changed file, an unlisted one or a missing list is refused', async () => {
      assertProblem((await check({ 'lib/chunks/a.mjs': `${minified}fetch('https://example.com/');\n` })).errors,
        /lib\/chunks\/a.mjs: isn't the file SHA256SUMS.txt lists/);
      assertProblem((await check({ 'lib/extra.mjs': 'export const b = 2;\n' })).errors,
        /lib\/extra.mjs: is in lib\/, which holds lib as published, but isn't in SHA256SUMS.txt/);
      assertProblem((await check({ 'lib/SHA256SUMS.txt': null })).errors, /lib\/SHA256SUMS.txt: is missing/);
      assertProblem((await check({ 'lib/chunks/a.mjs': null })).errors, /SHA256SUMS.txt: lists chunks\/a.mjs, which isn't in lib\//);
      assertProblem((await check({ 'lib/SHA256SUMS.txt': 'nonsense\n' })).errors, /has a line that isn't/);
    });

    test('the plugin\'s own code is still checked', async () => {
      assertProblem((await check({ 'main.js': `${minified}` })).errors, /main.js: is \d+ characters long/);
    });
  });

  test('brink.fetch needs network: true', async () => {
    const code = 'const page = await brink.fetch("https://example.com/");\n';
    assertProblem((await checkPackage(await makePackage({ files: { 'main.js': code } }))).errors, /calls brink.fetch, but manifest.json has "network": false/);
    const declared = await checkPackage(await makePackage({ files: { 'main.js': code }, manifest: { network: true } }));
    assert.deepEqual(declared.errors, []);
    assert.deepEqual(declared.warnings, []);
  });

  test('nothing over plain http: brink.fetch, images and media', async () => {
    const fetching = await checkPackage(await makePackage({
      files: { 'main.js': 'await brink.fetch(\'http://example.com/feed.xml\');\nawait brink.fetch(url);\n' },
      manifest: { network: true },
    }));
    assertProblem(fetching.errors, /main.js: calls brink.fetch with an http URL, which Brink refuses/);
    assert.deepEqual(fetching.errors.map((item) => item.line), [1]);

    const html = VALID_HTML.replace('<body></body>', '<body>\n<img src="http://example.com/a.png">\n' +
      '<video poster="https://example.com/p.jpg" src="https://example.com/v.mp4"></video>\n' +
      '<img srcset="https://example.com/b.png 1x, http://example.com/b2.png 2x">\n<a href="http://example.com/">a link</a>\n</body>');
    const media = await checkPackage(await makePackage({ files: { 'index.html': html } }));
    assertProblem(media.errors, /index.html: <img src="http:\/\/…"> won't load/);
    assertProblem(media.errors, /index.html: <img srcset="http:\/\/…"> won't load/);
    assert.deepEqual(media.errors.map((item) => item.line), [9, 11]);

    const css = 'body { background: url("http://example.com/bg.png"); }\n.ok { background: url(https://example.com/bg.png); }\n' +
      '/* url(http://example.com/old.png) */\n';
    const styled = await checkPackage(await makePackage({ files: { 'style.css': css } }));
    assertProblem(styled.errors, /style.css: url\(http:\/\/example.com\/bg.png\) won't load/);
    assert.deepEqual(styled.errors.map((item) => item.line), [1]);
  });

  test('network: true without brink.fetch is a warning', async () => {
    const { errors, warnings } = await checkPackage(await makePackage({ manifest: { network: true } }));
    assert.deepEqual(errors, []);
    assertProblem(warnings, /"network" is true, but no brink.fetch call was found/);
  });

  test('the browser\'s own storage is a warning', async () => {
    const { errors, warnings } = await checkPackage(await makePackage({ files: { 'main.js': 'localStorage.setItem("a", "b");\n' } }));
    assert.deepEqual(errors, []);
    assertProblem(warnings, /main.js: uses localStorage/);
  });
});

describe('the command line', () => {
  test('it reports each package and fails when one does', async () => {
    const good = await makePackage();
    const bad = await makePackage({ manifest: { ageRating: '12+' } });
    const lines = [];
    const status = await main([good, bad], (line) => lines.push(line));
    assert.equal(status, 1);
    const output = lines.join('\n');
    assert.match(output, /^ok {3}.*\(com\.example\.weather 1\.0\.0\)$/m);
    assert.match(output, /^FAIL .*\n {2}manifest.json: "ageRating" must be "4\+"/m);
    assert.match(output, /2 packages checked: 1 failed\./);
  });

  test('it passes when every package does', async () => {
    const lines = [];
    assert.equal(await main([await makePackage()], (line) => lines.push(line)), 0);
    assert.match(lines.join('\n'), /1 package checked: all passed\./);
  });

  test('a missing folder fails, and an unknown option is a usage error', async () => {
    const lines = [];
    assert.equal(await main([path.join(temporary, 'nothing-here')], (line) => lines.push(line)), 1);
    assert.match(lines.join('\n'), /There is no such folder/);
    assert.equal(await main(['--everything'], () => {}), 2);
  });
});

#!/usr/bin/env node
/**
 * Checks plugin packages against Brink's manifest format and the repository's review rules
 * (docs/api.md, CONTRIBUTING.md): the manifest's fields, that no code comes from outside the
 * package, the file types and size a package may have, that its source isn't minified, and that
 * it asks for nothing over plain http, which Brink refuses. CI runs it on every pull request.
 *
 * Usage:
 *   node tools/validate.mjs                every package in plugins/
 *   node tools/validate.mjs --examples     every package in plugins/ and examples/
 *   node tools/validate.mjs <folder>…      just these packages
 *
 * Prints what's wrong with each package and exits with 1 if anything is. Warnings point at
 * things review will ask about; they don't fail the check. Some checks read source text with
 * regular expressions, so they're heuristics: review still reads the code.
 */
import { createHash } from 'node:crypto';
import { lstat, readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  API_VERSIONS,
  EARLIER_PACKAGE_SIZE_LIMIT,
  FILE_TYPES,
  FIRST_PLUGIN_BRINK,
  IGNORED_FILES,
  LARGE_PACKAGE_BRINK,
  LONG_LINE_LIMIT,
  MANIFEST_FIELDS,
  NAME_LIMIT,
  PACKAGE_SIZE_LIMIT,
  RESERVED_ID_PREFIX,
  SUMMARY_LIMIT,
  TEST_FOLDER,
  VENDORED_LIBRARIES,
  VENDORED_SUMS,
} from './lib/rules.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const VERSION_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
/** Reverse DNS: at least three lower-case labels (a domain and a name), each starting with a letter. */
const ID_PATTERN = /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*){2,}$/;
/** What SF Symbol names look like (`clock`, `timer`, `dot.radiowaves.up.forward`, `1.circle`). */
const SYMBOL_PATTERN = /^[a-z0-9]+(\.[a-z0-9]+)*$/;
/** The file types whose text the validator reads. */
const SOURCE_TYPES = new Set(['html', 'js', 'mjs', 'css']);
const SCRIPT_TYPES = new Set(['js', 'mjs']);
/** Elements whose `src`, `srcset` or `poster` loads an image or media, which Brink's CSP takes only over https. */
const MEDIA_TAGS = new Set(['img', 'audio', 'video', 'source', 'track']);
/** A URL over plain http, by itself or in a `srcset`'s list. */
const PLAIN_HTTP = /(?:^|[\s,])http:\/\//i;
const NO_PLAIN_HTTP = 'Brink fetches nothing over plain http: use https.';

// MARK: - The manifest

/** Whether `value` is a version like `1.2.3`. */
export function isVersion(value) {
  return typeof value === 'string' && VERSION_PATTERN.test(value);
}

/** Compares two versions like `1.2.3`: negative, zero or positive, as `a` is lower, equal or higher. */
export function compareVersions(a, b) {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if (left[i] !== right[i]) return left[i] - right[i];
  }
  return 0;
}

/**
 * The problems with a parsed manifest.json, as messages. `folderName`, when given, is the
 * package's folder, which the ID must equal (packages in plugins/ are named for their IDs).
 */
export function checkManifest(manifest, { folderName } = {}) {
  if (manifest === null || typeof manifest !== 'object' || Array.isArray(manifest)) {
    return ['must hold a JSON object.'];
  }
  const problems = [];
  const has = (field) => Object.hasOwn(manifest, field);

  for (const [field, rule] of Object.entries(MANIFEST_FIELDS)) {
    if (rule.required && !has(field)) problems.push(`"${field}" is missing.`);
  }
  for (const field of Object.keys(manifest)) {
    if (!Object.hasOwn(MANIFEST_FIELDS, field)) {
      problems.push(`"${field}" isn't a manifest field (the fields are ${Object.keys(MANIFEST_FIELDS).join(', ')}).`);
    }
  }

  const { id, name, version, summary, author, symbol, entry, brinkAPI, minimumBrink, network, ageRating } = manifest;
  if (has('id')) {
    if (typeof id !== 'string' || !ID_PATTERN.test(id) || id.length > 100 || id.split('.').some((label) => label.length > 63)) {
      problems.push(`"id" must be a reverse-DNS name in lower case, like "com.example.weather", not ${show(id)}.`);
    } else if (id.startsWith(RESERVED_ID_PREFIX)) {
      problems.push(`"id" can't start with "${RESERVED_ID_PREFIX}": Brink's bundled plugins use it.`);
    } else if (folderName !== undefined && id !== folderName) {
      problems.push(`"id" is "${id}", but the package's folder is "${folderName}". They must be the same.`);
    }
  }
  if (has('name')) checkText('name', name, NAME_LIMIT, problems);
  if (has('version') && !isVersion(version)) {
    problems.push(`"version" must be a version like "1.0.0" (major.minor.patch), not ${show(version)}.`);
  }
  if (has('summary')) checkText('summary', summary, SUMMARY_LIMIT, problems);
  if (has('author')) checkText('author', author, 100, problems);
  if (has('symbol') && (typeof symbol !== 'string' || !SYMBOL_PATTERN.test(symbol) || symbol.length > 64)) {
    problems.push(`"symbol" must be an SF Symbol name, like "clock" or "list.bullet", not ${show(symbol)}.`);
  }
  if (has('entry')) {
    const problem = checkEntry(entry);
    if (problem) problems.push(problem);
  }
  if (has('brinkAPI') && !API_VERSIONS.includes(brinkAPI)) {
    problems.push(`"brinkAPI" must be ${API_VERSIONS.join(' or ')} (a number), not ${show(brinkAPI)}.`);
  }
  if (has('minimumBrink')) {
    if (!isVersion(minimumBrink)) {
      problems.push(`"minimumBrink" must be a version like "${FIRST_PLUGIN_BRINK}", not ${show(minimumBrink)}.`);
    } else if (compareVersions(minimumBrink, FIRST_PLUGIN_BRINK) < 0) {
      problems.push(`"minimumBrink" can't be lower than "${FIRST_PLUGIN_BRINK}", the first Brink with plugins.`);
    }
  }
  if (has('network') && typeof network !== 'boolean') {
    problems.push(`"network" must be true or false, not ${show(network)}.`);
  }
  if (has('ageRating') && ageRating !== '4+') {
    problems.push(`"ageRating" must be "4+": the repository takes nothing rated higher than Brink.`);
  }
  return problems;
}

function checkText(field, value, limit, problems) {
  if (typeof value !== 'string' || value.trim() === '') {
    problems.push(`"${field}" must be a non-empty string.`);
  } else if (value.length > limit) {
    problems.push(`"${field}" is ${value.length} characters long; it can be at most ${limit}.`);
  }
}

/** The problem with a manifest's `entry`, or null. Whether the file exists is checked later. */
function checkEntry(entry) {
  if (typeof entry !== 'string' || entry === '') return `"entry" must be a file name, like "index.html".`;
  const parts = entry.split('/');
  if (entry.startsWith('/') || entry.includes('\\') || parts.some((part) => part === '..' || part === '.' || part === '')) {
    return `"entry" must be a path inside the package, like "index.html", not ${show(entry)}.`;
  }
  if (!entry.toLowerCase().endsWith('.html')) return `"entry" must be an HTML file, not ${show(entry)}.`;
  if (parts[0] === TEST_FOLDER) return `"entry" can't be in ${TEST_FOLDER}/, which isn't shipped.`;
  return null;
}

/** A value as it would appear in JSON, for messages. */
function show(value) {
  return value === undefined ? 'nothing' : JSON.stringify(value);
}

// MARK: - Source scanning

/**
 * `source` with its comments blanked out (newlines kept, so line numbers stay right), so that
 * commented-out imports don't count. Strings, template literals and regular expression literals
 * are kept as they are. It's a scanner, not a parser, which is enough for readable source.
 */
export function blankComments(source) {
  let out = '';
  let i = 0;
  // The last character outside comments that isn't white space, to tell a regular expression
  // literal (`= /x/`) from division (`a / b`).
  let previous = '';
  let previousWord = '';
  while (i < source.length) {
    const c = source[i];
    const next = source[i + 1];
    if (c === '/' && next === '/') {
      const end = source.indexOf('\n', i);
      const stop = end === -1 ? source.length : end;
      out += ' '.repeat(stop - i);
      i = stop;
    } else if (c === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2);
      const stop = end === -1 ? source.length : end + 2;
      out += source.slice(i, stop).replace(/[^\n]/g, ' ');
      i = stop;
    } else if (c === '"' || c === "'" || c === '`') {
      const stop = endOfQuoted(source, i, c);
      out += source.slice(i, stop);
      i = stop;
      previous = c;
      previousWord = '';
    } else if (c === '/' && startsRegex(previous, previousWord)) {
      const stop = endOfRegex(source, i);
      out += source.slice(i, stop);
      i = stop;
      previous = '/';
      previousWord = '';
    } else {
      out += c;
      if (/\s/.test(c)) {
        // Keep `previous`; a word ends at white space.
      } else if (/[\w$]/.test(c)) {
        previousWord = /[\w$]/.test(previous) ? previousWord + c : c;
        previous = c;
      } else {
        previous = c;
        previousWord = '';
      }
      i++;
    }
  }
  return out;
}

/** Where a string or template literal that starts at `start` ends (one past its closing quote). */
function endOfQuoted(source, start, quote) {
  let i = start + 1;
  while (i < source.length) {
    const c = source[i];
    if (c === '\\') {
      i += 2;
    } else if (c === quote) {
      return i + 1;
    } else if (c === '\n' && quote !== '`') {
      return i; // An unterminated string: stop at the line's end.
    } else {
      i++;
    }
  }
  return source.length;
}

/** Words after which a `/` starts a regular expression rather than dividing. */
const KEYWORDS_BEFORE_REGEX = ['return', 'typeof', 'case', 'do', 'else', 'in', 'of', 'void', 'yield', 'await'];

/** Whether a `/` after `previous` (and the word `previousWord`) starts a regular expression. */
function startsRegex(previous, previousWord) {
  if (previous === '') return true;
  if (/[\w$]/.test(previous)) return KEYWORDS_BEFORE_REGEX.includes(previousWord);
  return !/[)\]}]/.test(previous);
}

/** Where a regular expression literal that starts at `start` ends, flags included. */
function endOfRegex(source, start) {
  let i = start + 1;
  let inClass = false;
  while (i < source.length) {
    const c = source[i];
    if (c === '\\') {
      i += 2;
      continue;
    }
    if (c === '\n') return i;
    if (c === '[') inClass = true;
    else if (c === ']') inClass = false;
    else if (c === '/' && !inClass) {
      i++;
      while (i < source.length && /[a-z]/i.test(source[i])) i++;
      return i;
    }
    i++;
  }
  return source.length;
}

/** The 1-based line `index` is on. */
function lineAt(text, index) {
  let line = 1;
  for (let i = 0; i < index; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

/** The module specifiers a script imports or re-exports, with their lines. */
export function findImports(source) {
  const text = blankComments(source);
  const found = [];
  const patterns = [
    // import x from "…", import { a, b as c } from "…", import * as x from "…", import "…"
    // (the names between import and from are bounded, so odd text can't make it slow). Not
    // inside a word or a string: `$('empty-import')` isn't an import.
    /(?<![\w$.'"`-])import\b\s*(?:[\w$*{}\s,]{1,500}?\s*from\s*)?(["'])([^"'\n]+)\1/g,
    // export * from "…", export { a } from "…"
    /\bexport\s*(?:\*(?:\s*as\s+[\w$]+)?|\{[^}]*\})\s*from\s*(["'])([^"'\n]+)\1/g,
    // import("…")
    /(?<![\w$.'"`-])import\s*\(\s*(["'`])([^"'`\n]+)\1\s*\)/g,
  ];
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      found.push({ specifier: match[2], line: lineAt(text, match.index) });
    }
  }
  return found.sort((a, b) => a.line - b.line);
}

/** The tags in an HTML document (comments left out), each with its name, attributes and line. */
export function findTags(html) {
  const text = html.replace(/<!--[\s\S]*?-->/g, (comment) => comment.replace(/[^\n]/g, ' '));
  const tags = [];
  const tagPattern = /<([a-zA-Z][\w-]*)((?:\s+[^\s=>/"']+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>"']+))?)*)\s*\/?>/g;
  const attributePattern = /([^\s=>/"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+)))?/g;
  for (const match of text.matchAll(tagPattern)) {
    const attributes = new Map();
    for (const attribute of match[2].matchAll(attributePattern)) {
      attributes.set(attribute[1].toLowerCase(), attribute[2] ?? attribute[3] ?? attribute[4] ?? '');
    }
    const name = match[1].toLowerCase();
    const tag = { name, attributes, line: lineAt(text, match.index), end: match.index + match[0].length };
    if (name === 'script') {
      const close = text.indexOf('</script', tag.end);
      tag.content = close === -1 ? '' : text.slice(tag.end, close);
    }
    tags.push(tag);
  }
  return tags;
}

/** Whether a `<script>` element's `type` makes it run (rather than hold data, like JSON). */
function isExecutableScriptType(type) {
  const value = type.trim().toLowerCase();
  return value === '' || value === 'module' || value === 'importmap' || value === 'speculationrules' ||
    /javascript|ecmascript|jscript|livescript/.test(value);
}

/**
 * The `@import`s in a stylesheet, the URLs in its `@font-face` rules, and the other URLs in it
 * (`url()`s for images), with their lines.
 */
export function findStylesheetReferences(css) {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '));
  const blank = (match) => match.replace(/[^\n]/g, ' ');
  const imports = [];
  const importPattern = /@import\s+(?:url\(\s*(["']?)([^"')]+)\1\s*\)|(["'])([^"']+)\3)/gi;
  for (const match of text.matchAll(importPattern)) {
    imports.push({ reference: (match[2] ?? match[4]).trim(), line: lineAt(text, match.index) });
  }
  const fonts = [];
  const fontPattern = /@font-face\s*\{[^}]*\}/gi;
  for (const block of text.matchAll(fontPattern)) {
    for (const match of block[0].matchAll(/url\(\s*(["']?)([^"')]+)\1\s*\)/gi)) {
      fonts.push({ reference: match[2].trim(), line: lineAt(text, block.index + match.index) });
    }
  }
  const images = [];
  const rest = text.replace(importPattern, blank).replace(fontPattern, blank);
  for (const match of rest.matchAll(/url\(\s*(["']?)([^"')]+)\1\s*\)/gi)) {
    images.push({ reference: match[2].trim(), line: lineAt(rest, match.index) });
  }
  return { imports, fonts, images };
}

/**
 * Where a reference from a package file leads: `{ outside: reason }` when it leaves the package,
 * `{ bare: true }` for a bare module specifier ("lodash"), or `{ file }`, the package-relative path
 * it names. `from` is the referring file's package-relative path.
 */
export function resolveReference(reference, from) {
  const value = reference.trim();
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(value);
  if (scheme) {
    const name = scheme[1].toLowerCase();
    if (name === 'http' || name === 'https') return { outside: `"${value}" is on the web` };
    return { outside: `"${value}" is a ${name}: URL` };
  }
  if (value.startsWith('//')) return { outside: `"${value}" is on the web (a protocol-relative URL)` };
  const bare = value.split(/[?#]/)[0];
  let decoded;
  try {
    decoded = decodeURIComponent(bare);
  } catch {
    decoded = bare;
  }
  const joined = decoded.startsWith('/')
    ? path.posix.normalize(decoded.slice(1))
    : path.posix.normalize(path.posix.join(path.posix.dirname(from), decoded));
  if (joined === '..' || joined.startsWith('../')) return { outside: `"${value}" points outside the package` };
  return { file: joined === '.' ? '' : joined };
}

/** Whether a module specifier is bare ("lodash", "@scope/x"), which browsers can't load. */
function isBareSpecifier(specifier) {
  return !/^(\.{1,2}\/|\/|[a-z][a-z0-9+.-]*:)/i.test(specifier);
}

// MARK: - Packages

/**
 * Checks the package in `dir`. With `folderName`, the manifest's ID must equal it. Returns the
 * manifest (or null); the errors and warnings, each `{ file, line?, message }` with `file`
 * relative to the package; and the files it checked, `{ path, size }`, which are what a published
 * zip holds.
 */
export async function checkPackage(dir, { folderName, vendored = VENDORED_LIBRARIES } = {}) {
  const errors = [];
  const warnings = [];
  const error = (file, message, line) => errors.push({ file, line, message });
  const warn = (file, message, line) => warnings.push({ file, line, message });

  let manifest = null;
  try {
    manifest = JSON.parse(await readFile(path.join(dir, 'manifest.json'), 'utf8'));
  } catch (problem) {
    if (problem.code === 'ENOENT') error('manifest.json', 'is missing. Every package needs one.');
    else if (problem instanceof SyntaxError) error('manifest.json', `isn't valid JSON: ${problem.message}`);
    else throw problem;
  }
  if (manifest !== null) {
    for (const message of checkManifest(manifest, { folderName })) error('manifest.json', message);
  }

  const files = await listFiles(dir, error);
  const fileSet = new Set(files.map((file) => file.path));
  const exists = (file) => fileSet.has(file);

  // A library held minified by the owner's exception (rules.mjs, VENDORED_LIBRARIES): its code
  // files are checked against its list of SHA-256s instead of read.
  const id = manifest !== null && typeof manifest === 'object' ? manifest.id : undefined;
  const library = vendored.find((entry) => entry.plugin === id && (folderName === undefined || folderName === id));
  const libraryPrefix = library ? `${library.folder}/` : null;
  const libraryCode = [];

  let total = 0;
  const fetchCalls = [];
  for (const file of files) {
    total += file.size;
    const extension = path.posix.extname(file.path).slice(1).toLowerCase();
    if (!Object.hasOwn(FILE_TYPES, extension)) {
      error(file.path, `isn't a file type packages can hold (${Object.keys(FILE_TYPES).join(', ')}).`);
      continue;
    }
    if (!SOURCE_TYPES.has(extension)) continue;
    if (libraryPrefix && file.path.startsWith(libraryPrefix)) {
      libraryCode.push(file.path);
      continue;
    }

    const text = await readFile(path.join(dir, file.path), 'utf8');
    checkLines(file.path, text, error);
    if (extension === 'html') checkHTML(file.path, text, exists, error);
    if (extension === 'css') checkCSS(file.path, text, exists, error);
    if (SCRIPT_TYPES.has(extension)) checkScript(file.path, text, exists, error, warn);
    if (extension !== 'css') {
      const code = extension === 'html' ? text : blankComments(text);
      for (const match of code.matchAll(/\bbrink\s*\.\s*fetch\b(\s*\(\s*["'`]http:\/\/)?/g)) {
        const line = lineAt(code, match.index);
        fetchCalls.push({ file: file.path, line });
        if (match[1]) error(file.path, `calls brink.fetch with an http URL, which Brink refuses. ${NO_PLAIN_HTTP}`, line);
      }
    }
  }

  if (library) await checkVendored(dir, library, libraryCode, exists, error);

  if (total > PACKAGE_SIZE_LIMIT) {
    error('.', `The package is ${formatBytes(total)}; it can be at most ${formatBytes(PACKAGE_SIZE_LIMIT)} ` +
      `(${TEST_FOLDER}/ doesn't count).`);
  } else if (total > EARLIER_PACKAGE_SIZE_LIMIT && manifest !== null && typeof manifest === 'object' &&
    isVersion(manifest.minimumBrink) && compareVersions(manifest.minimumBrink, LARGE_PACKAGE_BRINK) < 0) {
    error('manifest.json', `"minimumBrink" must be "${LARGE_PACKAGE_BRINK}" or later for a package over ` +
      `${formatBytes(EARLIER_PACKAGE_SIZE_LIMIT)} (this one is ${formatBytes(total)}); earlier Brinks take at most ` +
      `${formatBytes(EARLIER_PACKAGE_SIZE_LIMIT)}.`);
  }

  if (manifest !== null && typeof manifest === 'object') {
    const entry = manifest.entry ?? MANIFEST_FIELDS.entry.default;
    if (typeof entry === 'string' && checkEntry(entry) === null && !exists(entry)) {
      error('manifest.json', `"entry" names ${entry}, which isn't in the package.`);
    }
    if (manifest.network === false && fetchCalls.length > 0) {
      const call = fetchCalls[0];
      error(call.file, 'calls brink.fetch, but manifest.json has "network": false. Set it to true.', call.line);
    }
    if (manifest.network === true && fetchCalls.length === 0) {
      warn('manifest.json', '"network" is true, but no brink.fetch call was found. ' +
        'Set it to false if the plugin doesn\'t use the network.');
    }
  }

  return { manifest, errors, warnings, files };
}

/**
 * Every file in a package, `{ path, size }` with a package-relative path, sorted. Leaves out
 * test/ (it isn't shipped) and Finder's .DS_Store; reports hidden files and symbolic links.
 */
async function listFiles(dir, error) {
  const files = [];
  async function walk(relative) {
    const entries = await readdir(path.join(dir, relative), { withFileTypes: true });
    for (const entry of entries) {
      const file = relative ? `${relative}/${entry.name}` : entry.name;
      if (IGNORED_FILES.has(entry.name)) continue;
      if (relative === '' && entry.name === TEST_FOLDER && entry.isDirectory()) continue;
      if (entry.isSymbolicLink()) {
        error(file, 'is a symbolic link. Packages hold plain files.');
      } else if (entry.name.startsWith('.')) {
        error(file, 'is hidden (its name starts with a dot). Packages can\'t hold hidden files.');
      } else if (entry.isDirectory()) {
        await walk(file);
      } else if (entry.isFile()) {
        files.push({ path: file, size: (await lstat(path.join(dir, file))).size });
      } else {
        error(file, 'isn\'t a plain file.');
      }
    }
  }
  await walk('');
  return files.sort((a, b) => a.path.localeCompare(b.path));
}

/**
 * A vendored library's folder: every code file in it is listed in its SHA256SUMS.txt (lines of
 * `<sha256>  <path in the folder>`, as `shasum -a 256` writes them), with the right hash, and
 * every file listed is there.
 */
async function checkVendored(dir, library, codeFiles, exists, error) {
  const sumsPath = `${library.folder}/${VENDORED_SUMS}`;
  const how = `${library.tool} writes it from ${library.library} ${library.version}`;
  if (!exists(sumsPath)) {
    error(sumsPath, `is missing: it lists the SHA-256 of every file of ${library.library} in ${library.folder}/ (${how}).`);
    return;
  }
  const listed = new Map();
  const lines = (await readFile(path.join(dir, sumsPath), 'utf8')).split('\n');
  lines.forEach((line, index) => {
    if (line.trim() === '') return;
    const match = /^([0-9a-f]{64}) {2}(\S+)$/.exec(line);
    if (!match) error(sumsPath, 'has a line that isn\'t "<sha256>  <file>".', index + 1);
    else listed.set(`${library.folder}/${match[2]}`, match[1]);
  });
  for (const file of codeFiles) {
    const expected = listed.get(file);
    if (expected === undefined) {
      error(file, `is in ${library.folder}/, which holds ${library.library} as published, but isn't in ${VENDORED_SUMS}. ` +
        `Code of the plugin's own goes outside ${library.folder}/; for the library, ${how}.`);
      continue;
    }
    const actual = createHash('sha256').update(await readFile(path.join(dir, file))).digest('hex');
    if (actual !== expected) {
      error(file, `isn't the file ${VENDORED_SUMS} lists: ${library.library}'s files are used as published, unchanged (${how}).`);
    }
  }
  for (const file of listed.keys()) {
    if (!exists(file)) error(sumsPath, `lists ${file.slice(library.folder.length + 1)}, which isn't in ${library.folder}/.`);
  }
}

/** Long lines: minified or generated code, which review can't read. */
function checkLines(file, text, error) {
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].length > LONG_LINE_LIMIT) {
      error(file, `is ${lines[i].length} characters long, which looks like minified code. Source must be plain and readable; ` +
        `keep lines under ${LONG_LINE_LIMIT} characters, and put long data in a file of its own.`, i + 1);
      return;
    }
  }
}

/** Checks one reference: that it stays in the package and names a file that's there. */
function checkReference(file, line, reference, what, exists, error) {
  if (reference.trim() === '') return;
  const target = resolveReference(reference, file);
  if (target.outside) {
    error(file, `${what} ${target.outside}. Code has to come from the package: copy it in.`, line);
  } else if (!exists(target.file)) {
    error(file, `${what} "${reference}" isn't in the package.`, line);
  }
}

function checkHTML(file, text, exists, error) {
  for (const tag of findTags(text)) {
    for (const [name, value] of tag.attributes) {
      if (/^on[a-z]+$/.test(name)) {
        error(file, `<${tag.name} ${name}=…> is an inline event handler, which Brink's Content Security Policy blocks. ` +
          'Use addEventListener in a script file.', tag.line);
      }
      if (/^\s*javascript:/i.test(value)) {
        error(file, `<${tag.name} ${name}="javascript:…"> won't run under Brink's Content Security Policy. ` +
          'Use a script file.', tag.line);
      }
    }
    if (tag.name === 'script') {
      const type = tag.attributes.get('type') ?? '';
      if (tag.attributes.has('src')) {
        checkReference(file, tag.line, tag.attributes.get('src'), '<script src>', exists, error);
      } else if (isExecutableScriptType(type) && tag.content.trim() !== '') {
        error(file, 'has an inline <script>, which Brink\'s Content Security Policy blocks. Move it into a .js file.', tag.line);
      }
    }
    if (tag.name === 'link' && tag.attributes.has('href')) {
      checkReference(file, tag.line, tag.attributes.get('href'), '<link href>', exists, error);
    }
    if (tag.name === 'iframe' || tag.name === 'frame' || tag.name === 'object' || tag.name === 'embed') {
      error(file, `has an <${tag.name}>, which Brink's Content Security Policy blocks.`, tag.line);
    }
    if (MEDIA_TAGS.has(tag.name)) {
      for (const name of ['src', 'srcset', 'poster']) {
        if (PLAIN_HTTP.test(tag.attributes.get(name) ?? '')) {
          error(file, `<${tag.name} ${name}="http://…"> won't load: Brink's Content Security Policy takes images and media ` +
            `only over https. ${NO_PLAIN_HTTP}`, tag.line);
        }
      }
    }
  }
}

function checkCSS(file, text, exists, error) {
  const { imports, fonts, images } = findStylesheetReferences(text);
  for (const { reference, line } of imports) checkReference(file, line, reference, '@import', exists, error);
  for (const { reference, line } of fonts) {
    if (reference.startsWith('data:')) continue;
    checkReference(file, line, reference, '@font-face', exists, error);
  }
  for (const { reference, line } of images) {
    if (PLAIN_HTTP.test(reference)) {
      error(file, `url(${reference}) won't load: Brink's Content Security Policy takes images only over https. ${NO_PLAIN_HTTP}`, line);
    }
  }
}

function checkScript(file, text, exists, error, warn) {
  for (const { specifier, line } of findImports(text)) {
    if (!isBareSpecifier(specifier)) {
      checkReference(file, line, specifier, 'import', exists, error);
    } else {
      error(file, `imports "${specifier}", a package name. There are no dependencies here: ` +
        'copy the code into the package and import it with a path like "./name.js".', line);
    }
  }
  const code = blankComments(text);
  const storage = /\b(localStorage|sessionStorage|indexedDB)\b|\bdocument\s*\.\s*cookie\b/.exec(code);
  if (storage) {
    const what = storage[0].replace(/\s/g, '');
    warn(file, `uses ${what}, which Brink doesn't keep past the tab. Keep data in brink.storage.`, lineAt(code, storage.index));
  }
}

function formatBytes(bytes) {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(2)} MB` : `${(bytes / 1024).toFixed(1)} KB`;
}

// MARK: - Command line

/** The package folders in `root` (each folder in it), sorted; none when it doesn't exist. */
export async function listPackages(root) {
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch (problem) {
    if (problem.code === 'ENOENT') return [];
    throw problem;
  }
  return entries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => path.join(root, entry.name))
    .sort();
}

/** Runs the check for the command line's arguments, prints the results, and returns the exit status. */
export async function main(args, log = console.log) {
  const folders = args.filter((arg) => !arg.startsWith('--'));
  const options = args.filter((arg) => arg.startsWith('--'));
  const unknown = options.filter((option) => option !== '--examples');
  if (unknown.length > 0) {
    log(`Unknown option ${unknown[0]}.\nUsage: node tools/validate.mjs [--examples] [package folder…]`);
    return 2;
  }

  // Packages in plugins/ must be named for their IDs; examples are named for what they show.
  const plugins = path.join(repoRoot, 'plugins');
  const targets = [];
  if (folders.length > 0) {
    for (const folder of folders) {
      const dir = path.resolve(folder);
      targets.push({ dir, folderName: path.dirname(dir) === plugins ? path.basename(dir) : undefined });
    }
  } else {
    for (const dir of await listPackages(plugins)) targets.push({ dir, folderName: path.basename(dir) });
    if (options.includes('--examples')) {
      for (const dir of await listPackages(path.join(repoRoot, 'examples'))) targets.push({ dir });
    }
    if (targets.length === 0) {
      log('No packages in plugins/ yet.');
      return 0;
    }
  }

  let failed = 0;
  let warned = 0;
  for (const { dir, folderName } of targets) {
    const label = path.relative(process.cwd(), dir) || '.';
    let result;
    try {
      result = await checkPackage(dir, { folderName });
    } catch (problem) {
      log(`FAIL ${label}\n  ${problem.code === 'ENOENT' ? 'There is no such folder.' : problem.message}`);
      failed++;
      continue;
    }
    const { manifest, errors, warnings } = result;
    const names = [manifest?.id, manifest?.version].filter((value) => typeof value === 'string');
    const about = names.length > 0 ? ` (${names.join(' ')})` : '';
    log(`${errors.length > 0 ? 'FAIL' : 'ok  '} ${label}${about}`);
    for (const item of errors) log(`  ${where(item)}${item.message}`);
    for (const item of warnings) log(`  warning: ${where(item)}${item.message}`);
    if (errors.length > 0) failed++;
    if (warnings.length > 0) warned++;
  }
  const count = `${targets.length} package${targets.length === 1 ? '' : 's'} checked`;
  log(failed > 0 ? `\n${count}: ${failed} failed.` : `\n${count}: all passed${warned > 0 ? ', with warnings' : ''}.`);
  return failed > 0 ? 1 : 0;
}

function where({ file, line }) {
  if (file === '.') return '';
  return line ? `${file}:${line}: ` : `${file}: `;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}

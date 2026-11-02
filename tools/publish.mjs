#!/usr/bin/env node
/**
 * Publishes the plugins into a checkout of the brink-www repository, which serves them on
 * brinkbar.com, as Brink's Support/publish-helper.sh does for the Terminal Helper. It checks every
 * package in plugins/ and refuses if any has errors; zips each one; writes index.json, each
 * plugin's manifest with its page, download, SHA-256, size and whether it's pulled (pulled.json);
 * signs it with the private key, which it asks for (tools/keys.mjs), and
 * checks the signature with the public key Brink holds; and renders the pages from the templates in the checkout. It publishes
 * nothing itself: commit and push brink-www, and Cloudflare Pages makes it live.
 *
 * Usage: node tools/publish.mjs <brink-www checkout>
 *
 * It asks for the key only once everything else has passed, at a prompt that doesn't show it, or
 * reads it from standard input when that isn't a terminal.
 *
 * In the checkout's public/plugins/ it writes:
 *   index.json, index.json.sig   the index Brink reads, and its Ed25519 signature in base64
 *   index.html                   every plugin, from templates/plugins/index.html
 *   <id>/index.html              each plugin's page, its universal link, from templates/plugins/plugin.html
 *   <id>/<id>-<version>.zip      each package, without test/
 *
 * The same files always make the same zip, and an unchanged index keeps its date, so publishing
 * again with nothing changed changes nothing. It refuses, writing nothing, when a published
 * version's files have changed (raise the version), a version goes down, a published plugin's
 * package is gone (pull it instead), or this Mac's clock is behind the published index's date. Old versions' zips stay: a Brink holding an older index can
 * still download what that index names.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PUBLIC_KEY, askForKey, privateKeyFrom, publicKeyFromRaw, rawPublicKey, sign, verify } from './keys.mjs';
import { render } from './lib/template.mjs';
import { readZip, sameFiles, writeZip } from './lib/zip.mjs';
import { checkPackage, compareVersions, listPackages } from './validate.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Where the plugins are on the web: the listing, and each plugin's page and zip under it. The
 * signed index names them on brinkbar.com, the only host Brink accepts, which serves the index and
 * zips itself and sends browsers to www.
 */
export const SITE = 'https://brinkbar.com/plugins/';
/** The plugin pages' canonical address, for their canonical links: the site's canonical host is www. */
export const PAGES = 'https://www.brinkbar.com/plugins/';
/** The version of index.json's format, which Brink checks. */
export const INDEX_FORMAT = 1;
/** The page templates, in the brink-www checkout. */
const TEMPLATES = 'templates/plugins';
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October',
  'November', 'December'];

/** Publishing refused: `message`, and the `problems` behind it, one line each. */
export class PublishError extends Error {
  constructor(message, problems = []) {
    super(message);
    this.problems = problems;
  }
}

// MARK: - Publishing

/**
 * Publishes the packages in `plugins` into the brink-www checkout `www`. `readKey` returns (or
 * resolves to) the private key (PKCS #8 DER in base64), and it's only called once everything else
 * has passed; `publicKey` is the one Brink holds; `now` dates a changed index. Tests pass their own
 * keys, folders and time.
 *
 * Returns `{ changes, written, warnings }`: a line for each plugin that's new, updated or pulled,
 * the files written (relative to `www`, only those that changed), and the validator's warnings.
 * Throws a `PublishError`, having written nothing, if anything's wrong.
 */
export async function publish({
  www,
  plugins = path.join(repoRoot, 'plugins'),
  pulledFile = path.join(repoRoot, 'pulled.json'),
  readKey = () => askForKey('Plugin index private key (not shown): '),
  publicKey = PUBLIC_KEY,
  now = new Date(),
}) {
  const out = path.join(www, 'public', 'plugins');
  const templates = await readTemplates(www);
  const { packages, warnings } = await checkPackages(plugins);
  const pulled = await readPulled(pulledFile, new Set(packages.map(({ manifest }) => manifest.id)));
  const published = await readPublished(path.join(out, 'index.json'));

  const problems = [];
  const entries = [];
  const zips = [];
  for (const { dir, manifest, files } of packages) {
    const { id, version } = manifest;
    const before = published.entries.get(id);
    if (before && compareVersions(version, before.version) < 0) {
      problems.push(`${id} is ${version} here, lower than the published ${before.version}. Versions only go up.`);
      continue;
    }
    const contents = [];
    for (const file of files) contents.push({ path: file.path, data: await readFile(path.join(dir, file.path)) });
    const name = `${id}-${version}.zip`;
    const file = path.join(out, id, name);
    let zip = writeZip(contents);
    const existing = await readIfThere(file);
    if (existing && !existing.equals(zip)) {
      // Another Node's zlib may deflate the same files differently; the published bytes stay.
      if (!holdsFiles(existing, contents)) {
        problems.push(`${id} ${version} is already published, with other files. Raise its version in manifest.json ` +
          '(or, if that zip was never pushed, discard it in brink-www and publish again).');
        continue;
      }
      zip = existing;
    } else if (!existing && before?.version === version && before.sha256 !== sha256(zip)) {
      problems.push(`${id} ${version} is in the published index with other files, and its zip is missing from ` +
        `${path.relative(www, path.dirname(file))}. Raise its version in manifest.json.`);
      continue;
    }
    zips.push({ file, data: zip });
    entries.push({
      ...manifest,
      url: `${SITE}${id}/`,
      download: `${SITE}${id}/${name}`,
      sha256: sha256(zip),
      size: zip.length,
      pulled: pulled.has(id) ? { reason: pulled.get(id) } : null,
    });
  }
  for (const id of published.entries.keys()) {
    if (!packages.some(({ manifest }) => manifest.id === id)) {
      problems.push(`${id} is published, but its package isn't in plugins/. Put it back and pull it in pulled.json ` +
        'instead: Brink then turns it off and says why.');
    }
  }
  if (problems.length > 0) throw new PublishError('Nothing was published:', problems);

  // An unchanged index keeps its date, so it's the same bytes with the same signature.
  const unchanged = published.index !== null && JSON.stringify(published.index.plugins) === JSON.stringify(entries);
  const generated = unchanged ? published.index.generated : timestamp(now);
  // Brink refuses an index older than the one it holds, so a changed index can't be dated before
  // the published one: a clock set back would publish an index every up-to-date Brink rejects.
  if (!unchanged && published.index !== null && generated < published.index.generated) {
    throw new PublishError(`This Mac's clock says ${generated}, before the published index's date, ` +
      `${published.index.generated}. Check the clock. Nothing was published.`);
  }
  const index = `${JSON.stringify({ format: INDEX_FORMAT, generated, plugins: entries }, null, 2)}\n`;

  let key;
  try {
    key = privateKeyFrom(await readKey());
  } catch (problem) {
    throw new PublishError(`${problem.message} Nothing was published.`);
  }
  if (rawPublicKey(key) !== publicKey) {
    throw new PublishError(`That signing key isn't the one Brink holds (its public key is ${rawPublicKey(key)}, ` +
      `Brink's is ${publicKey}). Nothing was published.`);
  }
  const signature = sign(index, key);
  if (!verify(index, signature, publicKeyFromRaw(publicKey))) {
    throw new PublishError('The index\'s signature doesn\'t verify with the public key Brink holds. Nothing was published.');
  }

  const pages = entries.map(pageValues);
  const site = { plugins: pages, generated, updated: formatDate(generated) };
  const outputs = [...zips];
  try {
    for (const page of pages) {
      const data = render(templates.plugin, { ...site, ...page }, `${TEMPLATES}/plugin.html`);
      outputs.push({ file: path.join(out, page.id, 'index.html'), data });
    }
    outputs.push({ file: path.join(out, 'index.html'), data: render(templates.index, site, `${TEMPLATES}/index.html`) });
  } catch (problem) {
    throw new PublishError(`Nothing was published: ${problem.message}`);
  }
  // The index and its signature last, so they never name a zip that isn't written yet.
  outputs.push({ file: path.join(out, 'index.json'), data: index });
  outputs.push({ file: path.join(out, 'index.json.sig'), data: `${signature}\n` });

  const written = [];
  for (const { file, data } of outputs) {
    const bytes = Buffer.from(data);
    const existing = await readIfThere(file);
    if (existing?.equals(bytes)) continue;
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, bytes);
    written.push(path.relative(www, file).split(path.sep).join('/'));
  }
  return { changes: describeChanges(published.entries, entries), written, warnings };
}

/** The page templates, `{ index, plugin }`, from the brink-www checkout. */
async function readTemplates(www) {
  try {
    return {
      index: await readFile(path.join(www, TEMPLATES, 'index.html'), 'utf8'),
      plugin: await readFile(path.join(www, TEMPLATES, 'plugin.html'), 'utf8'),
    };
  } catch (problem) {
    if (problem.code !== 'ENOENT') throw problem;
    throw new PublishError(`${www} isn't a brink-www checkout with the plugin page templates ` +
      `(${TEMPLATES}/index.html and plugin.html). Nothing was published.`);
  }
}

/**
 * Checks every package, as `node tools/validate.mjs` does. Returns the packages
 * (`{ dir, manifest, files }`, sorted by folder) and the warnings, as lines; throws if any
 * package has errors.
 */
async function checkPackages(root) {
  const packages = [];
  const problems = [];
  const warnings = [];
  for (const dir of await listPackages(root)) {
    const label = path.relative(process.cwd(), dir) || '.';
    const { manifest, errors, warnings: cautions, files } = await checkPackage(dir, { folderName: path.basename(dir) });
    for (const item of errors) problems.push(`${label}: ${where(item)}${item.message}`);
    for (const item of cautions) warnings.push(`${label}: ${where(item)}${item.message}`);
    if (errors.length === 0) packages.push({ dir, manifest, files });
  }
  if (problems.length > 0) {
    throw new PublishError('Nothing was published: the validator found errors (node tools/validate.mjs).', problems);
  }
  if (packages.length === 0) throw new PublishError(`There are no packages in ${root} to publish.`);
  return { packages, warnings };
}

function where({ file, line }) {
  if (file === '.') return '';
  return line ? `${file}:${line}: ` : `${file}: `;
}

/**
 * The pulled plugins, from pulled.json: a map from each one's ID to the reason Brink shows. No
 * file means none are pulled. Every ID must be a package in plugins/.
 */
async function readPulled(file, ids) {
  const text = await readIfThere(file);
  if (text === null) return new Map();
  let value;
  try {
    value = JSON.parse(text.toString('utf8'));
  } catch (problem) {
    throw new PublishError(`pulled.json isn't valid JSON: ${problem.message}`);
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new PublishError('pulled.json must hold an object: each pulled plugin\'s ID, and the reason Brink shows for it.');
  }
  const problems = [];
  for (const [id, reason] of Object.entries(value)) {
    if (!ids.has(id)) problems.push(`"${id}" isn't a package in plugins/.`);
    if (typeof reason !== 'string' || reason.trim() === '') {
      problems.push(`"${id}" needs a reason: the sentence Brink shows in its tabs.`);
    }
  }
  if (problems.length > 0) throw new PublishError('Nothing was published: pulled.json has problems.', problems);
  return new Map(Object.entries(value).map(([id, reason]) => [id, reason.trim()]));
}

/** The published index.json, `{ index, entries }` (entries by ID), or `{ index: null }` with none. */
async function readPublished(file) {
  const text = await readIfThere(file);
  if (text === null) return { index: null, entries: new Map() };
  let index;
  try {
    index = JSON.parse(text.toString('utf8'));
  } catch (problem) {
    throw new PublishError(`The published index.json isn't valid JSON: ${problem.message}`);
  }
  if (index === null || typeof index !== 'object' || !Array.isArray(index.plugins)) {
    throw new PublishError('The published index.json has no list of plugins.');
  }
  return { index, entries: new Map(index.plugins.map((entry) => [entry.id, entry])) };
}

/** Whether a published zip holds exactly these files; a zip that can't be read doesn't. */
function holdsFiles(zip, files) {
  try {
    return sameFiles(readZip(zip), files);
  } catch {
    return false;
  }
}

/** A line for each plugin that's new, updated, pulled or no longer pulled. */
function describeChanges(before, entries) {
  const changes = [];
  for (const entry of entries) {
    const { id, version, pulled } = entry;
    const old = before.get(id);
    const reasonBefore = old?.pulled?.reason ?? null;
    const reason = pulled?.reason ?? null;
    if (!old) changes.push(`${id} ${version}: new${reason ? `, pulled ("${reason}")` : ''}`);
    else if (old.version !== version) changes.push(`${id}: ${old.version} → ${version}`);
    if (old && reasonBefore !== reason) {
      if (reason === null) changes.push(`${id} ${version}: no longer pulled`);
      else changes.push(`${id} ${version}: pulled ("${reason}")`);
    }
  }
  return changes;
}

// MARK: - Values

/**
 * What the templates get for a plugin: its index entry (the manifest's fields, `url`, `download`,
 * `sha256`, `size`, `pulled`), and `path` (its page, root-relative), `zip` (the file's name) and
 * `sizeText` ("14 KB").
 */
function pageValues(entry) {
  return { ...entry, path: `/plugins/${entry.id}/`, page: `${PAGES}${entry.id}/`, zip: `${entry.id}-${entry.version}.zip`, sizeText: formatSize(entry.size) };
}

/** `date` in ISO 8601, in UTC, to the second: 2026-10-28T09:30:00Z. */
function timestamp(date) {
  return date.toISOString().replace(/\.\d+Z$/, 'Z');
}

/** A timestamp's day, as the site writes dates: 28 October 2026. */
function formatDate(iso) {
  const date = new Date(iso);
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

/** A size as the site writes them, in decimal units: 512 bytes, 14 KB, 1.2 MB. */
function formatSize(bytes) {
  if (bytes < 1000) return `${bytes} bytes`;
  if (bytes < 1000 * 1000) return `${Math.round(bytes / 1000)} KB`;
  return `${(bytes / 1000 / 1000).toFixed(1)} MB`;
}

function sha256(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

/** A file's bytes, or null when it isn't there. */
async function readIfThere(file) {
  try {
    return await readFile(file);
  } catch (problem) {
    if (problem.code === 'ENOENT') return null;
    throw problem;
  }
}

// MARK: - Command line

/**
 * Publishes for the command line's arguments, prints what changed, and returns the exit status.
 * `options` go to `publish`: tests use them for their own keys and folders.
 */
export async function main(args, { log = console.log, ...options } = {}) {
  if (args.length !== 1 || args[0].startsWith('-')) {
    log('Usage: node tools/publish.mjs <brink-www checkout>');
    return 2;
  }
  const www = path.resolve(args[0]);
  let result;
  try {
    result = await publish({ www, ...options });
  } catch (error) {
    if (!(error instanceof PublishError)) throw error;
    log(error.message);
    for (const problem of error.problems) log(`  ${problem}`);
    return 1;
  }

  const { changes, written, warnings } = result;
  for (const warning of warnings) log(`warning: ${warning}`);
  if (written.length === 0) {
    log(`Nothing changed: ${shown(www)} already has every plugin as it is here.`);
    return 0;
  }
  if (changes.length > 0) {
    log('Plugins:');
    for (const change of changes) log(`  ${change}`);
  }
  log(`Wrote, in ${shown(www)}:`);
  for (const file of written) log(`  ${file}`);
  log('Review the changes there, then commit and push brink-www to publish.');
  return 0;
}

/** A folder as the command line shows it: relative to the current one, when that's shorter. */
function shown(folder) {
  const relative = path.relative(process.cwd(), folder) || '.';
  return relative.length < folder.length ? relative : folder;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}

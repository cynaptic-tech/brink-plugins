#!/usr/bin/env node
/**
 * Writes the Mermaid plugin's copy of Mermaid (plugins/tech.cynaptic.mermaid/mermaid/) from
 * Mermaid's npm package, as published: its minified ES module build, every diagram type, without
 * the text (ASCII) output the plugin doesn't use. Mermaid is the one library the repository holds
 * minified, by the owner's exception to CONTRIBUTING.md's rule 6 (rules.mjs,
 * VENDORED_LIBRARIES); nothing in the files is changed.
 *
 * Usage:
 *   node tools/vendor-mermaid.mjs           writes the folder (its README.md is left as it is)
 *   node tools/vendor-mermaid.mjs --check   says whether the folder is what it would write
 *
 * Review runs it with --check: the folder must be Mermaid's own files, unchanged, which is what
 * lets review take them unread. It needs npm and tar, and the network to reach npm's registry,
 * which checks the package against the integrity hash it publishes.
 *
 * What it writes:
 * - `mermaid.esm.min.mjs`, Mermaid's entry, and every file in `chunks/` it loads, leaving out the
 *   text (ASCII) output, which the plugin doesn't use (it draws SVG). The whole of Mermaid is over
 *   Brink's 2 MB limit before 1.0, so the plugin needs Brink 1.0 (`"minimumBrink": "1.0.0"`).
 * - `LICENSE.txt` and `THIRD_PARTY_NOTICES.txt`, Mermaid's license (MIT) and those of the code it
 *   bundles, from the package.
 * - `SHA256SUMS.txt`, every code file's SHA-256, which the validator checks.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { PACKAGE_SIZE_LIMIT, VENDORED_LIBRARIES, VENDORED_SUMS } from './lib/rules.mjs';

const run = promisify(execFile);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LIBRARY = VENDORED_LIBRARIES.find((entry) => entry.library === 'mermaid');

const ENTRY = 'mermaid.esm.min.mjs';
/** Files copied as they are, renamed to a type a package can hold. */
const NOTICES = { LICENSE: 'LICENSE.txt', THIRD_PARTY_NOTICES: 'THIRD_PARTY_NOTICES.txt' };
/** Files in the folder this tool doesn't write. */
const KEPT = new Set(['README.md']);

/**
 * What one of Mermaid's files loads: `{ static, dynamic }`, file names in `chunks/`. Static
 * imports are `from"./chunk-….mjs"` (or `"./chunks/…"` in the entry); dynamic ones are
 * `import(u("chunks/….mjs"))`, through a helper that resolves them against the entry's URL.
 */
export function loads(source) {
  const name = (match) => match[1];
  return {
    static: new Set([...source.matchAll(/(?:from|import)\s*"\.\/(?:chunks\/)?([^"]+\.mjs)"/g)].map(name)),
    dynamic: new Set([
      ...source.matchAll(/import\(\s*\w+\(\s*"chunks\/([^"]+\.mjs)"\s*\)\s*\)/g),
      ...source.matchAll(/import\(\s*"\.\/(?:chunks\/)?([^"]+\.mjs)"\s*\)/g),
    ].map(name)),
  };
}

/** Whether a chunk is left out: Mermaid's text (ASCII) output, which the plugin doesn't use. */
export function isLeftOut(file) {
  return file.includes('ascii');
}

/**
 * The files to copy from a `dist/` folder: the entry and everything it loads, statically or when
 * a diagram is drawn, except what `isLeftOut` takes out.
 */
export async function filesToCopy(dist) {
  const where = (file) => (file === ENTRY ? path.join(dist, file) : path.join(dist, 'chunks', file));
  const seen = new Set();
  const queue = [ENTRY];
  while (queue.length > 0) {
    const file = queue.pop();
    if (seen.has(file) || isLeftOut(file)) continue;
    seen.add(file);
    const found = loads(await readFile(where(file), 'utf8'));
    queue.push(...found.static, ...found.dynamic);
  }
  return [...seen].sort().map((file) => (file === ENTRY ? file : `chunks/${file}`));
}

/** Writes Mermaid's files into `out` from its npm package; returns what it wrote. */
async function build(out) {
  const work = await mkdtemp(path.join(os.tmpdir(), 'brink-vendor-mermaid-'));
  try {
    const spec = `${LIBRARY.library}@${LIBRARY.version}`;
    const { stdout } = await run('npm', ['pack', spec, '--pack-destination', work, '--silent']);
    const tarball = path.join(work, stdout.trim().split('\n').pop());
    await run('tar', ['-xzf', tarball, '-C', work]);
    const pkg = path.join(work, 'package');
    const files = await filesToCopy(path.join(pkg, 'dist'));
    await mkdir(path.join(out, 'chunks'), { recursive: true });
    const sums = [];
    for (const file of files) {
      const data = await readFile(path.join(pkg, 'dist', file));
      await writeFile(path.join(out, file), data);
      sums.push(`${createHash('sha256').update(data).digest('hex')}  ${file}`);
    }
    for (const [from, to] of Object.entries(NOTICES)) await cp(path.join(pkg, from), path.join(out, to));
    await writeFile(path.join(out, VENDORED_SUMS), `${sums.join('\n')}\n`);
    return files;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

/** Every file under `dir`, relative, sorted. */
async function listAll(dir, relative = '') {
  let entries;
  try {
    entries = await readdir(path.join(dir, relative), { withFileTypes: true });
  } catch (problem) {
    if (problem.code === 'ENOENT') return [];
    throw problem;
  }
  const files = [];
  for (const entry of entries) {
    const file = relative ? `${relative}/${entry.name}` : entry.name;
    if (entry.isDirectory()) files.push(...await listAll(dir, file));
    else files.push(file);
  }
  return files.sort();
}

async function main(args) {
  const check = args.includes('--check');
  const folder = path.join(repoRoot, 'plugins', LIBRARY.plugin, LIBRARY.folder);
  const fresh = await mkdtemp(path.join(os.tmpdir(), 'brink-vendor-mermaid-out-'));
  try {
    const files = await build(fresh);
    const written = await listAll(fresh);
    let size = 0;
    for (const file of written) size += (await stat(path.join(fresh, file))).size;

    if (check) {
      const present = (await listAll(folder)).filter((file) => !KEPT.has(file) && file !== '.DS_Store');
      const problems = [];
      for (const file of new Set([...present, ...written])) {
        if (!written.includes(file)) problems.push(`${file}: isn't Mermaid's (the tool doesn't write it)`);
        else if (!present.includes(file)) problems.push(`${file}: is missing`);
        else if (!(await readFile(path.join(folder, file))).equals(await readFile(path.join(fresh, file)))) {
          problems.push(`${file}: differs from Mermaid ${LIBRARY.version}'s`);
        }
      }
      if (problems.length > 0) {
        console.log(`plugins/${LIBRARY.plugin}/${LIBRARY.folder}/ isn't Mermaid ${LIBRARY.version} as published:`);
        for (const problem of problems) console.log(`  ${problem}`);
        return 1;
      }
      console.log(`plugins/${LIBRARY.plugin}/${LIBRARY.folder}/ is Mermaid ${LIBRARY.version} as published ` +
        `(${files.length} code files, ${(size / 1024 / 1024).toFixed(2)} MB).`);
      return 0;
    }

    for (const file of await listAll(folder)) {
      if (!KEPT.has(file)) await rm(path.join(folder, file));
    }
    await rm(path.join(folder, 'chunks'), { recursive: true, force: true });
    await mkdir(folder, { recursive: true });
    await cp(fresh, folder, { recursive: true });
    console.log(`Wrote Mermaid ${LIBRARY.version} to plugins/${LIBRARY.plugin}/${LIBRARY.folder}/: ` +
      `${files.length} code files, ${(size / 1024 / 1024).toFixed(2)} MB of the package's ` +
      `${(PACKAGE_SIZE_LIMIT / 1024 / 1024).toFixed(0)} MB; every diagram type, without the text (ASCII) output.`);
    return 0;
  } finally {
    await rm(fresh, { recursive: true, force: true });
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}

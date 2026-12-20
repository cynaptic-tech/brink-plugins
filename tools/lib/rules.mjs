/**
 * The rules a plugin package lives by, in one place for the validator and the harness server.
 * docs/api.md describes each one for plugin authors; keep the two in step. The harness's stub
 * (harness/brink-stub.js) is a plain browser script and keeps its own copy of the storage and tab
 * state limits.
 */

/** Brink's API versions this repository knows. A manifest's `brinkAPI` must be one of them. */
export const API_VERSIONS = [1];

/** The first Brink with community plugins. A manifest's `minimumBrink` can't be lower. */
export const FIRST_PLUGIN_BRINK = '0.2.0';

/**
 * Bundled plugins' IDs start with this (`tech.cynaptic.brink.folder`), so a community plugin's
 * can't.
 */
export const RESERVED_ID_PREFIX = 'tech.cynaptic.brink.';

/** The manifest's fields: which are required, and what each holds (checked by validate.mjs). */
export const MANIFEST_FIELDS = {
  id: { required: true },
  name: { required: true },
  version: { required: true },
  summary: { required: true },
  author: { required: true },
  symbol: { required: true },
  entry: { required: false, default: 'index.html' },
  brinkAPI: { required: true },
  minimumBrink: { required: true },
  network: { required: true },
  ageRating: { required: true },
};

/** Longest `name` (it's a tab's default title) and `summary` (one sentence in lists). */
export const NAME_LIMIT = 40;
export const SUMMARY_LIMIT = 160;

/**
 * The Content Security Policy Brink sends with every page of a plugin. Scripts and styles come
 * only from the package, `fetch` reaches only the package (`brink.fetch` is for the network),
 * images and media can come from any site over https (never plain http), and there are no
 * frames, plugins or form posts.
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' https: data: blob:",
  "media-src 'self' https: data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "worker-src 'self'",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

/**
 * The file types a package may hold, by extension (lower case), with the Content-Type the
 * harness serves each with.
 */
export const FILE_TYPES = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  json: 'application/json; charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  woff2: 'font/woff2',
  txt: 'text/plain; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
};

/** A package's largest size, all its files together (`test/` isn't part of it): 5 MB. */
export const PACKAGE_SIZE_LIMIT = 5 * 1024 * 1024;

/**
 * The largest package a Brink before 1.0 takes: 2 MB. A larger one needs a `minimumBrink` of at
 * least LARGE_PACKAGE_BRINK, so the index never offers it to a Brink that would refuse it.
 */
export const EARLIER_PACKAGE_SIZE_LIMIT = 2 * 1024 * 1024;

/** The first Brink that takes packages over EARLIER_PACKAGE_SIZE_LIMIT. */
export const LARGE_PACKAGE_BRINK = '1.0.0';

/**
 * Lines longer than this in source files are taken as minified code. Readable source rarely
 * comes near it; long data belongs in a file of its own.
 */
export const LONG_LINE_LIMIT = 500;

/**
 * Libraries a plugin holds as they're published, minified, by the owner's exception to
 * CONTRIBUTING.md's rule 6 (plain, readable source). Each is a folder of one plugin, written by a
 * tool from the library's npm package and listed with its SHA-256 in `<folder>/SHA256SUMS.txt`.
 * The validator doesn't read the code in it (review can't either); it checks every code file
 * against that list, and review checks that the tool, run again, writes the same files.
 */
export const VENDORED_LIBRARIES = [
  {
    plugin: 'tech.cynaptic.mermaid',
    folder: 'mermaid',
    library: 'mermaid',
    version: '13.0.0',
    tool: 'tools/vendor-mermaid.mjs',
  },
];

/** The list of a vendored library's files, with their SHA-256, in its folder. */
export const VENDORED_SUMS = 'SHA256SUMS.txt';

/** The folder of a package's tests, which stays in the repository and isn't shipped. */
export const TEST_FOLDER = 'test';

/** Files the validator and server pass over without complaint (Finder's litter). */
export const IGNORED_FILES = new Set(['.DS_Store']);

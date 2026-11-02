#!/usr/bin/env node
/**
 * The harness server: serves one plugin package the way Brink shows it, for trying the plugin in
 * a browser. No dependencies; it reads the package's files on every request, so saving a file
 * and reloading the plugin shows the change.
 *
 * Usage: node tools/serve.mjs <package folder> [--port <number>]   (8040 by default)
 *
 * Then open http://127.0.0.1:8040/. What it serves:
 * - `/__brink/`: the harness page (harness/index.html), which shows the plugin in a frame with
 *   controls for what Brink would do to it: tab state, theme, events, storage.
 * - `/<path>`: the package's files, with the Content Security Policy Brink sends. Every HTML page
 *   gets harness/brink-stub.js first, a stand-in for the `window.brink` Brink injects at document
 *   start. test/, hidden files and file types a package can't hold aren't served.
 * - `/__brink/fetch`: `brink.fetch`, with Brink's rules (tools/lib/brink-fetch.mjs).
 * - `/__brink/info`: the manifest and what the validator finds wrong, for the harness page.
 *
 * It listens on 127.0.0.1 only and answers only requests addressed to 127.0.0.1 or localhost (so a
 * site made to resolve there can't use it), and `/__brink/fetch` only answers the harness's own pages.
 */
import { readFile, realpath, stat } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkPackage } from './validate.mjs';
import { BrinkFetchError, FETCH_LIMITS, checkFetchRequest, createLimiter, performFetch } from './lib/brink-fetch.mjs';
import { CONTENT_SECURITY_POLICY, FILE_TYPES, IGNORED_FILES, MANIFEST_FIELDS, TEST_FOLDER } from './lib/rules.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const defaultHarnessDir = path.join(repoRoot, 'harness');
export const DEFAULT_PORT = 8040;
/** Where the harness's own files are served: a path no package file can have. */
const HARNESS_PATH = '/__brink/';
const STUB_PATH = `${HARNESS_PATH}brink-stub.js`;
/** The largest request the fetch endpoint reads: a POST body at the limit, as JSON, with room to spare. */
const MAX_ENDPOINT_BODY = FETCH_LIMITS.maxRequestBytes * 2 + 64 * 1024;

/**
 * An HTTP server for the package in `packageDir` (not yet listening). `log` gets a line for each
 * `brink.fetch`; `fetchOptions` go to `checkFetchRequest` and `performFetch` (tests use them to
 * allow a local http server).
 */
export function createHarnessServer({ packageDir, harnessDir = defaultHarnessDir, log = () => {}, fetchOptions = {} }) {
  const limiter = createLimiter(FETCH_LIMITS.maxConcurrent);

  return http.createServer(async (req, res) => {
    try {
      // Only requests addressed to this machine by name: a site whose name is made to point at
      // 127.0.0.1 (DNS rebinding) sends its own name as Host, so it can't use the harness or
      // read the package through the browser.
      const port = req.socket.localPort;
      if (req.headers.host !== `127.0.0.1:${port}` && req.headers.host !== `localhost:${port}`) {
        return send(res, 403, 'text/plain; charset=utf-8', `Open the harness at http://127.0.0.1:${port}/.\n`);
      }
      const url = new URL(req.url, 'http://harness');
      if (url.pathname === '/') return redirect(res, HARNESS_PATH);
      if (url.pathname === `${HARNESS_PATH}fetch`) return await serveFetch(req, res);
      if (url.pathname === `${HARNESS_PATH}info`) return await serveInfo(req, res);
      if (url.pathname.startsWith(HARNESS_PATH)) return await serveHarnessFile(req, res, url.pathname.slice(HARNESS_PATH.length));
      return await servePackageFile(req, res, url.pathname);
    } catch (error) {
      if (!res.headersSent) send(res, 500, 'text/plain; charset=utf-8', `The harness server failed: ${error.message}\n`);
      else res.destroy();
    }
  });

  /** The manifest as it is now (so edits show on reload), or null with the reason. */
  async function readManifest() {
    try {
      return { manifest: JSON.parse(await readFile(path.join(packageDir, 'manifest.json'), 'utf8')) };
    } catch (error) {
      return { manifest: null, problem: error.code === 'ENOENT' ? 'manifest.json is missing.' : `manifest.json: ${error.message}` };
    }
  }

  async function serveInfo(req, res) {
    if (!isReading(req)) return send(res, 405, 'text/plain; charset=utf-8', 'Use GET.\n');
    const { manifest } = await readManifest();
    const { errors, warnings } = await checkPackage(packageDir);
    sendJSON(res, 200, {
      manifest,
      entry: manifest?.entry ?? MANIFEST_FIELDS.entry.default,
      errors,
      warnings,
      contentSecurityPolicy: CONTENT_SECURITY_POLICY,
      limits: FETCH_LIMITS,
    });
  }

  async function serveHarnessFile(req, res, name) {
    if (!isReading(req)) return send(res, 405, 'text/plain; charset=utf-8', 'Use GET.\n');
    const file = name === '' ? 'index.html' : name;
    // Only files directly in harness/, by plain names.
    if (!/^[\w.-]+$/.test(file) || file.startsWith('.')) return notFound(res);
    const type = FILE_TYPES[path.extname(file).slice(1).toLowerCase()];
    if (!type) return notFound(res);
    let body;
    try {
      body = await readFile(path.join(harnessDir, file));
    } catch {
      return notFound(res);
    }
    send(res, 200, type, req.method === 'HEAD' ? null : body, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  }

  async function servePackageFile(req, res, pathname) {
    if (!isReading(req)) return send(res, 405, 'text/plain; charset=utf-8', 'Use GET.\n');
    let relative;
    try {
      relative = decodeURIComponent(pathname).slice(1);
    } catch {
      return notFound(res);
    }
    const parts = relative.split('/');
    // What Brink's scheme handler wouldn't serve: paths out of the package, hidden files, test/,
    // and file types a package can't hold.
    if (relative === '' || relative.includes('\0') || relative.includes('\\') ||
        parts.some((part) => part === '' || part === '.' || part === '..' || part.startsWith('.') || IGNORED_FILES.has(part)) ||
        parts[0] === TEST_FOLDER) {
      return notFound(res);
    }
    const type = FILE_TYPES[path.extname(relative).slice(1).toLowerCase()];
    if (!type) return notFound(res);

    const root = await realpath(packageDir);
    let file;
    try {
      file = await realpath(path.join(root, ...parts));
      if (!file.startsWith(root + path.sep) || !(await stat(file)).isFile()) return notFound(res);
    } catch {
      return notFound(res);
    }

    let body = await readFile(file);
    if (path.extname(file).toLowerCase() === '.html') {
      const { manifest } = await readManifest();
      body = Buffer.from(injectStub(body.toString('utf8'), { id: manifest?.id ?? 'unknown', version: manifest?.version ?? '0.0.0' }));
    }
    send(res, 200, type, req.method === 'HEAD' ? null : body, {
      'Content-Security-Policy': CONTENT_SECURITY_POLICY,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
  }

  /** `brink.fetch`: the stub posts `{ url, options }`; the answer is `{ ok, response }` or `{ ok: false, error }`. */
  async function serveFetch(req, res) {
    if (req.method !== 'POST') return send(res, 405, 'text/plain; charset=utf-8', 'Use POST.\n');
    // Only the harness's own pages may use it, so another site open in the browser can't.
    const origin = req.headers.origin;
    const site = req.headers['sec-fetch-site'];
    if (origin !== `http://${req.headers.host}` || (site !== undefined && site !== 'same-origin')) {
      return send(res, 403, 'text/plain; charset=utf-8', 'Only the harness may use this.\n');
    }
    if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) {
      return send(res, 415, 'text/plain; charset=utf-8', 'Send JSON.\n');
    }

    let call;
    try {
      call = JSON.parse(await readBody(req, MAX_ENDPOINT_BODY));
    } catch (error) {
      return sendJSON(res, 200, { ok: false, error: { code: 'invalid', message: error.message } });
    }
    const { manifest, problem } = await readManifest();
    const started = Date.now();
    let method = 'GET';
    try {
      if (!manifest) throw new BrinkFetchError('not-allowed', problem);
      // The plugin's identity and permission come from the package, never from the message.
      const request = checkFetchRequest(call?.url, call?.options, {
        network: manifest.network,
        isRefusedAddress: fetchOptions.isRefusedAddress,
        allowsHTTP: fetchOptions.allowsHTTP,
      });
      method = request.method;
      const response = await limiter.run(() => performFetch(request, { pluginId: manifest.id, ...fetchOptions }));
      log(`fetch ${method} ${call.url} → ${response.status} (${Date.now() - started} ms)`);
      sendJSON(res, 200, { ok: true, response });
    } catch (error) {
      if (!(error instanceof BrinkFetchError)) throw error;
      log(`fetch ${method} ${call?.url} failed: ${error.message}`);
      sendJSON(res, 200, { ok: false, error: { code: error.code, message: error.message } });
    }
  }
}

/**
 * `html` with the stub's script tag first in its head (or as early as the document allows), so
 * `window.brink` exists before the page's own scripts run.
 */
export function injectStub(html, { id, version }) {
  const tag = `<script src="${STUB_PATH}" data-plugin-id="${escapeAttribute(id)}" ` +
    `data-plugin-version="${escapeAttribute(version)}"></script>`;
  for (const pattern of [/<head\b[^>]*>/i, /<html\b[^>]*>/i, /<!doctype[^>]*>/i]) {
    const match = pattern.exec(html);
    if (match) {
      const at = match.index + match[0].length;
      return html.slice(0, at) + tag + html.slice(at);
    }
  }
  return tag + html;
}

function escapeAttribute(value) {
  return String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

function isReading(req) {
  return req.method === 'GET' || req.method === 'HEAD';
}

function send(res, status, type, body, headers = {}) {
  res.writeHead(status, { 'Content-Type': type, ...headers });
  res.end(body ?? undefined);
}

function sendJSON(res, status, value) {
  send(res, status, 'application/json; charset=utf-8', JSON.stringify(value), { 'Cache-Control': 'no-store' });
}

function redirect(res, location) {
  res.writeHead(302, { Location: location });
  res.end();
}

function notFound(res) {
  send(res, 404, 'text/plain; charset=utf-8', 'Not found.\n', { 'Cache-Control': 'no-store' });
}

/** A request's body as text, refusing more than `limit` bytes. */
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('The request is too large.'));
        req.destroy();
      } else {
        chunks.push(chunk);
      }
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

// MARK: - Command line

async function main(args) {
  let port = DEFAULT_PORT;
  const folders = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--port') {
      port = Number(args[++i]);
      if (!Number.isInteger(port) || port < 0 || port > 65535) return usage('--port takes a port number.');
    } else if (args[i].startsWith('--')) {
      return usage(`Unknown option ${args[i]}.`);
    } else {
      folders.push(args[i]);
    }
  }
  if (folders.length !== 1) return usage('Name one package folder.');

  const packageDir = path.resolve(folders[0]);
  try {
    if (!(await stat(packageDir)).isDirectory()) return usage(`${folders[0]} isn't a folder.`);
  } catch {
    return usage(`There's no folder ${folders[0]}.`);
  }

  const { manifest, errors, warnings } = await checkPackage(packageDir);
  if (!manifest) {
    console.error(`${folders[0]} has no readable manifest.json; the harness needs one.`);
    return 1;
  }
  for (const item of errors) console.log(`problem: ${item.file}${item.line ? `:${item.line}` : ''}: ${item.message}`);
  for (const item of warnings) console.log(`warning: ${item.file}${item.line ? `:${item.line}` : ''}: ${item.message}`);

  const server = createHarnessServer({ packageDir, log: (line) => console.log(line) });
  server.on('error', (error) => {
    console.error(error.code === 'EADDRINUSE' ? `Port ${port} is in use. Pick another with --port.` : error.message);
    process.exit(1);
  });
  server.listen(port, '127.0.0.1', () => {
    const address = server.address();
    console.log(`Serving ${manifest.name ?? manifest.id} (${manifest.id} ${manifest.version}) from ${packageDir}`);
    console.log(`Open http://127.0.0.1:${address.port}/ to try it. Press Ctrl-C to stop.`);
  });
  return 0;
}

function usage(problem) {
  console.error(`${problem}\nUsage: node tools/serve.mjs <package folder> [--port <number>]`);
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const status = await main(process.argv.slice(2));
  if (status !== 0) process.exitCode = status;
}

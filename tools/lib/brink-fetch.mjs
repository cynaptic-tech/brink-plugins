/**
 * `brink.fetch`'s rules and the request itself, for the harness server (tools/serve.mjs). Brink
 * makes these requests natively; this does the same in Node, so a plugin meets the same limits
 * in the harness as in Brink (docs/api.md › "brink.fetch").
 *
 * - GET, HEAD and POST; https only, as Brink fetches nothing over plain http (an http URL, or a
 *   redirect to one, is refused); at most 10 redirects, each checked like the first.
 * - Only the request headers `Accept`, `If-None-Match`, `If-Modified-Since` and `Content-Type`;
 *   the User-Agent is `Brink/<version> (<plugin id>)`.
 * - No cookies, credentials or cache: every request stands alone.
 * - Responses up to 5 MB, 30 seconds for the whole request, at most 4 requests at once (the
 *   server queues the rest).
 * - No local network: loopback, private, link-local and other non-public addresses are refused,
 *   by name (`localhost`, `.local`) and by the addresses a name resolves to.
 */
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import zlib from 'node:zlib';

export const FETCH_LIMITS = {
  /** The largest response body, after decompression. */
  maxResponseBytes: 5 * 1024 * 1024,
  /** The largest request body (a POST's). */
  maxRequestBytes: 1024 * 1024,
  /** How long the whole request may take, redirects included. */
  timeoutMs: 30_000,
  maxRedirects: 10,
  /** How many requests a plugin may have running at once; the rest wait. */
  maxConcurrent: 4,
};

export const FETCH_METHODS = ['GET', 'HEAD', 'POST'];

/** The request headers a plugin may set, in lower case. */
export const FETCH_REQUEST_HEADERS = ['accept', 'if-none-match', 'if-modified-since', 'content-type'];

const FETCH_OPTIONS = ['method', 'headers', 'body', 'responseType'];
const RESPONSE_TYPES = ['text', 'base64'];

/**
 * Why `brink.fetch` failed. `code` is one of:
 * - `invalid`: the call's arguments are wrong;
 * - `not-allowed`: the rules refuse it (no `network: true`, a local address, http or another scheme);
 * - `timeout`: it took longer than 30 seconds;
 * - `too-large`: the response is over 5 MB;
 * - `network`: the request failed (no connection, a name that doesn't resolve, TLS).
 */
export class BrinkFetchError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'BrinkFetchError';
    this.code = code;
  }
}

// MARK: - Addresses

/** Every address range `brink.fetch` refuses: everything that isn't the public internet. */
const localRanges = new net.BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8], // "this network"
  ['10.0.0.0', 8], // private
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local
  ['172.16.0.0', 12], // private
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.168.0.0', 16], // private
  ['198.18.0.0', 15], // benchmarking
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved, and broadcast
]) {
  localRanges.addSubnet(address, prefix, 'ipv4');
}
for (const [address, prefix] of [
  ['::', 128], // unspecified
  ['::1', 128], // loopback
  ['fc00::', 7], // unique local
  ['fe80::', 10], // link-local
  ['fec0::', 10], // site-local (deprecated)
  ['ff00::', 8], // multicast
]) {
  localRanges.addSubnet(address, prefix, 'ipv6');
}

/**
 * Whether `brink.fetch` refuses an IP address because it's on the local network (or isn't a
 * public address at all). IPv4 addresses written as IPv6 (`::ffff:127.0.0.1`) count as IPv4.
 */
export function isLocalAddress(address) {
  const family = net.isIP(address);
  if (family === 4) return localRanges.check(address, 'ipv4');
  if (family === 6) return localRanges.check(address, 'ipv6');
  return true; // Not an address: refuse rather than guess.
}

/**
 * Whether `brink.fetch` refuses a host name without looking it up: `localhost` and `.local`
 * names (Bonjour's, which would make macOS ask for Local Network access).
 */
export function isLocalHostname(hostname) {
  const name = hostname.toLowerCase().replace(/\.$/, '');
  return name === '' || name === 'localhost' || name.endsWith('.localhost') || name === 'local' || name.endsWith('.local');
}

/**
 * Checks a URL a request is about to go to (the first, or one a redirect leads to). Throws a
 * `BrinkFetchError` if the rules refuse it. `allowsHTTP` lets http through, for tests' local
 * servers only: Brink never does.
 */
export function checkDestination(url, { isRefusedAddress = isLocalAddress, allowsHTTP = false } = {}) {
  if (url.protocol !== 'https:' && !(allowsHTTP && url.protocol === 'http:')) {
    throw new BrinkFetchError('not-allowed', `brink.fetch only goes to https URLs, not ${url.protocol}`);
  }
  if (url.username !== '' || url.password !== '') {
    throw new BrinkFetchError('not-allowed', 'brink.fetch doesn\'t take URLs with a user name or password.');
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host)) {
    if (isRefusedAddress(host)) throw localNetworkError(host);
  } else if (isLocalHostname(host)) {
    throw localNetworkError(host);
  }
}

function localNetworkError(host, address) {
  const where = address ? `${host} (${address})` : host;
  return new BrinkFetchError('not-allowed', `brink.fetch doesn't reach the local network, and ${where} is on it.`);
}

/**
 * A `lookup` for Node's http and https that refuses names resolving to a local address. The
 * connection then goes to an address that was checked, so a name can't be checked as public
 * and then connect somewhere local.
 */
function guardedLookup(isRefusedAddress) {
  return (hostname, options, callback) => {
    dns.lookup(hostname, { ...options, all: true }, (error, addresses) => {
      if (error) return callback(error);
      const local = addresses.find((entry) => isRefusedAddress(entry.address));
      if (local) return callback(localNetworkError(hostname, local.address));
      if (addresses.length === 0) return callback(new BrinkFetchError('network', `${hostname} has no address.`));
      if (options.all) callback(null, addresses);
      else callback(null, addresses[0].address, addresses[0].family);
    });
  };
}

// MARK: - Requests

/**
 * Checks a plugin's `brink.fetch(url, options)` call and returns the request to make:
 * `{ url, method, headers, body, responseType }`. Throws a `BrinkFetchError` when the call is
 * wrong or not allowed. `network` is the manifest's flag; `isRefusedAddress` and `allowsHTTP`
 * replace the defaults (tests use them, to reach a local http server).
 */
export function checkFetchRequest(url, options, { network, isRefusedAddress, allowsHTTP } = {}) {
  if (network !== true) {
    throw new BrinkFetchError('not-allowed', 'brink.fetch needs "network": true in the plugin\'s manifest.json.');
  }
  if (typeof url !== 'string') throw new BrinkFetchError('invalid', 'brink.fetch\'s URL must be a string.');
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new BrinkFetchError('invalid', `brink.fetch needs a full URL, like "https://example.com/feed.xml", not "${url}".`);
  }
  checkDestination(parsed, { isRefusedAddress, allowsHTTP });

  const given = options ?? {};
  if (typeof given !== 'object' || Array.isArray(given)) {
    throw new BrinkFetchError('invalid', 'brink.fetch\'s options must be an object.');
  }
  for (const key of Object.keys(given)) {
    if (!FETCH_OPTIONS.includes(key)) {
      throw new BrinkFetchError('invalid', `brink.fetch has no option "${key}" (it takes ${FETCH_OPTIONS.join(', ')}).`);
    }
  }

  const method = (given.method ?? 'GET');
  if (typeof method !== 'string' || !FETCH_METHODS.includes(method.toUpperCase())) {
    throw new BrinkFetchError('invalid', `brink.fetch's method must be ${FETCH_METHODS.join(', ')}, not ${JSON.stringify(method)}.`);
  }

  const headers = {};
  if (given.headers !== undefined && given.headers !== null) {
    if (typeof given.headers !== 'object' || Array.isArray(given.headers)) {
      throw new BrinkFetchError('invalid', 'brink.fetch\'s headers must be an object of names and values.');
    }
    for (const [name, value] of Object.entries(given.headers)) {
      const lower = name.toLowerCase();
      if (!FETCH_REQUEST_HEADERS.includes(lower)) {
        throw new BrinkFetchError('not-allowed', `brink.fetch can't set the header "${name}"; it can set Accept, If-None-Match, ` +
          'If-Modified-Since and Content-Type.');
      }
      if (typeof value !== 'string' || /[\r\n\0]/.test(value)) {
        throw new BrinkFetchError('invalid', `The header "${name}" must be a string on one line.`);
      }
      headers[lower] = value;
    }
  }

  let body = null;
  if (given.body !== undefined && given.body !== null) {
    if (method.toUpperCase() !== 'POST') throw new BrinkFetchError('invalid', 'Only a POST request has a body.');
    if (typeof given.body !== 'string') {
      throw new BrinkFetchError('invalid', 'brink.fetch\'s body must be a string (use JSON.stringify for JSON).');
    }
    body = Buffer.from(given.body, 'utf8');
    if (body.length > FETCH_LIMITS.maxRequestBytes) {
      throw new BrinkFetchError('invalid', `brink.fetch's body can be at most ${FETCH_LIMITS.maxRequestBytes / 1024 / 1024} MB.`);
    }
  }

  const responseType = given.responseType ?? 'text';
  if (!RESPONSE_TYPES.includes(responseType)) {
    throw new BrinkFetchError('invalid', `brink.fetch's responseType must be "text" or "base64", not ${JSON.stringify(responseType)}.`);
  }

  return { url: parsed, method: method.toUpperCase(), headers, body, responseType };
}

/**
 * Makes a request `checkFetchRequest` returned, following redirects, and resolves to what
 * `brink.fetch` gives the plugin: `{ status, url, headers, body, redirects }`. `headers` has
 * lower-case names; `body` is text, decoded with the response's charset (UTF-8 when it names
 * none), or base64 when `responseType` is "base64"; `redirects` lists each redirect followed,
 * `{ status, url }`, `url` being where it led.
 *
 * `options`: `pluginId` and `brinkVersion` for the User-Agent; `limits`, `isRefusedAddress` and
 * `allowsHTTP` replace the defaults (tests use them).
 */
export async function performFetch(request, options = {}) {
  const limits = { ...FETCH_LIMITS, ...options.limits };
  const isRefusedAddress = options.isRefusedAddress ?? isLocalAddress;
  const allowsHTTP = options.allowsHTTP ?? false;
  const userAgent = `Brink/${options.brinkVersion ?? 'harness'} (${options.pluginId ?? 'unknown'})`;
  const deadline = Date.now() + limits.timeoutMs;
  const redirects = [];

  let { url, method, body } = request;
  const headers = { ...request.headers };
  for (;;) {
    const response = await requestOnce({ url, method, headers, body, userAgent, deadline, limits, isRefusedAddress });
    const location = response.headers.location;
    if ([301, 302, 303, 307, 308].includes(response.status) && location) {
      if (redirects.length >= limits.maxRedirects) {
        throw new BrinkFetchError('network', `${request.url.href} redirected more than ${limits.maxRedirects} times.`);
      }
      let next;
      try {
        next = new URL(location, url);
      } catch {
        throw new BrinkFetchError('network', `${url.href} redirected to "${location}", which isn't a URL.`);
      }
      if (next.protocol === 'http:' && !allowsHTTP) {
        throw new BrinkFetchError('not-allowed', `${url.href} redirected to ${next.href}, and brink.fetch only goes to https URLs.`);
      }
      checkDestination(next, { isRefusedAddress, allowsHTTP });
      redirects.push({ status: response.status, url: next.href });
      // As browsers and URLSession do: 303, and 301 or 302 after a POST, continue with a GET.
      if ((response.status === 303 && method !== 'HEAD') || ((response.status === 301 || response.status === 302) && method === 'POST')) {
        method = 'GET';
        body = null;
        delete headers['content-type'];
      }
      url = next;
      continue;
    }
    return {
      status: response.status,
      url: url.href,
      headers: response.headers,
      body: request.responseType === 'base64'
        ? response.body.toString('base64')
        : decodeText(response.body, response.headers['content-type']),
      redirects,
    };
  }
}

/** One request, without following redirects: `{ status, headers, body }` (a redirect's body is skipped). */
function requestOnce({ url, method, headers, body, userAgent, deadline, limits, isRefusedAddress }) {
  return new Promise((resolve, reject) => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) return reject(timeoutError(limits));

    const client = url.protocol === 'https:' ? https : http;
    const outgoing = {
      ...headers,
      'user-agent': userAgent,
      'accept-encoding': 'gzip, deflate, br',
      ...(body ? { 'content-length': String(body.length) } : {}),
    };
    let settled = false;
    let timer;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve(value);
    };

    const req = client.request(url, {
      method,
      headers: outgoing,
      agent: false, // A connection of its own: nothing shared between requests.
      lookup: guardedLookup(isRefusedAddress),
    });
    timer = setTimeout(() => {
      finish(timeoutError(limits));
      req.destroy();
    }, remaining);

    req.on('error', (error) => finish(asFetchError(error, url)));
    req.on('response', (res) => {
      const status = res.statusCode;
      const responseHeaders = {};
      for (const [name, value] of Object.entries(res.headers)) {
        responseHeaders[name] = Array.isArray(value) ? value.join(', ') : value;
      }
      if ([301, 302, 303, 307, 308].includes(status) && responseHeaders.location) {
        res.resume();
        return finish(null, { status, headers: responseHeaders, body: Buffer.alloc(0) });
      }
      const declared = Number(responseHeaders['content-length']);
      const encoding = (responseHeaders['content-encoding'] ?? '').trim().toLowerCase();
      if (!encoding && declared > limits.maxResponseBytes) {
        finish(tooLargeError(limits));
        return req.destroy();
      }

      const chunks = [];
      let size = 0;
      const collect = (chunk) => {
        size += chunk.length;
        if (size > limits.maxResponseBytes) {
          finish(tooLargeError(limits));
          req.destroy();
        } else {
          chunks.push(chunk);
        }
      };
      const done = () => finish(null, { status, headers: responseHeaders, body: Buffer.concat(chunks) });
      if (method === 'HEAD' || status === 204 || status === 304) {
        // No body, whatever the headers say.
        res.resume();
        res.on('end', done);
      } else {
        // The decompressor starts with the first byte, as an empty body isn't valid gzip.
        // Undefined until then; null when the body isn't encoded.
        let decompressor;
        res.on('data', (chunk) => {
          if (decompressor === undefined) {
            decompressor = makeDecompressor(encoding);
            decompressor?.on('data', collect);
            decompressor?.on('end', done);
            decompressor?.on('error', (error) => {
              finish(new BrinkFetchError('network', `The response from ${url.host} couldn't be decompressed: ${error.message}`));
              req.destroy();
            });
          }
          if (decompressor) decompressor.write(chunk);
          else collect(chunk);
        });
        res.on('end', () => {
          if (decompressor) decompressor.end();
          else done();
        });
      }
      res.on('close', () => {
        if (!res.complete) finish(new BrinkFetchError('network', `${url.host} closed the connection early.`));
      });
    });
    req.end(body ?? undefined);
  });
}

/** A stream that undoes a Content-Encoding, or null for none (or one it doesn't know: the body is kept as sent). */
function makeDecompressor(encoding) {
  if (encoding === 'gzip' || encoding === 'x-gzip') return zlib.createGunzip();
  if (encoding === 'deflate') return zlib.createInflate();
  if (encoding === 'br') return zlib.createBrotliDecompress();
  return null;
}

function timeoutError(limits) {
  return new BrinkFetchError('timeout', `The request took longer than ${Math.round(limits.timeoutMs / 1000)} seconds.`);
}

function tooLargeError(limits) {
  return new BrinkFetchError('too-large', `The response is larger than ${limits.maxResponseBytes / 1024 / 1024} MB.`);
}

/** A Node error as a `BrinkFetchError`, in words a plugin author can act on. */
function asFetchError(error, url) {
  if (error instanceof BrinkFetchError) return error;
  const messages = {
    ENOTFOUND: `${url.hostname} wasn't found.`,
    EAI_AGAIN: `${url.hostname} couldn't be looked up.`,
    ECONNREFUSED: `${url.host} refused the connection.`,
    ECONNRESET: `${url.host} reset the connection.`,
    ETIMEDOUT: `${url.host} didn't answer.`,
    EHOSTUNREACH: `${url.host} can't be reached.`,
    ENETUNREACH: `${url.host} can't be reached.`,
  };
  return new BrinkFetchError('network', messages[error.code] ?? `The request to ${url.host} failed: ${error.message}`);
}

/** A body as text, in the charset its Content-Type names (UTF-8 if none, or one Node doesn't know). */
export function decodeText(buffer, contentType = '') {
  const charset = /;\s*charset\s*=\s*"?([^";\s]+)/i.exec(contentType)?.[1];
  let decoder;
  try {
    decoder = new TextDecoder(charset ?? 'utf-8');
  } catch {
    decoder = new TextDecoder('utf-8');
  }
  return decoder.decode(buffer);
}

// MARK: - Queueing

/**
 * Runs at most `limit` tasks at once; the rest wait their turn. `run(task)` resolves or rejects
 * as `task()` does.
 */
export function createLimiter(limit) {
  let running = 0;
  const waiting = [];
  const next = () => {
    if (running >= limit || waiting.length === 0) return;
    running++;
    const { task, resolve, reject } = waiting.shift();
    const settle = (finish) => (outcome) => {
      running--;
      finish(outcome);
      next();
    };
    Promise.resolve().then(task).then(settle(resolve), settle(reject));
  };
  return {
    run(task) {
      return new Promise((resolve, reject) => {
        waiting.push({ task, resolve, reject });
        next();
      });
    },
    get running() {
      return running;
    },
  };
}

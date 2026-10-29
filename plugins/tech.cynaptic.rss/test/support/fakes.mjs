/**
 * Stand-ins for Brink's API in the tests: a storage area kept in memory, and a `brink.fetch`
 * answering from a table. Not a module under test: node --test runs it too, finding nothing to run.
 */
import { readFileSync } from 'node:fs';

/** Reads a fixture from test/fixtures/ as text. */
export function fixture(name) {
  return readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8');
}

/** Text as `brink.fetch` gives a body with `responseType: "base64"`. */
export function base64(text, encoding = 'utf8') {
  return Buffer.from(text, encoding).toString('base64');
}

/**
 * A storage area in memory, with `get`, `set`, `remove` and `keys` as `brink.storage.synced` has
 * them. Values are copied through JSON, as Brink stores them. `writes` counts the writes.
 */
export function memoryArea() {
  const map = new Map();
  const area = {
    writes: 0,
    map,
    async get(key) {
      return map.has(key) ? JSON.parse(map.get(key)) : null;
    },
    async set(key, value) {
      area.writes++;
      map.set(key, JSON.stringify(value));
    },
    async remove(key) {
      area.writes++;
      map.delete(key);
    },
    async keys(prefix = '') {
      return [...map.keys()].filter((key) => key.startsWith(prefix)).sort();
    },
  };
  return area;
}

/**
 * A `brink.fetch` answering from `routes`: a Map (or object) of URL to a response, or to a
 * function of the request's options returning one. A response is `{ status, body, headers,
 * redirects, url }`, `body` as text (it's given in base64, as asked); an `Error` with a `code`
 * rejects. An http URL rejects with `not-allowed`, as Brink refuses it, and unknown URLs with
 * `network`. `requests` lists what was asked for.
 */
export function fakeFetch(routes) {
  const table = routes instanceof Map ? routes : new Map(Object.entries(routes));
  const requests = [];
  const fetch = async (url, options = {}) => {
    requests.push({ url, options });
    if (/^http:/i.test(url)) throw Object.assign(new Error('brink.fetch only goes to https URLs, not http:'), { code: 'not-allowed' });
    let answer = table.get(url);
    if (typeof answer === 'function') answer = answer(options);
    if (answer instanceof Error) throw answer;
    if (!answer) throw Object.assign(new Error(`no route for ${url}`), { code: 'network' });
    return {
      status: answer.status ?? 200,
      url: answer.url ?? url,
      headers: answer.headers ?? {},
      body: options.responseType === 'base64' ? base64(answer.body ?? '') : answer.body ?? '',
      redirects: answer.redirects ?? [],
    };
  };
  fetch.requests = requests;
  return fetch;
}

/** A clock for tests: `now()` gives the time, `advance(ms)` moves it. */
export function fakeClock(start) {
  let time = start;
  return {
    now: () => time,
    advance(ms) {
      time += ms;
    },
  };
}

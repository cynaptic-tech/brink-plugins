/**
 * Jokes' request and reading of what comes back, from JokeAPI (https://jokeapi.dev). Nothing
 * here touches the page or the network: main.js fetches with `brink.fetch`, and the tests run
 * these functions in Node.
 *
 * Brink's plugins are 4+, so the request asks only for JokeAPI's safe jokes ("safe-mode", which
 * leaves out its Dark category) with every flag blacklisted as well, and `readJoke` refuses any
 * joke that comes back flagged or not marked safe all the same.
 *
 * Tested in test/joke.test.mjs.
 */

/** Every flag JokeAPI has. */
export const FLAGS = ['nsfw', 'religious', 'political', 'racist', 'sexist', 'explicit'];

export const JOKE_URL = `https://v2.jokeapi.dev/joke/Any?lang=en&safe-mode&blacklistFlags=${FLAGS.join(',')}`;

/** How many jokes back to remember, so the same one doesn't come round again soon. */
export const RECENT_LIMIT = 100;

/** Why a response isn’t a joke to show: its message is for the tab, `retry` whether another try may do. */
export class JokeError extends Error {
  constructor(message, { retry = false } = {}) {
    super(message);
    this.name = 'JokeError';
    this.retry = retry;
  }
}

const isText = (value) => typeof value === 'string' && value.trim() !== '';

/**
 * A joke from JokeAPI's response: `{ id, category, setup, delivery }` for one in two parts, or
 * `{ id, category, setup, delivery: null }` for one in a single line. Throws a JokeError for an
 * error, a busy server, or a joke that isn't safe.
 */
export function readJoke({ status, body }) {
  if (status === 429) throw new JokeError('JokeAPI has had too many requests from this Mac. Try again in a minute.');
  let data;
  try {
    data = JSON.parse(body);
  } catch {
    throw new JokeError(`JokeAPI didn’t send a joke (HTTP ${status}).`, { retry: status >= 500 });
  }
  if (data === null || typeof data !== 'object') throw new JokeError('JokeAPI didn’t send a joke.');
  if (data.error === true || status !== 200) {
    const why = isText(data.message) ? data.message : `HTTP ${status}`;
    throw new JokeError(`JokeAPI had a problem: ${why}.`, { retry: status >= 500 });
  }
  if (!isSafe(data)) throw new JokeError('That joke wasn’t one for everyone.', { retry: true });
  const id = Number.isInteger(data.id) ? data.id : null;
  const category = isText(data.category) ? data.category : 'Joke';
  if (data.type === 'twopart' && isText(data.setup) && isText(data.delivery)) {
    return { id, category, setup: data.setup.trim(), delivery: data.delivery.trim() };
  }
  if (data.type === 'single' && isText(data.joke)) {
    return { id, category, setup: data.joke.trim(), delivery: null };
  }
  throw new JokeError('JokeAPI sent a joke this version can’t read.', { retry: true });
}

/** Whether JokeAPI marks a joke safe, with none of its flags set and not from its Dark category. */
export function isSafe(data) {
  if (data.safe !== true || data.category === 'Dark') return false;
  const flags = data.flags;
  if (flags === null || typeof flags !== 'object') return false;
  return FLAGS.every((flag) => flags[flag] === false);
}

/** The recent jokes' IDs with `id` added, newest last, at most `RECENT_LIMIT`. */
export function remember(recent, id) {
  const list = Array.isArray(recent) ? recent.filter(Number.isInteger) : [];
  if (!Number.isInteger(id)) return list;
  return [...list.filter((other) => other !== id), id].slice(-RECENT_LIMIT);
}

/** A joke as it was kept, or null if it isn't one (for the last joke kept in storage). */
export function keptJoke(value) {
  if (value === null || typeof value !== 'object') return null;
  const { id, category, setup, delivery } = value;
  if (!isText(setup) || !isText(category) || !(delivery === null || isText(delivery))) return null;
  return { id: Number.isInteger(id) ? id : null, category, setup, delivery };
}

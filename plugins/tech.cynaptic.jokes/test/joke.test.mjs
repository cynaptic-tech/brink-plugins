import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { FLAGS, JOKE_URL, JokeError, RECENT_LIMIT, isSafe, keptJoke, readJoke, remember } from '../joke.js';

const flags = Object.fromEntries(FLAGS.map((flag) => [flag, false]));

const twoPart = {
  error: false,
  category: 'Programming',
  type: 'twopart',
  setup: 'Why do programmers prefer dark mode?',
  delivery: 'Because light attracts bugs.',
  flags,
  safe: true,
  id: 7,
  lang: 'en',
};

const response = (data, status = 200) => ({ status, body: JSON.stringify(data) });

describe('the request', () => {
  it('asks for safe English jokes over https, with every flag blacklisted', () => {
    const url = new URL(JOKE_URL);
    assert.equal(url.protocol, 'https:');
    assert.equal(url.hostname, 'v2.jokeapi.dev');
    assert.ok(url.searchParams.has('safe-mode'));
    assert.equal(url.searchParams.get('lang'), 'en');
    assert.deepEqual(url.searchParams.get('blacklistFlags').split(',').sort(), [...FLAGS].sort());
  });
});

describe('reading a joke', () => {
  it('reads one in two parts', () => {
    assert.deepEqual(readJoke(response(twoPart)), {
      id: 7, category: 'Programming', setup: twoPart.setup, delivery: twoPart.delivery,
    });
  });

  it('reads one in a single line', () => {
    const single = { ...twoPart, type: 'single', joke: '  A joke.  ', setup: undefined, delivery: undefined };
    assert.deepEqual(readJoke(response(single)), { id: 7, category: 'Programming', setup: 'A joke.', delivery: null });
  });

  it('refuses a flagged joke, one not marked safe, and a dark one', () => {
    for (const flag of FLAGS) {
      assert.throws(() => readJoke(response({ ...twoPart, flags: { ...flags, [flag]: true } })), JokeError);
    }
    assert.throws(() => readJoke(response({ ...twoPart, safe: false })), JokeError);
    assert.throws(() => readJoke(response({ ...twoPart, flags: undefined })), JokeError);
    assert.equal(isSafe({ ...twoPart, category: 'Dark' }), false);
  });

  it('says what JokeAPI said went wrong', () => {
    const error = { error: true, internalError: false, code: 106, message: 'No matching joke found' };
    assert.throws(() => readJoke(response(error, 400)), /No matching joke found/);
  });

  it('says when there have been too many requests', () => {
    assert.throws(() => readJoke({ status: 429, body: '' }), /too many requests/);
  });

  it('retries a server error, not a client one', () => {
    assert.throws(() => readJoke({ status: 503, body: '<html>' }), (error) => error.retry === true);
    assert.throws(() => readJoke({ status: 404, body: '<html>' }), (error) => error.retry === false);
  });

  it('refuses a joke with a part missing', () => {
    assert.throws(() => readJoke(response({ ...twoPart, delivery: '' })), JokeError);
  });
});

describe('remembering', () => {
  it('keeps recent IDs, newest last, without repeats, to a limit', () => {
    assert.deepEqual(remember([1, 2, 3], 2), [1, 3, 2]);
    assert.deepEqual(remember(null, 5), [5]);
    assert.deepEqual(remember([1, 'x', 2], null), [1, 2]);
    const many = Array.from({ length: RECENT_LIMIT }, (_, i) => i);
    const after = remember(many, 1000);
    assert.equal(after.length, RECENT_LIMIT);
    assert.equal(after[0], 1);
    assert.equal(after.at(-1), 1000);
  });

  it('reads back a kept joke, and nothing else', () => {
    const joke = readJoke(response(twoPart));
    assert.deepEqual(keptJoke(joke), joke);
    assert.equal(keptJoke(null), null);
    assert.equal(keptJoke({ setup: 'x' }), null);
  });
});

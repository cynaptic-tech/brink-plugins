/**
 * Tests for a Toolbox tab's state (state.js): defaults, reading it back, what falls back, and
 * changing the tool and options.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_DIRECTION, DEFAULT_TOOL, defaultSettings, parseState, stateFor, withOption, withTool } from '../state.js';
import { TOOLS } from '../tools/index.js';

test('a new tab decodes Base64, every tool with its default options', () => {
  const settings = parseState(null);
  assert.equal(settings.tool, 'base64');
  assert.equal(settings.direction, 'decode');
  assert.equal(DEFAULT_TOOL, 'base64');
  assert.equal(DEFAULT_DIRECTION, 'decode');
  assert.deepEqual(settings.options.base64.encode, { alphabet: 'standard', padding: true, wrap: 0 });
  assert.deepEqual(settings.options.hex.encode, { radix: 'hex', separator: 'space', case: 'lower' });
  assert.deepEqual(settings.options.qp.decode, { charset: 'utf-8' });
  assert.deepEqual(settings.options.url, { encode: { part: 'component', plus: false }, decode: { plus: false } });
  assert.deepEqual(Object.keys(settings.options), TOOLS.map((tool) => tool.id));
  assert.deepEqual(settings, defaultSettings());
});

test('a missing or broken state gets the defaults', () => {
  for (const state of [null, undefined, '', 'not json', '[]', '"hex"', '42', 'null', '{']) {
    assert.deepEqual(parseState(state), defaultSettings(), String(state));
  }
});

test('a saved state is read back', () => {
  const settings = withOption(withTool(defaultSettings(), 'hex', 'encode'), 'radix', 'octal');
  const state = stateFor(settings);
  assert.deepEqual(parseState(state), settings);
  assert.equal(parseState(state).options.hex.encode.radix, 'octal');
});

test('an unknown tool falls back to Base64 decoding, a direction the tool lacks to its default', () => {
  assert.deepEqual(parseState('{"tool":"rot13","direction":"encode"}'), defaultSettings());
  assert.equal(parseState('{"tool":"jwt","direction":"encode"}').direction, 'decode');
  assert.equal(parseState('{"tool":"url","direction":"sideways"}').direction, 'decode');
  assert.equal(parseState('{"tool":"url","direction":"encode"}').direction, 'encode');
});

test('unknown and wrong options fall back to their defaults, one by one', () => {
  const settings = parseState(JSON.stringify({
    tool: 'base64',
    direction: 'encode',
    options: {
      base64: { encode: { alphabet: 'url', padding: 'yes', wrap: 99, extra: 1 } },
      hex: { encode: 'nope', decode: { radix: 'binary' } },
      qp: [],
      rot13: { encode: {} },
    },
  }));
  // Padding was wrong, so it follows the alphabet.
  assert.deepEqual(settings.options.base64.encode, { alphabet: 'url', padding: false, wrap: 0 });
  assert.deepEqual(settings.options.hex.encode, { radix: 'hex', separator: 'space', case: 'lower' });
  assert.deepEqual(settings.options.hex.decode, { radix: 'binary' });
  assert.deepEqual(settings.options.qp, defaultSettings().options.qp);
  assert.equal(Object.hasOwn(settings.options, 'rot13'), false);
});

test('a tool keeps the direction if it has it', () => {
  const encoding = { ...defaultSettings(), direction: 'encode' };
  assert.equal(withTool(encoding, 'hex').direction, 'encode');
  assert.equal(withTool(encoding, 'jwt').direction, 'decode');
  assert.equal(withTool(encoding, 'jwt', 'decode').tool, 'jwt');
  assert.equal(withTool(encoding, 'nope').tool, 'base64');
});

test('an option that follows another is set with it: padding follows the alphabet', () => {
  let settings = withTool(defaultSettings(), 'base64', 'encode');
  settings = withOption(settings, 'alphabet', 'url');
  assert.deepEqual(settings.options.base64.encode, { alphabet: 'url', padding: false, wrap: 0 });
  settings = withOption(settings, 'padding', true);
  assert.equal(settings.options.base64.encode.padding, true);
  settings = withOption(settings, 'alphabet', 'standard');
  assert.equal(settings.options.base64.encode.padding, true);
  // Other tools' and directions' options don't change.
  assert.deepEqual(settings.options.hex, defaultSettings().options.hex);
});

test('the state is small JSON, well under Brink\'s 4 KB', () => {
  const state = stateFor(defaultSettings());
  assert.ok(new TextEncoder().encode(state).length < 1024, `${state.length}`);
  assert.equal(JSON.parse(state).tool, 'base64');
});

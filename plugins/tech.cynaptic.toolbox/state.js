/**
 * A Toolbox tab's settings, kept in the tab's state (`brink.tab.state`) as a small JSON string:
 *
 *   {"tool":"hex","direction":"encode","options":{"base64":{"encode":{"alphabet":"url",...},"decode":{}},...}}
 *
 * - `tool`: the tool's ID (tools/index.js).
 * - `direction`: "encode" or "decode", one the tool has.
 * - `options`: each tool's options, for each direction, by ID.
 *
 * Never the input or the output: they may be secrets, and the state is saved with Brink's session.
 *
 * Tested in test/state.test.mjs.
 */
import { TOOLS, toolById } from './tools/index.js';

/** A new tab's tool and direction: decoding Base64. */
export const DEFAULT_TOOL = 'base64';
export const DEFAULT_DIRECTION = 'decode';

/** A tool's direction when it doesn't have the one asked for: decode if it can, else its first. */
function directionFor(tool, direction) {
  if (tool.directions.includes(direction)) return direction;
  return tool.directions.includes(DEFAULT_DIRECTION) ? DEFAULT_DIRECTION : tool.directions[0];
}

/** A tool's options for a direction, from what was saved: each one not among its values gets its default. */
function readOptions(tool, direction, saved) {
  const source = saved !== null && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  const values = {};
  for (const option of tool.options[direction]) {
    if (Object.hasOwn(source, option.id) && option.values.includes(source[option.id])) {
      values[option.id] = source[option.id];
    } else if (option.follows && Object.hasOwn(values, option.follows.option)) {
      values[option.id] = option.follows.values[values[option.follows.option]] ?? option.values[0];
    } else {
      values[option.id] = option.values[0];
    }
  }
  return values;
}

/** Every tool's options, from what was saved. */
function readAllOptions(saved) {
  const source = saved !== null && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  const options = {};
  for (const tool of TOOLS) {
    const forTool = source[tool.id] !== null && typeof source[tool.id] === 'object' ? source[tool.id] : {};
    options[tool.id] = { encode: readOptions(tool, 'encode', forTool.encode), decode: readOptions(tool, 'decode', forTool.decode) };
  }
  return options;
}

/** A new tab's settings. */
export function defaultSettings() {
  return { tool: DEFAULT_TOOL, direction: DEFAULT_DIRECTION, options: readAllOptions(null) };
}

/**
 * The settings in a tab's state. A new tab (null) and a state that isn't JSON get the defaults; an
 * unknown tool is Base64, a direction the tool doesn't have its default, and each option that
 * isn't one of its values its default.
 */
export function parseState(state) {
  let saved = null;
  if (typeof state === 'string') {
    try {
      saved = JSON.parse(state);
    } catch {
      saved = null;
    }
  }
  if (saved === null || typeof saved !== 'object' || Array.isArray(saved)) return defaultSettings();
  const tool = toolById(saved.tool) ?? toolById(DEFAULT_TOOL);
  const direction = directionFor(tool, toolById(saved.tool) ? saved.direction : DEFAULT_DIRECTION);
  return { tool: tool.id, direction, options: readAllOptions(saved.options) };
}

/** Settings as a tab's state. */
export function stateFor(settings) {
  const { tool, direction, options } = settings;
  return JSON.stringify({ tool, direction, options });
}

/** Settings with another tool, keeping its direction if the tool has it. */
export function withTool(settings, id, direction = settings.direction) {
  const tool = toolById(id) ?? toolById(DEFAULT_TOOL);
  return { ...settings, tool: tool.id, direction: directionFor(tool, direction) };
}

/** Settings with an option of the current tool and direction set, and those that follow it. */
export function withOption(settings, id, value) {
  const tool = toolById(settings.tool);
  const current = { ...settings.options[tool.id][settings.direction], [id]: value };
  for (const option of tool.options[settings.direction]) {
    if (option.follows?.option === id && Object.hasOwn(option.follows.values, value)) current[option.id] = option.follows.values[value];
  }
  return {
    ...settings,
    options: { ...settings.options, [tool.id]: { ...settings.options[tool.id], [settings.direction]: current } },
  };
}

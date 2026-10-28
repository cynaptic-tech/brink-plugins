/**
 * A timer tab's state (`brink.tab.state`): which view it shows, as a small JSON string:
 *
 *   {"view":"pomodoro"}
 *
 * `view` is "countdowns", "stopwatch" or "pomodoro". Running timers aren't in it: quitting Brink
 * ends them, and a relaunched tab starts with none.
 *
 * Tested in test/state.test.mjs.
 */

export const VIEWS = Object.freeze(['countdowns', 'stopwatch', 'pomodoro']);

/** A new tab shows its countdowns. */
export const DEFAULT_STATE = Object.freeze({ view: 'countdowns' });

/** The settings in a tab's state. A new tab (null), and a state that isn't one, get the defaults. */
export function parseState(state) {
  let saved = null;
  if (typeof state === 'string') {
    try {
      saved = JSON.parse(state);
    } catch {
      saved = null;
    }
  }
  if (saved === null || typeof saved !== 'object' || Array.isArray(saved)) return { ...DEFAULT_STATE };
  return { view: VIEWS.includes(saved.view) ? saved.view : DEFAULT_STATE.view };
}

/** A tab's settings as its state. */
export function stateFor({ view }) {
  return JSON.stringify({ view });
}

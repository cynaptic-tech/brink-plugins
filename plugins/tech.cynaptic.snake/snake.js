/**
 * Snake's rules: a snake on a grid that moves a cell a step, turns when told, grows when it eats,
 * and ends the game when it runs into itself, or into a wall when the walls are solid. Nothing
 * here touches the page: main.js draws a game and feeds it the keys and the time, and the tests
 * run these functions in Node.
 *
 * A game is a plain object, changed in place by the functions here:
 *
 * - `snake`: its cells, `[x, y]`, the head first.
 * - `direction`: where it's going, `[dx, dy]`; `turns`: the turns asked for and not yet made, so
 *   two quick keys between steps make two turns.
 * - `food`: the cell with food on it, or null once the snake fills the grid.
 * - `score`: the food eaten. `over`: whether the game has ended; `won`: whether it ended with the
 *   grid full.
 *
 * `random` arguments are functions like Math.random, so tests can put the food where they want.
 * Tested in test/snake.test.mjs.
 */

export const COLUMNS = 24;
export const ROWS = 15;
export const START_LENGTH = 3;

/** How long a step takes at each speed at the start, in milliseconds. */
export const SPEEDS = { relaxed: 160, normal: 115, fast: 80 };
export const WALLS = ['solid', 'wrap'];

/** How many turns can wait for the next steps. */
const TURN_QUEUE = 2;

export const DIRECTIONS = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };

const same = (a, b) => a[0] === b[0] && a[1] === b[1];

/** A new game: the snake in the middle, heading right, and food somewhere free. */
export function newGame(random) {
  const y = Math.floor(ROWS / 2);
  const x = Math.floor(COLUMNS / 3);
  const game = {
    snake: Array.from({ length: START_LENGTH }, (_, i) => [x - i, y]),
    direction: DIRECTIONS.right,
    turns: [],
    food: null,
    score: 0,
    over: false,
    won: false,
  };
  placeFood(game, random);
  return game;
}

/** Puts food on a free cell, any one as likely as another; none if the snake fills the grid. */
export function placeFood(game, random) {
  const taken = new Set(game.snake.map(([x, y]) => y * COLUMNS + x));
  const free = COLUMNS * ROWS - taken.size;
  if (free === 0) {
    game.food = null;
    return;
  }
  let pick = Math.floor(random() * free);
  for (let cell = 0; cell < COLUMNS * ROWS; cell++) {
    if (taken.has(cell)) continue;
    if (pick === 0) {
      game.food = [cell % COLUMNS, Math.floor(cell / COLUMNS)];
      return;
    }
    pick -= 1;
  }
}

/**
 * Asks the snake to turn, from the next step on. A turn back the way it came, or the way it's
 * already going, is ignored, as is one more than `TURN_QUEUE` ahead. True if it'll turn.
 */
export function turn(game, direction) {
  if (game.over || game.turns.length >= TURN_QUEUE) return false;
  const after = game.turns.at(-1) ?? game.direction;
  if (same(direction, after) || (direction[0] === -after[0] && direction[1] === -after[1])) return false;
  game.turns.push(direction);
  return true;
}

/**
 * Moves the snake a cell. Returns "moved", "ate", or "over" when it ran into a wall or itself
 * (or filled the grid: `won` then says so).
 */
export function step(game, { walls = 'solid', random }) {
  if (game.over) return 'over';
  if (game.turns.length) game.direction = game.turns.shift();
  const [head] = game.snake;
  let x = head[0] + game.direction[0];
  let y = head[1] + game.direction[1];
  if (walls === 'wrap') {
    x = (x + COLUMNS) % COLUMNS;
    y = (y + ROWS) % ROWS;
  } else if (x < 0 || x >= COLUMNS || y < 0 || y >= ROWS) {
    game.over = true;
    return 'over';
  }
  const eats = game.food !== null && game.food[0] === x && game.food[1] === y;
  // The tail moves out of the way this step, unless the snake grows.
  const body = eats ? game.snake : game.snake.slice(0, -1);
  if (body.some((cell) => cell[0] === x && cell[1] === y)) {
    game.over = true;
    return 'over';
  }
  game.snake = [[x, y], ...body];
  if (!eats) return 'moved';
  game.score += 1;
  placeFood(game, random);
  if (game.food === null) {
    game.over = true;
    game.won = true;
    return 'over';
  }
  return 'ate';
}

/** How long a step takes: the speed's, 1.5% quicker for each food eaten, down to 60% of it. */
export function stepDelay(speed, score) {
  const start = SPEEDS[speed] ?? SPEEDS.normal;
  return Math.round(Math.max(start * 0.6, start * 0.985 ** score));
}

// MARK: - Saving

const BASE = 36;

/** A cell as two base-36 digits. */
const cellCode = ([x, y]) => (y * COLUMNS + x).toString(BASE).padStart(2, '0');

function cellFrom(code) {
  if (!/^[0-9a-z]{2}$/.test(code)) return null;
  const index = parseInt(code, BASE);
  if (index >= COLUMNS * ROWS) return null;
  return [index % COLUMNS, Math.floor(index / COLUMNS)];
}

const DIRECTION_NAMES = Object.keys(DIRECTIONS);
const directionName = (direction) => DIRECTION_NAMES.find((name) => same(DIRECTIONS[name], direction));

/** A game as a short string, for the tab's state: under a kilobyte with the grid full. */
export function encodeGame(game) {
  return JSON.stringify({
    s: game.snake.map(cellCode).join(''),
    d: directionName(game.direction),
    f: game.food ? cellCode(game.food) : '',
    n: game.score,
    o: game.over,
    w: game.won,
  });
}

/** Whether each cell is next to the one before it, straight or across a wrapped edge. */
function joined(snake) {
  return snake.every((cell, i) => {
    if (i === 0) return true;
    const dx = Math.abs(cell[0] - snake[i - 1][0]);
    const dy = Math.abs(cell[1] - snake[i - 1][1]);
    return (dy === 0 && (dx === 1 || dx === COLUMNS - 1)) || (dx === 0 && (dy === 1 || dy === ROWS - 1));
  });
}

/** A game from `encodeGame`, or null if the string isn't one. */
export function decodeGame(text) {
  let saved;
  try {
    saved = JSON.parse(text);
  } catch {
    return null;
  }
  if (saved === null || typeof saved !== 'object') return null;
  const { s, d, f, n, o, w } = saved;
  if (typeof s !== 'string' || s.length < 2 * START_LENGTH || s.length % 2 !== 0) return null;
  const snake = s.match(/../g).map(cellFrom);
  if (snake.includes(null) || new Set(s.match(/../g)).size !== snake.length || !joined(snake)) return null;
  if (!DIRECTION_NAMES.includes(d) || typeof f !== 'string') return null;
  if (!Number.isInteger(n) || n < 0 || typeof o !== 'boolean' || typeof w !== 'boolean') return null;
  const food = f === '' ? null : cellFrom(f);
  if (f !== '' && (food === null || snake.some((cell) => same(cell, food)))) return null;
  if (food === null && !o) return null;
  return { snake, direction: DIRECTIONS[d], turns: [], food, score: n, over: o, won: w };
}

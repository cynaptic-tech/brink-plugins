/**
 * Blocks' rules: a well ten cells wide, pieces of four cells that fall into it, and rows that
 * clear when they're full. Nothing here touches the page: main.js draws a game and feeds it the
 * keys and the time, and the tests run these functions in Node.
 *
 * A game is a plain object, changed in place by the functions here:
 *
 * - `board`: `ROWS` rows of `COLUMNS` cells, top first, each a piece's kind (`"T"`) or null. The
 *   top `HIDDEN_ROWS` rows are above the well's edge, where pieces start, and aren't drawn.
 * - `piece`: the falling piece, `{ kind, x, y, rotation }`, its square's top left on the board.
 * - `queue`: the kinds coming next, at least `PREVIEW` of them, dealt in shuffled sets of seven.
 * - `hold`: the kind put aside, or null; `held`: whether it was swapped for this piece already.
 * - `score`, `lines`, `startLevel`: the score, the rows cleared, and the level it began at.
 * - `fall`, `grounded`, `resets`: time towards the next row down, time spent resting on
 *   something, and how many moves have put off locking (main.js passes the time to `advance`).
 * - `over`: whether the game has ended.
 *
 * `random` arguments are functions like Math.random, so tests can deal the pieces they want.
 * Tested in test/game.test.mjs.
 */

export const COLUMNS = 10;
export const VISIBLE_ROWS = 18;
export const HIDDEN_ROWS = 2;
export const ROWS = VISIBLE_ROWS + HIDDEN_ROWS;

/** How many coming pieces the game shows. */
export const PREVIEW = 3;

/** How long a piece rests on something before it locks, and how many moves can put that off. */
export const LOCK_DELAY = 500;
export const LOCK_RESETS = 15;

/** A soft drop's time per row, when that's quicker than the level's. */
export const SOFT_DROP_DELAY = 40;

/** Rows to a level. */
export const LINES_PER_LEVEL = 10;
export const MAX_LEVEL = 20;

export const KINDS = ['I', 'O', 'T', 'S', 'Z', 'J', 'L'];

/** Each kind in its square, as it starts; `#` is a cell. */
const SHAPES = {
  I: ['....', '####', '....', '....'],
  O: ['##', '##'],
  T: ['.#.', '###', '...'],
  S: ['.##', '##.', '...'],
  Z: ['##.', '.##', '...'],
  J: ['#..', '###', '...'],
  L: ['..#', '###', '...'],
};

/** Where a rotation that doesn't fit tries the piece next: one over, then down, then two over. */
const NUDGES = [[0, 0], [-1, 0], [1, 0], [0, 1], [-1, 1], [1, 1], [-2, 0], [2, 0], [0, -1]];

/** Points for clearing 1, 2, 3 or 4 rows at once, times the level. */
const LINE_POINTS = [0, 100, 300, 500, 800];

/** The size of a kind's square. */
export function squareSize(kind) {
  return SHAPES[kind].length;
}

/** A kind's cells at a rotation (0 to 3, clockwise), as `[x, y]` in its square. */
export function shapeCells(kind, rotation) {
  const size = SHAPES[kind].length;
  const cells = [];
  SHAPES[kind].forEach((row, y) => {
    [...row].forEach((mark, x) => {
      if (mark === '#') cells.push([x, y]);
    });
  });
  if (kind === 'O') return cells;
  let turned = cells;
  for (let turn = 0; turn < ((rotation % 4) + 4) % 4; turn++) {
    turned = turned.map(([x, y]) => [size - 1 - y, x]);
  }
  return turned;
}

/** A piece's cells on the board, as `[x, y]`. */
export function pieceCells(piece) {
  return shapeCells(piece.kind, piece.rotation).map(([x, y]) => [piece.x + x, piece.y + y]);
}

/** Whether a piece is inside the well and clear of what's in it. */
export function fits(board, piece) {
  return pieceCells(piece).every(([x, y]) => x >= 0 && x < COLUMNS && y >= 0 && y < ROWS && board[y][x] === null);
}

/** The seven kinds in a random order. */
export function shuffledSet(random) {
  const set = [...KINDS];
  for (let i = set.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [set[i], set[j]] = [set[j], set[i]];
  }
  return set;
}

function emptyBoard() {
  return Array.from({ length: ROWS }, () => Array(COLUMNS).fill(null));
}

/** The level for so many rows cleared, from the level the game began at. */
export function levelFor(lines, startLevel) {
  return Math.min(MAX_LEVEL, startLevel + Math.floor(lines / LINES_PER_LEVEL));
}

export function level(game) {
  return levelFor(game.lines, game.startLevel);
}

/** How long a piece takes to fall a row at a level: 0.8 seconds at level 1, quicker by 15% a level. */
export function fallDelay(atLevel) {
  return Math.max(50, Math.round(800 * 0.85 ** (atLevel - 1)));
}

/** A new game, with its first piece in the well. */
export function newGame(random, { startLevel = 1 } = {}) {
  const game = {
    board: emptyBoard(),
    piece: null,
    queue: [],
    hold: null,
    held: false,
    score: 0,
    lines: 0,
    startLevel,
    fall: 0,
    grounded: 0,
    resets: 0,
    over: false,
  };
  spawn(game, random);
  return game;
}

/** A kind's piece where pieces start: centered, its top row just above the well's edge. */
export function startingPiece(kind) {
  return { kind, x: Math.floor((COLUMNS - squareSize(kind)) / 2), y: HIDDEN_ROWS - 1, rotation: 0 };
}

/** Deals more kinds until the queue shows `PREVIEW` and one more. */
function topUp(game, random) {
  while (game.queue.length <= PREVIEW) game.queue.push(...shuffledSet(random));
}

/** Puts the next piece in the well; the game is over if there's no room for it. */
function spawn(game, random, kind = null) {
  if (kind === null) {
    topUp(game, random);
    kind = game.queue.shift();
    topUp(game, random);
  }
  game.piece = startingPiece(kind);
  game.fall = 0;
  game.grounded = 0;
  game.resets = 0;
  if (!fits(game.board, game.piece)) game.over = true;
}

function canFall(game) {
  return fits(game.board, { ...game.piece, y: game.piece.y + 1 });
}

/** A move or turn that worked while the piece rests on something puts off its locking, so many times. */
function moved(game) {
  if (canFall(game)) {
    game.grounded = 0;
  } else if (game.resets < LOCK_RESETS) {
    game.grounded = 0;
    game.resets += 1;
  }
}

/** Moves the piece a column left (-1) or right (1). True if it moved. */
export function shift(game, dx) {
  if (game.over) return false;
  const next = { ...game.piece, x: game.piece.x + dx };
  if (!fits(game.board, next)) return false;
  game.piece = next;
  moved(game);
  return true;
}

/** Turns the piece clockwise (1) or counterclockwise (-1), nudged to fit if need be. True if it turned. */
export function rotate(game, direction) {
  if (game.over || game.piece.kind === 'O') return false;
  const rotation = (game.piece.rotation + direction + 4) % 4;
  for (const [dx, dy] of NUDGES) {
    const next = { ...game.piece, rotation, x: game.piece.x + dx, y: game.piece.y + dy };
    if (fits(game.board, next)) {
      game.piece = next;
      moved(game);
      return true;
    }
  }
  return false;
}

/** The row the piece would land on, dropped straight down. */
export function landingY(game) {
  let y = game.piece.y;
  while (fits(game.board, { ...game.piece, y: y + 1 })) y += 1;
  return y;
}

/**
 * Puts the piece in the board where it is, clears full rows, scores them and brings on the next
 * piece. Returns `{ rows, points, levelUp }`: the rows cleared (as they were numbered before), the
 * points for them, and whether the level went up.
 */
function lock(game, random) {
  const before = level(game);
  const cells = pieceCells(game.piece);
  for (const [x, y] of cells) game.board[y][x] = game.piece.kind;
  const rows = [];
  game.board.forEach((row, y) => {
    if (row.every((cell) => cell !== null)) rows.push(y);
  });
  for (const y of rows) {
    game.board.splice(y, 1);
    game.board.unshift(Array(COLUMNS).fill(null));
  }
  const points = LINE_POINTS[rows.length] * before;
  game.score += points;
  game.lines += rows.length;
  game.held = false;
  // A piece that locked wholly above the well's edge ends the game, as one with no room to start does.
  if (cells.every(([, y]) => y < HIDDEN_ROWS) && rows.length === 0) {
    game.over = true;
  } else {
    spawn(game, random);
  }
  return { rows, points, levelUp: level(game) > before };
}

/** Drops the piece as far as it goes and locks it, for 2 points a row. Returns what `lock` does. */
export function hardDrop(game, random) {
  if (game.over) return null;
  const y = landingY(game);
  game.score += 2 * (y - game.piece.y);
  game.piece = { ...game.piece, y };
  return lock(game, random);
}

/** Swaps the piece for the one put aside (or the next, the first time), once a piece. True if it swapped. */
export function holdPiece(game, random) {
  if (game.over || game.held) return false;
  const kind = game.piece.kind;
  if (game.hold === null) spawn(game, random);
  else spawn(game, random, game.hold);
  game.hold = kind;
  game.held = true;
  return true;
}

/**
 * Lets `elapsed` milliseconds pass: the piece falls a row each `fallDelay` (or `SOFT_DROP_DELAY`
 * while `softDrop`, for a point a row), and locks once it has rested on something for
 * `LOCK_DELAY`. Returns what `lock` does if a piece locked, else null.
 */
export function advance(game, elapsed, random, { softDrop = false } = {}) {
  if (game.over) return null;
  const delay = softDrop ? Math.min(SOFT_DROP_DELAY, fallDelay(level(game))) : fallDelay(level(game));
  game.fall += elapsed;
  while (game.fall >= delay && canFall(game)) {
    game.fall -= delay;
    game.piece = { ...game.piece, y: game.piece.y + 1 };
    if (softDrop) game.score += 1;
  }
  if (canFall(game)) {
    game.grounded = 0;
    return null;
  }
  // Resting: what's left of the fall doesn't carry over to a slide off the edge.
  game.fall = Math.min(game.fall, delay);
  game.grounded += elapsed;
  return game.grounded >= LOCK_DELAY ? lock(game, random) : null;
}

// MARK: - Saving

const CELL = /^[IOTSZJL.]$/;

/** A game as a short string, for the tab's state: a few hundred characters. */
export function encodeGame(game) {
  return JSON.stringify({
    b: game.board.map((row) => row.map((cell) => cell ?? '.').join('')).join(''),
    p: [game.piece.kind, game.piece.x, game.piece.y, game.piece.rotation],
    q: game.queue.join(''),
    h: game.hold ?? '',
    u: game.held,
    s: game.score,
    l: game.lines,
    v: game.startLevel,
    o: game.over,
  });
}

const isCount = (value) => Number.isInteger(value) && value >= 0;

/** A game from `encodeGame`, or null if the string isn't one (a damaged state, another version's). */
export function decodeGame(text) {
  let saved;
  try {
    saved = JSON.parse(text);
  } catch {
    return null;
  }
  if (saved === null || typeof saved !== 'object') return null;
  const { b, p, q, h, u, s, l, v, o } = saved;
  if (typeof b !== 'string' || b.length !== ROWS * COLUMNS || ![...b].every((mark) => CELL.test(mark))) return null;
  if (!Array.isArray(p) || p.length !== 4 || !KINDS.includes(p[0]) || !p.slice(1).every(Number.isInteger)) return null;
  if (typeof q !== 'string' || q.length < PREVIEW || ![...q].every((kind) => KINDS.includes(kind))) return null;
  if (typeof h !== 'string' || (h !== '' && !KINDS.includes(h))) return null;
  if (typeof u !== 'boolean' || typeof o !== 'boolean' || !isCount(s) || !isCount(l)) return null;
  if (!Number.isInteger(v) || v < 1 || v > MAX_LEVEL) return null;
  const board = Array.from({ length: ROWS }, (_, y) =>
    [...b.slice(y * COLUMNS, (y + 1) * COLUMNS)].map((mark) => (mark === '.' ? null : mark)));
  const game = {
    board,
    piece: { kind: p[0], x: p[1], y: p[2], rotation: ((p[3] % 4) + 4) % 4 },
    queue: [...q],
    hold: h === '' ? null : h,
    held: u,
    score: s,
    lines: l,
    startLevel: v,
    fall: 0,
    grounded: 0,
    resets: 0,
    over: o,
  };
  if (!o && !fits(board, game.piece)) return null;
  return game;
}

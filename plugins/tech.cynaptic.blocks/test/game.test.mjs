import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  COLUMNS, HIDDEN_ROWS, KINDS, LOCK_DELAY, LOCK_RESETS, PREVIEW, ROWS, advance, decodeGame, encodeGame, fallDelay,
  fits, hardDrop, holdPiece, landingY, level, levelFor, newGame, pieceCells, rotate, shapeCells, shift, shuffledSet,
  startingPiece,
} from '../game.js';

/** A random number source that repeats `values`. */
function sequence(...values) {
  let i = 0;
  return () => values[i++ % values.length];
}

const random = sequence(0.1, 0.7, 0.3, 0.9, 0.5, 0.2, 0.8);

/** A game whose piece is `kind` and whose next pieces are `next`. */
function gameWith(kind, next = 'IOTSZJL') {
  const game = newGame(random);
  game.piece = startingPiece(kind);
  game.queue = [...next];
  return game;
}

/** Fills row `y` but for the columns in `gaps`. */
function fillRow(game, y, gaps = []) {
  game.board[y] = game.board[y].map((_, x) => (gaps.includes(x) ? null : 'O'));
}

const sorted = (cells) => cells.map(([x, y]) => `${x},${y}`).sort();

describe('shapes', () => {
  it('has four cells for every kind and rotation', () => {
    for (const kind of KINDS) {
      for (let rotation = 0; rotation < 4; rotation++) assert.equal(shapeCells(kind, rotation).length, 4);
    }
  });

  it('comes back to the start after four turns', () => {
    for (const kind of KINDS) assert.deepEqual(sorted(shapeCells(kind, 4)), sorted(shapeCells(kind, 0)));
  });

  it('stands the I up when it turns', () => {
    assert.deepEqual(sorted(shapeCells('I', 0)), ['0,1', '1,1', '2,1', '3,1']);
    assert.deepEqual(sorted(shapeCells('I', 1)), ['2,0', '2,1', '2,2', '2,3']);
  });

  it('never turns the O', () => {
    assert.deepEqual(shapeCells('O', 1), shapeCells('O', 0));
  });
});

describe('dealing', () => {
  it('deals each kind once in a set', () => {
    assert.deepEqual([...shuffledSet(random)].sort(), [...KINDS].sort());
  });

  it('starts a game with a piece in the well and enough coming', () => {
    const game = newGame(random);
    assert.equal(game.over, false);
    assert.ok(game.queue.length > PREVIEW);
    assert.ok(fits(game.board, game.piece));
  });

  it('starts pieces centered, peeking over the edge', () => {
    assert.deepEqual(startingPiece('T'), { kind: 'T', x: 3, y: HIDDEN_ROWS - 1, rotation: 0 });
    assert.deepEqual(startingPiece('O'), { kind: 'O', x: 4, y: HIDDEN_ROWS - 1, rotation: 0 });
  });
});

describe('moving', () => {
  it('moves until the wall', () => {
    const game = gameWith('O');
    let moves = 0;
    while (shift(game, -1)) moves++;
    assert.equal(moves, 4);
    assert.equal(game.piece.x, 0);
  });

  it('stops at what is in the well', () => {
    const game = gameWith('O');
    game.board[game.piece.y][3] = 'I';
    assert.equal(shift(game, -1), false);
  });

  it('nudges a turn away from the wall', () => {
    const game = gameWith('I');
    rotate(game, 1);
    while (shift(game, 1)) { /* to the right wall */ }
    assert.ok(rotate(game, 1));
    assert.ok(pieceCells(game.piece).every(([x]) => x < COLUMNS));
  });

  it('refuses a turn with no room', () => {
    const game = gameWith('T');
    game.piece.y = ROWS - 2;
    for (let y = 0; y < ROWS; y++) {
      for (let x = 0; x < COLUMNS; x++) {
        if (!pieceCells(game.piece).some(([cx, cy]) => cx === x && cy === y)) game.board[y][x] = 'Z';
      }
    }
    assert.equal(rotate(game, 1), false);
  });
});

describe('dropping and clearing', () => {
  it('drops to the floor for 2 points a row', () => {
    const game = gameWith('O');
    const from = game.piece.y;
    const lands = landingY(game);
    assert.equal(lands, ROWS - 2);
    hardDrop(game, random);
    assert.equal(game.score, 2 * (lands - from));
    assert.equal(game.board[ROWS - 1][4], 'O');
    assert.equal(game.piece.kind, 'I');
  });

  it('clears full rows and scores them by level', () => {
    const game = gameWith('I');
    rotate(game, 1);
    while (shift(game, 1)) { /* to the right wall */ }
    for (let y = ROWS - 4; y < ROWS; y++) fillRow(game, y, [COLUMNS - 1]);
    game.lines = 10;
    const score = game.score;
    const result = hardDrop(game, random);
    assert.deepEqual(result.rows, [ROWS - 4, ROWS - 3, ROWS - 2, ROWS - 1]);
    assert.equal(result.points, 800 * 2);
    assert.equal(game.lines, 14);
    assert.ok(game.board.slice(HIDDEN_ROWS).every((row) => row.every((cell) => cell === null)));
    assert.ok(game.score >= score + 1600);
  });

  it('keeps the rows above a cleared one, moved down', () => {
    const game = gameWith('O');
    fillRow(game, ROWS - 1, [4, 5]);
    game.board[ROWS - 2][0] = 'J';
    hardDrop(game, random);
    assert.equal(game.board[ROWS - 1][0], 'J');
    assert.equal(game.board[ROWS - 1][4], 'O');
    assert.equal(game.board[ROWS - 2][0], null);
  });

  it('goes up a level every ten rows', () => {
    assert.equal(levelFor(0, 1), 1);
    assert.equal(levelFor(9, 1), 1);
    assert.equal(levelFor(10, 1), 2);
    assert.equal(levelFor(25, 3), 5);
    const game = gameWith('I');
    game.lines = 9;
    fillRow(game, ROWS - 1, [3, 4, 5, 6]);
    const result = hardDrop(game, random);
    assert.equal(result.levelUp, true);
    assert.equal(level(game), 2);
  });

  it('falls faster at higher levels, down to 50 ms a row', () => {
    assert.equal(fallDelay(1), 800);
    assert.ok(fallDelay(5) < fallDelay(4));
    assert.equal(fallDelay(20), 50);
  });
});

describe('time', () => {
  it('falls a row per delay', () => {
    const game = gameWith('T');
    const y = game.piece.y;
    advance(game, fallDelay(1) * 3, random);
    assert.equal(game.piece.y, y + 3);
  });

  it('soft drops quicker, for a point a row', () => {
    const game = gameWith('T');
    const y = game.piece.y;
    advance(game, 200, random, { softDrop: true });
    assert.equal(game.piece.y, y + 5);
    assert.equal(game.score, 5);
  });

  it('locks a piece that has rested long enough', () => {
    const game = gameWith('O');
    game.piece.y = landingY(game);
    assert.equal(advance(game, LOCK_DELAY - 1, random), null);
    assert.ok(advance(game, 1, random));
    assert.equal(game.board[ROWS - 1][4], 'O');
  });

  it('puts locking off for a move, so many times', () => {
    const game = gameWith('O');
    game.piece.y = landingY(game);
    for (let i = 0; i < LOCK_RESETS; i++) {
      advance(game, LOCK_DELAY - 10, random);
      shift(game, i % 2 ? 1 : -1);
    }
    assert.equal(game.board[ROWS - 1].some((cell) => cell !== null), false);
    shift(game, 1);
    assert.ok(advance(game, LOCK_DELAY, random));
  });
});

describe('holding', () => {
  it('puts the piece aside and brings the next, once a piece', () => {
    const game = gameWith('T', 'SZJL');
    assert.ok(holdPiece(game, random));
    assert.equal(game.hold, 'T');
    assert.equal(game.piece.kind, 'S');
    assert.equal(holdPiece(game, random), false);
    hardDrop(game, random);
    assert.ok(holdPiece(game, random));
    assert.equal(game.piece.kind, 'T');
    assert.equal(game.hold, 'Z');
  });
});

describe('the end', () => {
  it('ends when a piece has no room to start', () => {
    const game = gameWith('O', 'OOOO');
    for (let y = HIDDEN_ROWS; y < ROWS; y++) fillRow(game, y, [0]);
    hardDrop(game, random);
    assert.equal(game.over, true);
    assert.equal(hardDrop(game, random), null);
    assert.equal(shift(game, 1), false);
  });
});

describe('saving', () => {
  it('comes back as it was', () => {
    const game = gameWith('L');
    fillRow(game, ROWS - 1, [2]);
    rotate(game, 1);
    holdPiece(game, random);
    game.score = 1234;
    game.lines = 12;
    const text = encodeGame(game);
    assert.ok(text.length < 400);
    const back = decodeGame(text);
    assert.deepEqual(back, { ...game, fall: 0, grounded: 0, resets: 0 });
  });

  it('refuses what is not a game', () => {
    assert.equal(decodeGame('nope'), null);
    assert.equal(decodeGame('null'), null);
    assert.equal(decodeGame('{}'), null);
    const game = JSON.parse(encodeGame(gameWith('T')));
    assert.equal(decodeGame(JSON.stringify({ ...game, b: game.b.slice(1) })), null);
    assert.equal(decodeGame(JSON.stringify({ ...game, p: ['X', 0, 0, 0] })), null);
    assert.equal(decodeGame(JSON.stringify({ ...game, s: -1 })), null);
    assert.equal(decodeGame(JSON.stringify({ ...game, p: ['T', -3, 0, 0] })), null);
  });
});

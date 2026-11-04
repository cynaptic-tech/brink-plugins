import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  COLUMNS, DIRECTIONS, ROWS, START_LENGTH, decodeGame, encodeGame, newGame, placeFood, step, stepDelay, turn,
} from '../snake.js';

const random = () => 0.5;
const { up, down, left, right } = DIRECTIONS;

/** A game with the snake's cells and food as given. */
function gameWith(snake, food, direction = right) {
  return { snake, direction, turns: [], food, score: 0, over: false, won: false };
}

describe('a new game', () => {
  it('starts in the middle, heading right, with food off the snake', () => {
    const game = newGame(random);
    assert.equal(game.snake.length, START_LENGTH);
    assert.deepEqual(game.direction, right);
    assert.ok(game.snake.every(([x, y]) => x >= 0 && x < COLUMNS && y >= 0 && y < ROWS));
    assert.ok(!game.snake.some(([x, y]) => x === game.food[0] && y === game.food[1]));
  });

  it('puts food on a free cell, from first to last', () => {
    const game = gameWith([[0, 0], [1, 0]], null);
    placeFood(game, () => 0);
    assert.deepEqual(game.food, [2, 0]);
    placeFood(game, () => 0.99999);
    assert.deepEqual(game.food, [COLUMNS - 1, ROWS - 1]);
  });
});

describe('moving', () => {
  it('moves its head on and its tail after', () => {
    const game = gameWith([[5, 5], [4, 5], [3, 5]], [0, 0]);
    assert.equal(step(game, { random }), 'moved');
    assert.deepEqual(game.snake, [[6, 5], [5, 5], [4, 5]]);
  });

  it('turns, but never back on itself', () => {
    const game = gameWith([[5, 5], [4, 5], [3, 5]], [0, 0]);
    assert.equal(turn(game, left), false);
    assert.equal(turn(game, right), false);
    assert.ok(turn(game, up));
    step(game, { random });
    assert.deepEqual(game.snake[0], [5, 4]);
  });

  it('keeps two quick turns for the next two steps', () => {
    const game = gameWith([[5, 5], [4, 5], [3, 5]], [0, 0]);
    assert.ok(turn(game, up));
    assert.ok(turn(game, left));
    assert.equal(turn(game, down), false);
    step(game, { random });
    step(game, { random });
    assert.deepEqual(game.snake.slice(0, 2), [[4, 4], [5, 4]]);
  });

  it('grows when it eats, and finds more food', () => {
    const game = gameWith([[5, 5], [4, 5], [3, 5]], [6, 5]);
    assert.equal(step(game, { random }), 'ate');
    assert.equal(game.snake.length, 4);
    assert.equal(game.score, 1);
    assert.notDeepEqual(game.food, [6, 5]);
  });
});

describe('the end', () => {
  it('ends at a solid wall', () => {
    const game = gameWith([[COLUMNS - 1, 0], [COLUMNS - 2, 0], [COLUMNS - 3, 0]], [5, 5]);
    assert.equal(step(game, { random }), 'over');
    assert.equal(game.over, true);
    assert.equal(step(game, { random }), 'over');
  });

  it('comes round the other side when the walls wrap', () => {
    const game = gameWith([[COLUMNS - 1, 0], [COLUMNS - 2, 0], [COLUMNS - 3, 0]], [5, 5]);
    assert.equal(step(game, { walls: 'wrap', random }), 'moved');
    assert.deepEqual(game.snake[0], [0, 0]);
    const tall = gameWith([[3, 0], [3, 1], [3, 2]], [5, 5], up);
    step(tall, { walls: 'wrap', random });
    assert.deepEqual(tall.snake[0], [3, ROWS - 1]);
  });

  it('ends when it runs into itself', () => {
    const game = gameWith([[5, 5], [5, 6], [4, 6], [4, 5], [4, 4]], [0, 0], up);
    turn(game, left);
    assert.equal(step(game, { random }), 'over');
  });

  it('may follow its own tail, which moves away', () => {
    const game = gameWith([[5, 5], [5, 6], [4, 6], [4, 5]], [0, 0], up);
    turn(game, left);
    assert.equal(step(game, { random }), 'moved');
  });

  it('wins when it fills the grid', () => {
    const snake = [];
    for (let y = 0; y < ROWS; y++) {
      for (let i = 0; i < COLUMNS; i++) snake.push([y % 2 ? i : COLUMNS - 1 - i, y]);
    }
    const last = snake.pop();
    const game = gameWith(snake.reverse(), last, down);
    game.direction = [last[0] - snake[0][0], last[1] - snake[0][1]];
    assert.equal(step(game, { random }), 'over');
    assert.equal(game.won, true);
  });
});

describe('speed', () => {
  it('starts at the speed and quickens as it eats, to a limit', () => {
    assert.equal(stepDelay('normal', 0), 115);
    assert.ok(stepDelay('normal', 10) < 115);
    assert.equal(stepDelay('normal', 1000), 69);
    assert.ok(stepDelay('fast', 0) < stepDelay('relaxed', 0));
  });
});

describe('saving', () => {
  it('comes back as it was, but for turns not yet made', () => {
    const game = newGame(random);
    step(game, { random });
    turn(game, up);
    game.score = 7;
    const back = decodeGame(encodeGame(game));
    assert.deepEqual(back, { ...game, turns: [] });
  });

  it('refuses what is not a game', () => {
    assert.equal(decodeGame('nope'), null);
    assert.equal(decodeGame('{}'), null);
    const saved = JSON.parse(encodeGame(newGame(random)));
    assert.equal(decodeGame(JSON.stringify({ ...saved, s: saved.s.slice(2) })), null);
    assert.equal(decodeGame(JSON.stringify({ ...saved, d: 'sideways' })), null);
    assert.equal(decodeGame(JSON.stringify({ ...saved, f: saved.s.slice(0, 2) })), null);
    assert.equal(decodeGame(JSON.stringify({ ...saved, s: `${saved.s.slice(0, 4)}zz` })), null);
  });
});

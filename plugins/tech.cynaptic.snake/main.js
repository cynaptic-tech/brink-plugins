/**
 * Snake in a tab. The rules are in snake.js; this module draws the game on its canvas, takes the
 * keys, runs the clock, and keeps the tab's settings and its game in the tab's state, so a game in
 * progress comes back paused after Brink relaunches. The best score for each speed and kind of
 * wall is kept in synced storage, for every tab and Mac.
 *
 * The game pauses itself whenever the tab can't be seen or loses the keyboard, and never starts
 * again on its own.
 */
import {
  COLUMNS, DIRECTIONS, ROWS, SPEEDS, WALLS, decodeGame, encodeGame, newGame, step, stepDelay, turn,
} from './snake.js';
import { localeTag } from './locale.js';

const $ = (id) => document.getElementById(id);

/** After a game ends, keys don't start another for this long, so a last turn doesn't. */
const END_PAUSE = 700;

/** "ready" (no game yet), "playing", "paused" or "over". */
let phase = 'ready';
let game = null;
let settings = { speed: 'normal', walls: 'solid' };
let endedAt = 0;
let best = 0;
let newBest = false;

// MARK: - Saving

function restore() {
  if (typeof brink.tab.state !== 'string') return;
  let saved;
  try {
    saved = JSON.parse(brink.tab.state);
  } catch {
    return;
  }
  if (saved === null || typeof saved !== 'object') return;
  if (Object.hasOwn(SPEEDS, saved.speed)) settings.speed = saved.speed;
  if (WALLS.includes(saved.walls)) settings.walls = saved.walls;
  const restored = typeof saved.game === 'string' ? decodeGame(saved.game) : null;
  if (restored === null) return;
  game = restored;
  phase = game.over ? 'over' : 'paused';
}

function save() {
  const state = { ...settings, game: game ? encodeGame(game) : null };
  brink.tab.saveState(JSON.stringify(state)).catch((error) => console.error('Snake: saving the tab failed.', error));
}

const bestKey = () => `best/${settings.speed}/${settings.walls}`;

async function loadBest() {
  try {
    const value = await brink.storage.synced.get(bestKey());
    best = Number.isInteger(value) && value > 0 ? value : 0;
  } catch (error) {
    console.error('Snake: reading the best score failed.', error);
  }
  showStats();
}

/** Keeps a new best score, unless another tab or Mac has kept a better one. */
async function saveBest(key, score) {
  try {
    const kept = await brink.storage.synced.get(key);
    if (Number.isInteger(kept) && kept >= score) return;
    await brink.storage.synced.set(key, score);
  } catch (error) {
    console.error('Snake: saving the best score failed.', error);
  }
}

brink.on('storage', ({ area, key, value }) => {
  if (area !== 'synced' || key !== bestKey()) return;
  best = Math.max(best, Number.isInteger(value) ? value : 0);
  showStats();
});

// MARK: - Playing

/** Starts a game, or goes on with the paused one; `direction` is a first turn, from the key that started it. */
function start(direction = null) {
  if (phase === 'playing') return;
  if (phase === 'ready' || phase === 'over') {
    game = newGame(Math.random);
    newBest = false;
    announce('New game');
  } else {
    announce('Resumed');
  }
  if (direction) turn(game, direction);
  phase = 'playing';
  lastFrame = null;
  waited = 0;
  update();
  nextFrame();
}

function pause() {
  if (phase !== 'playing') return;
  phase = 'paused';
  save();
  update();
  announce('Paused');
}

function end() {
  phase = 'over';
  endedAt = performance.now();
  if (game.score > best) {
    newBest = best > 0;
    best = game.score;
    saveBest(bestKey(), best);
  }
  save();
  update();
  const result = game.won ? 'You filled the field' : 'Game over';
  announce(`${result}. Score ${number(game.score)}${newBest ? ', a new best' : ''}.`);
}

let lastFrame = null;
let pendingFrame = null;
let pendingTimer = null;

/**
 * Asks for the next frame: an animation frame, or a timer if that comes first. An animation frame
 * can be held back for seconds in some web views while the page is still in front of the user, and
 * the game shouldn't stop for it; when frames come, they come first and the timer never fires.
 */
function nextFrame() {
  if (pendingFrame !== null) return;
  pendingFrame = requestAnimationFrame(runFrame);
  pendingTimer = setTimeout(runFrame, 20);
}

function runFrame() {
  cancelAnimationFrame(pendingFrame);
  clearTimeout(pendingTimer);
  pendingFrame = pendingTimer = null;
  frame(performance.now());
}
let waited = 0;

function frame(now) {
  if (phase !== 'playing') return;
  // A hidden tab's frames stop; a long gap is a step, not many.
  const elapsed = lastFrame === null ? 0 : Math.min(now - lastFrame, 250);
  lastFrame = now;
  waited += elapsed;
  const delay = stepDelay(settings.speed, game.score);
  let moved = false;
  while (waited >= delay && phase === 'playing') {
    waited -= delay;
    moved = true;
    const result = step(game, { walls: settings.walls, random: Math.random });
    if (result === 'over') end();
    else if (result === 'ate') {
      save();
      showStats();
    }
  }
  if (moved) draw();
  if (phase === 'playing') nextFrame();
}

// MARK: - Keys

const STEERING = {
  ArrowUp: DIRECTIONS.up, KeyW: DIRECTIONS.up,
  ArrowDown: DIRECTIONS.down, KeyS: DIRECTIONS.down,
  ArrowLeft: DIRECTIONS.left, KeyA: DIRECTIONS.left,
  ArrowRight: DIRECTIONS.right, KeyD: DIRECTIONS.right,
};
const PLAY_KEYS = new Set(['Space', 'Enter', 'NumpadEnter', 'KeyP']);

document.addEventListener('keydown', (event) => {
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  // Keys meant for the settings and buttons go to them: arrows pick a speed, Space presses.
  const target = event.target;
  if (target instanceof HTMLInputElement || target instanceof HTMLButtonElement) {
    if (phase !== 'playing') return;
  }
  const direction = STEERING[event.code];
  if (phase !== 'playing') {
    if (!direction && !PLAY_KEYS.has(event.code)) return;
    event.preventDefault();
    if (event.repeat || (phase === 'over' && performance.now() - endedAt < END_PAUSE)) return;
    start(direction ?? null);
    return;
  }
  // Escape isn't the game's: Brink hides its panel, and the game pauses as the tab goes.
  if (!direction && event.code !== 'Space' && event.code !== 'KeyP') return;
  // Marked handled before anything runs, so an error on the way never leaves macOS to beep for it.
  event.preventDefault();
  if (direction) turn(game, direction);
  else if (!event.repeat) pause();
});

$('play').addEventListener('click', () => start());
$('new-game').addEventListener('click', () => {
  phase = 'ready';
  start();
});

for (const input of document.querySelectorAll('input[name="speed"], input[name="walls"]')) {
  input.addEventListener('change', () => {
    settings = { ...settings, [input.name]: input.value };
    save();
    loadBest();
  });
}

// Out of sight or out of reach of the keys: pause.
brink.on('hide', pause);
window.addEventListener('blur', pause);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') pause();
});
brink.on('focus', () => $('game').focus({ preventScroll: true }));

// MARK: - Drawing

/**
 * The play area's colors: a light field with a dark snake, the same in light and dark mode, as a
 * game board is its own thing rather than part of Brink's look.
 */
const palette = {
  field: '#f4f4f1',
  grid: 'rgba(0, 0, 0, 0.035)',
  body: '#55555a',
  head: '#1c1c1e',
  food: '#e0492f',
  eye: '#f4f4f1',
};

let cell = 16;
const scale = () => window.devicePixelRatio || 1;

/** Sizes the board to the tab: the biggest cell that fits under the score. */
function fit() {
  const main = $('game');
  const style = getComputedStyle(main);
  const width = main.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  const height = main.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
  const stats = $('field').firstElementChild;
  const above = stats.offsetHeight + (parseFloat(getComputedStyle($('field')).rowGap) || 0);
  // To the device pixel, not the whole point, so the board fills the tab's width or height.
  cell = Math.max(6, Math.floor(Math.min(width / COLUMNS, (height - above) / ROWS) * scale()) / scale());
  const canvas = $('board');
  canvas.width = Math.round(cell * COLUMNS * scale());
  canvas.height = Math.round(cell * ROWS * scale());
  canvas.style.width = `${cell * COLUMNS}px`;
  canvas.style.height = `${cell * ROWS}px`;
  draw();
}

/** Where a cell's center is, in the canvas. */
const center = ([x, y]) => [(x + 0.5) * cell, (y + 0.5) * cell];

/** Whether two cells are side by side on the board (not across a wrapped edge). */
const touching = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) === 1;

function draw() {
  const canvas = $('board');
  const context = canvas.getContext('2d');
  context.setTransform(scale(), 0, 0, scale(), 0, 0);
  const width = cell * COLUMNS;
  const height = cell * ROWS;
  context.fillStyle = palette.field;
  context.fillRect(0, 0, width, height);
  // A faint checkerboard, to judge distances by.
  context.fillStyle = palette.grid;
  for (let y = 0; y < ROWS; y++) {
    for (let x = (y % 2); x < COLUMNS; x += 2) context.fillRect(x * cell, y * cell, cell, cell);
  }
  if (!game) return;

  if (game.food) {
    const [x, y] = center(game.food);
    context.fillStyle = palette.food;
    context.beginPath();
    context.arc(x, y, cell * 0.32, 0, 2 * Math.PI);
    context.fill();
  }

  // The body as one thick line through the cells' centers, broken where it wraps round.
  const thickness = cell * 0.72;
  context.strokeStyle = palette.body;
  context.lineWidth = thickness;
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.beginPath();
  game.snake.forEach((part, i) => {
    const [x, y] = center(part);
    if (i === 0 || !touching(part, game.snake[i - 1])) context.moveTo(x, y);
    else context.lineTo(x, y);
  });
  if (game.snake.length === 1) context.lineTo(...center(game.snake[0]));
  context.stroke();

  // The head, a shade stronger, with eyes looking the way it's going.
  const [hx, hy] = center(game.snake[0]);
  context.fillStyle = palette.head;
  context.beginPath();
  context.arc(hx, hy, thickness / 2 + cell * 0.04, 0, 2 * Math.PI);
  context.fill();
  const [dx, dy] = game.direction;
  const ahead = cell * 0.14;
  const apart = cell * 0.17;
  context.fillStyle = palette.eye;
  for (const side of [-1, 1]) {
    context.beginPath();
    context.arc(hx + dx * ahead + dy * apart * side, hy + dy * ahead + dx * apart * side, cell * 0.075, 0, 2 * Math.PI);
    context.fill();
  }
}

// MARK: - Words

const numbers = new Intl.NumberFormat(localeTag(brink.locale.identifier));
const number = (value) => numbers.format(value);

function setText(id, text) {
  const element = $(id);
  if (element.textContent !== text) element.textContent = text;
}

let sentStatus;

function showStats() {
  setText('score', number(game?.score ?? 0));
  setText('best', number(Math.max(best, phase === 'ready' ? 0 : game?.score ?? 0)));
  let status = '';
  if (game && phase !== 'ready') {
    status = `Score ${number(game.score)}`;
    if (phase === 'paused') status = `Paused · ${status}`;
    if (phase === 'over') status = `Game over · ${status}`;
  }
  if (status !== sentStatus) brink.tab.setStatus(status);
  sentStatus = status;
}

/** The overlay, the settings and the stats, for the phase. */
function update() {
  const overlay = $('overlay');
  overlay.hidden = phase === 'playing';
  $('new-game').hidden = phase !== 'paused';
  $('options').hidden = phase === 'paused';
  for (const input of document.querySelectorAll('input[name="speed"], input[name="walls"]')) {
    input.checked = settings[input.name] === input.value;
  }
  if (phase === 'ready') {
    setText('overlay-title', 'Snake');
    setText('overlay-detail', 'Eat the food to grow, and keep clear of your own tail.');
    setText('play', 'Play');
  } else if (phase === 'paused') {
    setText('overlay-title', 'Paused');
    setText('overlay-detail', `Score ${number(game.score)}`);
    setText('play', 'Resume');
  } else if (phase === 'over') {
    setText('overlay-title', game.won ? 'You Filled the Field!' : 'Game Over');
    setText('overlay-detail', `Score ${number(game.score)}${newBest ? ' · New best!' : ''}`);
    setText('play', 'Play Again');
  }
  if (phase === 'playing' && overlay.contains(document.activeElement)) $('game').focus({ preventScroll: true });
  showStats();
  draw();
}

function announce(text) {
  $('announce').textContent = text;
}

// MARK: - Starting

$('game').tabIndex = -1;
restore();
await loadBest();
new ResizeObserver(fit).observe($('game'));
// The observer's callbacks come with frames; these don't.
window.addEventListener('resize', fit);
brink.on('show', fit);
fit();
update();

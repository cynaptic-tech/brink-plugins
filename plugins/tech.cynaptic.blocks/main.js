/**
 * Blocks: a falling-block puzzle in a tab. The rules are in game.js; this module draws the game
 * on its canvases, takes the keys, runs the clock, and keeps the game in the tab's state, so a
 * game in progress comes back paused after Brink relaunches. The best score is kept in synced
 * storage, for every tab and Mac.
 *
 * The game pauses itself whenever the tab can't be seen or loses the keyboard, and never starts
 * again on its own.
 */
import {
  COLUMNS, HIDDEN_ROWS, PREVIEW, VISIBLE_ROWS, advance, decodeGame, encodeGame, hardDrop, holdPiece, landingY, level,
  newGame, pieceCells, rotate, shapeCells, shift,
} from './game.js';
import { localeTag } from './locale.js';

const $ = (id) => document.getElementById(id);

/** Holding ← or → moves once, then again after this long, then every `REPEAT`. */
const REPEAT_DELAY = 160;
const REPEAT = 45;
/** After a game ends, keys don't start another for this long, so a last drop doesn't. */
const END_PAUSE = 700;
/** Preview cells are this size of the well's. */
const PREVIEW_SCALE = 0.6;
/** A preview slot, in preview cells. */
const SLOT_WIDTH = 4;
const SLOT_HEIGHT = 2.6;

/** "ready" (no game yet), "playing", "paused" or "over". */
let phase = 'ready';
let game = null;
let endedAt = 0;
let best = 0;
let newBest = false;

// MARK: - Saving

function restore() {
  if (typeof brink.tab.state !== 'string') return;
  try {
    const saved = JSON.parse(brink.tab.state);
    const restored = typeof saved?.game === 'string' ? decodeGame(saved.game) : null;
    if (restored === null) return;
    game = restored;
    phase = game.over ? 'over' : 'paused';
  } catch {
    // A state this version can't read: start afresh.
  }
}

function save() {
  const state = game ? JSON.stringify({ game: encodeGame(game) }) : null;
  brink.tab.saveState(state).catch((error) => console.error('Blocks: saving the tab failed.', error));
}

async function loadBest() {
  try {
    const value = await brink.storage.synced.get('best');
    best = Number.isInteger(value) && value > 0 ? value : 0;
  } catch (error) {
    console.error('Blocks: reading the best score failed.', error);
  }
}

/** Keeps a new best score, unless another tab or Mac has kept a better one. */
async function saveBest(score) {
  try {
    const kept = await brink.storage.synced.get('best');
    if (Number.isInteger(kept) && kept >= score) return;
    await brink.storage.synced.set('best', score);
  } catch (error) {
    console.error('Blocks: saving the best score failed.', error);
  }
}

brink.on('storage', ({ area, key, value }) => {
  if (area !== 'synced' || key !== 'best') return;
  best = Math.max(best, Number.isInteger(value) ? value : 0);
  showStats();
});

// MARK: - Playing

function start() {
  if (phase === 'playing') return;
  if (phase === 'ready' || phase === 'over') {
    game = newGame(Math.random);
    newBest = false;
  }
  phase = 'playing';
  held.left = held.right = held.down = false;
  lastFrame = null;
  announce(game.lines === 0 && game.score === 0 ? 'New game' : 'Resumed');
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
    saveBest(best);
  }
  save();
  update();
  announce(`Game over. Score ${number(game.score)}${newBest ? ', a new best' : ''}.`);
}

/** After a piece locks: the end, a level, or just saving the game as it is now. */
function locked(result) {
  if (game.over) {
    end();
    return;
  }
  if (result.levelUp) announce(`Level ${level(game)}`);
  save();
  showStats();
  showStatus();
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

function frame(now) {
  if (phase !== 'playing') return;
  // A hidden tab's frames stop; a long gap isn't a long fall.
  const elapsed = lastFrame === null ? 0 : Math.min(now - lastFrame, 100);
  lastFrame = now;
  repeatShift(now);
  const result = advance(game, elapsed, Math.random, { softDrop: held.down });
  if (result) locked(result);
  draw();
  showStats();
  if (phase === 'playing') nextFrame();
}

// MARK: - Keys

const held = { left: false, right: false, down: false, direction: 0, since: 0, last: 0 };

/** Starts moving one way, as a key goes down: once now, then repeating while it's held. */
function startShift(direction) {
  held.direction = direction;
  held.since = held.last = performance.now();
  shift(game, direction);
}

function repeatShift(now) {
  if (held.direction === 0 || now - held.since < REPEAT_DELAY) return;
  while (now - held.last >= REPEAT) {
    held.last += REPEAT;
    if (!shift(game, held.direction)) break;
  }
}

/** A key let go: keep moving the other way if that key is still down. */
function stopShift() {
  held.direction = held.left ? -1 : held.right ? 1 : 0;
  held.since = held.last = performance.now();
}

const PLAY_KEYS = new Set(['Space', 'Enter', 'NumpadEnter', 'KeyP']);
/** The keys a game takes. Escape isn't one: Brink hides its panel, and the game pauses as the tab goes. */
const GAME_KEYS = new Set([
  'ArrowLeft', 'KeyA', 'ArrowRight', 'KeyD', 'ArrowDown', 'KeyS', 'ArrowUp', 'KeyX', 'KeyW', 'KeyZ', 'Space',
  'ShiftLeft', 'ShiftRight', 'KeyC', 'KeyP',
]);

document.addEventListener('keydown', (event) => {
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  // Keys meant for a button go to it.
  if (event.target instanceof HTMLButtonElement && (event.code === 'Space' || event.code === 'Enter')) return;
  if (phase !== 'playing') {
    if (!PLAY_KEYS.has(event.code)) return;
    event.preventDefault();
    if (event.repeat || (phase === 'over' && performance.now() - endedAt < END_PAUSE)) return;
    start();
    return;
  }
  // Marked handled before anything runs, so an error on the way never leaves macOS to beep for it.
  if (!GAME_KEYS.has(event.code)) return;
  event.preventDefault();
  switch (event.code) {
    case 'ArrowLeft':
    case 'KeyA':
      held.left = true;
      if (!event.repeat) startShift(-1);
      break;
    case 'ArrowRight':
    case 'KeyD':
      held.right = true;
      if (!event.repeat) startShift(1);
      break;
    case 'ArrowDown':
    case 'KeyS':
      held.down = true;
      break;
    case 'ArrowUp':
    case 'KeyX':
    case 'KeyW':
      if (!event.repeat) rotate(game, 1);
      break;
    case 'KeyZ':
      if (!event.repeat) rotate(game, -1);
      break;
    case 'Space':
      if (!event.repeat) {
        const result = hardDrop(game, Math.random);
        if (result) locked(result);
      }
      break;
    case 'ShiftLeft':
    case 'ShiftRight':
    case 'KeyC':
      if (!event.repeat && holdPiece(game, Math.random)) {
        if (game.over) end();
      }
      break;
    case 'KeyP':
      pause();
      break;
    default:
  }
  if (phase === 'playing') draw();
});

document.addEventListener('keyup', (event) => {
  switch (event.code) {
    case 'ArrowLeft':
    case 'KeyA':
      held.left = false;
      stopShift();
      break;
    case 'ArrowRight':
    case 'KeyD':
      held.right = false;
      stopShift();
      break;
    case 'ArrowDown':
    case 'KeyS':
      held.down = false;
      break;
    default:
  }
});

$('play').addEventListener('click', start);
$('new-game').addEventListener('click', () => {
  phase = 'ready';
  start();
});

// Out of sight or out of reach of the keys: pause.
brink.on('hide', pause);
window.addEventListener('blur', pause);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') pause();
});
brink.on('focus', () => $('game').focus({ preventScroll: true }));

// MARK: - Drawing

/**
 * The play area's colors: a light well with dark blocks, the same in light and dark mode, as a
 * game board is its own thing rather than part of Brink's look. The falling piece is the darkest,
 * so it stands apart from what has settled.
 */
const palette = {
  well: '#f4f4f1',
  grid: 'rgba(0, 0, 0, 0.06)',
  block: '#66666b',
  piece: '#1c1c1e',
  muted: '#bdbdc1',
};

let cell = 20;
const scale = () => window.devicePixelRatio || 1;

function sizeCanvas(canvas, width, height) {
  canvas.width = Math.round(width * scale());
  canvas.height = Math.round(height * scale());
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  const context = canvas.getContext('2d');
  context.setTransform(scale(), 0, 0, scale(), 0, 0);
  return context;
}

/** Sizes the well and previews to the tab: the biggest cell that fits with the sides. */
function fit() {
  const main = $('game');
  const style = getComputedStyle(main);
  const width = main.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  const height = main.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
  const gaps = 2 * (parseFloat(style.columnGap) || 10);
  const minimumSide = 76;
  let size = Math.min(height / VISIBLE_ROWS, (width - gaps - 2 * minimumSide) / COLUMNS);
  if (size * PREVIEW_SCALE * SLOT_WIDTH > minimumSide) {
    size = Math.min(height / VISIBLE_ROWS, (width - gaps) / (COLUMNS + 2 * PREVIEW_SCALE * SLOT_WIDTH));
  }
  // To the device pixel, not the whole point, so the well fills the tab's height or width.
  cell = Math.max(6, Math.floor(size * scale()) / scale());
  const side = Math.max(minimumSide, Math.ceil(cell * PREVIEW_SCALE * SLOT_WIDTH));
  document.documentElement.style.setProperty('--cell', `${cell}px`);
  document.documentElement.style.setProperty('--side', `${side}px`);
  draw();
}

/** One cell: a rounded square, filled or outlined. */
function drawCell(context, x, y, size, color, { outline = false } = {}) {
  const inset = Math.max(1, size * 0.06);
  const radius = Math.max(1.5, size * 0.18);
  context.beginPath();
  context.roundRect(x + inset, y + inset, size - 2 * inset, size - 2 * inset, radius);
  if (outline) {
    context.lineWidth = Math.max(1, size * 0.08);
    context.strokeStyle = color;
    context.stroke();
  } else {
    context.fillStyle = color;
    context.fill();
  }
}

function drawWell() {
  const width = cell * COLUMNS;
  const height = cell * VISIBLE_ROWS;
  const context = sizeCanvas($('well'), width, height);
  context.fillStyle = palette.well;
  context.fillRect(0, 0, width, height);
  context.fillStyle = palette.grid;
  for (let x = 1; x < COLUMNS; x++) context.fillRect(x * cell, 0, 1, height);
  for (let y = 1; y < VISIBLE_ROWS; y++) context.fillRect(0, y * cell, width, 1);
  if (!game) return;
  game.board.forEach((row, y) => {
    if (y < HIDDEN_ROWS) return;
    row.forEach((kind, x) => {
      if (kind) drawCell(context, x * cell, (y - HIDDEN_ROWS) * cell, cell, palette.block);
    });
  });
  if (game.over) return;
  // The piece's shadow where it would land, then the piece.
  const shadow = { ...game.piece, y: landingY(game) };
  context.globalAlpha = 0.45;
  for (const [x, y] of pieceCells(shadow)) {
    if (y >= HIDDEN_ROWS) drawCell(context, x * cell, (y - HIDDEN_ROWS) * cell, cell, palette.piece, { outline: true });
  }
  context.globalAlpha = 1;
  for (const [x, y] of pieceCells(game.piece)) {
    if (y >= HIDDEN_ROWS) drawCell(context, x * cell, (y - HIDDEN_ROWS) * cell, cell, palette.piece);
  }
}

/** A kind, centered in a preview slot whose top is at `top`. */
function drawPreviewPiece(context, kind, top, color) {
  const size = cell * PREVIEW_SCALE;
  const cells = shapeCells(kind, 0);
  const xs = cells.map(([x]) => x);
  const ys = cells.map(([, y]) => y);
  const width = (Math.max(...xs) - Math.min(...xs) + 1) * size;
  const height = (Math.max(...ys) - Math.min(...ys) + 1) * size;
  const left = (SLOT_WIDTH * size - width) / 2 - Math.min(...xs) * size;
  const offset = top + (SLOT_HEIGHT * size - height) / 2 - Math.min(...ys) * size;
  for (const [x, y] of cells) drawCell(context, left + x * size, offset + y * size, size, color);
}

function drawPreviews() {
  const size = cell * PREVIEW_SCALE;
  const hold = sizeCanvas($('hold'), SLOT_WIDTH * size, SLOT_HEIGHT * size);
  const next = sizeCanvas($('next'), SLOT_WIDTH * size, PREVIEW * SLOT_HEIGHT * size);
  // The previews are light, like the well, whatever the tab's background.
  for (const [context, canvas] of [[hold, $('hold')], [next, $('next')]]) {
    context.fillStyle = palette.well;
    context.beginPath();
    context.roundRect(0, 0, parseFloat(canvas.style.width), parseFloat(canvas.style.height), 6);
    context.fill();
  }
  if (!game) return;
  if (game.hold) drawPreviewPiece(hold, game.hold, 0, game.held ? palette.muted : palette.block);
  game.queue.slice(0, PREVIEW).forEach((kind, i) => drawPreviewPiece(next, kind, i * SLOT_HEIGHT * size, palette.block));
}

let drawnPreviews = '';

function draw() {
  drawWell();
  // The previews change only when a piece locks or is held.
  const previews = game ? `${cell}${game.hold}${game.held}${game.queue.slice(0, PREVIEW).join('')}` : `${cell}`;
  if (previews !== drawnPreviews) {
    drawPreviews();
    drawnPreviews = previews;
  }
}

// MARK: - Words

const numbers = new Intl.NumberFormat(localeTag(brink.locale.identifier));
const number = (value) => numbers.format(value);

function setText(id, text) {
  const element = $(id);
  if (element.textContent !== text) element.textContent = text;
}

function showStats() {
  setText('score', number(game?.score ?? 0));
  setText('lines', number(game?.lines ?? 0));
  setText('level', number(game ? level(game) : 1));
  setText('best', number(Math.max(best, game?.score ?? 0)));
}

let sentStatus;

/** The tab's status line, sent when a piece locks and the phase changes, not as a soft drop scores. */
function showStatus() {
  let status = '';
  if (game && phase !== 'ready') {
    status = `Score ${number(game.score)} · Level ${number(level(game))}`;
    if (phase === 'paused') status = `Paused · ${status}`;
    if (phase === 'over') status = `Game over · Score ${number(game.score)}`;
  }
  if (status !== sentStatus) brink.tab.setStatus(status);
  sentStatus = status;
}

/** The overlay, the stats and the well, for the phase. */
function update() {
  const overlay = $('overlay');
  overlay.hidden = phase === 'playing';
  $('new-game').hidden = phase !== 'paused';
  if (phase === 'ready') {
    setText('overlay-title', 'Blocks');
    setText('overlay-detail', 'Fit the falling pieces into full rows to clear them.');
    setText('play', 'Play');
  } else if (phase === 'paused') {
    setText('overlay-title', 'Paused');
    setText('overlay-detail', `Score ${number(game.score)}`);
    setText('play', 'Resume');
  } else if (phase === 'over') {
    setText('overlay-title', 'Game Over');
    setText('overlay-detail', `Score ${number(game.score)}${newBest ? ' · New best!' : ''}`);
    setText('play', 'Play Again');
  }
  if (phase === 'playing' && overlay.contains(document.activeElement)) $('game').focus({ preventScroll: true });
  showStats();
  showStatus();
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

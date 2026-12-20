// Mermaid's tab: the diagram's text on one side, drawn by Mermaid as it's typed on the other.
// The text is kept in brink.storage.synced under the tab's diagram ID, so it's on every Mac; the
// tab's state holds only that ID and which view it shows. Mermaid itself is mermaid/, Mermaid's
// own build as published (mermaid/README.md).

import mermaid from './mermaid/mermaid.esm.min.mjs';
import {
  SAMPLE,
  VIEWS,
  errorText,
  fileName,
  leftOutMessage,
  leftOutType,
  parseState,
  readStored,
  stateText,
  storageKey,
  titleOf,
} from './diagram.js';

const page = {
  root: document.querySelector('.mermaid-tab'),
  views: [...document.querySelectorAll('input[name="view"]')],
  source: document.getElementById('source'),
  diagram: document.getElementById('diagram'),
  empty: document.getElementById('empty'),
  error: document.getElementById('error'),
  saveSVG: document.getElementById('save-svg'),
  savePNG: document.getElementById('save-png'),
};

/** How long typing pauses before the diagram is drawn, and before the text is saved. */
const DRAW_DELAY = 250;
const SAVE_DELAY = 600;

let state = parseState(brink.tab.state);
let svg = null;
let drawn = 0;
let drawTimer = null;
let saveTimer = null;
let lastSaved = null;

// MARK: - Starting

async function start() {
  let stored = null;
  if (state) {
    stored = readStored(await brink.storage.synced.get(storageKey(state.id)));
  } else {
    state = { id: crypto.randomUUID(), view: 'both' };
    await brink.tab.saveState(stateText(state));
  }
  // A tab whose diagram was removed (from another Mac, say) starts again from the sample.
  const source = stored?.source ?? SAMPLE;
  page.source.value = source;
  lastSaved = stored ? source : null;
  if (!stored) await save();
  showView(state.view);
  await draw();
}

// MARK: - The view

function showView(view) {
  page.root.dataset.view = view;
  for (const input of page.views) input.checked = input.value === view;
}

for (const input of page.views) {
  input.addEventListener('change', async () => {
    if (!input.checked || !VIEWS.includes(input.value)) return;
    state.view = input.value;
    showView(state.view);
    await brink.tab.saveState(stateText(state));
    if (state.view !== 'diagram') page.source.focus();
  });
}

// MARK: - Typing and saving

page.source.addEventListener('input', () => {
  clearTimeout(drawTimer);
  drawTimer = setTimeout(draw, DRAW_DELAY);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, SAVE_DELAY);
});

// Tab indents by two spaces, as the diagram's text usually is, rather than leaving the field.
page.source.addEventListener('keydown', (event) => {
  if (event.key !== 'Tab' || event.metaKey || event.ctrlKey || event.altKey) return;
  event.preventDefault();
  const { selectionStart, selectionEnd, value } = page.source;
  if (event.shiftKey) {
    const lineStart = value.lastIndexOf('\n', selectionStart - 1) + 1;
    const indent = /^ {1,2}/.exec(value.slice(lineStart))?.[0].length ?? 0;
    if (indent === 0) return;
    page.source.setRangeText('', lineStart, lineStart + indent, 'preserve');
  } else {
    page.source.setRangeText('  ', selectionStart, selectionEnd, 'end');
  }
  page.source.dispatchEvent(new Event('input'));
});

async function save() {
  clearTimeout(saveTimer);
  const source = page.source.value;
  if (source === lastSaved) return;
  try {
    await brink.storage.synced.set(storageKey(state.id), { source, updated: Date.now() });
    lastSaved = source;
  } catch (error) {
    showError(error.code === 'too-large'
      ? 'This diagram is too long to save: Brink keeps up to 256 KB of text for each.'
      : `Couldn’t save the diagram: ${error.message}`);
  }
}

// Another tab of the same diagram (or another Mac, through sync) changed it: show its text,
// unless this tab has typing of its own not saved yet.
brink.on('storage', ({ area, key, value }) => {
  if (area !== 'synced' || key !== storageKey(state.id)) return;
  const stored = readStored(value);
  if (!stored || stored.source === page.source.value) return;
  if (page.source.value !== lastSaved) return;
  const { selectionStart, selectionEnd } = page.source;
  page.source.value = stored.source;
  page.source.setSelectionRange(Math.min(selectionStart, stored.source.length), Math.min(selectionEnd, stored.source.length));
  lastSaved = stored.source;
  draw();
});

// MARK: - Drawing

/** Brink sets `color-scheme` on the page to light or dark; outside Brink, the browser's setting. */
function isDark() {
  const scheme = getComputedStyle(document.documentElement).colorScheme;
  if (scheme.includes('dark')) return true;
  if (scheme.includes('light')) return false;
  return matchMedia('(prefers-color-scheme: dark)').matches;
}

async function draw() {
  clearTimeout(drawTimer);
  const source = page.source.value;
  const run = ++drawn;
  const title = titleOf(source);
  await brink.tab.setTitle(title ?? 'Mermaid');

  if (source.trim() === '') {
    svg = null;
    page.diagram.replaceChildren();
    page.empty.hidden = false;
    hideError();
    updateButtons();
    return;
  }
  page.empty.hidden = true;

  const missing = leftOutType(source);
  if (missing) {
    page.diagram.classList.add('stale');
    showError(leftOutMessage(missing));
    return;
  }

  try {
    mermaid.initialize({ startOnLoad: false, theme: isDark() ? 'dark' : 'default' });
    const result = await mermaid.render(`diagram-${run}`, source);
    if (run !== drawn) return;
    svg = result.svg;
    page.diagram.innerHTML = svg;
    page.diagram.classList.remove('stale');
    hideError();
  } catch (error) {
    if (run !== drawn) return;
    // Keep the last diagram that drew, faded, while the text has an error.
    page.diagram.classList.toggle('stale', svg !== null);
    showError(errorText(error));
  }
  updateButtons();
}

brink.on('theme', () => draw());

function showError(text) {
  page.error.textContent = text;
  page.error.hidden = false;
}

function hideError() {
  page.error.hidden = true;
  page.error.textContent = '';
}

function updateButtons() {
  const usable = svg !== null && !page.diagram.classList.contains('stale');
  page.saveSVG.disabled = !usable;
  page.savePNG.disabled = !usable;
}

// MARK: - Saving files

function download(url, name) {
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
}

page.saveSVG.addEventListener('click', () => {
  if (!svg) return;
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  download(url, fileName(titleOf(page.source.value), 'svg'));
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
});

// PNG at twice the drawn size, for a sharp picture on a Retina display, on the tab's background.
page.savePNG.addEventListener('click', async () => {
  const element = page.diagram.querySelector('svg');
  if (!svg || !element) return;
  const box = element.getBoundingClientRect();
  const width = Math.ceil(element.viewBox.baseVal?.width || box.width);
  const height = Math.ceil(element.viewBox.baseVal?.height || box.height);
  const scale = 2;
  const image = new Image();
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = width * scale;
    canvas.height = height * scale;
    const context = canvas.getContext('2d');
    context.fillStyle = getComputedStyle(document.body).backgroundColor;
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const png = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    const pngURL = URL.createObjectURL(png);
    download(pngURL, fileName(titleOf(page.source.value), 'png'));
    setTimeout(() => URL.revokeObjectURL(pngURL), 10_000);
  } catch (error) {
    showError(`Couldn’t make the PNG: ${error.message}`);
  } finally {
    URL.revokeObjectURL(url);
  }
});

// Save what's typed before the page goes (Brink keeps the page while the tab is open, but a
// relaunch or an update reloads it).
brink.on('hide', () => save());
addEventListener('pagehide', () => save());

start();

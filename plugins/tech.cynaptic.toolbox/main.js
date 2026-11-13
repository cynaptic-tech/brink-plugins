/**
 * Toolbox: encode and decode in a tab. One input and one output, converting as the user types,
 * with the tool (tools/), its direction and options kept in the tab's state (state.js), never the
 * input or output. Detection (detect.js) suggests a tool; the views (views.js) draw the output.
 * This module wires the page: controls, live conversion, Copy, files, the state and the title.
 */
import { SIZE_LIMIT, ToolError, countCharacters, errorText, utf8Length, utf8Text } from './bytes.js';
import { suggest } from './detect.js';
import { parseState, stateFor, withOption, withTool } from './state.js';
import { TOOLS, isCheckbox, toolById, visibleOptions } from './tools/index.js';
import {
  cutText, formatSize, plural, renderBinary, renderJwt, renderQuery, renderText, renderUnicode,
} from './views.js';

const $ = (id) => document.getElementById(id);

/** Inputs bigger than this convert once typing pauses, for `PAUSE` milliseconds. */
const LIVE_LIMIT = 100 * 1024;
const PAUSE = 300;

let settings = parseState(brink.tab.state);
/** A file picked with Open File…, `{ name, bytes }`, in place of the text; or null. */
let file = null;
/** Each conversion's number; only the latest one's result is shown. */
let sequence = 0;
let running = false;
/** What Copy and Swap take: the output's text (all of it), or null for none or binary data. */
let outputText = null;
let blobURL = null;
let pauseTimer = null;

const tool = () => toolById(settings.tool);
const options = () => settings.options[settings.tool][settings.direction];

/**
 * Entities decoded by the browser's own parser: a text area's content is RCDATA, so entities
 * decode and tags stay text. It's in a document of its own, with no window, so nothing in it
 * loads or runs either way.
 */
const inert = document.implementation.createHTMLDocument('');
function decodeEntities(text) {
  const area = inert.createElement('textarea');
  area.innerHTML = text;
  return area.value;
}

const env = {
  decodeEntities,
  get locale() {
    return brink.locale;
  },
  now: () => Date.now(),
};

// MARK: - The state and the title

function save() {
  brink.tab.saveState(stateFor(settings)).catch((error) => console.error('Toolbox: saving the tab failed.', error));
}

let sentTitle;
function updateTitle() {
  if (tool().name === sentTitle) return;
  sentTitle = tool().name;
  brink.tab.setTitle(sentTitle);
}

// MARK: - Controls

function buildToolMenu() {
  for (const each of TOOLS) {
    const option = document.createElement('option');
    option.value = each.id;
    option.textContent = each.name;
    $('tool').append(option);
  }
}

/** One option's control: a checkbox, a segmented choice, or a menu for more than three values. */
function optionControl(option, value) {
  const name = `option-${option.id}`;
  if (isCheckbox(option)) {
    const label = document.createElement('label');
    label.className = 'check';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = value === true;
    box.addEventListener('change', () => changeOption(option.id, box.checked));
    label.append(box, ` ${option.label}`);
    return label;
  }
  const group = document.createElement('div');
  group.className = 'option';
  const title = document.createElement('span');
  title.className = 'option-label';
  title.id = `${name}-label`;
  title.textContent = option.label;
  group.append(title);
  const labels = option.labels ?? option.values.map(String);
  if (option.values.length > 3) {
    const select = document.createElement('select');
    select.setAttribute('aria-labelledby', title.id);
    option.values.forEach((each, i) => {
      const item = document.createElement('option');
      item.value = String(i);
      item.textContent = labels[i];
      item.selected = each === value;
      select.append(item);
    });
    select.addEventListener('change', () => changeOption(option.id, option.values[Number(select.value)]));
    group.append(select);
    return group;
  }
  const segmented = document.createElement('div');
  segmented.className = 'segmented';
  segmented.setAttribute('role', 'radiogroup');
  segmented.setAttribute('aria-labelledby', title.id);
  option.values.forEach((each, i) => {
    const label = document.createElement('label');
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = name;
    radio.checked = each === value;
    radio.addEventListener('change', () => changeOption(option.id, each));
    const text = document.createElement('span');
    text.textContent = labels[i];
    label.append(radio, text);
    segmented.append(label);
  });
  group.append(segmented);
  return group;
}

function buildOptions() {
  const values = options();
  const shown = visibleOptions(tool(), settings.direction, values);
  $('options').replaceChildren(...shown.map((option) => optionControl(option, values[option.id])));
  $('options').hidden = shown.length === 0;
}

/** Shows the settings in the controls: the tool, the direction, the options and Open File…. */
function showSettings() {
  $('tool').value = settings.tool;
  for (const radio of document.querySelectorAll('input[name="direction"]')) {
    radio.checked = radio.value === settings.direction;
    radio.disabled = !tool().directions.includes(radio.value);
  }
  buildOptions();
  const takesFile = tool().takesFile && settings.direction === 'encode';
  if (!takesFile && file) clearFile(false);
  $('open-file').hidden = !takesFile;
  updateTitle();
}

function change(newSettings) {
  settings = newSettings;
  save();
  showSettings();
  convert();
}

function changeOption(id, value) {
  change(withOption(settings, id, value));
}

$('tool').addEventListener('change', () => change(withTool(settings, $('tool').value)));
for (const radio of document.querySelectorAll('input[name="direction"]')) {
  radio.addEventListener('change', () => change({ ...settings, direction: radio.value }));
}

// MARK: - Converting

/** The input's length under it: characters and UTF-8 bytes, or the file's size. */
function showInputLength(text) {
  if (file) {
    $('input-length').textContent = '';
    return;
  }
  $('input-length').textContent = text === '' ? '' : `${plural(countCharacters(text), 'character')} · ${plural(utf8Length(text), 'byte')}`;
}

/** Converts now, or once typing pauses for a big input. */
function scheduleConvert() {
  clearTimeout(pauseTimer);
  if (!file && $('input').value.length > LIVE_LIMIT) {
    running = true;
    updateButtons();
    pauseTimer = setTimeout(convert, PAUSE);
  } else {
    convert();
  }
}

$('input').addEventListener('input', scheduleConvert);

/** Converts the input with the tool, showing the result if no later conversion has started. */
async function convert() {
  clearTimeout(pauseTimer);
  const id = ++sequence;
  const current = tool();
  const direction = settings.direction;
  const text = $('input').value;
  const input = file ? file.bytes : text;
  showInputLength(text);
  // Over the limit, nothing is converted or detected.
  const size = file ? file.bytes.length : utf8Length(text);
  if (size > SIZE_LIMIT) {
    running = false;
    showSuggestion(null);
    showError('This is over 10 MB, the most Toolbox converts.');
    return;
  }
  showSuggestion(file ? null : suggest(text, { tool: current.id, direction }));

  if (!file && text === '') {
    running = false;
    showNothing();
    return;
  }

  running = true;
  updateButtons();
  let result;
  try {
    result = await current[direction](input, options(), env);
  } catch (error) {
    if (id !== sequence) return;
    running = false;
    if (error instanceof ToolError) {
      showError(errorText(error));
    } else {
      console.error('Toolbox: converting failed.', error);
      showError('Couldn’t convert this.');
    }
    return;
  }
  if (id !== sequence) return;
  running = false;
  showResult(result);
}

// MARK: - The output

function clearOutput() {
  if (blobURL) URL.revokeObjectURL(blobURL);
  blobURL = null;
  outputText = null;
  $('output').replaceChildren();
  $('output').hidden = false;
  $('heading').hidden = true;
  $('notes').replaceChildren();
  $('notes').hidden = true;
  $('error').textContent = '';
  $('output-length').textContent = '';
  $('copy').hidden = false;
}

function showNothing() {
  clearOutput();
  updateButtons();
}

function showError(message) {
  clearOutput();
  $('output').hidden = true;
  $('error').textContent = `⚠︎ ${message}`;
  updateButtons();
}

/** Notes under the output; one with an action (Decode Again) gets its button. */
function showNotes(notes) {
  for (const note of notes) {
    const item = document.createElement('li');
    item.textContent = note.text;
    if (note.action === 'again') {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'link';
      button.textContent = note.label;
      button.addEventListener('click', decodeAgain);
      item.append(' ', button);
    }
    $('notes').append(item);
  }
  $('notes').hidden = $('notes').children.length === 0;
}

/** Text in the output, the first 10 MB of it shown; Copy and Swap take all of it. */
function showText(text, render) {
  outputText = text;
  const shown = cutText(text, SIZE_LIMIT);
  render(shown);
  $('output-length').textContent = plural(countCharacters(text), 'character');
  return shown.length < text.length ? [{ text: 'Showing the first 10 MB; Copy copies all of it.' }] : [];
}

function showResult(result) {
  clearOutput();
  let notes = result.notes ?? [];
  if (result.heading) {
    $('heading').textContent = result.heading;
    $('heading').hidden = false;
  }
  if (result.kind === 'text') {
    notes = [...showText(result.text, (text) => renderText($('output'), text)), ...notes];
  } else if (result.kind === 'bytes') {
    const text = utf8Text(result.bytes);
    if (text !== null) {
      notes = [...showText(text, (shown) => renderText($('output'), shown)), ...notes];
    } else {
      blobURL = URL.createObjectURL(new Blob([result.bytes]));
      renderBinary($('output'), { bytes: result.bytes, url: blobURL });
      $('output-length').textContent = formatSize(result.bytes.length);
    }
  } else if (result.view === 'jwt') {
    // Each part has its own Copy.
    renderJwt($('output'), result.data, copyText);
    $('copy').hidden = true;
  } else if (result.view === 'unicode') {
    notes = [...showText(result.data.text, (text) => renderUnicode($('output'), { ...result.data, text })), ...notes];
  } else if (result.view === 'query') {
    notes = [...showText(result.data.text, (text) => renderQuery($('output'), { ...result.data, text })), ...notes];
  }
  showNotes(notes);
  updateButtons();
}

// MARK: - Copy, Swap and Decode Again

/** Enables Copy and Swap for what's shown. */
function updateButtons() {
  const current = tool();
  $('copy').disabled = running || outputText === null;
  $('swap').disabled = running || outputText === null || file !== null || current.directions.length < 2;
}

/**
 * Copies text, synchronously in the click (WebKit wants the click for it). The button says
 * Copied for a moment; a failure shows in the error line.
 */
function copyText(text, button) {
  const done = () => {
    button.textContent = 'Copied';
    setTimeout(() => {
      button.textContent = 'Copy';
    }, 1500);
  };
  const failed = () => {
    $('error').textContent = '⚠︎ Couldn’t copy.';
  };
  try {
    navigator.clipboard.writeText(text).then(done, failed);
  } catch {
    failed();
  }
}

$('copy').addEventListener('click', () => {
  if (outputText !== null) copyText(outputText, $('copy'));
});

/** The output becomes the input; the direction flips, or stays for Decode Again. */
function useOutput(flip) {
  if (outputText === null) return;
  $('input').value = outputText;
  if (flip) change({ ...settings, direction: settings.direction === 'encode' ? 'decode' : 'encode' });
  else convert();
  $('input').focus();
}

$('swap').addEventListener('click', () => useOutput(true));

function decodeAgain() {
  useOutput(false);
}

// MARK: - The suggestion

let suggestion = null;

function showSuggestion(next) {
  suggestion = next;
  $('suggestion').hidden = next === null;
  if (next === null) return;
  $('suggestion-text').textContent = `Looks like ${next.what}`;
  $('suggestion-action').textContent = `Decode as ${toolById(next.tool).name}`;
}

$('suggestion-action').addEventListener('click', () => {
  if (suggestion) change(withTool(settings, suggestion.tool, suggestion.direction));
  $('input').focus();
});

// MARK: - Files

$('open-file').addEventListener('click', () => $('file-input').click());

$('file-input').addEventListener('change', async () => {
  const [picked] = $('file-input').files;
  $('file-input').value = '';
  if (!picked) return;
  if (picked.size > SIZE_LIMIT) {
    showError(`“${picked.name}” is over 10 MB, the most Toolbox converts.`);
    return;
  }
  let bytes;
  try {
    bytes = new Uint8Array(await picked.arrayBuffer());
  } catch {
    showError(`Couldn’t read “${picked.name}”.`);
    return;
  }
  file = { name: picked.name, bytes };
  $('file-name').textContent = `${picked.name}, ${formatSize(bytes.length)}`;
  $('file').hidden = false;
  $('input').hidden = true;
  $('clear-file').focus();
  convert();
});

/** Back to the text area. */
function clearFile(again = true) {
  file = null;
  $('file').hidden = true;
  $('input').hidden = false;
  if (again) {
    $('input').focus();
    convert();
  }
}

$('clear-file').addEventListener('click', () => clearFile());

// MARK: - Starting

brink.on('focus', () => {
  if (!file) $('input').focus();
});

buildToolMenu();
showSettings();
convert();
$('input').focus();

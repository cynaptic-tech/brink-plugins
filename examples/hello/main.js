/**
 * Hello, an example plugin: it exercises the harness and shows the shape of a plugin. It shows
 * its tab's saved state and lets you save another, keeps a count in synced storage and puts it
 * in the tab's title, lists the events Brink sends, and follows the theme through Brink's CSS
 * variables.
 */
import { appendRecent, countFrom, describeState, titleFor } from './hello.js';

const $ = (id) => document.getElementById(id);
const { plugin, tab, storage } = brink;

$('about').textContent = `${plugin.id} ${plugin.version}`;

// MARK: - The count

let count = countFrom(await storage.synced.get('count'));

function showCount() {
  $('count').textContent = String(count);
  tab.setTitle(titleFor(count));
}

async function setCount(value) {
  count = value;
  showCount();
  await storage.synced.set('count', count);
  tab.setStatus(`Count saved at ${new Date().toLocaleTimeString()}`);
}

$('add').addEventListener('click', () => setCount(count + 1));
$('reset').addEventListener('click', () => setCount(0));

// Another Hello tab changed the count.
brink.on('storage', ({ area, key, value }) => {
  if (area === 'synced' && key === 'count') {
    count = countFrom(value);
    showCount();
  }
});

showCount();

// MARK: - Tab state

function showState() {
  $('state').textContent = describeState(tab.state);
}

$('state-input').value = tab.state ?? '';
$('state-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    await tab.saveState($('state-input').value || null);
  } catch (error) {
    tab.setStatus(error.message);
  }
  showState();
});

showState();

// MARK: - Theme and events

let events = [];

function showScheme() {
  $('scheme').textContent = getComputedStyle(document.documentElement).colorScheme || 'light';
}

function record(name) {
  events = appendRecent(events, `${new Date().toLocaleTimeString()} ${name}`);
  $('events').replaceChildren(...events.map((text) => {
    const item = document.createElement('li');
    item.textContent = text;
    return item;
  }));
  $('visible').textContent = tab.visible ? 'The tab is visible.' : 'The tab is hidden.';
}

brink.on('theme', ({ colorScheme }) => {
  showScheme();
  record(`theme (${colorScheme})`);
});
for (const name of ['show', 'hide', 'focus']) brink.on(name, () => record(name));

showScheme();
$('visible').textContent = tab.visible ? 'The tab is visible.' : 'The tab is hidden.';

// MARK: - Busy and alerts

$('busy').addEventListener('change', () => {
  tab.setBusy($('busy').checked ? 'Hello is busy (the example\'s checkbox is on)' : null);
});

$('alert').addEventListener('click', async () => {
  await brink.alert({ title: 'Hello', message: `The count is ${count}.` });
  tab.setStatus('The alert was dismissed.');
});

/**
 * The harness page: shows a plugin in a frame the way Brink shows it in a tab, with controls for
 * what Brink does to a tab: its saved state, the theme and the clock, show, hide and focus,
 * storage, closing. The stand-in API in the frame (brink-stub.js) talks to this page with
 * messages, as the real one talks to Brink; tools/serve.mjs serves both, from one origin.
 */

const $ = (id) => document.getElementById(id);
const frame = $('plugin');
const settingsKey = 'brink-harness/settings';

const info = await (await fetch('/__brink/info')).json();
const manifest = info.manifest ?? {};
const pluginId = manifest.id ?? 'unknown';
// Where brink-stub.js keeps the tab's state and the plugin's storage.
const stateKey = `brink-session/${pluginId}/state`;
const storagePrefix = `brink-storage/${pluginId}/`;
const STORAGE_LIMIT = 20 * 1024 * 1024;

const settings = {
  colorScheme: matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
  accent: '#8b5cf6',
  fontSize: 14,
  // brink.locale's clock: 'browser' (what the browser's locale uses), '12' or '24'.
  clock: 'browser',
  ...readSettings(),
};
let visible = true;
let closed = false;
let frameFocused = false;
/** What the plugin set since its page loaded. */
const tab = { title: null, status: null, busy: null };

// What the stub reads as it starts, before the plugin's scripts run.
window.brinkHarness = Object.freeze({
  boot: () => JSON.stringify({ visible, theme: theme(), locale: locale() }),
});

// MARK: - Messages from the stub

window.addEventListener('message', (event) => {
  if (event.origin !== location.origin || event.source !== frame.contentWindow) return;
  const message = event.data?.brinkStub;
  if (!message) return;
  switch (message.type) {
    case 'hello':
      // A page of the plugin started: it has set nothing yet.
      Object.assign(tab, { title: null, status: null, busy: null });
      addLog(`page loaded: ${new URL(frame.contentWindow.location.href).pathname}`);
      renderTab();
      break;
    case 'title':
      tab.title = message.title;
      renderTab();
      break;
    case 'status':
      tab.status = message.status;
      renderTab();
      break;
    case 'busy':
      tab.busy = message.busy;
      renderTab();
      break;
    case 'state':
      renderTab();
      break;
    case 'log':
      addLog(message.text);
      break;
    case 'alert':
      showAlert(message.title, message.message).then(() => reply(message.request, true));
      break;
    case 'open':
      reply(message.request, openURL(message.url, message.askFirst));
      break;
  }
});

function reply(request, result) {
  frame.contentWindow?.postMessage({ brinkHarness: { type: 'reply', request, result } }, location.origin);
}

function send(message) {
  if (!closed) frame.contentWindow?.postMessage({ brinkHarness: message }, location.origin);
}

// MARK: - The tab

function loadFrame() {
  closed = false;
  $('closed-cover').hidden = true;
  frame.src = `/${info.entry.split('/').map(encodeURIComponent).join('/')}`;
}

function reloadFrame() {
  if (closed || !frame.contentWindow || frame.contentWindow.location.href === 'about:blank') loadFrame();
  else frame.contentWindow.location.reload();
}

function savedState() {
  try {
    return sessionStorage.getItem(stateKey);
  } catch {
    return null;
  }
}

function renderTab() {
  $('tab-symbol').textContent = manifest.symbol ?? '?';
  $('tab-title').textContent = tab.title || manifest.name || pluginId;
  $('tab-status').textContent = tab.status ?? '';
  $('tab-busy').hidden = !tab.busy;
  $('tab-busy').title = tab.busy ?? '';
  $('fact-title').textContent = tab.title === null ? `not set (shows "${manifest.name}")` : JSON.stringify(tab.title);
  $('fact-status').textContent = tab.status === null ? 'not set' : JSON.stringify(tab.status);
  $('fact-busy').textContent = tab.busy === null ? 'not set' : JSON.stringify(tab.busy);
  const state = savedState();
  $('fact-state').textContent = state === null ? 'null (a new tab)' : JSON.stringify(state);
  $('fact-visible').textContent = visible ? 'yes' : 'no';
  $('toggle-visible').textContent = visible ? 'Hide tab' : 'Show tab';
  $('hidden-cover').hidden = visible || closed;
}

$('reload').addEventListener('click', reloadFrame);

$('reload-new').addEventListener('click', () => {
  sessionStorage.removeItem(stateKey);
  reloadFrame();
  renderTab();
});

$('restore').addEventListener('click', () => {
  const value = $('state-input').value;
  if (new TextEncoder().encode(value).length > 4096) {
    addLog('That state is over 4 KB, more than Brink keeps.');
    return;
  }
  // Brink keeps "" as null, a new tab's state.
  if (value === '') sessionStorage.removeItem(stateKey);
  else sessionStorage.setItem(stateKey, value);
  reloadFrame();
  renderTab();
});

$('close-tab').addEventListener('click', () => {
  if (closed) return;
  if (tab.busy && !confirm(`Brink asks before closing this tab:\n\n${tab.busy}\n\nClose it anyway?`)) return;
  closed = true;
  frame.src = 'about:blank';
  sessionStorage.removeItem(stateKey);
  Object.assign(tab, { title: null, status: null, busy: null });
  $('closed-cover').hidden = false;
  addLog('tab closed');
  renderTab();
});

$('reopen').addEventListener('click', loadFrame);

// MARK: - Events

function sendEvent(name) {
  addLog(`→ ${name}`);
  send({ type: 'event', name });
}

$('toggle-visible').addEventListener('click', () => {
  visible = !visible;
  sendEvent(visible ? 'show' : 'hide');
  renderTab();
});

$('focus').addEventListener('click', () => {
  frame.contentWindow?.focus();
});

// The frame took the keyboard focus (a click into it, or Focus tab): Brink sends focus.
window.addEventListener('blur', () => {
  setTimeout(() => {
    if (document.activeElement === frame && !frameFocused && !closed) {
      frameFocused = true;
      sendEvent('focus');
    }
  });
});
window.addEventListener('focus', () => {
  frameFocused = false;
});

// MARK: - The theme

function readSettings() {
  try {
    return JSON.parse(localStorage.getItem(settingsKey)) ?? {};
  } catch {
    return {};
  }
}

function applySettings() {
  document.documentElement.dataset.theme = settings.colorScheme;
  document.documentElement.style.setProperty('--accent', settings.accent);
  for (const radio of document.querySelectorAll('input[name="scheme"]')) radio.checked = radio.value === settings.colorScheme;
  $('accent').value = settings.accent;
  $('font-size').value = settings.fontSize;
  for (const radio of document.querySelectorAll('input[name="clock"]')) radio.checked = radio.value === settings.clock;
}

/** The theme as Brink sends it: the settings without the clock. */
function theme() {
  const { colorScheme, accent, fontSize } = settings;
  return { colorScheme, accent, fontSize };
}

function themeChanged() {
  localStorage.setItem(settingsKey, JSON.stringify(settings));
  applySettings();
  addLog(`→ theme (${settings.colorScheme}, accent ${settings.accent}, ${settings.fontSize}px)`);
  send({ type: 'theme', theme: theme() });
}

for (const radio of document.querySelectorAll('input[name="scheme"]')) {
  radio.addEventListener('change', () => {
    settings.colorScheme = radio.value;
    themeChanged();
  });
}
$('accent').addEventListener('change', () => {
  settings.accent = $('accent').value;
  themeChanged();
});
$('font-size').addEventListener('change', () => {
  const size = Number($('font-size').value);
  if (!Number.isFinite(size) || size < 9 || size > 36) return;
  settings.fontSize = size;
  themeChanged();
});

// MARK: - The locale

/** Whether the browser's locale uses a 12-hour clock, as `Intl` reports it (worked out as brink-stub.js does). */
function browserTwelveHour() {
  const { hourCycle, hour12 } = new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions();
  if (hourCycle) return hourCycle === 'h11' || hourCycle === 'h12';
  return Boolean(hour12);
}

/**
 * The identifier from the harness's address (`?locale=en_US`), to try a plugin with what some Macs
 * give, which needn't be a tag `Intl` takes.
 */
const localeOverride = new URLSearchParams(location.search).get('locale');

/** `brink.locale` as the clock setting makes it: the browser's locale, with its own clock or the one picked. */
function locale() {
  return {
    identifier: localeOverride ?? new Intl.DateTimeFormat().resolvedOptions().locale,
    hour12: settings.clock === 'browser' ? browserTwelveHour() : settings.clock === '12',
  };
}

for (const radio of document.querySelectorAll('input[name="clock"]')) {
  radio.addEventListener('change', () => {
    settings.clock = radio.value;
    localStorage.setItem(settingsKey, JSON.stringify(settings));
    applySettings();
    const value = locale();
    addLog(`→ locale (${value.identifier}, ${value.hour12 ? '12' : '24'}-hour)`);
    send({ type: 'locale', locale: value });
  });
}

// MARK: - Storage

const byteLength = (text) => new TextEncoder().encode(text).length;

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

/** The plugin's keys in one area: `[{ key, json, size }]`, sorted by key. */
function readArea(area) {
  const prefix = `${storagePrefix}${area}/`;
  const entries = [];
  for (let i = 0; i < localStorage.length; i++) {
    const name = localStorage.key(i);
    if (!name.startsWith(prefix)) continue;
    const key = name.slice(prefix.length);
    const json = localStorage.getItem(name) ?? '';
    entries.push({ key, json, size: byteLength(key) + byteLength(json) });
  }
  return entries.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

function renderStorage() {
  const container = $('storage-areas');
  container.replaceChildren();
  let total = 0;
  for (const area of ['synced', 'local']) {
    const entries = readArea(area);
    total += entries.reduce((sum, entry) => sum + entry.size, 0);

    const section = document.createElement('div');
    section.className = 'area';
    const header = document.createElement('div');
    header.className = 'area-header';
    const title = document.createElement('strong');
    title.textContent = `${area} · ${entries.length} key${entries.length === 1 ? '' : 's'}`;
    const clear = document.createElement('button');
    clear.type = 'button';
    clear.textContent = 'Clear';
    clear.title = `Remove every ${area} key, as another tab of the plugin might`;
    clear.disabled = entries.length === 0;
    clear.addEventListener('click', () => {
      for (const entry of entries) localStorage.removeItem(`${storagePrefix}${area}/${entry.key}`);
      addLog(`storage.${area} cleared from the harness`);
      renderStorage();
    });
    header.append(title, clear);
    section.append(header);

    if (entries.length > 0) {
      const table = document.createElement('table');
      table.innerHTML = '<thead><tr><th class="key">Key</th><th>Value</th>' +
        '<th class="size">Size</th><th class="actions"></th></tr></thead>';
      const body = document.createElement('tbody');
      for (const entry of entries) {
        const row = document.createElement('tr');
        const key = document.createElement('td');
        key.className = 'key';
        key.append(code(entry.key));
        const value = document.createElement('td');
        value.append(code(entry.json.length > 2000 ? `${entry.json.slice(0, 2000)}…` : entry.json));
        const size = document.createElement('td');
        size.className = 'size';
        size.textContent = formatBytes(entry.size);
        const actions = document.createElement('td');
        actions.className = 'actions';
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.textContent = 'Remove';
        remove.addEventListener('click', () => {
          localStorage.removeItem(`${storagePrefix}${area}/${entry.key}`);
          addLog(`storage.${area} "${entry.key}" removed from the harness`);
          renderStorage();
        });
        actions.append(remove);
        row.append(key, value, size, actions);
        body.append(row);
      }
      table.append(body);
      section.append(table);
    }
    container.append(section);
  }
  $('storage-total').textContent = `Using ${formatBytes(total)} of ${formatBytes(STORAGE_LIMIT)}. Kept in this browser's localStorage.`;
}

function code(text) {
  const element = document.createElement('code');
  element.textContent = text;
  return element;
}

// The frame (or this page in another browser tab) changed storage or the tab's state.
window.addEventListener('storage', (event) => {
  if (event.key === null || event.key.startsWith(storagePrefix)) renderStorage();
  if (event.key === null || event.key === stateKey) renderTab();
});

// MARK: - Alerts and links

let alertQueue = Promise.resolve();

/** Shows `brink.alert`'s pop-up; resolves when it's dismissed. Alerts wait their turn. */
function showAlert(title, message) {
  alertQueue = alertQueue.then(() => new Promise((resolve) => {
    $('alert-title').textContent = title;
    $('alert-message').textContent = message;
    $('alert').addEventListener('close', () => resolve(), { once: true });
    $('alert').showModal();
  }));
  return alertQueue;
}

/** Opens a URL as Brink would hand it to the Mac; resolves to whether it was opened. */
function openURL(url, askFirst) {
  if (askFirst && !confirm(`The plugin wants to open:\n\n${url}\n\nBrink asks first for links that aren't web or email links. Open it?`)) {
    addLog(`declined to open ${url}`);
    return false;
  }
  window.open(url, '_blank', 'noopener');
  addLog(`opened ${url} (if a pop-up blocker stopped it, open it from here)`, url);
  return true;
}

// MARK: - The log

function addLog(text, link) {
  const list = $('log');
  const item = document.createElement('li');
  const time = document.createElement('time');
  time.textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  item.append(time, text);
  if (link) {
    const anchor = document.createElement('a');
    anchor.href = link;
    anchor.target = '_blank';
    anchor.rel = 'noopener';
    anchor.textContent = ' ↗';
    item.append(anchor);
  }
  list.append(item);
  while (list.children.length > 500) list.firstElementChild.remove();
  list.scrollTop = list.scrollHeight;
}

$('clear-log').addEventListener('click', () => $('log').replaceChildren());

// MARK: - Start

function renderHeader() {
  document.title = `${manifest.name ?? pluginId} · Brink plugin harness`;
  $('plugin-name').textContent = manifest.name ?? pluginId;
  const parts = [pluginId, manifest.version, manifest.network ? 'uses the network' : 'no network'];
  $('plugin-about').textContent = `${parts.filter(Boolean).join(' · ')}${manifest.summary ? ` — ${manifest.summary}` : ''}`;
  $('csp').textContent = info.contentSecurityPolicy;

  const problems = [
    ...info.errors.map((item) => ({ ...item, kind: 'error' })),
    ...info.warnings.map((item) => ({ ...item, kind: 'warning' })),
  ];
  $('problems').hidden = problems.length === 0;
  $('problem-list').replaceChildren(...problems.map((item) => {
    const entry = document.createElement('li');
    entry.className = item.kind;
    const where = item.file === '.' ? '' : `${item.file}${item.line ? `:${item.line}` : ''}: `;
    entry.textContent = `${item.kind === 'warning' ? 'warning: ' : ''}${where}${item.message}`;
    return entry;
  }));
}

renderHeader();
applySettings();
renderTab();
renderStorage();
$('state-input').value = savedState() ?? '';
loadFrame();

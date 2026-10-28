/**
 * A stand-in for Brink's API, version 1 (`window.brink`, described in docs/api.md), for trying a
 * plugin in a browser. tools/serve.mjs puts it first in every page of the package, before the
 * page's own scripts, as Brink injects the real one at document start.
 *
 * It does what Brink does, as far as a browser can:
 * - storage is kept in the browser's localStorage, per plugin and area, with Brink's limits (the
 *   browser's own quota, a few megabytes, may run out first);
 * - the tab's state is kept in sessionStorage, so it survives reloading the page, as a tab's
 *   state survives relaunching Brink;
 * - `brink.fetch` goes through the harness server, which applies Brink's rules;
 * - the theme's CSS variables are set on the page's root element;
 * - `brink.locale` is the browser's locale, with the 12- or 24-hour clock the harness picks (by
 *   default the browser's, as `Intl` reports it);
 * - links and `window.open` leaving the package go to `brink.open`, as Brink sends them to the
 *   Mac's default apps.
 *
 * Inside the harness page (harness/index.html) the harness shows what the plugin sets (title,
 * status, busy text, alerts) and sends it events. Opened by itself, the page still works: the
 * stub logs what the harness would show.
 *
 * It's a plain script rather than a module so that it runs before any of the page's modules.
 */
(() => {
  'use strict';

  // tools/serve.mjs names the plugin on the script tag; the tag then goes, as Brink's injected
  // script leaves nothing in the document.
  const script = document.currentScript;
  const plugin = Object.freeze({ id: script.dataset.pluginId, version: script.dataset.pluginVersion });
  script.remove();

  // Brink's limits (docs/api.md). Keep in step with tools/lib/rules.mjs and the docs.
  const TAB_STATE_LIMIT = 4 * 1024;
  const KEY_LIMIT = 1024;
  const VALUE_LIMIT = 256 * 1024;
  const STORAGE_LIMIT = 20 * 1024 * 1024;
  const AREAS = ['synced', 'local'];
  const EVENTS = ['show', 'hide', 'focus', 'theme', 'storage'];

  const storagePrefix = `brink-storage/${plugin.id}/`;
  const stateKey = `brink-session/${plugin.id}/state`;
  const encoder = new TextEncoder();
  const byteLength = (text) => encoder.encode(text).length;

  /** An error a call rejects with: an `Error` with a `code` (docs/api.md › "Errors"). */
  function brinkError(code, message) {
    const error = new Error(message);
    error.name = 'BrinkError';
    error.code = code;
    return error;
  }

  // MARK: - The harness

  /** The harness page around this one, when there is one (it's on the same origin). */
  const harness = (() => {
    try {
      if (window.parent !== window && window.parent.brinkHarness) return window.parent;
    } catch {
      // Another origin's page: no harness.
    }
    return null;
  })();

  /** What the harness says at the start: whether the tab is shown, the theme and the locale. */
  const boot = (() => {
    try {
      if (harness) return JSON.parse(harness.brinkHarness.boot());
    } catch (error) {
      console.warn('[brink] The harness didn\'t answer; going on without it.', error);
    }
    return null;
  })();

  const replies = new Map();
  let nextRequest = 1;

  /** Tells the harness something. Without a harness there's no one to tell. */
  function post(type, detail = {}) {
    if (harness) harness.postMessage({ brinkStub: { type, ...detail } }, location.origin);
  }

  /** Asks the harness something and resolves to its answer. */
  function ask(type, detail) {
    return new Promise((resolve, reject) => {
      const id = nextRequest++;
      replies.set(id, { resolve, reject });
      post(type, { ...detail, request: id });
    });
  }

  function log(text) {
    if (harness) post('log', { text });
    else console.info(`[brink] ${text}`);
  }

  window.addEventListener('message', (event) => {
    if (!harness || event.source !== harness || event.origin !== location.origin) return;
    const message = event.data && event.data.brinkHarness;
    if (!message) return;
    if (message.type === 'reply') {
      const waiting = replies.get(message.request);
      if (!waiting) return;
      replies.delete(message.request);
      if (message.error) waiting.reject(brinkError(message.error.code, message.error.message));
      else waiting.resolve(message.result);
    } else if (message.type === 'event') {
      if (message.name === 'show') visible = true;
      if (message.name === 'hide') visible = false;
      emit(message.name, undefined);
    } else if (message.type === 'theme') {
      theme = message.theme;
      applyTheme();
      emit('theme', { colorScheme: theme.colorScheme });
    } else if (message.type === 'locale') {
      // Brink sends no event for this: the page sees it the next time it reads brink.locale.
      locale = makeLocale(message.locale);
      log(`locale ${JSON.stringify(locale)} (no event)`);
    }
  });

  // MARK: - Events

  const handlers = new Map(EVENTS.map((name) => [name, new Set()]));

  /** Calls every handler for `name`. One handler's exception doesn't stop the others. */
  function emit(name, detail) {
    const set = handlers.get(name);
    if (!set) return;
    log(`event ${name}${detail ? ` ${JSON.stringify(detail)}` : ''}`);
    for (const handler of [...set]) {
      try {
        handler(detail);
      } catch (error) {
        console.error(`[brink] A "${name}" handler threw:`, error);
      }
    }
  }

  function on(name, handler) {
    if (!handlers.has(name)) throw new TypeError(`brink.on: there's no event "${name}" (there are ${EVENTS.join(', ')}).`);
    if (typeof handler !== 'function') throw new TypeError('brink.on: the handler must be a function.');
    handlers.get(name).add(handler);
    return () => handlers.get(name).delete(handler);
  }

  // MARK: - The theme

  /**
   * Brink's neutral colors (macOS's own), by color scheme. The accent is the user's, Brink's
   * violet unless they picked another; the harness's theme control picks it here.
   */
  const PALETTES = {
    light: { text: 'rgba(0, 0, 0, 0.85)', background: '#ffffff' },
    dark: { text: 'rgba(255, 255, 255, 0.85)', background: '#1e1e1e' },
  };
  const FONT_FAMILY = '-apple-system, BlinkMacSystemFont, system-ui, sans-serif';

  let theme = (boot && boot.theme) || {
    colorScheme: matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
    accent: '#8b5cf6',
    fontSize: 14,
  };

  /** Sets the theme's variables and `color-scheme` on the root element, as Brink does. */
  function applyTheme() {
    const palette = PALETTES[theme.colorScheme] || PALETTES.light;
    const style = document.documentElement.style;
    style.setProperty('--brink-text', palette.text);
    style.setProperty('--brink-background', palette.background);
    style.setProperty('--brink-accent', theme.accent);
    style.setProperty('--brink-font', `${theme.fontSize}px ${FONT_FAMILY}`);
    style.colorScheme = theme.colorScheme;
  }
  applyTheme();

  // MARK: - The locale

  /** Whether the browser's locale shows the time with a 12-hour clock, as `Intl` reports it. */
  function browserTwelveHour() {
    const { hourCycle, hour12 } = new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions();
    if (hourCycle) return hourCycle === 'h11' || hourCycle === 'h12';
    return Boolean(hour12);
  }

  /** `brink.locale` as Brink gives it: `{ identifier, hour12 }`, frozen. */
  function makeLocale({ identifier, hour12 }) {
    return Object.freeze({ identifier: String(identifier), hour12: Boolean(hour12) });
  }

  let locale = makeLocale((boot && boot.locale) || {
    identifier: new Intl.DateTimeFormat().resolvedOptions().locale,
    hour12: browserTwelveHour(),
  });

  // MARK: - The tab

  let visible = boot ? boot.visible !== false : true;
  let state = readSessionState();

  function readSessionState() {
    try {
      return sessionStorage.getItem(stateKey);
    } catch {
      return null;
    }
  }

  /** `value` as a string or null, for the calls that take either; rejects anything else. */
  function stringOrNull(call, value) {
    if (value === null || value === undefined) return null;
    if (typeof value !== 'string') throw brinkError('invalid', `${call} takes a string or null.`);
    return value;
  }

  const tab = Object.freeze({
    get state() {
      return state;
    },
    get visible() {
      return visible;
    },
    async saveState(value) {
      // "" is nothing to save, as null is: Brink keeps it as null.
      const text = stringOrNull('brink.tab.saveState', value) || null;
      if (text !== null && byteLength(text) > TAB_STATE_LIMIT) {
        throw brinkError('too-large', `A tab's state can be at most ${TAB_STATE_LIMIT} bytes (this is ${byteLength(text)}).`);
      }
      state = text;
      try {
        if (text === null) sessionStorage.removeItem(stateKey);
        else sessionStorage.setItem(stateKey, text);
      } catch {
        // No sessionStorage (a private window, say): the state lasts as long as the page.
      }
      log(`tab.saveState(${JSON.stringify(text)})`);
      post('state', { state: text });
    },
    async setTitle(value) {
      const text = stringOrNull('brink.tab.setTitle', value);
      log(`tab.setTitle(${JSON.stringify(text)})`);
      post('title', { title: text });
    },
    async setStatus(value) {
      const text = stringOrNull('brink.tab.setStatus', value);
      log(`tab.setStatus(${JSON.stringify(text)})`);
      post('status', { status: text });
    },
    async setBusy(value) {
      const text = stringOrNull('brink.tab.setBusy', value) || null;
      log(`tab.setBusy(${JSON.stringify(text)})`);
      post('busy', { busy: text });
    },
  });

  // MARK: - Storage

  function checkKey(call, key) {
    if (typeof key !== 'string' || key === '') throw brinkError('invalid', `${call}: a key must be a non-empty string.`);
    if (byteLength(key) > KEY_LIMIT) throw brinkError('invalid', `${call}: a key can be at most ${KEY_LIMIT} bytes.`);
  }

  /** The bytes one area of a plugin's storage takes (each area has its own limit): each key and its value's JSON. */
  function storageSize(areaPrefix, skipping) {
    let total = 0;
    for (let i = 0; i < localStorage.length; i++) {
      const name = localStorage.key(i);
      if (!name.startsWith(areaPrefix) || name === skipping) continue;
      const key = name.slice(areaPrefix.length);
      total += byteLength(key) + byteLength(localStorage.getItem(name) || '');
    }
    return total;
  }

  function makeArea(area) {
    const prefix = `${storagePrefix}${area}/`;
    const label = `brink.storage.${area}`;
    return Object.freeze({
      async get(key) {
        checkKey(`${label}.get`, key);
        const json = localStorage.getItem(prefix + key);
        return json === null ? null : JSON.parse(json);
      },
      async set(key, value) {
        checkKey(`${label}.set`, key);
        let json;
        try {
          json = JSON.stringify(value);
        } catch (error) {
          throw brinkError('invalid', `${label}.set: the value can't be stored as JSON (${error.message}).`);
        }
        if (json === undefined) {
          throw brinkError('invalid', `${label}.set: the value can't be stored as JSON. To delete a key, use remove.`);
        }
        const size = byteLength(json);
        if (size > VALUE_LIMIT) {
          throw brinkError('too-large',
            `${label}.set: a value can be at most ${VALUE_LIMIT / 1024} KB as JSON (this is ${Math.ceil(size / 1024)} KB).`);
        }
        if (storageSize(prefix, prefix + key) + byteLength(key) + size > STORAGE_LIMIT) {
          throw brinkError('too-large', `${label}.set: a plugin can store at most ${STORAGE_LIMIT / 1024 / 1024} MB in ${label}.`);
        }
        try {
          localStorage.setItem(prefix + key, json);
        } catch (error) {
          throw brinkError('too-large', `${label}.set: the browser's storage is full (Brink allows more): ${error.message}`);
        }
        log(`storage.${area}.set(${JSON.stringify(key)})`);
      },
      async remove(key) {
        checkKey(`${label}.remove`, key);
        localStorage.removeItem(prefix + key);
        log(`storage.${area}.remove(${JSON.stringify(key)})`);
      },
      async keys(start = '') {
        if (typeof start !== 'string') throw brinkError('invalid', `${label}.keys: the prefix must be a string.`);
        const found = [];
        for (let i = 0; i < localStorage.length; i++) {
          const name = localStorage.key(i);
          if (name.startsWith(prefix + start)) found.push(name.slice(prefix.length));
        }
        return found.sort();
      },
    });
  }

  const storage = Object.freeze({ synced: makeArea('synced'), local: makeArea('local') });

  // Another tab of the plugin (the harness in another browser tab, or the harness's storage
  // controls) changed a key: the browser says so with a storage event.
  window.addEventListener('storage', (event) => {
    if (event.storageArea !== localStorage || !event.key || !event.key.startsWith(storagePrefix)) return;
    const rest = event.key.slice(storagePrefix.length);
    const slash = rest.indexOf('/');
    const area = rest.slice(0, slash);
    if (!AREAS.includes(area)) return;
    let value = null;
    try {
      value = event.newValue === null ? null : JSON.parse(event.newValue);
    } catch {
      return;
    }
    emit('storage', { area, key: rest.slice(slash + 1), value });
  });

  // MARK: - Network, alerts and links

  async function fetchThroughBrink(url, options) {
    let answer;
    try {
      const response = await window.fetch('/__brink/fetch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url, options }),
      });
      answer = await response.json();
    } catch (error) {
      throw brinkError('network', `The harness server didn't answer (is tools/serve.mjs running?): ${error.message}`);
    }
    const method = (options && typeof options.method === 'string' ? options.method : 'GET').toUpperCase();
    if (!answer.ok) {
      log(`fetch ${method} ${url} failed: ${answer.error.message}`);
      throw brinkError(answer.error.code, answer.error.message);
    }
    log(`fetch ${method} ${url} → ${answer.response.status}`);
    return answer.response;
  }

  async function alert(options) {
    if (!options || typeof options !== 'object' || typeof options.title !== 'string') {
      throw brinkError('invalid', 'brink.alert takes { title, message }, with title a string.');
    }
    if (options.message !== undefined && typeof options.message !== 'string') {
      throw brinkError('invalid', 'brink.alert: message must be a string.');
    }
    log(`alert(${JSON.stringify(options.title)})`);
    if (harness) {
      await ask('alert', { title: options.title, message: options.message || '' });
    } else {
      window.alert(options.message ? `${options.title}\n\n${options.message}` : options.title);
    }
  }

  /** Schemes Brink opens without asking; ones it never opens. Any other asks first. */
  const OPEN_AT_ONCE = ['http:', 'https:', 'mailto:'];
  const browserOpen = window.open.bind(window);
  const NEVER_OPEN = ['javascript:', 'data:', 'blob:', 'file:', 'about:', 'brink-plugin:'];

  async function open(value) {
    if (typeof value !== 'string') throw brinkError('invalid', 'brink.open takes a URL string.');
    let url;
    try {
      url = new URL(value);
    } catch {
      throw brinkError('invalid', `brink.open needs a full URL, like "https://example.com", not "${value}".`);
    }
    if (NEVER_OPEN.includes(url.protocol)) throw brinkError('not-allowed', `Brink doesn't open ${url.protocol} URLs.`);
    log(`open(${JSON.stringify(url.href)})`);
    const askFirst = !OPEN_AT_ONCE.includes(url.protocol);
    if (harness) return ask('open', { url: url.href, askFirst });
    if (askFirst && !window.confirm(`Open ${url.href}?`)) return false;
    browserOpen(url.href, '_blank', 'noopener');
    return true;
  }

  /** A link's URL, resolved against the page; null if it isn't one. */
  function resolve(href) {
    try {
      return new URL(href, document.baseURI);
    } catch {
      return null;
    }
  }

  // Brink keeps a page in its package: a link elsewhere goes to the Mac's default app for it.
  // This runs after the page's own click handlers, so a handler that calls preventDefault wins.
  window.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.button !== 0) return;
    const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
    if (!link || link.hasAttribute('download')) return;
    const url = resolve(link.getAttribute('href'));
    if (!url || url.origin === location.origin) return;
    event.preventDefault();
    open(url.href).catch((error) => console.warn(`[brink] ${error.message}`));
  });

  // window.open opens nothing in Brink's web view; a URL outside the package opens as a link does.
  window.open = function openFromPlugin(target) {
    const url = target === undefined || target === '' ? null : resolve(String(target));
    if (!url) return null;
    if (url.origin === location.origin) {
      console.warn('[brink] window.open: Brink doesn\'t open package pages in new windows.');
    } else {
      open(url.href).catch((error) => console.warn(`[brink] ${error.message}`));
    }
    return null;
  };

  // MARK: - window.brink

  const brink = Object.freeze({
    plugin,
    // A getter, so the harness can change it, as Brink does when the Mac's settings change.
    get locale() {
      return locale;
    },
    tab,
    storage,
    fetch: fetchThroughBrink,
    alert,
    open,
    on,
  });
  Object.defineProperty(window, 'brink', { value: brink, writable: false, enumerable: true, configurable: false });

  post('hello', { plugin, state });
})();

# Brink's plugin API, version 1

A community plugin is a kind of tab in Brink, written in HTML, CSS and JavaScript. Brink shows
each of its tabs in a web view and gives the page one object, `window.brink`, for everything it
needs from Brink: the tab's saved state, its title, storage, the network and a few more. This is
the reference for plugin authors: how a package is laid out, its manifest, what a plugin's page
can and can't do, and every call in version 1 of the API.

Plugins run only in Brink with Brink Pro, and only plugins from this repository can be installed.

## Contents

- [A package](#a-package)
- [The manifest](#the-manifest)
- [How Brink runs a plugin](#how-brink-runs-a-plugin)
- [Content Security Policy](#content-security-policy)
- [What a page can and can't do](#what-a-page-can-and-cant-do)
- [The theme](#the-theme)
- [`window.brink`](#windowbrink)
- [Errors](#errors)
- [Versions](#versions)

## A package

A plugin is a folder, its package:

```
manifest.json     what the plugin is (below)
index.html        the page a tab shows (the manifest can name another)
*.js, *.css       ES modules and stylesheets, used as they are: there's no build step
sounds/, images/  anything else the page loads
test/             tests, run with `node --test`; not part of what's installed
```

- **File types:** `html`, `js`, `mjs`, `css`, `json`, `svg`, `png`, `jpg`, `webp`, `mp3`, `m4a`,
  `wav`, `ogg`, `woff2`, `txt` and `md`. Nothing else, no hidden files, no symbolic links.
- **Size:** at most 5 MB, all files together (`test/` doesn't count). Brinks before 1.0 take at
  most 2 MB, so a package over 2 MB needs `"minimumBrink": "1.0.0"` or later; the validator checks
  it.
- **Source:** plain and readable. Nothing minified, bundled or obfuscated; no line over 500
  characters.
- **Code from the package only:** every script, module and stylesheet is a file in the package.
  Import modules by path (`import { parse } from "./parse.js"`); there are no package names and
  no dependencies. Code from elsewhere is copied in, with its license.

`node tools/validate.mjs <folder>` checks all of this (see the README).

## The manifest

`manifest.json` in the package's root:

```json
{
  "id": "tech.cynaptic.clock",
  "name": "Clock",
  "version": "1.0.0",
  "summary": "The current time, in any time zone.",
  "author": "Cynaptic",
  "symbol": "clock",
  "entry": "index.html",
  "brinkAPI": 1,
  "minimumBrink": "0.2.0",
  "network": false,
  "ageRating": "4+"
}
```

| Field | Type | What it is |
|---|---|---|
| `id` | string | The plugin's ID, in reverse DNS: at least three lower-case parts, like `com.example.weather`. Each part starts with a letter and holds letters, digits and hyphens. It never changes once published. In this repository the package's folder is named for it (`plugins/com.example.weather/`). IDs starting with `tech.cynaptic.brink.` are Brink's own. |
| `name` | string | The plugin's name, up to 40 characters. Its tabs' title until the page sets one. |
| `version` | string | The package's version: `major.minor.patch`, like `1.4.0`. Each published update has a higher one. |
| `summary` | string | One sentence, up to 160 characters, for lists of plugins. |
| `author` | string | Who made it. |
| `symbol` | string | An [SF Symbol](https://developer.apple.com/sf-symbols/) name, like `clock` or `list.bullet`, for its tabs and menu entries. Brink checks it exists. |
| `entry` | string | The page a tab loads, a path in the package. Optional; `index.html` when left out. |
| `brinkAPI` | number | The API version the plugin is written for: `1`. |
| `minimumBrink` | string | The oldest Brink it runs in, `0.2.0` or later; `1.0.0` or later for a package over 2 MB. |
| `network` | boolean | `true` if it uses `brink.fetch`. Brink's Settings and the plugin's page on brinkbar.com show it. It turns `brink.fetch` on and off; it doesn't stop a page loading images and media from https sites (see [Content Security Policy](#content-security-policy)). |
| `ageRating` | string | `"4+"`. The repository takes nothing rated higher than Brink. |

No other fields are allowed. Brink doesn't offer a plugin whose `brinkAPI` or `minimumBrink` is
newer than the Brink in use.

## How Brink runs a plugin

- **One web view per tab.** Each tab of a plugin is its own page, loaded from
  `brink-plugin://<id>/<entry>`, a secure context. Two tabs of a plugin share storage, not
  variables; the `storage` event tells one tab what another changed.
- **While a tab is open.** A plugin runs only while at least one of its tabs is open, in any
  space, with Brink's panel shown or hidden. Nothing runs after Brink quits, and there are no
  background tasks.
- **Its own tab's settings.** A plugin keeps its settings in its tab (a gear menu, say), not in
  Brink's Settings.
- **Nothing kept in the browser.** The web view keeps no website data: `localStorage`,
  `IndexedDB`, `sessionStorage` and cookies work while the page is open and are gone when the tab
  closes. Keep data in [`brink.storage`](#brinkstorage).
- **A crash** shows "<Name> stopped" in the tab, with **Reload**.
- **Brink Pro.** Without Pro, a plugin's tabs show locked, as Brink's own Pro tabs do.

## Content Security Policy

Brink sends this policy with every page of a plugin:

```
default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline';
img-src 'self' https: data: blob:; media-src 'self' https: data: blob:; font-src 'self' data:;
connect-src 'self'; worker-src 'self'; frame-src 'none'; object-src 'none';
base-uri 'none'; form-action 'none'
```

What it means for a plugin:

- **Scripts only from the package.** No inline `<script>` elements, no `onclick="…"`
  attributes, no `javascript:` URLs, no `eval` or `new Function`. Put code in `.js` files and
  use `addEventListener`.
- **Styles from the package**, plus `<style>` elements and `style` attributes.
- **No network calls of its own.** `fetch` and `XMLHttpRequest` reach only the package's own
  files. For anything else, use [`brink.fetch`](#brinkfetch).
- **Images and media from any site over https**, so `<img src="https://…">` and favicons work.
  Over plain `http:` they don't load: Brink fetches nothing over http. Fonts come from the
  package. This holds with `"network": false` too, so an image's address could carry data to
  a site: review is what keeps a plugin from doing that (CONTRIBUTING.md, rule 4).
- **No frames, plugins or form posts.** Handle a form's `submit` event in script and call
  `preventDefault()`.
- **Workers** load from the package.

## What a page can and can't do

- **Navigation:** the page can't leave its package. A link to another page of the package
  loads it in the tab. A link anywhere else, and `window.open`, go to the Mac's default app for
  the URL: `http`, `https` and `mailto` open at once; any other scheme (`zoom:`, `obsidian:`)
  asks the user first, as Safari does; `javascript:`, `data:`, `blob:` and `file:` never open.
  [`brink.open`](#brinkopen) does the same from script.
- **Files the user picks:** `<input type="file">` shows an open panel, and the page gets the
  file as in any browser.
- **Downloads:** a link with `download` (a `blob:` or `data:` URL made by the page, say) shows a
  save panel. That's how a plugin exports a file.
- **Sound** plays without a click first, so a timer can ring.
- **Keys:** Brink's menu shortcuts (⌘W, ⌘T, ⌃Tab and the rest) go to Brink; the page gets every
  other key. Copy, paste and select all work in the page as usual. Escape goes to the page too;
  when the page doesn't use it (it doesn't call `preventDefault()`, and no `<dialog>` or popover
  is open), Brink hides its panel, as it does in its other tabs.
- **No macOS APIs and none of Brink's data.** Version 1 gives a plugin no access to the user's
  notes, files or anything else in Brink, and nothing of macOS beyond what a web page has and the
  Mac's locale ([`brink.locale`](#brinklocale)).

## The theme

Brink sets these on the page's root element (`<html>`) and keeps them up to date when the user
changes the appearance (light or dark) or Brink's style:

| Variable | What it is |
|---|---|
| `--brink-text` | The text color. |
| `--brink-background` | The tab's background color. |
| `--brink-accent` | The accent color, for what marks something: selection, focus, a primary button, a progress bar. |
| `--brink-font` | Brink's font and size, as a value for the `font` property: `font: var(--brink-font)`. |

It also sets `color-scheme` to `light` or `dark`, so form controls and scroll bars match, and
sends the [`theme`](#brinkon) event after a change.

```css
body {
  margin: 0;
  background: var(--brink-background);
  color: var(--brink-text);
  font: var(--brink-font);
}

.secondary {
  color: color-mix(in srgb, var(--brink-text) 60%, transparent);
}

button.primary {
  background: var(--brink-accent);
  color: white;
}
```

Brink's look is the system's: neutral surfaces, with the accent color used sparingly. Make other
shades from these variables (`color-mix()`, as above) rather than picking colors of your own.

## `window.brink`

Brink injects `window.brink` at document start, before any of the page's scripts run, so a
script can use it right away. Every call returns a promise, except `brink.on` and the
properties (`brink.plugin`, `brink.locale`, `brink.tab.state`, `brink.tab.visible`). A call that
fails rejects with an [error](#errors) whose `code` says why.

| Call | What it does |
|---|---|
| [`brink.plugin`](#brinkplugin) | `{ id, version }` of the running plugin |
| [`brink.locale`](#brinklocale) | `{ identifier, hour12 }`: the Mac's locale, and whether it uses a 12-hour clock |
| [`brink.tab.state`](#brinktab) | The tab's saved state: a string, or `null` for a new tab |
| [`brink.tab.visible`](#brinktab) | Whether the tab is showing |
| [`brink.tab.saveState(state)`](#brinktab) | Saves the tab's state with Brink's session (up to 4 KB) |
| [`brink.tab.setTitle(title)`](#brinktab) | The tab's title |
| [`brink.tab.setStatus(text)`](#brinktab) | The tab's status line |
| [`brink.tab.setBusy(text)`](#brinktab) | Makes closing the tab, or quitting, ask first, with this text |
| [`brink.storage.synced`, `brink.storage.local`](#brinkstorage) | `get`, `set`, `remove`, `keys`: the plugin's data, as JSON |
| [`brink.fetch(url, options)`](#brinkfetch) | An HTTPS request made by Brink, without the browser's cross-site limits |
| [`brink.alert({ title, message })`](#brinkalert) | Brink's pop-up, in front of other apps until dismissed |
| [`brink.open(url)`](#brinkopen) | Opens a URL, as a link does |
| [`brink.on(event, handler)`](#brinkon) | `show`, `hide`, `focus`, `theme` and `storage` events |

The plugin's identity comes from its web view, never from what it sends, and Brink checks every
call's arguments.

### `brink.plugin`

`{ id, version }`: the plugin's ID and version, from its manifest.

```js
console.log(`${brink.plugin.id} ${brink.plugin.version}`);
```

### `brink.locale`

`{ identifier, hour12 }`: the Mac's locale and clock, as the user set them in System Settings ›
General › Language & Region. It's a frozen object.

- **`identifier`:** the Mac's language and region, as a BCP 47 tag like `"en-US"` or `"de-DE"`,
  for `Intl`: `new Intl.DateTimeFormat(brink.locale.identifier, …)`.
- **`hour12`:** `true` when the Mac shows times with a 12-hour clock, `false` for 24-hour. It
  follows the "24-hour time" switch in System Settings, which `Intl` in a web page doesn't see:
  on a Mac set to 24-hour, `Intl.DateTimeFormat().resolvedOptions()` can still say 12-hour. A
  plugin that shows the time uses `brink.locale.hour12`, not what `Intl` says.

Brink keeps it up to date: after the user changes these settings, the next read of
`brink.locale` gives the new values. There's no event for it: read it when drawing, not once at
the start. A clock reads it on every tick.

```js
const format = new Intl.DateTimeFormat(brink.locale.identifier, {
  hour: 'numeric',
  minute: '2-digit',
  hour12: brink.locale.hour12,
});
console.log(format.format(new Date()));
```

### `brink.tab`

A tab's **state** is a short string the plugin decides on, saved with Brink's session: a clock's
time zone and style, the name of a bookmarks set. When Brink relaunches, or the plugin is
updated, the tab's page loads again with it.

- **`brink.tab.state`:** the state the page was loaded with, or the last one saved since; `null`
  for a new tab.
- **`brink.tab.visible`:** `true` while the tab can be seen (Brink's panel is shown and the tab is
  selected in its pane), `false` otherwise. The `show` and `hide` events say when it changes.
- **`brink.tab.saveState(state)`:** saves a string of up to 4 KB (4,096 bytes as UTF-8). `null`
  or `""` means there's nothing to save; `""` is kept as `null`, so `brink.tab.state` is `null`
  afterwards, and after a relaunch. Save when the state changes; there's no need to save on the
  way out.
- **`brink.tab.setTitle(title)`:** the tab's title. `null` or `""` goes back to the plugin's name.
- **`brink.tab.setStatus(text)`:** the tab's status line. `null` or `""` clears it.
- **`brink.tab.setBusy(text)`:** while the tab is busy, closing it (or **Close Others**, or
  quitting Brink) asks the user first, showing `text`, like "2 timers are running". `null` or
  `""` means it's no longer busy.

```js
const settings = brink.tab.state ? JSON.parse(brink.tab.state) : { zone: null, seconds: true };
await brink.tab.setTitle(settings.zone ?? 'Clock');

async function change(newSettings) {
  await brink.tab.saveState(JSON.stringify(newSettings));
}
```

### `brink.storage`

The plugin's data, kept by Brink, in two areas with the same calls:

- **`brink.storage.synced`:** what the user would want on every Mac: subscriptions, bookmarks,
  presets.
- **`brink.storage.local`:** what belongs to this Mac: caches, fetched articles, fetch state.

Each area maps keys to values:

- **`get(key)`** resolves to the value, or `null` if the key isn't set.
- **`set(key, value)`** stores a value. Values are JSON: what `JSON.stringify` keeps (so a
  `Date` becomes a string, and `undefined` properties go). `undefined` itself, functions and
  cyclic values are refused.
- **`remove(key)`** deletes a key.
- **`keys(prefix)`** resolves to the area's keys that start with `prefix` (all of them if it's
  left out), sorted.

Limits, per plugin:

- A key is a non-empty string of up to 1 KB (UTF-8).
- A value is at most 256 KB as JSON.
- Each area holds at most 20 MB, keys and values together. The two areas are counted apart, so a
  full `local` cache never stops the plugin saving to `synced`.

When another tab of the same plugin changes a key, this tab gets a `storage` event; a tab isn't
told of its own changes. Removing a plugin deletes its data.

```js
const feeds = (await brink.storage.synced.get('feeds')) ?? [];
feeds.push({ url, title });
await brink.storage.synced.set('feeds', feeds);

for (const key of await brink.storage.local.keys('article/')) { /* … */ }
```

### `brink.fetch`

`brink.fetch(url, options)` makes an HTTPS request from Brink, so a plugin can read any site,
without the browser's cross-site limits. The manifest must have `"network": true`.

`options` (all optional):

| Option | What it is |
|---|---|
| `method` | `"GET"` (the default), `"HEAD"` or `"POST"`. |
| `headers` | An object of request headers. Only `Accept`, `If-None-Match`, `If-Modified-Since` and `Content-Type` may be set, in any case; any other is refused. |
| `body` | A string, for a POST only, up to 1 MB. Send JSON with `JSON.stringify` and `Content-Type: application/json`. |
| `responseType` | `"text"` (the default) or `"base64"`. |

It resolves to:

| Field | What it is |
|---|---|
| `status` | The HTTP status, like `200`, `304` or `404`. An error status is a response, not a failure. |
| `url` | The URL the response came from, after redirects. |
| `headers` | The response's headers, names in lower case (`headers["content-type"]`). |
| `body` | The body as text, decoded with the charset in the response's `Content-Type` (UTF-8 when it names none); or, with `responseType: "base64"`, the bytes in base64, for images or for text whose encoding is declared inside it, like an XML feed's. Empty for HEAD. |
| `redirects` | The redirects followed, in order: `[{ status, url }]`, each `url` where it led. A `301` or `308` here means the address has moved for good. |

The rules:

- Only `https` URLs, without a user name or password in them. Brink fetches nothing over plain
  http: an `http:` URL is refused (`not-allowed`), and so is a redirect to one. A plugin that
  has an http address from the user can try the same address with `https:`.
- Redirects are followed, up to 10, each checked like the first. A `303`, or a `301` or `302`
  after a POST, continues as a GET.
- Brink sets `User-Agent: Brink/<version> (<plugin id>)`, and accepts compressed responses.
- No cookies, credentials or shared cache: each request stands alone. Use `If-None-Match` and
  `If-Modified-Since` to avoid fetching what hasn't changed.
- Responses are at most 5 MB, a request (with its redirects) takes at most 30 seconds, and a
  plugin has at most 4 requests going at once; more wait their turn.
- **No local network:** loopback, private, link-local and other non-public addresses are
  refused, and so are `localhost` and `.local` names, and names that resolve to such
  addresses. A plugin only reaches the public internet, so macOS never asks the user to let
  Brink onto the local network.

```js
const response = await brink.fetch(feed.url, {
  headers: { Accept: 'application/rss+xml, application/atom+xml, */*', 'If-None-Match': feed.etag ?? '' },
});
if (response.redirects.some((redirect) => redirect.status === 301 || redirect.status === 308)) {
  feed.url = response.url;
}
if (response.status === 200) {
  feed.etag = response.headers.etag ?? null;
  const items = parse(response.body);
}
```

A request that fails rejects with `code` `not-allowed`, `invalid`, `timeout`, `too-large` or
`network` (see [Errors](#errors)).

### `brink.alert`

`brink.alert({ title, message })` shows Brink's pop-up, in front of other apps, until the user
dismisses it, even while Brink's panel is hidden. It resolves when the user dismisses it. `title`
is required; `message` is optional. A timer uses it when time's up.

### `brink.open`

`brink.open(url)` opens a URL as clicking a link to it does: `http`, `https` and `mailto` at
once, other schemes after asking the user. It resolves to `true` if the URL was opened, `false`
if the user said no. `javascript:`, `data:`, `blob:` and `file:` URLs are refused.

### `brink.on`

`brink.on(event, handler)` calls `handler` when `event` happens, and returns a function that
stops it. It throws a `TypeError` for an event that doesn't exist.

| Event | When | `handler` gets |
|---|---|---|
| `show` | The tab became visible (`brink.tab.visible` is now `true`). | nothing |
| `hide` | The tab can no longer be seen: the panel closed, or another tab was selected. | nothing |
| `focus` | The tab took the keyboard focus. | nothing |
| `theme` | The appearance or Brink's style changed; the [variables](#the-theme) are already updated. | `{ colorScheme }`: `"light"` or `"dark"` |
| `storage` | Another tab of the plugin changed a key. | `{ area, key, value }`: `area` is `"synced"` or `"local"`; `value` is the new value, or `null` if it was removed |

```js
const stop = brink.on('storage', ({ area, key, value }) => {
  if (area === 'synced' && key === 'feeds') showFeeds(value ?? []);
});
```

## Errors

A call that fails rejects with an `Error` whose `code` is one of:

| `code` | Why |
|---|---|
| `invalid` | The arguments are wrong: a missing title, a key that isn't a string, a value that isn't JSON. |
| `too-large` | Over a limit: a tab state over 4 KB, a value over 256 KB, storage over 20 MB, a response over 5 MB. |
| `not-allowed` | The rules refuse it: `brink.fetch` without `"network": true`, an `http:` URL or a redirect to one, a local address, a header that can't be set, a URL Brink won't open. |
| `timeout` | `brink.fetch` took longer than 30 seconds. |
| `network` | `brink.fetch` failed: no connection, a name that doesn't resolve, a TLS error, too many redirects. |

`message` says what went wrong, for the developer, not for showing to users as it is.

```js
try {
  await brink.storage.local.set('articles', articles);
} catch (error) {
  if (error.code === 'too-large') pruneOldest(articles);
  else throw error;
}
```

## Versions

`brinkAPI` in the manifest names the API version a plugin is written for; this document is
version 1. A package whose `brinkAPI` or `minimumBrink` is newer than the Brink in use isn't
offered there, so a plugin that needs something added in a later Brink says so with
`minimumBrink`.

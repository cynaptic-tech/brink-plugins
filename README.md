# Brink plugins

Community plugins for **Brink**, the menu bar notes app for the Mac by Cynaptic (on the Mac App
Store as **Brink Bar**, [brinkbar.com](https://brinkbar.com/)), and the tools for checking and
trying them.

A community plugin is a kind of tab in Brink, written in HTML, CSS and JavaScript: a clock, a
timer, a feed reader. Each is a folder in `plugins/`. Plugins need **Brink Pro**, and they're
installed from inside Brink: the **+** menu and the New Tab page list the ones you don't have
yet, and **Settings › Plugins** lists, updates and removes the ones you do. Brink installs
plugins only from this repository's published index, signed by Cynaptic.

## What's here

| Path | What it is |
|---|---|
| `plugins/` | The plugins, one folder each, named for the plugin's ID |
| `examples/hello/` | A small example plugin for trying the harness; not published |
| `examples/frame-check/` | Counts a tab's animation frames, resize callbacks and timers each second, for debugging; not published |
| `docs/api.md` | Brink's plugin API: the manifest, what a page can do, and `window.brink` |
| `CONTRIBUTING.md` | The rules every plugin is reviewed against |
| `tools/validate.mjs` | Checks packages against the manifest format and the review rules |
| `tools/serve.mjs`, `harness/` | A local server and page for trying a plugin in a browser |
| `tools/vendor-mermaid.mjs` | Writes the Mermaid plugin's copy of Mermaid from npm, unchanged, or checks it (`--check`) |
| `tools/publish.mjs` | Publishes the plugins into a brink-www checkout, for brinkbar.com (maintainers only) |
| `tools/keys.mjs` | Manages the key that signs the published index (maintainers only) |
| `pulled.json` | The plugins that are pulled, and why |

Everything runs on [Node.js](https://nodejs.org/) 22 or later, with no dependencies and no
build step: there's nothing to install.

## A plugin's layout

```
plugins/com.example.weather/
  manifest.json     its ID, name, version, SF Symbol, whether it uses the network…
  index.html        the page each of its tabs shows
  main.js           ES modules, used as they are
  weather.js
  style.css
  images/           anything else the page loads
  test/             tests, run with node --test (not installed with the plugin)
```

The folder is named for the plugin's ID. [docs/api.md](docs/api.md) describes the manifest,
the Content Security Policy Brink sends, what a plugin's page can and can't do, and every call
in `window.brink`. Keep a plugin's logic in modules that don't touch the page, so tests can run
them in Node; `examples/hello/` shows the pattern.

## Trying a plugin

The harness shows a plugin in your browser the way Brink shows it in a tab:

```sh
node tools/serve.mjs examples/hello
```

Then open <http://127.0.0.1:8040/>. (`--port` picks another port.) The server:

- serves the package with the same Content Security Policy Brink sends, and refuses what Brink
  wouldn't serve (`test/`, hidden files, other file types);
- puts a stand-in for `window.brink` (`harness/brink-stub.js`) first in every page, as Brink
  injects the real one before the page's scripts run;
- makes `brink.fetch` requests with Brink's rules (https only, methods, headers, size and time
  limits, no local network).

The harness page shows the plugin in a frame you can resize, with:

- the tab's title, status line and busy text as the plugin sets them;
- its saved state, with **Reload** (as relaunching Brink does), **Reload as a new tab**, a
  state to restore, and **Close tab** (which asks first if the plugin is busy);
- light and dark themes, an accent color and a font size, setting the `--brink-*` variables and
  sending `theme`;
- a 12- or 24-hour clock, or the browser's, for `brink.locale`, and `?locale=` in the address to
  set its identifier (`?locale=en_US`, as Brink 0.2 can send it);
- **Hide tab**, **Show tab** and **Focus tab**, sending `show`, `hide` and `focus`;
- the plugin's storage, both areas, with their sizes, and buttons to remove keys as another tab
  might. Open the harness in a second browser tab to see `storage` events between tabs;
- a log of every API call and event, and anything the validator finds wrong.

The server reads files on every request: save, then **Reload**. Storage is kept in the
browser's `localStorage`, which holds a few megabytes, less than Brink allows. Other ways the
harness isn't Brink: the page's `prefers-color-scheme` follows your browser rather than the
theme switch, `brink.locale.identifier` is your browser's locale, the browser's own shortcuts win
over the page's, links open in browser tabs, and file pickers and downloads are the browser's.

## Checking and testing

```sh
node tools/validate.mjs              # every package in plugins/
node tools/validate.mjs --examples   # and examples/
node tools/validate.mjs plugins/com.example.weather
node --test                          # every test: the tools' and each plugin's
```

`npm run validate`, `npm test` and `npm run serve -- <folder>` do the same. The validator checks
the manifest's fields, that every script, module and stylesheet comes from the package, the
file types and the 5 MB size limit (and `"minimumBrink": "1.0.0"` over 2 MB), that source isn't
minified, that a plugin calling `brink.fetch` declares `"network": true`, and that nothing asks
for plain http, which Brink refuses (`brink.fetch("http://…")`, an `<img>`'s source, a CSS `url()`). It prints what's wrong
and exits with 1 if anything is; warnings point at things review will ask about. GitHub Actions
runs both on every pull request and push to `main`.

A plugin's tests live in its `test/` folder, run with `node --test`, and use nothing outside
Node: no packages to install.

## Publishing

Maintainers only. Brink reads the plugins from brinkbar.com, whose site is Cynaptic's brink-www
repository. With a checkout of it beside this one:

```sh
node tools/publish.mjs ../brink-www
```

It checks every package in `plugins/` as the validator does and refuses if any has errors. Then
it zips each one (`<id>-<version>.zip`, without `test/`), writes `index.json` (each plugin's
manifest, with its page, download, SHA-256, size and whether it's pulled), signs it with the
private key, which it asks for (below), checks the signature with the public key Brink holds,
and renders the listing and each plugin's page from brink-www's `templates/plugins/`. It writes
all of it into the checkout's `public/plugins/` and prints what changed. It never commits or
pushes: review the changes there, then commit and push brink-www, and Cloudflare Pages makes them
live. Brink sees them at its next check (at launch, every 24 hours, or **Check Now**) and updates
its plugins on its own. brink-www's README describes what's served and how.

- **A published version never changes.** The same files always make the same zip, so publishing
  again with nothing changed changes nothing. Change a plugin's files and its version must go up
  (`version` in its manifest.json): publish refuses to replace a published zip with different
  files, or to publish a lower version.
- **Old versions' zips stay** in brink-www. The index names only each plugin's current version,
  but a Brink still holding an older index (it keeps the last good one) can download what that
  names. They're small, and they're never changed.
- **A plugin is never taken out by deleting its folder**: publish refuses when a published
  plugin's package is gone. Pull it instead (below); its package stays in `plugins/`.
- **The signing key is never stored here**, in a keychain or a file. Publish asks for it once
  everything else has passed, at a prompt that doesn't show it (paste it), or reads it from
  standard input when that isn't a terminal. It must be the one whose public key
  Brink holds (`PUBLIC_KEY` in `tools/keys.mjs`); publish checks before it signs, and
  `node tools/keys.mjs check` checks a key without publishing. `tools/keys.mjs` describes the
  key and making a new one.

### Pulling a plugin

A plugin that does something it shouldn't is pulled: at its next check, every Brink turns it off,
says why in its tabs, and deletes its files (its data stays until it's removed). List it in
`pulled.json`, with the reason as a sentence Brink shows, then publish:

```json
{
  "com.example.weather": "It sent the locations you added to a server of its own."
}
```

The index keeps the plugin, with `"pulled": { "reason": "…" }`, and the listing and its page on
brinkbar.com say it's pulled. To put it back (usually with a fixed, higher version), take its
line out and publish again.

## Contributing

Outside pull requests aren't taken yet: for now, every plugin here is Cynaptic's own, until
reporting and review have run for a while. [CONTRIBUTING.md](CONTRIBUTING.md) has the rules
plugins are reviewed against.

To report a plugin (something it does that it shouldn't, or content that doesn't belong), use
**Report Plugin…** in Brink (Settings › Plugins, or the plugin tab's menu), or write to
[brinkbar-support@cynaptic.tech](mailto:brinkbar-support@cynaptic.tech) with the plugin's
name and version.

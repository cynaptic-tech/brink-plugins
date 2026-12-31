# Contributing

Is there a kind of tab you'd like Brink to have? Write it and open a pull request here. Once it's
been reviewed, it's published, and everyone who uses Brink can get it. Fixes and improvements to
the plugins already here are welcome too.

## Adding a plugin

1. **Start from the example.** Fork this repository and copy `examples/hello/` into `plugins/`,
   in a folder named for your plugin's ID.
2. **Pick an ID that's yours:** a domain you own, reversed (`com.example.weather`), or your GitHub
   name (`io.github.yourname.weather`). It never changes once the plugin is published. IDs that
   start with `tech.cynaptic.` are for Cynaptic's own plugins.
3. **Write it.** [README.md](README.md) shows how a plugin is laid out and how to try it in your
   browser, and [docs/api.md](docs/api.md) has everything a plugin can do. `author` in
   manifest.json is the name people see beside it.
4. **Check it:** `node tools/validate.mjs` finds no errors, and `node --test` passes. Use
   Node.js 26, as our checks on GitHub do.
5. **Open a pull request,** with one plugin in it. Say what the plugin does and which sites it
   gets anything from, and add a picture of it.

We read all of it against the rules below, and may ask for changes. Not every plugin is taken, and
we'll say why when one isn't. Once yours is merged, we publish it on
[brinkbar.com](https://brinkbar.com/plugins/), which is where Brink gets its plugins. Plugins need
Brink Pro or its free trial.

An update goes the same way: raise the version and open a pull request.

## License

This repository, every plugin in it included, is licensed under the
[GNU General Public License, version 3](LICENSE) only (`GPL-3.0-only`).

- **What you contribute is GPL-3.0-only.** By opening a pull request, you agree that your
  contribution is licensed under the GPL-3.0-only, as the rest of the repository is. You keep the
  copyright in what you wrote; there's no agreement to sign and nothing is assigned to Cynaptic.
- **Only what you may license that way.** Contribute only work you wrote, or have the right to
  release under the GPL-3.0-only.
- **Code and files from elsewhere** need a license compatible with the GPL-3.0, such as MIT, BSD,
  ISC, Apache-2.0 or the LGPL, and keep it (rule 1 below). GPL-2.0-only code can't be combined
  with the GPL-3.0 and isn't taken, nor is anything without a license.
- **Copyleft:** anyone may use, change and share a plugin from here, and anyone who shares a
  changed version must share it under the GPL-3.0 too, with its source. Each plugin's source is
  this repository; the packages on brinkbar.com are built from it unchanged.

## Review rules

Every plugin, and every update to one, is read in full before it's published.

1. **No code from outside the package.** Every script, module, stylesheet and font is a file in
   the package. Nothing loads code from the web, a CDN or a package registry, at install or at
   run time. Code taken from elsewhere is copied in whole, with its license (one compatible
   with the GPL-3.0; see "License" above) and where it came from noted at the top of the file.
2. **4+ content only.** Nothing that would rate Brink above 4+ in the App Store: no violence,
   mature or suggestive themes, profanity or gambling. A plugin that shows what the user adds
   (feeds, bookmarks) shows it as text and links, and opens pages in the browser.
3. **`network` declared when used.** A plugin that calls `brink.fetch` has `"network": true` in
   its manifest, and one that doesn't has `false`. A plugin with `false` can still load images
   and media from https sites (Brink allows them for favicons and remote pictures), so review
   reads every image and media address it makes: one built from the user's data is a request
   that carries it out, against rule 4.
4. **No tracking.** No analytics, telemetry, advertising, fingerprinting or crash reporting; no
   request that tells anyone how the plugin is used. A plugin's requests go to the sites the
   user reads, and nowhere else.
5. **Data stays in `brink.storage`.** A plugin keeps its data with Brink, in `brink.storage`,
   and nowhere else: not on a server, not in a sync of its own, not in `localStorage`,
   `IndexedDB` or cookies (which Brink doesn't keep anyway).
6. **Plain, readable source.** Nothing minified, bundled, obfuscated or generated: the source in
   the package is the source that was written, readable by a reviewer. ES modules used as they
   are, with no build step.

Before review, a plugin passes `node tools/validate.mjs` with no errors (CI runs it), and its
tests pass with `node --test`. The validator catches some of the rules above; review reads the
code for the rest.

## Updates

Every update raises the plugin's `version` in manifest.json: a published version never changes,
and publishing refuses to change one. Brink updates installed plugins on its own once an update
is published (README › "Publishing").

## Laying out a plugin

See [README.md](README.md) › "A plugin's layout" and [docs/api.md](docs/api.md). In short: a
folder in `plugins/` named for the plugin's ID, with `manifest.json`, the page, its modules and
assets, and a `test/` folder; at most 2 MB, in the file types listed in the API document.

## Reporting a plugin

If a plugin does something it shouldn't, or shows content that doesn't belong in it, report it:
**Report Plugin…** in Brink (Settings › Plugins, or the plugin tab's menu) writes the email for
you, or write to [brinkbar-support@cynaptic.tech](mailto:brinkbar-support@cynaptic.tech) with
the plugin's name and version and what you saw. A plugin can be pulled: Brink then turns it off
everywhere and says why (README › "Pulling a plugin").

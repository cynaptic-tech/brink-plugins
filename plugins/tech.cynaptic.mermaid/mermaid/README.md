# Mermaid, as published

This folder is [Mermaid](https://mermaid.js.org/) 13.0.0, from its npm package
([`mermaid@13.0.0`](https://www.npmjs.com/package/mermaid/v/13.0.0)): the minified ES module build
in its `dist/` folder, unchanged. It's the one library this repository holds minified, by the
owner's exception to CONTRIBUTING.md's rule 6 (plain, readable source), decided 2026-12-20.

- **Written by** `node tools/vendor-mermaid.mjs`, which takes the package from npm (npm checks it
  against the integrity hash the registry publishes) and copies what the plugin needs. Nothing
  here is edited by hand except this README.
- **Checked by** the validator, which compares every code file here with `SHA256SUMS.txt`
  (`tools/lib/rules.mjs`, `VENDORED_LIBRARIES`), and by review, which runs
  `node tools/vendor-mermaid.mjs --check` to confirm the files are Mermaid's own.
- **License:** MIT (`LICENSE.txt`). The code Mermaid bundles is under the MIT, ISC and BSD
  3-Clause licenses (`THIRD_PARTY_NOTICES.txt`). All are compatible with the GPL-3.0.

## What's here

Every diagram type, with the files each loads. Mermaid loads a type's files the first time one is
drawn. The whole of Mermaid is over 2 MB, the most a Brink before 1.0 takes, so since version
1.1.0 the plugin needs Brink 1.0 (`"minimumBrink": "1.0.0"`), which takes plugins up to 5 MB.

Only Mermaid's text (ASCII) output is left out, with the files only it loads: the plugin draws
SVG and never asks for text.

## Updating Mermaid

Change `version` in `VENDORED_LIBRARIES`, run `node tools/vendor-mermaid.mjs`, check the size it
reports and the plugin in the harness, and raise the plugin's version.

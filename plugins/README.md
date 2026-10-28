# Plugins

Each folder here is one plugin package, named for the plugin's ID (`plugins/com.example.weather/`).
See [the README](../README.md) › "A plugin's layout" and [docs/api.md](../docs/api.md) for what
goes in one, and [CONTRIBUTING.md](../CONTRIBUTING.md) for the rules it's reviewed against.

`node tools/validate.mjs` checks every package here, and `node --test` runs their tests.

# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A reusable Nix flake that other Foundry VTT system/module projects consume via
`foundry-dev.lib.mkFoundryEnvironment { ... }`. It has no default Foundry
package or dev shell of its own: each consuming project pins its licensed
Foundry archive (version + SRI hash). `README.md` is the user-facing reference
for the factory API, `development` options and environment overrides. Keep it
in sync with any change to arguments, defaults, env vars or behaviour.

## Commands

```sh
nix flake check                                        # all checks (Nix integration + Node tests)
nix build .#checks.x86_64-linux.foundry-14             # one check (see names at the end of tests/default.nix)
node --test tools/start-dev.test.mjs                   # start-dev runtime tests only
node --test --test-name-pattern='<regex>' tools/start-dev.test.mjs   # single test
nix fmt -- flake.nix lib/*.nix nix/foundryvtt/*.nix tests/*.nix templates/project/flake.nix
```

Checks never need a licensed Foundry archive or a running server.

## Architecture

- `flake.nix`: exports `lib.mkFoundryEnvironment`, `formatter`, `checks`
  (from `tests/`), and `templates.default` (`templates/project/`).
- `lib/mk-foundry-environment.nix`: the factory. It builds:
  - `package` via `nix/foundryvtt/default.nix`: a `requireFile` derivation
    that unzips `FoundryVTT-<version>.zip` from the store and wraps the entry
    point (`main.js` for v13 layout or `resources/app/main.js` for v14) as
    `foundryvtt-<major>`.
  - `launcher` (`start-foundry`): a bash `writeShellApplication` that resolves
    the data path (Git root `foundryvtt-data` or `FOUNDRY_DATA_PATH`), validates
    the port, and execs Foundry with forwarded args.
  - `devShell`: its shellHook exports `FOUNDRY_APP_PATH` and maintains the
    `foundryvtt-api` symlink at the Git root, then appends the user `shellHook`.
  - With `development` set: validates it with `assertMsg` (slugs, command
    lists, ports), serialises it plus `foundryVersion`, `foundryLauncher` and
    `git` paths to a JSON config file, and wraps
    `node tools/start-dev.mjs <config.json> "$@"` as `start-dev`
    (`devLauncher`, with `passthru.config`/`configFile`).
- `tools/start-dev.mjs`: the one-command dev session in plain Node (no npm
  dependencies). `main(config, args)` builds the project, links the output into
  `Data/systems|modules/<id>`, starts `start-foundry` and Chromium in their own
  process groups, creates or launches the world through Foundry's HTTP API
  (request shape differs per generation, see `SUPPORTED_GENERATIONS` /
  `createWorldRequest`), and for modules activates the module and its
  dependencies in the browser over the Chrome DevTools Protocol
  (`browserCall`, `enableBrowserModule`). `start-dev restart-world` asks the
  running session to restart its world through a Unix socket (`controlServer`,
  `controlRequest`). `followBrowser` prints the tab's errors as `[browser]`
  lines. Helpers are exported for the tests.
- `tools/start-dev.test.mjs`: `node:test` suite using fake executables, a mock
  Foundry HTTP server and a mock CDP endpoint.
- `tests/default.nix`: Nix checks. They swap the licensed package for a
  synthetic ZIP fixture and replace store paths in generated scripts while
  stripping their string context (`replace` / `replaceDependency`), so the
  `requireFile` archive is never realised. `development-config` asserts
  invalid configs are rejected through `builtins.tryEval`.

## Conventions

- Node.js major is chosen by the consumer (`nodejsMajor`, default 24; Foundry
  13 uses 22). Tests cover both v13 and v14 archive layouts.
- Commands in `development` are argv arrays: never pass them through a shell.
  Paths with spaces must keep working (the checks use them on purpose).
- Admin credentials (`FOUNDRY_ADMIN_*`) must not reach child process
  environments.
- `improvements.md` (untracked) lists planned agent-friendly `start-dev`
  features; each task expects tests and a README update.

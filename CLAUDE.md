# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A reusable Nix flake that other Foundry VTT system/module projects consume via
`foundry-dev.lib.mkFoundryEnvironment { ... }`. It has no default Foundry
package: each consuming project pins its licensed Foundry archive (version + SRI
hash), inline or with a `foundry-dev.lib.foundryArchives` preset. Its own
`devShells` only serve work on this repository. `README.md` is the user-facing
reference for the factory API, `development` options and environment overrides.
Keep it in sync with any change to arguments, defaults, env vars or behaviour.

## Commands

```sh
nix flake check                                        # all checks (Nix integration + Node tests)
nix flake check --all-systems --no-build               # evaluate the other platforms, which the line above skips
nix build .#checks.x86_64-linux.foundry-14             # one check (see names at the end of tests/default.nix)
node --test tools/*.test.mjs                           # runtime tests only
node --test --test-name-pattern='<regex>' tools/start-dev.test.mjs   # single test
nix fmt -- flake.nix lib/*.nix nix/*/*.nix tests/*.nix templates/project/flake.nix
```

`nix flake check` sees only files tracked by Git: stage new files with `git add` first.
Runtime tests run from a copy of `tools/`; pass external fixture paths to them through
environment variables set in `runtimeCheck` in `tests/default.nix` (see `REQUIRE_ESBUILD`).
To see why a check failed, run `nix build --no-link --print-build-logs .#checks.x86_64-linux.<name>`
or `nix log .#checks.x86_64-linux.<name>`.

Checks never need a licensed Foundry archive or a running server. GitHub runs
both `nix flake check` commands on pull requests and `master`. For changes only
in `tools/` or docs, `node --test tools/*.test.mjs` is enough locally; changes to
Nix files (`flake.nix`, `lib/`, `nix/`, `templates/`, `tests/`) also need
`nix flake check`, and run `nix fmt` on changed Nix files.

## Architecture

- `flake.nix`: exports `lib.mkFoundryEnvironment`, `lib.foundryArchives`,
  `packages.<system>.backlog-md`, `formatter`, `devShells`, `checks` (from
  `tests/`), and `templates.default` (`templates/project/`).
- `nix/backlog-md/`: the Backlog.md release executable, for this shell and for
  consumers. `nix run .#backlog-md.updateScript` rewrites its `sources.json`.
- `lib/foundry-archives.nix`: version and hash presets, keyed by exact version,
  for the factory's `foundry` argument. No default version and no archives.
- `lib/mk-foundry-environment.nix`: the factory. It builds:
  - `package` via `nix/foundryvtt/default.nix`: a `requireFile` derivation
    that unzips `FoundryVTT-<version>.zip` from the store and wraps the entry
    point (`main.js` for v13 layout or `resources/app/main.js` for v14) as
    `foundryvtt-<major>`.
  - `launcher` (`start-foundry`): a bash `writeShellApplication` that resolves
    the data path (Git root `foundryvtt-data` or `FOUNDRY_DATA_PATH`), validates
    the port, and execs Foundry with forwarded args.
  - `devShell`: its shellHook exports `FOUNDRY_APP_PATH` and maintains the
    `foundryvtt-api` symlink at the Git root, plus `foundryvtt-api.md` (a link
    to `docs/foundry-sources.md`) and `foundry-dev-docs` (a link to `README.md`
    and `docs/` without `agents/` and `adr/`), then appends the user `shellHook`.
  - With `development` set: validates it with `assertMsg` (slugs, command
    lists, ports), serialises it plus `foundryVersion`, `foundryLauncher` and
    `git` paths to a JSON config file, and wraps
    `node tools/start-dev.mjs <config.json> "$@"` as `start-dev`
    (`devLauncher`, with `passthru.config`/`configFile`). The scripts run from
    `tools`, a store directory with the non-test `tools/*.mjs`.
  - `packsInUse` (`foundry-packs-in-use`): wraps `tools/packs-in-use.mjs`, in the
    shell and in `start-dev`'s PATH.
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
- `tools/foundry-test.mjs`: `start-dev test`. Bundles the project's suites with
  esbuild, finds the session and its `/game` tab, and reports. `runSuite` in
  `tools/foundry-test-page.mjs` is serialized into the tab, so it must stay
  self-contained: it refuses a wrong session, runs the suite and its teardown,
  and compares the world before and after.
- `docs/`: guides linked into consuming projects, except `docs/agents/` and
  `docs/adr/`, which are for this repository only. `docs/examples/verify-build.mjs`
  is the isolated build verification example documented in `README.md`. Check
  references in `foundry-14-notes.md` against the sources before changing its
  stated version.
- `tools/start-dev.test.mjs`: `node:test` suite using fake executables, a mock
  Foundry HTTP server and a mock CDP endpoint. `tools/fixtures/` holds the fake
  npm, start-foundry and Chromium scripts plus their shared WebSocket helper;
  the Chromium fixture's header lists the control files that trigger startup
  errors, reloads and disconnects.
- `tests/default.nix`: Nix checks. Those that run the launchers swap the
  licensed package for a synthetic ZIP fixture and replace store paths in
  generated scripts while stripping their string context (`replace` /
  `replaceDependency`), so the `requireFile` archive is never realised.
  `development-config` asserts invalid configs are rejected through
  `builtins.tryEval`. `project-template` evaluates
  `templates/project/flake.nix` with this flake's `lib`, and
  `foundry-archives` evaluates preset overrides and inline declarations; both
  only evaluate, so they must not depend on the package they inspect.
  `backlog-md` uses no fixture: it runs the real executable in a scratch Git
  repository.

## Conventions

- Work on a topic branch created from `master` (for example
  `feature/fd-N-<slug>` or `fix/fd-N-<slug>`); keep `master` clean and commit
  the code with its task changes.
- Node.js major is chosen by the consumer (`nodejsMajor`, default 24; Foundry
  13 uses 22). Tests cover both v13 and v14 archive layouts.
- Commands in `development` are argv arrays: never pass them through a shell.
  Paths with spaces must keep working (the checks use them on purpose).
- The processes a session starts (Foundry, Chromium, build and watch commands)
  don't get `FOUNDRY_ADMIN_*`. Short-lived helpers such as `git` and esbuild may:
  these are local development instances.
- Consumer build-check examples are safe by default: write only to validated temporary
  output, validate destinations before writing, and do not assume a project script
  honours a new option.
- A new `start-dev` feature needs tests and a README update.

## Agent skills

### Issue tracker

Tasks and specs live in Backlog.md (`backlog/`); pull requests are on GitHub. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default roles, each label named after its role. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.

<!-- BACKLOG.MD GUIDELINES START -->
<!-- backlog.md-instructions-version: 2.0.0 -->
## Backlog.md

This project uses Backlog.md for tasks (plans, acceptance criteria, Q&A), drafts, milestones, docs and project decisions.

- `backlog agent-instructions` — Start here for Backlog work.
- `backlog <command> --help` — Commands and options (record changes via CLI only).
<!-- BACKLOG.MD GUIDELINES END -->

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
nix flake check --all-systems --no-build --store 'dummy://?read-only=false'   # evaluate every platform; run this first
nix flake check                                        # all checks (Nix integration + Node tests)
nix build .#checks.x86_64-linux.foundry-14             # one check (see names at the end of tests/default.nix)
node --test tools/*.test.mjs                           # runtime tests only
node --test --test-name-pattern='<regex>' tools/start-dev.test.mjs   # single test
nix fmt -- flake.nix lib/*.nix nix/*/*.nix tests/*.nix templates/project/flake.nix
```

The first command evaluates in an empty in-memory store, like the fresh CI runner.
Without `--store`, paths left by earlier runs can hide a failure that CI will hit.

`nix flake check` sees only files tracked by Git: stage new files with `git add` first.
Runtime tests run from a copy of `tools/`; pass external fixture paths to them through
environment variables set in `runtimeCheck` in `tests/default.nix` (see `REQUIRE_ESBUILD`).
To see why a check failed, run `nix build --no-link --print-build-logs .#checks.x86_64-linux.<name>`
or `nix log .#checks.x86_64-linux.<name>`.

Checks never need a licensed Foundry archive or a running server. GitHub runs
both `nix flake check` commands on pull requests and `master`. For changes only
in `tools/` or docs, `node --test tools/*.test.mjs` is enough locally; changes to
Nix files (`flake.nix`, `lib/`, `nix/`, `templates/`, `tests/`) also need both
`nix flake check` commands, and run `nix fmt` on changed Nix files.

To check how Foundry behaves, read its sources through a sibling project's
`foundryvtt-api` link (for example `../ewhen08x/foundryvtt-api/`; this repository has
none). `docs/foundry-sources.md` says where to look.

## Architecture

Files that need more explanation have it in their header comment. Keep it there.

- `flake.nix`: the exported factory, archive presets, packages, checks and template.
- `lib/mk-foundry-environment.nix`: the factory consumers call.
- `lib/foundry-archives.nix`: version and hash presets for its `foundry` argument.
- `nix/foundryvtt/`: the package built from the consumer's licensed ZIP.
- `nix/backlog-md/`: the Backlog.md executable. `nix run .#backlog-md.updateScript`
  updates it.
- `templates/project/`: what `nix flake init` copies.
- `tools/start-dev.mjs`: the `start-dev` session, in plain Node without npm
  dependencies.
- `tools/foundry-test.mjs`, `tools/foundry-test-page.mjs`: `start-dev test`, and the
  part of it that runs inside the Foundry tab.
- `tools/packs-in-use.mjs`: `foundry-packs-in-use`.
- `tools/outdated-dependencies.mjs`: the shell hook's warning about `node_modules`.
- `tools/*.test.mjs`, `tools/fixtures/`: runtime tests and their fake executables.
- `tests/default.nix`: the Nix checks.
- `docs/`: guides linked into consuming projects, except `docs/agents/` and
  `docs/adr/`. Check references in `foundry-14-notes.md` against the sources before
  changing its stated version.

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
- Reviews apply `CODING_STANDARDS.md`.

## Agent skills

### Issue tracker

Tasks and specs live in Backlog.md (`backlog/`); pull requests are on GitHub. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default roles, each label named after its role. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` and `docs/adr/`, each created when first needed. See `docs/agents/domain.md`.

<!-- BACKLOG.MD GUIDELINES START -->
<!-- backlog.md-instructions-version: 2.0.0 -->
## Backlog.md

This project uses Backlog.md for tasks (plans, acceptance criteria, Q&A), drafts, milestones, docs and project decisions.

- `backlog agent-instructions` — Start here for Backlog work.
- `backlog <command> --help` — Commands and options (record changes via CLI only).
<!-- BACKLOG.MD GUIDELINES END -->

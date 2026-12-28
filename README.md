# foundry-dev

A reusable Nix flake for developing Foundry VTT systems and modules, extracted
from flexible-d6. Each project chooses its exact Foundry version and archive hash;
this repository owns packaging, Node.js tooling, the launchers, and API links.

Repository: [michalzc/foundry-dev](https://github.com/michalzc/foundry-dev).

## Use in a project

Copy `templates/project/flake.nix`, `.envrc`, and the relevant `.gitignore`
entries into your project. Alternatively, from your project checkout:

```sh
nix flake init -t github:michalzc/foundry-dev
```

The template uses the public repository:

```nix
inputs.foundry-dev.url = "github:michalzc/foundry-dev";
```

For local development, change the input to `path:../foundry-dev` to use a
checkout beside your project.

Set `system`, `foundry` and `nodejsMajor` in the project flake. The template
selects the Foundry 14.371 preset, which holds that archive's version and hash:

```nix
foundry = foundry-dev.lib.foundryArchives."14.371";
```

A preset does not contain or download the archive. Download your licensed
**Node.js archive** of that exact version from Foundry, rename it to
`FoundryVTT-<version>.zip`, and add it to your Nix store:

```sh
nix-store --add-fixed sha256 FoundryVTT-14.371.zip
```

Every collaborator needs an archive with the pinned hash and exact filename in
their Nix store. Archives, license keys, and application data are never included
in this repo. For a version without a preset, or an archive with another hash,
see [Foundry archives](#foundry-archives).

Also set these values, which the template fills with placeholders:

- the package: `development.packageType` and `development.packageId`; a module
  also needs `development.worldSystem`,
- the world: `development.worldId` and `development.worldTitle`,
- the Foundry port: `port`, 30000 in the template,
- the Chromium debugging port: `development.debugPort`, 9000 in the template.

Choose a port pair that no other project uses, so that their sessions can run at
the same time. The template's ports are starting values, not a reserved pair:
30000 is Foundry's own default, so any other Foundry instance started with its
defaults uses it, and other tools commonly use 9000.

For Foundry 13, [declare](#foundry-archives) the exact `13.<build>` version and
its archive hash, and use `nodejsMajor = 22;`. For Foundry 14 use Node.js 24. See Foundry's
[installation guide](https://foundryvtt.com/article/installation/) for runtime
requirements. The factory defaults to Node.js 24; it does not infer Node.js
from the Foundry version.

```sh
git add flake.nix .envrc .gitignore
nix flake lock
git add flake.lock
direnv allow
# Or, without direnv:
nix develop
```

Commit the project's lock file to pin its shared environment. Upgrade it with
`nix flake update foundry-dev`. This does not move the project to another
Foundry version. A hash declared in the project also stays the same, while a
[preset's](#foundry-archives) hash comes from foundry-dev, so an update brings any
correction to it. Each project can upgrade independently.

## Factory API

`foundry-dev.lib.mkFoundryEnvironment { ... }` accepts:

| Argument | Default | Purpose |
| --- | --- | --- |
| `system` | required | Nix platform, e.g. `x86_64-linux` |
| `foundry` | required | The archive: a [preset](#foundry-archives) or `{ version, sha256 }` |
| `foundry.version` | required | Exact Foundry version |
| `foundry.sha256` | required | Hash of the licensed ZIP |
| `nodejsMajor` | `24` | Select `nodejs_<major>` from pinned nixpkgs |
| `port` | `32000` | Default server port, 1–65535 |
| `extraPackages` | `[]` | Additional Nix derivations for the shell |
| `shellHook` | `""` | Shell commands run after API link setup and before the [dependency check](#outdated-dependencies) |
| `development` | `null` | Optional project configuration for `start-dev` (Foundry 13 or 14) |

It returns `devShell`, `app`, `package` (Foundry), `launcher`, `packsInUse`, and
`formatter`.
With `development` configured it also returns `devLauncher` and `devApp`,
and adds `start-dev` to the shell. Map these to `packages.<system>.start-dev`
and `apps.<system>.start-dev`, as shown in the project template.
The template maps these to `devShells.<system>.default` / `.foundry`,
`apps.<system>.start-foundry`, `packages.<system>.foundryvtt` /
`.start-foundry`, and `formatter.<system>`.

For extra tooling, add a project nixpkgs input following the shared one:

```nix
inputs.nixpkgs.follows = "foundry-dev/nixpkgs";
# Include nixpkgs in the outputs arguments, then inside the factory call:
extraPackages = [ nixpkgs.legacyPackages.${system}.jq ];
shellHook = ''
  export MY_PROJECT_SETTING=development
'';
```

The flake also packages the [Backlog.md](https://github.com/MrLesk/Backlog.md)
release executable, so projects need no separate input for it:

```nix
extraPackages = [ foundry-dev.packages.${system}.backlog-md ];
```

The shared flake intentionally has no default Foundry package: consumers must choose
their licensed archive. Its own `devShells` are only for working on this repository. It exports a formatter,
template, factory, archive presets, Backlog.md, and license-free integration checks. Platform outputs cover
x86_64/aarch64 Linux and Apple Silicon macOS; builds are validated on x86_64 Linux here.
The selected archive's native dependencies must support the target platform.

### Foundry archives

`foundry-dev.lib.foundryArchives` holds presets keyed by exact version, each a
`{ version, sha256 }` set for the `foundry` argument. The only preset is
`"14.371"`. There is no default: a project always names its version, and updating
foundry-dev does not move it to another one.

For any other version, compute the hash of your licensed archive and declare both
values:

```sh
nix hash file --type sha256 FoundryVTT-14.368.zip
nix-store --add-fixed sha256 FoundryVTT-14.368.zip
```

```nix
foundry = {
  version = "14.368";
  sha256 = "sha256-..."; # the first command's output
};
```

If your archive of a preset version has another hash, override only that:

```nix
foundry = foundry-dev.lib.foundryArchives."14.371" // {
  sha256 = "sha256-...";
};
```

## Run and develop

```sh
start-foundry
# Or without entering the development shell:
nix run .#start-foundry
FOUNDRY_PORT=32001 FOUNDRY_WORLD=my-world start-foundry
FOUNDRY_DATA_PATH=/path/to/data start-foundry --noupdate
```

The launcher defaults to `foundryvtt-data` at the current Git checkout root,
including when run from a subdirectory. Outside Git, set `FOUNDRY_DATA_PATH`.
Relative data overrides resolve against the current working directory. Extra
arguments are forwarded to Foundry after the generated arguments. Use separate
data directories and ports for projects running concurrently.

The launcher always passes `--noupnp`, so Foundry does not ask the router to
forward its port, whatever `options.json` says.

Entering the shell exports `FOUNDRY_APP_PATH` and refreshes a `foundryvtt-api`
symlink at the Git root for editor navigation. The API files remain read-only in
the Nix store. Next to it, `foundryvtt-api.md` links to
[docs/foundry-sources.md](docs/foundry-sources.md), which says where to look in
them, and `foundry-dev-docs` links to this repository's [docs](docs) and [README](README.md),
which also hold [how to verify a change in a running Foundry](docs/live-verification.md) and
[Foundry 14 behaviour notes](docs/foundry-14-notes.md). The link leaves out `docs/agents`
and `docs/adr`, which only concern this repository. A project can point its agents
at these local paths. Ignore all three in Git (the project template does). Existing real files/directories are preserved
with a diagnostic. Custom hooks run after this setup.

## One-command development session

Keep npm dependencies and build scripts in the consuming project. Configure the
shared launcher in the factory call:

```nix
development = {
  packageType = "system";
  packageId = "my-system";
  worldId = "my-system-dev";
  worldTitle = "My System Development";
};
```

For a module, specify its development world's installed system:

```nix
development = {
  packageType = "module";
  packageId = "my-module";
  worldId = "my-module-dev";
  worldTitle = "My Module Development";
  worldSystem = "my-system";
};
```

| Development field | Default | Purpose |
| --- | --- | --- |
| `packageType` | required | `system` or `module` |
| `packageId` | required | Package ID used for output linking |
| `worldId` | required | Development world ID |
| `worldTitle` | required | Title used when creating the world |
| `worldSystem` | `packageId` for systems; required for modules | World system ID |
| `outputDirectory` | `"build"` | Output to link, relative to the Git root or absolute |
| `buildCommand` | `[ "npm" "run" "build" ]` | Executable and arguments, run before Foundry |
| `watchCommand` | `[ "npm" "run" "dev" ]` | Executable and arguments for `--watch` |
| `browserProfile` | `".dev/chromium"` | Persistent profile path, relative to the Git root or absolute |
| `browserArgs` | `[ ]` | Extra Chromium switches, e.g. `[ "--enable-gpu" ]`; see [WebGL](#webgl) |
| `debugPort` | `9222` | Chromium debugging port, 1024–65535 |
| `autoJoin` | `null` | User to join the world as on every start, e.g. `"Gamemaster"` |
| `watchReady` | `{ }` (Vite defaults) | Regular expressions for the watcher's `start`, `ok` and `error` lines, and `reload`'s `wait`; see below |
| `test` | `null` | Browser suites for `start-dev test`; see [below](#start-dev-test) |

IDs must be lowercase slugs. Command arrays are passed directly to the process;
there is no shell expansion. Both development ports must be at least 1024 and
must differ. Paths containing spaces are supported. Add `/.dev/` and your
Foundry data directory to `.gitignore`.

Install Chromium on the host and npm dependencies once, then run (see
[Development workflow](#development-workflow) for how to work with a session):

```sh
start-dev
start-dev --watch
start-dev --join              # join as autoJoin, or Gamemaster
start-dev --join="Game Master"
start-dev --headless --join   # no Chromium window
# Outside the shell:
nix run .#start-dev
nix run .#start-dev -- --watch
# While a session runs, from another terminal:
start-dev status              # is it ready?
start-dev cleanup             # stop orphaned groups without launching Foundry
start-dev reload              # load the latest watch build
start-dev restart-world       # full build, then relaunch the world
start-dev test                # run the project's browser suites
```

The generated command uses packaged Node.js and `start-foundry`. It discovers
`chromium` or `chromium-browser` on PATH; override with `CHROMIUM_BIN`. Run inside
the consuming project's Git checkout, including from a subdirectory. The
launcher resolves the checkout at runtime, builds, links the output into
`Data/systems/<packageId>` or `Data/modules/<packageId>`, starts Foundry, creates
or reuses the configured world, and opens Chromium's join screen. Existing
worlds must match the configured ID and system; unrelated package paths are
preserved and cause an error. Automatic setup supports Foundry 13 and 14; use
`start-foundry` for other versions.

| Environment override | Default |
| --- | --- |
| `FOUNDRY_PORT` | Factory `port` |
| `FOUNDRY_WORLD` | `development.worldId` |
| `FOUNDRY_DATA_PATH` | `foundryvtt-data` at the Git root |
| `CHROMIUM_BIN` | Host `chromium` or `chromium-browser` |
| `CHROMIUM_DEBUG_PORT` | `development.debugPort` |
| `CHROMIUM_HEADLESS` | Unset; `1` is the same as `--headless` |

Relative data paths for `start-dev` resolve against the Git root. This differs
from `start-foundry`, which resolves explicit relative overrides against the
working directory. CDP binds to loopback; update your browser tooling endpoint
if changing its port.

Enter the Foundry license and accept its terms in Chromium on first use. If
setup requires administrator authentication, set `FOUNDRY_ADMIN_PASSWORD` and
optionally `FOUNDRY_ADMIN_USERNAME`, or create/launch the world manually in
Chromium. The launcher uses credentials only for its HTTP session and excludes
them from child environments. Setup waits up to ten minutes. It assumes local
HTTP without TLS, route prefixes, reverse proxies, or external authentication.

With `--join` or `autoJoin`, the launcher selects that user on Chromium's join
screen, submits it, and prints `World ready:` only once `game.ready` is true in
the Foundry tab as that user. The user must exist and have no password; the
launcher waits up to two minutes. Without it, login remains interactive.

With `--headless` or `CHROMIUM_HEADLESS=1`, Chromium runs headless, with a
1400×900 window size (the page itself is a little shorter); debugging tools can
still drive and screenshot the tab. Nobody can answer a prompt there, so
`start-dev` exits 1 with a message if Foundry needs its license entered or
accepted, or administrator authentication without `FOUNDRY_ADMIN_PASSWORD`.
Module projects also need `--join` or `autoJoin`.

### WebGL

Foundry's pages, Setup included, do not load without WebGL; the browser then logs a PIXI
`getExtension` error. Disabling the canvas in Foundry's settings does not help. Once
Chromium runs, `start-dev` checks that the tab has WebGL. If not, a headless session exits
1 before launching the world, and a visible one prints a warning and continues.

Headless Chromium may have no GPU access by default (seen with Chromium 159 on Fedora
45). Give it access with a switch:

```nix
development.browserArgs = [ "--enable-gpu" ];
```

`browserArgs` come before the switches `start-dev` sets itself, which it does not accept:
`--remote-debugging-*`, `--user-data-dir`, `--start-dev-session` and `--headless`. For a
single run, Fedora's `chromium-browser` wrapper also reads
`CHROMIUM_USER_FLAGS=--enable-gpu`, which replaces its default flags.

### Modules

For modules, install the configured world system and required modules first.
Join the world as GM in Chromium when prompted, or use `--join` with a GM user.
The launcher waits up to ten minutes, validates the project module and its
recursive required module dependencies, merges their activation into
`core.moduleConfiguration`, reloads when necessary, and verifies activation. It
preserves other module settings, does not download dependencies, and fails on
missing or incompatible packages.
Player credentials are never configured.

`--watch` starts the configured watcher after initialization. Ctrl+C or closing
Chromium ends the session and stops owned process groups, with a five-second graceful shutdown period. Occupied server or
debugging ports are refused. Do not run another Foundry instance using the same
output during a build, because build commands can replace compendium databases.

While it runs, `start-dev` keeps a state file next to the browser profile
(`.dev/start-dev.json` by default), replaced atomically on every change and
deleted when the session ends:

```json
{
  "pid": 12345,
  "base": "http://127.0.0.1:32000",
  "debugPort": 9222,
  "world": "my-system-dev",
  "watch": true,
  "ready": true,
  "joined": "Gamemaster",
  "startup": { "complete": true, "errors": [] },
  "build": { "started": "2026-12-05T00:40:06.500Z", "at": "2026-12-05T00:40:07.000Z", "ok": true },
  "session": "0b7c…",
  "groups": [12360, 12371],
  "control": "/path/to/project/.dev/start-dev.sock"
}
```

`ready` becomes true just before `World ready:` is printed; `joined` is `null`
without `--join`. `start-dev status` prints the file and exits 0 when the
recorded process runs and is ready, 1 while it is still starting, and 2 when no
session runs or the file is stale (its process died, e.g. after `kill -9`).
Wait for startup with:

```sh
until start-dev status > /dev/null; do sleep 1; done
```

`startup` is `null` until the session is ready and while `restart-world` runs.
Then it is `{ "complete": boolean, "errors": string[] }`: the console errors,
uncaught exceptions and unhandled rejections of the capture window, from
Chromium's start until `World ready:`, including Setup, joining and the reload
for module activation. Messages are limited to 2000 characters; a cut message
ends with `…`. The first 100 errors are kept, with a final entry
giving the number left out when there are more. `complete` is `false` when the
session did not join automatically (`--join` or `autoJoin`), or when the
connection following the tab closed or was unavailable during the window. A new
session and a successful `restart-world` replace the record; a refused restart
and `reload` leave it unchanged (reload errors only appear in the log). Startup
errors do not change the exit status of `start-dev status` or `start-dev test`.

`build` describes the latest build: the initial `buildCommand` run, then, under
`--watch`, each rebuild, and each `restart-world` build. While a build runs, `at`
and `ok` are `null`. A failed watch build also has `error`, the first 40 lines of
its message; for a failed `restart-world` build it is the last 40 lines of output.
JavaScript stack frames are left out of both.

`control` is the Unix socket `restart-world` uses. It is `null` until the first
start has finished, or if the socket cannot be created, for example because its
path is longer than 103 bytes.

`groups` lists the process groups of the server, browser and watcher. Each
child gets `START_DEV_SESSION=<session>` in its environment. Chromium also gets
`--start-dev-session=<session>` on its command line, because it overwrites its
environment in `/proc` with its process title.

After an interrupted launcher, run `start-dev cleanup` to stop leftover groups
without rebuilding or starting a new session. It refuses a live launcher and
leaves the state file for the next launch. Repeating cleanup is safe. If a
sandbox reports a stale PID, verify `start-dev status` outside the sandbox
before running cleanup or starting another session.

A second `start-dev` using the same browser profile is refused while the
recorded process runs. If the file is stale, the next `start-dev` stops the
recorded groups that are still running (SIGTERM, then SIGKILL after five
seconds), then replaces the file. It only signals a group whose leader still has
the recorded session in its environment or command line, read from `/proc` on
Linux or `ps eww` elsewhere, so a reused pid is never touched.

`start-dev` starts Foundry with `--noipdiscovery`. Otherwise a client that joins
before Foundry's external IP lookup finishes can fail to load, which made
`--join` time out. Invitation links show only the local address.

Once Chromium has started, `start-dev` also prints the Foundry tab's errors to
stderr, each line prefixed with `[browser] `: uncaught exceptions, `console.error`
and failed `console.assert` calls, and errors the browser reports itself, such as
a resource that failed to load. Messages are trimmed to 12 lines and 2000
characters. Warnings are not printed. It follows one Foundry tab through reloads
and navigation; if that tab is closed, it moves to the next one it finds. During
startup, the same errors are also recorded in the state file's `startup` field,
without changing these `[browser]` lines.

Without `development`, the factory and manual `start-foundry` workflow remain
unchanged. Link built system/module outputs yourself in that workflow.

### Rebuilds and `start-dev reload`

Under `--watch`, `start-dev` pipes the watcher's output through itself, still
echoing it (in colour when it runs in a terminal and neither `FORCE_COLOR` nor
`NO_COLOR` is set), and matches each line, without colour codes, against three
JavaScript regular expressions:

| `watchReady` field | Default (Vite 8) | Matches |
| --- | --- | --- |
| `start` | `"build started"` | A rebuild starts |
| `ok` | `"built in"` | The rebuild succeeded |
| `error` | `"Build failed with\|error during build"` | The rebuild failed; the lines up to the next build, or 250 ms of silence, are its message |

Set only the fields that differ, e.g.
`watchReady = { ok = "Compiled successfully"; error = "Failed to compile"; };`.
A watcher that prints a failure without a line `error` matches leaves the build
running, and `start-dev reload` waits until it times out.

After an edit, run:

```sh
start-dev reload
```

It waits one second for the watcher to notice the edit, and then until no build
runs (at most five minutes). If the watcher needs longer than that to print its
`start` line, `reload` would load the old build; set a longer wait in
milliseconds (at most 60000), e.g. `watchReady.wait = 3000;`. If the latest build
failed, it prints the error and exits 1 without reloading. Otherwise it reloads the Foundry tab, ignoring the
cache, waits until the new page has loaded and, with `--join` or `autoJoin`,
until `game.ready` is true as that user (joining again if the reload lost the
session), and exits 0. It exits 1 if the session is still starting or runs
without `--watch`, and 2 if no session runs.

### `start-dev restart-world`

Foundry keeps a running world's compendium packs open and reads package manifests
only when it launches a world. To pick up a change to either, run:

```sh
start-dev restart-world
```

The running session returns the world to Setup, runs `buildCommand`, relaunches
the world, opens it in the same tab, joins again with `--join` or `autoJoin`, and
for modules checks their activation. Foundry and Chromium keep running. Under
`--watch` the watcher is stopped before the build and started again at the end.
`ready` is false in the meantime.

Only a GM can return the world to Setup, so the Foundry tab must be logged in as
GM; if it is not, the session joins as the `--join` or `autoJoin` user first. If
Foundry has an administrator password, relaunching needs it too: see
`FOUNDRY_ADMIN_PASSWORD` above.

It exits 0 once the world is restarted, and 2 if no session runs. It exits 1, with
the reason, if the session is still starting or the restart failed. After a failed
build the world stays in Setup, with `ready` false and the watcher stopped: fix the
build and run `restart-world` again.

### `start-dev test`

Runs the project's own checks inside the joined Foundry tab. Configure the suites:

```nix
development.test = {
  suites = {
    smoke = "tests/foundry/smoke.mjs";
    rolls = "tests/foundry/rolls.ts";
  };
  default = [ "smoke" ];
  settings = [ "core.diceConfiguration" ];
};
```

| `test` field | Default | Purpose |
| --- | --- | --- |
| `suites` | required | Suite names (lowercase slugs) and their files, relative to the Git root |
| `default` | All suites, by name | Suites to run, in order, without `--suite` |
| `settings` | `[ ]` | `namespace.key` settings that must have the same value afterwards |
| `role` | `"gm"` | Who must be joined: `"gm"`, or `"player"` for anyone else (e.g. `start-dev --join=Player`) |
| `collections` | `null` | Document names whose ids are compared, e.g. `[ "Actor" "Token" ]`; `null` compares all but `Setting` and `FogExploration` |
| `allowedErrors` | `[ ]` | Regular expressions for console and uncaught errors that don't fail a suite; `[ "." ]` allows all |
| `allowedWorlds` | `null` | World ids suites may run in, e.g. `[ "example-dev" ]`, as a nonempty list; `null` allows any world |
| `timeout` | `180000` | Limit per suite, 1–3600000 milliseconds |

```sh
start-dev test
start-dev test --suite=smoke --suite=rolls --verbose
start-dev test --timeout=60000 --json > report.json
start-dev test --fail-fast    # stop after the first failed suite
```

[Write a suite](docs/live-verification.md#write-a-suite) describes the module format, and
[Recover fixtures after a reload](docs/live-verification.md#recover-fixtures-after-a-reload)
how to remove what an interrupted suite left behind.
esbuild, which comes with this flake, bundles each suite with its imports in memory.

Before loading a suite, the runner requires a ready session, exactly one tab on `/game`,
the session's world, the configured system (and active module), the pinned Foundry
generation, and the `role`. After it, even if it failed, the runner compares the world with
its state before: the ids of the documents in `collections`, open windows (both
ApplicationV2 instances and legacy ApplicationV1 `ui.windows`, after waiting up to three
seconds for them to close), and the values of `settings`. It only reports what is left
over, missing or changed. Changes to other settings go unnoticed.

Suites run in the world the session uses, including one chosen with `FOUNDRY_WORLD`.
To keep suites that write out of other worlds, list the eligible ones in `allowedWorlds`:
in any other world `start-dev test` exits 1 before it loads a suite.
`development.worldId` is not included by itself: list it if suites run there.

| Exit code | Meaning |
| --- | --- |
| 0 | Every suite passed; skipped checks are listed |
| 1 | A check, a suite or its cleanup failed, or a suite could not run |
| 2 | No session runs |

A failed suite doesn't stop the later ones, unless its cleanup is unconfirmed. With
`--fail-fast`, any failed check, error, comparison or teardown does, so no later suite
writes to the world. The failed suite itself is not cut short:
its teardown still runs.

"No suite was run" means that nothing reached the world. "Cleanup unconfirmed" means the
suite timed out, was interrupted or lost its connection, and may still be running, or
that the comparison itself failed. The remaining suites are not started. Inspect the world before trying again.

`--json` prints one object, also on failure: `suites`, in order, each with `suite` and
`status` (`passed`, `failed` or `not-run`). A suite that returned a result also has
`checks`, `errors`, `cleanup`, `skipped` and `notes`. If the run stopped early, the reason
is in an `error`: on the suite if its cleanup is unconfirmed, otherwise at the top level.
`--fail-fast` adds no `error`: the last suite that ran is `failed`, the later ones `not-run`.

`--json` also has a top-level `startup`, separate from `suites`: either
`{ "status": "clean" | "errors" | "incomplete" | "unknown", "errors": string[] }`,
or `null` when the run stopped before reading a ready session. `clean` means a
complete capture with no errors; `errors` lists the recorded startup errors;
`incomplete` means no automatic join or the browser follow connection was lost
during the window, and still lists any recorded errors; `unknown` means the state
file has no startup record, e.g. from an older session. Text output prints one
`Startup:` block per run before the suites, with the same status and errors.
Startup errors never change the exit code or a suite result, and
`development.test.allowedErrors` does not hide them. Errors during a suite are
attributed to that suite as before. See the [state file](#one-command-development-session)
for the capture window.

Failures say where they happened, in text on the line below them. In JSON, a failed check
has a `context`, and `errorContexts` and `cleanupContexts` have one entry for each of the
`errors` and `cleanup` lines, in the same order:

```json
{ "section": "rolls", "applications": [{ "id": "sheet-1", "name": "CharacterSheet", "tabs": { "primary": "skills" } }] }
```

`section` is `null` outside a [section](docs/live-verification.md#write-a-suite), and
`applications` leaves out Foundry's permanent interface, such as the sidebar; legacy
ApplicationV1 windows are included. Without a section or an open window, a check has no
`context`, and the entry in `errorContexts` is `null`. In `cleanupContexts` only a failed
teardown task has a context; what is left over, missing or changed has `null`.

### Building packs while a world is open

Foundry keeps a running world's packs open, and rebuilding them underneath it can corrupt
them. `foundry-packs-in-use` lets a build script refuse:

```sh
foundry-packs-in-use build/packs && node tools/build-packs.mjs
```

It exits 1 and names the packs if a process holds the `LOCK` file of any pack in that
directory open, 0 if none does or the directory does not exist, and 2 for wrong usage. It
is on PATH in the dev shell, with or without `development`, and in the commands
`start-dev` runs; elsewhere, such as in CI, it is not. It reads `/proc`, so on macOS it
only warns and exits 0. It cannot see processes of other users. It is a check, not a lock: a world opened later is not noticed.

A script that deletes packs should use `foundry-packs-in-use --json build/packs`. It prints one
object to stdout, and never reports a check it could not make as idle:

| `status` | Exit code | Meaning | Other fields |
| --- | --- | --- | --- |
| `idle` | 0 | No pack is open | `packs`: `[]` |
| `missing` | 0 | The packs directory does not exist | `packs`: `[]` |
| `in-use` | 1 | A process has packs open | `packs`: their paths in the directory, sorted |
| `unavailable` | 3 | The check could not be made, for example without `/proc` or in a sandbox | `reason`: text for people |

Wrong usage exits 2 and prints no object. Unlike the plain check, `--json` also sees:

- packs at any depth, following links, so the argument may be a single pack or a parent of the
  packs directory. A pack is named by its path below the argument, such as `weapons` or
  `sub/weapons`, with a link's own name rather than its target's. The argument itself is `.`.
- packs that processes of other users have locked.
- packs whose `LOCK` was deleted while one of your processes had them open. For another
  user's process, a deleted one goes unnoticed.

In a container or sandbox with its own PID namespace, such as a Nix build or some coding
agents' sandboxes, the host's processes are invisible, so the status is `unavailable`: run the
check on the host. From the host, it does not see a Foundry on another machine or in a virtual
machine that shares the directory, and may miss one in a container.

Delete only on `idle` or `missing`. Treat everything else as not checked, including output
that is not such an object:

- **The command is missing**, as in CI: a shell exits with 127, and Node's `spawn` or
  `spawnSync` reports an `ENOENT` error instead of an exit code. An older foundry-dev without
  `--json` exits 2 and prints nothing to stdout. Decide in the script whether to stop or to
  fall back to a check of its own.
- **A world opens after the check.** The result describes the moment of the check and holds no
  lock. Check immediately before deleting, after any slow build step, check all packs before
  deleting the first, and don't launch a world until the script is done.

### Verifying builds in temporary output

To check that code and compendia compile, and that the built manifest's paths exist, while
Foundry has a world open, use the example
[`docs/examples/verify-build.mjs`](docs/examples/verify-build.mjs). Copy it to the project as
`tools/verify-build.mjs`, set `manifestName` to `module.json` for a module, set
`packSourceDir` to the pack source directory (default `src/packs`; `null` when there are no
packs), and adapt the code build command if the project does not use Vite:

- The code build receives the temporary output directory as `--outDir` and must leave the
  code and manifest there.
- The example compiles each subdirectory of `packSourceDir` into `packs/<name>` in the
  temporary output with `@foundryvtt/foundryvtt-cli`'s `compilePack`. It does not run a
  project pack script that could replace live output; adapt `compilePacks` if the project's
  layout or manifest pack paths differ.
- It checks the built manifest's `scripts`, `esmodules`, `styles`, `languages[].path`,
  `packs[].path`, `packs[].banner`, `background`, `quickstart.world.background`,
  `quickstart.world.cover` and package-local `media` assets as files and pack directories.
  Package-local paths in the manifest's own namespace (`systems/<id>/` for a system,
  `modules/<id>/` for a module) resolve against the output; other namespaces are rejected,
  remote URLs are ignored and symlinks may not leave the output directory. A missing
  declared path fails verification.

The example creates the temporary directory, builds code and packs there, verifies the
manifest, and removes the directory on success and on any failure. It never writes to the
live output directory, so it is safe while a world runs.

Because it calls local executables and Node directly, the same file works with npm and Yarn
projects whose dependencies are installed in `node_modules` (not Yarn Plug'n'Play). Add
`"verify:build": "node tools/verify-build.mjs"` to `package.json` and run
`npm run verify:build` or `yarn verify:build`. In a project, the example is also available at
`foundry-dev-docs/examples/verify-build.mjs`.

## Development workflow

This section assumes a project with `development` configured, as above.

### Get the current version

A project uses the foundry-dev revision pinned in its `flake.lock`. To update it:

```sh
nix flake update foundry-dev
direnv reload                 # or leave the shell and run nix develop again
```

The shell creates a `foundry-dev-docs` link in the Git root. Add `/foundry-dev-docs` to an
older project's `.gitignore`.

Stop a running `start-dev` first, then start it again from the new shell.

### Outdated dependencies

On entry, the shell compares the lock file in the Git root with what the package
manager recorded in `node_modules`. If they differ, for example after a pull that
changed the lock file, it prints one warning:

```text
Installed dependencies do not match package-lock.json. Run: npm install
```

For `yarn.lock` the command is `yarn install`. The warning also appears when
`node_modules` is missing. The shell never installs anything itself, and opens whatever
the result.

The check reads `package-lock.json` from npm 7 or later and `yarn.lock` from Yarn 1. It
compares contents, not file times, so switching branches causes no warning unless the
lock file's contents differ. With both lock files present, one matching install is enough.
It says nothing about other lock files or ones it cannot read, or about a `package.json`
edited without updating the lock file, such as a new `prepare` script. It also cannot tell
a new optional npm package from one skipped for another platform, so it does not report it.

Packages changed on purpose without the lock file, with `npm link` or
`npm install --no-save`, cause the warning too. Ignore it then: `npm install` can undo them.

### Day to day

1. On first use, run `start-dev` with its visible window, and enter the Foundry
   license and accept its terms.
2. Start a session and leave it running in its own terminal:

   ```sh
   start-dev --join --watch
   ```

   It is ready when it prints `World ready:`. To join on every start without the
   flag, set `autoJoin = "Gamemaster";` in `development`.
3. Edit, then publish the change from another terminal:

   | Changed | Run |
   | --- | --- |
   | Anything the watcher rebuilds: code, styles, templates | `start-dev reload` |
   | Compendium packs, `system.json` or `module.json`, the bundler's configuration | `start-dev restart-world` |
   | `flake.nix` or `flake.lock` | Ctrl+C, reload the shell, start again |

4. Read errors in the session's terminal: build errors, Foundry's own errors, and
   the tab's errors as `[browser]` lines.
5. Stop with Ctrl+C, or by closing Chromium.

### Coding agents

An agent can run the whole session without a window or a login. Start it in the
background, with its output in a log file:

```sh
start-dev --headless --join --watch > "$LOG" 2>&1
```

Wait until it is ready. Set a time limit, because the loop does not end by itself
if the start fails; the reason is then in the log:

```sh
timeout 300 sh -c 'until start-dev status > /dev/null 2>&1; do sleep 1; done'
```

Then:

- **Drive the tab** with a Chrome DevTools client, such as the Chrome DevTools MCP
  server, on `http://127.0.0.1:<debugPort>`. The tab is already in the world as
  the joined user.
- **Publish edits** with `reload` or `restart-world`, as in the table above, and
  check the exit code instead of waiting a fixed time. The tab keeps its page id.
- **Run the project's suites** with `start-dev test --json`; its top-level `startup`
  reports errors from before `World ready:` in text and JSON.
- **Find client errors** with `startup` in the state file or `start-dev test`, or
  with `grep -F '[browser]' "$LOG"` for reloads and other messages.
- **Check for an existing session** with `start-dev status` before starting one:
  it may be the user's.

More in [Verifying a change in a running Foundry](docs/live-verification.md).

| Exit code | `status` | `reload` | `restart-world` |
| --- | --- | --- | --- |
| 0 | Ready | New build loaded | World restarted |
| 1 | Still starting, or restarting the world | Build or reload failed, not ready, or no `--watch` | Build or restart failed, or still starting |
| 2 | No session, or a stale state file | Same | Same |

### Known limitations

- **Foundry 13** is covered by tests with a mock server only; `--join` and
  `restart-world` have not been run against a real Foundry 13 server. The same
  goes for module projects and administrator passwords.
- **Crashed tab:** no `[browser]` line appears, and `reload` fails with "Browser
  command timed out."
- **Several Foundry tabs:** only one tab's errors are printed. After moving to
  another tab, errors it logged earlier can be skipped.
- **Headless sessions:** stopping one logs a few harmless Chromium `ERROR:` lines.
  Without `--join`, `restart-world` asks you to join in a window that does not
  exist; start again with `--join`. The state file does not record headless mode.
- **Vite 7 and older** may print watch errors that the default `watchReady.error`
  does not match, so set your own pattern.
- **Longer `watchReady.wait`:** every `reload` takes at least that long.
- **Edits the watcher misses:** `reload` then loads the old build and still exits
  0. With Vite 8.1.5, a project plugin calling `addWatchFile` in `buildStart` made
  the watcher lose the entry file after it was replaced by rename (`sed -i`,
  `git checkout`); calling it in `renderStart` fixed that. `restart-world`
  recovers, because it builds again and restarts the watcher.

## Work on this flake

```sh
nix fmt -- flake.nix lib/*.nix nix/*/*.nix tests/*.nix templates/project/flake.nix
nix flake check --all-systems --no-build --store 'dummy://?read-only=false'
nix flake check
```

The first check evaluates the outputs for every platform, including those the last one
skips. Its empty in-memory store matches a fresh CI runner, where paths left by
earlier runs cannot hide a failure. GitHub runs both checks on pull requests and on pushes to `master`.

Checks package synthetic archives using both supported layouts (`main.js` and
`resources/app/main.js`) with Node.js 22 and 24. They exercise default data
paths from subdirectories, paths containing spaces, environment overrides,
argument forwarding, invalid ports, launches outside Git, API link safety, and the
[outdated dependencies](#outdated-dependencies) warning after real npm and Yarn installs.
Development checks exercise generated system/module launchers, configuration
validation, and the Node.js launcher tests, including mocked HTTP and CDP
activation flows. They do not start a licensed Foundry server.
The `project-template` check evaluates the project template: its identity, ports,
Foundry archive and every output. It fails when the template's configuration is
invalid. The `foundry-archives` check evaluates which archive a preset override and
an inline declaration ask for. Neither needs the archive.
The `backlog-md` check runs the packaged Backlog.md: it creates a project and a
task, then lists it.
The development shell provides Node.js 24 and esbuild, so `node --test tools/*.test.mjs`
runs the bundling tests there. Outside the shell, tests that bundle suites are skipped if
`esbuild` is not on PATH. The lock file was copied from flexible-d6 to preserve its
toolchain baseline.

To pin the latest Backlog.md release, run this from the repository root:

```sh
nix run .#backlog-md.updateScript
nix build .#checks.x86_64-linux.backlog-md
```

It writes the version and the hashes GitHub publishes to
`nix/backlog-md/sources.json`. Projects get the new version with
`nix flake update foundry-dev`.

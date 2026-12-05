# Improvements for coding agents

`start-dev` was built for manual work. These tasks make it work smoothly for coding agents too. An agent runs `start-dev` in the background, drives Chromium through the Chrome DevTools MCP on the debugging port, and evaluates test scripts in the Foundry tab. The friction comes from a Mythras NG session (the `run-foundry` skill in `mythras/.claude/skills/run-foundry/SKILL.md`, which documents the workarounds these tasks remove).

The tasks are ordered by value. Tasks 1, 2 and 4 are small changes to `tools/start-dev.mjs` and the `start-foundry` launcher in `lib/mk-foundry-environment.nix`. Each task gets tests in `tools/start-dev.test.mjs` (or `tests/default.nix` for Nix options) and a README update.

## 1. Join as GM automatically — done

**Problem.** After `World ready:`, the agent still has to log in: find the tab, choose Gamemaster on `/join`, submit, and then run its next script twice, because the navigation destroys the execution context ("Execution context was destroyed"). Every restart repeats this.

**Task.** Add a `--join` flag, or a `development.autoJoin` option naming the user (default `"Gamemaster"`). After the world launches, `start-dev` selects that user on `/join` through `browserCall`, submits the form, and waits until `game.ready` is true in the tab. Only then does it print the ready line. The dev world's users have no passwords. Reuse the navigation handling in `enableBrowserModule`: treat "Execution context was destroyed" and "Cannot find context" as not ready yet. For modules, the auto-join comes before `enableBrowserModule`, which then finds a GM already logged in.

**Done when** `start-dev --join` prints `World ready:` only once `game.ready` is true in the Foundry tab as the chosen user, and a test covers the join request and the destroyed-context retry.

**Status.** Done (2026-12-05): `start-dev --join[=<user>]` and `development.autoJoin`. Not yet tried against a real Foundry server; the Foundry 13 join form field names are unverified.

## 2. State file and `start-dev status`

**Problem.** To know when startup finished, the agent greps the log for `World ready:`. A pattern that also catches errors matched the harmless UPnP error line first (see task 4). The agent also cannot tell whether a server on the port is its own instance or the user's without guessing.

**Task.** Have `start-dev` write `.dev/start-dev.json` (next to the Chromium profile) and update it as state changes:

```json
{
  "pid": 12345,
  "base": "http://127.0.0.1:31000",
  "debugPort": 9222,
  "world": "mythras-ng-test",
  "watch": true,
  "ready": true,
  "joined": "Gamemaster",
  "build": { "at": "2026-12-05T00:40:07Z", "ok": true }
}
```

Write it atomically (temporary file, then rename). Delete it on a clean exit. Treat a file whose `pid` is not running as stale. Add `start-dev status`: it prints the file and exits 0 while the recorded process runs and `ready` is true, and exits non-zero otherwise.

**Done when** an agent can wait for startup with `until start-dev status >/dev/null; do sleep 1; done`, and `status` reports a stale file after a `kill -9`.

## 3. Report when a watch rebuild has finished

**Problem.** Under `--watch`, after an edit the agent has to guess when the rebuild is done before it reloads the tab. The only signal is the bundler's `built in` line somewhere in a long log. A reload that comes too early tests the old bundle.

**Task.** Pipe the watch command's output through `start-dev`, still echoing it, and record each build's finish time and result in the state file's `build` field. Make the success and failure patterns configurable per project, for example `development.watchReady = { ok = "built in"; error = "error during build"; }`, with defaults for Vite. Then add `start-dev reload`. It waits until the latest build started after the command was called has finished, exits non-zero with the error if it failed, and otherwise reloads the Foundry tab through `browserCall('Page.reload', { ignoreCache: true })`. It then waits for `game.ready` again (task 1's wait).

**Done when** `start-dev reload` straight after a file edit reloads only after the rebuild, and fails with the build error when the rebuild fails.

## 4. Turn off UPnP

**Problem.** Every start logs `[error] Failed to create requested UPnP mapping`. The agent's instructions have to call it harmless, and it trips any check that looks for errors. A dev server bound to 127.0.0.1 has no use for UPnP.

**Task.** Check that Foundry 13 and 14 accept `--noupnp` on the command line (or find the equivalent `options.json` setting). Then pass it from `start-foundry`, or from `start-dev` only if manual `start-foundry` runs should keep UPnP.

**Done when** a healthy `start-dev` run logs no error-level line.

## 5. Reload the world without a full restart

**Problem.** Pack (compendium) changes need the world closed, because Foundry holds the LevelDB packs open. The only path today is stopping `start-dev` and starting it again. That rebuilds everything, restarts Chromium (the MCP's page ids change), and needs a fresh GM login. It takes about a minute and comes up again whenever a review touches packs.

**Task.** Add `start-dev restart-world`, which talks to the running instance (found through the state file). It:
1. returns the world to Setup through Foundry's setup API,
2. runs `buildCommand`,
3. relaunches the world through the existing `launchWorld` request,
4. joins again (task 1).

Foundry and Chromium keep running, and the tab keeps its id. The running instance has to do the work, so `start-dev` needs a small control channel: a Unix socket or a signal next to the state file.

**Done when** a pack source change is live after `start-dev restart-world` with the same Chromium page id, and the state file shows the new build.

## 6. Write browser console errors into the log

**Problem.** Server errors appear in `start-dev`'s output, but client errors only appear in the browser console. An agent has to ask the MCP for console messages separately, and the user has to open DevTools.

**Task.** Keep one debugging-protocol session open to the Foundry tab, with `Runtime.enable` and `Log.enable`. Print `Runtime.exceptionThrown` events and error-level `Runtime.consoleAPICalled` / `Log.entryAdded` events as `[browser] <message>` lines, trimmed to a sensible length. Warnings could be an option, since a clean Foundry 14 load logs none. Reconnect when the tab reloads or navigates.

**Done when** a `console.error('x')` run in the tab appears as `[browser] x` in `start-dev`'s output, including after a reload.

## 7. Optional headless Chromium

**Problem.** An agent's run opens a visible Chromium window on the user's desktop. The agent's instructions need a rule not to resize it (use the MCP's `emulate` instead of `resize_page`).

**Task.** Add `--headless` (or `CHROMIUM_HEADLESS=1`), which passes `--headless=new` and a fixed `--window-size`, for example `1400,900`. Keep the visible window as the default for manual work. The license prompt and manual setup still need a visible window, so in headless mode `start-dev` should fail with a clear message when it reaches either one, instead of waiting.

**Done when** `start-dev --headless --join` reaches `World ready:` with no window, and the MCP can screenshot the tab.

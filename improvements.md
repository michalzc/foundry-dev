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

**Status.** Done. Verified (2026-12-05) from Mythras NG against rev `01758fb`:
- With no session running, `status` says the file does not exist and exits 2.
- The `until start-dev status` loop got exit 1 while starting, then exit 0 when `World ready:` was printed. The file had every field above, with `joined` set to `"Gamemaster"` and `build.ok` set to true.
- A second `start-dev` is refused with "start-dev is already running (pid …)" and exits 1.
- After a `kill -9`, `status` prints the file, then "Stale state file: process … is not running.", and exits 2. A new `start-dev` replaces the stale file and reaches ready.
- After SIGINT the file is deleted, and no temporary files are left in `.dev/`.

Problems found during the check, outside this task:
- **`--join` can time out when Foundry's IP lookup fails** (task 1). On one start the server logged `TypeError: Cannot read properties of null (reading 'local') at Express.getInvitationLinks`, then "IP discovery service request failed: socket hang up". The client could not build `ReleaseData`, `game.ready` never became true, and `start-dev --join` failed with "Timed out joining as Gamemaster". The next three starts worked, so it is intermittent. Turning off IP discovery for the dev server, or retrying the join, would avoid it.
  *Fixed:* in Foundry 14, `getInvitationLinks` reads `addresses`, which stays `null` until the IP lookup finishes, so a client that joins earlier fails to load. `start-dev` now starts Foundry with `--noipdiscovery` (a non-persisted command-line option). Checked that Foundry 14.370 accepts it; not yet checked against a real join, or on Foundry 13.
  *Re-checked (2026-12-05, Mythras NG, Foundry 14.370):* the log has no IP-discovery lines, and `start-dev --join` reached `World ready: … (joined as Gamemaster)` in about 9 s. The original failure was intermittent, so one good run does not prove it is gone, but its cause is removed. Foundry 13 is still unchecked.
- **`kill -9` leaves Foundry and Chromium running**, on ports 31000 and 9222. The state file is correctly marked stale, but the next `start-dev` is blocked by the busy ports, and the processes have to be killed by hand. `start-dev` could kill a stale session's child processes when it starts, if the state file recorded their pids, or it could run them in a process group.
  *Fixed:* the state file now records `session` and `groups`, and every child gets `START_DEV_SESSION=<session>`. The next `start-dev` stops leftover groups whose leader still has that token (SIGTERM, then SIGKILL), then starts normally. Covered by tests with fake processes; not yet checked in a real project.
  *Re-checked (2026-12-05, Mythras NG): still broken for Chromium.* The state file records `session` and two groups (Foundry and Chromium), and after a `kill -9` `status` still reports the file as stale and exits 2. The next `start-dev` printed "Stopped 1 process group(s)", which was Foundry only. Chromium kept running, so the start failed with "Port 9222 is occupied", and Chromium had to be killed by hand. Cause: Chromium overwrites its own environment in `/proc/<pid>/environ` with zeros (all 23,218 bytes) to make room for its process title, so `stopStaleSession` never finds `START_DEV_SESSION` on Chromium's group leader and skips that group. The fake processes in the tests can't show this. Possible fix: also look at the command line, for example by passing Chromium a marker switch such as `--start-dev-session=<uuid>`, which it ignores, and finding it in `/proc/<pid>/cmdline`. Closing the Chromium window is still a clean exit: `start-dev` logs "chromium exited (0)", deletes the state file, and frees both ports.
  *Fixed (`fbafc0f`):* Chromium now also gets `--start-dev-session=<session>`, and `stopStaleSession` accepts the token in either the environment or the command line (split on NULs and spaces, since Chromium's rewritten title joins arguments with spaces). Checked with a real headless Chromium here: its `environ` no longer contained the token, the command line did, and the cleanup stopped its group. A unit test covers a group whose token is only in its arguments, and the session tests check that Chromium receives the switch. Not yet re-checked with a `kill -9` in a real project.
  *Re-checked (2026-12-05, Mythras NG, `fbafc0f`): fixed.* After `start-dev --join` reached `World ready:` as Gamemaster, Foundry's group leader had `START_DEV_SESSION` in its environment, and Chromium had `--start-dev-session=<session>` on its command line. After a `kill -9`, `status` reported the stale file and exited 2, with ports 31000 and 9222 still in use. The next `start-dev` printed "Stopped 2 process group(s) left by start-dev (pid …)" and reached `World ready:` as Gamemaster, with no Chromium from the old session left. After SIGINT the state file is deleted, `status` exits 2, both ports are free, and only the `chromium` profile folder is left in `.dev/`.
- **The UPnP error line is still logged on every start** (task 4).

## 3. Report when a watch rebuild has finished — done

**Problem.** Under `--watch`, after an edit the agent has to guess when the rebuild is done before it reloads the tab. The only signal is the bundler's `built in` line somewhere in a long log. A reload that comes too early tests the old bundle.

**Task.** Pipe the watch command's output through `start-dev`, still echoing it, and record each build's finish time and result in the state file's `build` field. Make the success and failure patterns configurable per project, for example `development.watchReady = { ok = "built in"; error = "error during build"; }`, with defaults for Vite. Then add `start-dev reload`. It waits until the latest build started after the command was called has finished, exits non-zero with the error if it failed, and otherwise reloads the Foundry tab through `browserCall('Page.reload', { ignoreCache: true })`. It then waits for `game.ready` again (task 1's wait).

**Done when** `start-dev reload` straight after a file edit reloads only after the rebuild, and fails with the build error when the rebuild fails.

**Status.** Done (2026-12-05, `de5a409`): `development.watchReady = { start; ok; error; }` (regular expressions; defaults `build started`, `built in` and `Build failed with|error during build`, from Vite 8's watch output) and `start-dev reload`. The state file's `build` gained `started`, and `error` for a failed watch build. `reload` waits one second for the watcher to notice the edit, then until no build runs; it fails with the error if the latest build failed, and otherwise reloads with `ignoreCache`, waits for the new page (a marker on the old page tells them apart), and with `joined` waits for `game.ready` as that user. Exit codes: 0 reloaded, 1 build failed, still starting or no `--watch`, 2 not running. Tests cover the tracker, the wait, the refusals, the CDP reload, and a fake watcher in the session test; `nix flake check` passes.
Checked in Mythras NG (Foundry 14.370, Vite 8.1.5) by running the working tree's `start-dev.mjs` with the project's config: after `touch src/mythras.ts`, the rebuild started 1 ms later and finished 105 ms later, and `reload` reloaded after it and returned once `game.ready` was true (2 s in all). A failing build was not tried there, since that needs a broken source edit; Vite 8's real error output, captured in a scratch project and replayed through the tracker, gave the whole `Build failed with 1 error:` message. Rollup-based Vite (7 and older) most likely prints watch errors without a fixed prefix (not checked), so it would need its own `error` pattern; without a match, `reload` waits until its five-minute timeout.
*Verified (2026-12-07, Mythras NG, `de5a409`, Foundry 14.370):* `reload` right after an edit exited 0 with the new code live. TypeScript syntax, unresolved import and SCSS errors each made it exit 1 with the build error and without reloading the tab, and it worked again once the error was fixed. The limitations found are task 8.

## 4. Turn off UPnP — done

**Problem.** Every start logs `[error] Failed to create requested UPnP mapping`. The agent's instructions have to call it harmless, and it trips any check that looks for errors. A dev server bound to 127.0.0.1 has no use for UPnP.

**Task.** Check that Foundry 13 and 14 accept `--noupnp` on the command line (or find the equivalent `options.json` setting). Then pass it from `start-foundry`, or from `start-dev` only if manual `start-foundry` runs should keep UPnP.

**Done when** a healthy `start-dev` run logs no error-level line.

**Status.** Done (2026-12-07, `170e009`): `start-foundry` always passes `--noupnp`, so manual runs skip UPnP too. The sources of Foundry 13.351 and 14.370 both handle the flag. Checked in Mythras NG (14.370): a `start-dev --join --watch` run reached ready with no error-level line. Foundry 13 was not run.
*Verified (2026-12-07, Mythras NG, `170e009`):* the same run from the pinned flake logged no error-level line, with `"upnp": true` still in `options.json`.

## 5. Reload the world without a full restart — done

**Problem.** Pack (compendium) changes need the world closed, because Foundry holds the LevelDB packs open. The only path today is stopping `start-dev` and starting it again. That rebuilds everything, restarts Chromium (the MCP's page ids change), and needs a fresh GM login. It takes about a minute and comes up again whenever a review touches packs.

**Task.** Add `start-dev restart-world`, which talks to the running instance (found through the state file). It:
1. returns the world to Setup through Foundry's setup API,
2. runs `buildCommand`,
3. relaunches the world through the existing `launchWorld` request,
4. joins again (task 1).

Foundry and Chromium keep running, and the tab keeps its id. The running instance has to do the work, so `start-dev` needs a small control channel: a Unix socket or a signal next to the state file.

**Done when** a pack source change is live after `start-dev restart-world` with the same Chromium page id, and the state file shows the new build.

**Status.** Done (2026-12-07, `3bb83d6`): `start-dev restart-world`, through the Unix socket `.dev/start-dev.sock` (`control` in the state file). The shutdown request is sent from the Foundry tab, because Foundry accepts it only from a GM's session. The session then waits until Foundry has closed the database files (from `/proc` on Linux; elsewhere only a one-second wait), and stops the watcher during the build. After a failed build the world stays in Setup until the next `restart-world`. Checked in Mythras NG (Foundry 14.370, `--join --watch`): a changed pack document was live after about 6 s with the same page id, a broken pack file was reported, and restarting after the fix worked. For Foundry 13 the request was only checked against the 13.351 sources.
*Verified (2026-12-07, Mythras NG, `3bb83d6`, Foundry 14.370):* pack and `system.json` edits were live after a 4.3 s restart, with the same page id. Broken builds, overlapping restarts and a missing GM all exit 1. Module projects on a real server and an administrator password are untested. Two minor problems were found:
- **Misleading message.** Stopping `start-dev` during a restart's build reported "Build failed; the world stays in Setup". *Fixed (`fe54103`):* it now reports "start-dev was stopped during the restart."
- **`ready` could stay false** when Foundry's status check failed at the start of a restart (found by reading the code). *Fixed (`fe54103`):* the check now runs before the state changes.

Tests cover both fixes.

## 6. Write browser console errors into the log — done

**Problem.** Server errors appear in `start-dev`'s output, but client errors only appear in the browser console. An agent has to ask the MCP for console messages separately, and the user has to open DevTools.

**Task.** Keep one debugging-protocol session open to the Foundry tab, with `Runtime.enable` and `Log.enable`. Print `Runtime.exceptionThrown` events and error-level `Runtime.consoleAPICalled` / `Log.entryAdded` events as `[browser] <message>` lines, trimmed to a sensible length. Warnings could be an option, since a clean Foundry 14 load logs none. Reconnect when the tab reloads or navigates.

**Done when** a `console.error('x')` run in the tab appears as `[browser] x` in `start-dev`'s output, including after a reload.

**Status.** Done (2026-12-07, `cda3555`): `followBrowser` in `tools/start-dev.mjs` starts once Chromium is up and prints errors to stderr, trimmed to 12 lines and 2000 characters. There is no option for warnings. Checked in Mythras NG (Foundry 14.370, `--join --watch`): `console.error('x')` appeared as `[browser] x`, and errors still appeared after `reload`, after `restart-world`, and after the tab was closed and another opened. Uncaught exceptions, rejected promises and a 404 were printed too, and startup printed no `[browser]` line. Foundry 13 was not run.
*Verified (2026-12-07, Mythras NG, `cda3555`, Foundry 14.370):* errors were printed as above, including failed asserts, Foundry's own error notifications and throwing hooks; a clean startup, `console.warn` and `console.log` printed nothing. Two minor limitations were found, not fixed:
- **Crashed tab.** When the tab's renderer crashes, no `[browser]` line appears, and `reload` fails with only "Browser command timed out." `followBrowser` does not handle `Inspector.targetCrashed`.
- **Switching tabs** (found by reading the code). After `followBrowser` moves to another open Foundry tab, errors that tab logged before the last printed one are skipped, because the "seen" time is shared between tabs.

## 7. Optional headless Chromium — done

**Problem.** An agent's run opens a visible Chromium window on the user's desktop. The agent's instructions need a rule not to resize it (use the MCP's `emulate` instead of `resize_page`).

**Task.** Add `--headless` (or `CHROMIUM_HEADLESS=1`), which passes `--headless=new` and a fixed `--window-size`, for example `1400,900`. Keep the visible window as the default for manual work. The license prompt and manual setup still need a visible window, so in headless mode `start-dev` should fail with a clear message when it reaches either one, instead of waiting.

**Done when** `start-dev --headless --join` reaches `World ready:` with no window, and the MCP can screenshot the tab.

**Status.** Done (2026-12-07, `b0ae976`): `start-dev --headless` or `CHROMIUM_HEADLESS=1` passes `--headless=new --window-size=1400,900`. In headless mode `start-dev` exits 1 when Foundry needs its license or administrator authentication, and refuses a module project without `--join` or `autoJoin`, since that waits for a GM login. Checked in Mythras NG (Foundry 14.370): `--headless --join --watch` reached ready with no window, the MCP took a screenshot (page 1400×813, WebGL 2 working), and `reload` and `restart-world` worked. Foundry 13 was not run.
*Verified (2026-12-07, Mythras NG, `b0ae976`, Foundry 14.370):* `--headless --join --watch` reached ready as Gamemaster with no window, the screenshot showed the scene rendered, and the project's smoke test passed. `reload`, `restart-world` and recovery after a `kill -9` worked. A missing license and an unknown user each exit 1 with the ports freed. Module projects on a real server, a real administrator password and a live run with the visible window are untested. Three minor issues were found, not fixed:
- **Misleading hint.** In a headless session without `--join`, `restart-world` refuses with "Join as GM in Chromium", but there is no window to do that in.
- **Headless mode is not recorded** in the state file, so `status` cannot tell whether a session has a window.
- **Shutdown noise.** Stopping a headless session logs four Chromium `ERROR:` lines (zygote and crashpad). They look harmless, but on a failed start they appear just before `start-dev`'s own message.

## 8. Fix the limitations of `start-dev reload` — done

**Problem.** Verifying task 3 found two limitations:
- **Possible stale reload.** `reload` gives the watcher one second to notice an edit. Vite was always well within that in Mythras NG, but a slower watcher could miss it, and `reload` would then load the old bundle and still exit 0.
- **Noisy SCSS errors.** The reported error is correct, but a Sass stack trace fills the rest of its 40 lines.

**Task.** Make the wait for the watcher configurable per project, for example in `development.watchReady`, keeping one second as the default. Leave stack trace lines out of the recorded build error.

**Done when** a project with a slow watcher can set a longer wait, and an SCSS error is reported without its stack trace.

**Status.** Done (2026-12-08): `development.watchReady.wait` sets the wait in milliseconds (0–60000, default 1000), and JavaScript stack frames are left out of the error of a failed watch or `restart-world` build. The session test covers an edit noticed two seconds after `reload` starts. Vite's real output for an SCSS error in Mythras NG, replayed through the tracker, was reported without its ten stack frames; Vite itself still repeats the Sass message three times. Not run in a live Foundry session.

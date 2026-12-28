# Verifying a change in a running Foundry

For people and coding agents working on a project with `development` configured.
Commands and options are in the [foundry-dev README](https://github.com/michalzc/foundry-dev#readme);
the dev shell links this directory's files and that README as `foundry-dev-docs`.
A consuming project may keep its own live-QA recipe under `.claude/skills/` (for
example OpenQuest's `dev-world-qa`); read it before launching that project's world.

## Start or attach

Run `start-dev status` first: 0 is ready, 1 is starting or restarting the world, 2 is
no session.

- **Nothing runs:** also check that nothing answers on the Foundry port, since
  `start-foundry` leaves no state file. Then start
  `start-dev --headless --join --watch` in the background with its output in a log.
- **A session you did not start** is somebody's work. Attach to it, but ask before
  reloading or restarting it or running suites that change the world, and never stop it.
- **`status` reports a stale PID:** a sandbox can hide live processes. Repeat it
  outside the sandbox and look the PID up with `ps -p <pid> -o pid,args`. Run
  `start-dev cleanup` only once the launcher is confirmed gone, and keep the state
  file, because cleanup needs it.
- **`flake.nix` or `flake.lock` changed:** `start-dev` on PATH stays the old one until
  the shell reloads. `nix run .#start-dev --` always uses the current one.

Verify in the mode you report. A visible and a headless browser differ, for example in
WebGL.

## Attach a DevTools client

Chromium listens on `http://127.0.0.1:<debugPort>`. The port is the project's
`development.debugPort` (9222 if unset), or `CHROMIUM_DEBUG_PORT` when that is set. For
the Chrome DevTools MCP server, pass `--browser-url=http://127.0.0.1:<debugPort>`, and
change that URL whenever the port changes. Keep the port on loopback: it gives full
control of the browser.

Find the tab ending in `/game` with `list_pages`, and check what it is before changing
anything:

```js
() => ({ ready: game.ready, version: game.version, world: game.world.id,
  system: game.system.id, gm: game.user.isGM })
```

`start-dev reload` and `restart-world` keep the page id. A browser restart changes it.

## Drive the UI

- Start every script that follows a reload by waiting for `game.ready`, and define its
  helpers inside it: a reload clears `window`.
- Click elements inside the sheet, as a user would. Any update of the actor or its
  items can render the sheet again, so query elements again afterwards.
- For inputs, set the value and dispatch a bubbling `change` (or `input`) event.
  Setting a value and then blurring fires no `change`. For Enter, Tab or blur
  behaviour, focus the field and type with the DevTools client.
- Right-click actions listen for `auxclick` with `button: 2`, not `contextmenu`.
- Find an open window by class and document in `foundry.applications.instances`, not by
  a guessed id.
- `createEmbeddedDocuments` may return documents in another order than requested. Pick
  them by type or name.
- Change only documents you created, and delete them by the ids you got back. Read a
  setting before changing it, and restore it.

## Check the result

- Compare prepared values (`actor.system`) and stored data (`actor.toObject()`).
- Startup errors are in the session's state file (`startup` in `start-dev status`)
  and in the `Startup:` block and JSON `startup` field of `start-dev test`; the
  [README's `start-dev test` section](https://github.com/michalzc/foundry-dev#start-dev-test)
  explains the statuses and that they do not change the exit code. They are not
  filtered by `allowedErrors`. Reload errors are only in the session's log as
  `[browser]` lines. Warnings are not; list those with the DevTools client.
- `take_snapshot` on `/game` includes the whole chat log. Read state with
  `evaluate_script`, and return only the values you compare.
- For screenshots, set a viewport with `emulate` (`1400x900x1`) and clear it when done.
  `resize_page` resizes the user's real window. JPEG at quality 70 is about a tenth of
  the PNG's size.
- Report the date, Foundry version, world, browser mode, what you observed, and what
  you did not check.

## Check a build in isolation

To compile code and compendia while a world runs without changing its live output, use the
[build verification example](examples/verify-build.mjs) described in the README.

## Write a suite

`start-dev test` runs the suites configured in `development.test`. A suite is a
JavaScript or TypeScript module with a default export:

```js
import { sheetOpened } from './helpers.mjs';

export default async ({ check, defer, until, skip, note }) => {
  const actor = await Actor.create({ name: 'QA smoke', type: 'character' }, { renderSheet: false });
  defer(() => actor.delete());
  await actor.sheet.render({ force: true });
  defer(() => actor.sheet.close());
  await until(() => sheetOpened(actor), 5000, 'the character sheet');
  check('sheet has a name field', actor.sheet.element.querySelector('[name=name]'));
};
```

| Function | Purpose |
| --- | --- |
| `check(name, ok, detail)` | Records a result; the suite continues. Returns whether it passed. |
| `section(name, run)` | Runs a part of the suite, names it in failures and returns its result. Await it. |
| `defer(task)` | Runs after the suite, last one first, even if the suite failed. |
| `until(condition, timeout, description)` | Waits for a truthy value and returns it. Throws after `timeout` ms (5000 by default). |
| `skip(name, reason)` | Reports something that was not checked. |
| `note(key, value)` | Adds a JSON value to the report. |

- Register each `defer` right after creating what it removes. Only `removeFixtures` from
  [the recovery example](#recover-fixtures-after-a-reload) goes before the first creation.
- A `console.error`, an uncaught error or an unhandled rejection fails the suite,
  unless it matches `development.test.allowedErrors`.
- A failure is reported with its section, the open windows and their active tabs, as they
  were when it happened. In nested sections the innermost counts, and `teardown` stands
  for the `defer` tasks. Run sections one after another, not in parallel. Both
  ApplicationV2 instances and legacy ApplicationV1 `ui.windows` are listed.
- An error that leaves the suite outside a section is recorded after the suite's own
  `finally` blocks. Use a section, or `defer`, to keep the windows it closes in the report.
- Afterwards the runner compares the ids of world documents, scene tokens (or only
  the configured `collections`), open windows (ApplicationV2 instances and legacy
  ApplicationV1 `ui.windows`), and the values of the configured settings, with those
  before. It reports differences and never repairs them. Edits to existing documents are
  not detected.
- A failed suite doesn't stop the later ones. Pass `--fail-fast` to stop after it, e.g. to
  inspect what it left over before anything else writes to the world.
- Suites run in the joined tab. Keep it idle, and other users offline: what they
  create meanwhile is reported as left over.
- If `development.test.allowedWorlds` is set, suites are refused in every other world. Don't
  extend the list to get past a refusal: start a session in an approved world.
- After "Cleanup unconfirmed", the suite may still be running. Look for its documents,
  and check whose they are before deleting any. If the suite records its fixtures, as
  below, reload the tab and run the recovery suite instead.

## Recover fixtures after a reload

A reload or a closed tab ends a suite without its `defer` tasks, and its documents stay
in the world. The example in
[`examples/fixture-recovery/`](examples/fixture-recovery/) records their ids in the tab's
`localStorage`, so that a later run can remove exactly those. Copy the directory to your
suites, set `WORLD`, `SYSTEM` and `GENERATION` in `fixtures.mjs` and the actor type in
`smoke.mjs`, and configure both suites. Keep the recovery suite out of `default`:

```nix
development.test = {
  suites = {
    smoke = "tests/foundry/fixture-recovery/smoke.mjs";
    recover-fixtures = "tests/foundry/fixture-recovery/recover.mjs";
  };
  default = [ "smoke" ];
  allowedWorlds = [ "example-dev" ];
};
```

| Moment | What happens |
| --- | --- |
| Start | `startFixtures()` refuses to run while an earlier record exists. Register `defer(removeFixtures)` right after it, before the first creation. |
| Creation | `createFixture(Actor, data)` chooses the id, records it, and only then creates the document with that id. A reload at any point leaves no unrecorded fixture. |
| Partial creation | If a later creation fails, the suite's own `defer` removes the others, after waiting for those still on their way. |
| Reload | The record stays. `start-dev test --suite=recover-fixtures` removes the recorded documents, last one first. |
| Failed deletion | That document stays in the record, the others are still removed, and the suite fails. Fix the cause, reload the tab and run the recovery again. |
| Confirmed cleanup | An id leaves the record once the server confirms that its document is gone. The record is deleted with the last one. |

- Every write first checks that the game is ready, the user is a GM, and the world, system
  and Foundry generation are the ones in `fixtures.mjs`. Otherwise documents and record stay
  as they are. An invalid record is refused and kept too.
- If the runner lost its connection or timed out, the suite may still be running, and the
  recovery is refused until it ends. Reload the tab first.
- A recovery that removes something is reported as failed, because the runner lists the
  documents it misses. The `removed` note (`--verbose` or `--json`) names every document the
  recovery deleted. Look into a `missing` line that is not in the note: Foundry
  deletes some documents along with others, such as a scene's tokens and combats. Then run
  the recovery again: it passes when nothing is left.
- Create every fixture with `createFixture`. Items, tokens and other documents embedded in
  a fixture are deleted with it. Not covered are documents embedded in anything else, chat
  messages that Foundry or the system posts, and changed settings.
- Recover before stopping `start-dev`: Chromium saves `localStorage` with a delay, so ids
  recorded in the last minute or so can be lost with the browser. The record belongs to the
  browser profile and Foundry's address, so keep the port and the `browserProfile` directory.

Checked on 2026-12-28 in headless Chromium on Foundry 14.371, in Flexible D6's development
world: a clean run, a reload between two creations, a reload before the tab learned of the
third of three creations, a creation and a deletion prevented by a hook, a document taken
out of the tab's collection by hand, a scene deleted with its token or combat, and a
timed-out suite. Not checked live: a fixture that no longer validates after the reload, and
stopping the browser before recovering.
